import { supabase } from './supabase.js'

const VALID_MOVEMENT_TYPES = new Set([
  'ADD_STOCK',
  'REMOVE_STOCK',
  'MANUAL_ADJUSTMENT',
  'DAMAGED',
  'CUSTOMER_RETURN',
])

const ADDITION_TYPES = new Set(['ADD_STOCK', 'CUSTOMER_RETURN'])
const DEDUCTION_TYPES = new Set(['REMOVE_STOCK', 'DAMAGED'])

/**
 * Validates a manual inventory adjustment and computes the resulting stock level.
 */
export function validateStockAdjustment({ movementType, quantity, currentStock }) {
  if (!VALID_MOVEMENT_TYPES.has(movementType)) {
    return { valid: false, error: `Unsupported movement type: ${movementType}` }
  }

  const rawStock = Number(currentStock)
  if (!Number.isFinite(rawStock) || rawStock < 0) {
    return { valid: false, error: 'Current product stock is invalid.' }
  }

  if (quantity === '' || quantity === null || quantity === undefined) {
    return { valid: false, error: 'Enter a valid quantity.' }
  }

  const qty = Number(quantity)
  if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty < 0) {
    return { valid: false, error: 'Quantity must be a non-negative whole number.' }
  }

  if (movementType !== 'MANUAL_ADJUSTMENT' && qty <= 0) {
    return { valid: false, error: 'Quantity must be greater than 0.' }
  }

  let newStock = rawStock
  if (movementType === 'MANUAL_ADJUSTMENT') {
    newStock = qty
  } else if (ADDITION_TYPES.has(movementType)) {
    newStock = rawStock + qty
  } else if (DEDUCTION_TYPES.has(movementType)) {
    if (qty > rawStock) {
      return {
        valid: false,
        error: `Cannot remove more than current stock (${rawStock}).`,
      }
    }
    newStock = rawStock - qty
  }

  if (newStock < 0) {
    return { valid: false, error: 'Stock cannot go below 0.' }
  }

  const deltaQty = movementType === 'MANUAL_ADJUSTMENT'
    ? Math.abs(newStock - rawStock)
    : qty

  return {
    valid: true,
    quantity: qty,
    deltaQty,
    previousStock: rawStock,
    newStock,
  }
}

/**
 * Aggregates combo component rows by product_id so duplicate component product IDs
 * sum their qty_per_combo instead of being checked or deducted independently.
 */
export function aggregateComboComponents(items = []) {
  if (!Array.isArray(items) || items.length === 0) return []

  const grouped = new Map()
  for (const item of items) {
    if (!item) continue
    const productId = item.product_id || item.product?.id
    if (!productId) continue

    const rawQty = Number(item.qty_per_combo ?? item.unit_quantity ?? item.quantity ?? 1)
    const qtyPerCombo = Number.isFinite(rawQty) && rawQty >= 1 ? Math.floor(rawQty) : 1

    const existing = grouped.get(productId)
    if (existing) {
      existing.qty_per_combo += qtyPerCombo
    } else {
      grouped.set(productId, {
        ...item,
        product_id: productId,
        qty_per_combo: qtyPerCombo,
      })
    }
  }

  return Array.from(grouped.values())
}

/**
 * Calculates combo available quantity:
 *   MIN(FLOOR(Component Current Stock / Quantity Per Combo))
 * Aggregates duplicate product_id entries before computing availability.
 */
export function calculateComboAvailability(items = [], productLookup = new Map()) {
  const aggregated = aggregateComboComponents(items)
  if (aggregated.length === 0) {
    return {
      availableCombos: 0,
      limitingProductId: null,
      limitingProductName: null,
      limitingProductStock: 0,
      limitingQtyPerCombo: 0,
    }
  }

  const getProduct = (id) => {
    if (productLookup instanceof Map) return productLookup.get(id)
    if (productLookup && typeof productLookup === 'object') return productLookup[id]
    return null
  }

  let minCombos = Infinity
  let limitingProductId = null
  let limitingProductName = null
  let limitingProductStock = 0
  let limitingQtyPerCombo = 0

  for (const comp of aggregated) {
    const product = comp.product && comp.product.current_stock !== undefined
      ? comp.product
      : getProduct(comp.product_id)

    const qtyPer = comp.qty_per_combo
    if (
      !product ||
      product.is_active === false ||
      (product.approval_status && product.approval_status !== 'APPROVED')
    ) {
      return {
        availableCombos: 0,
        limitingProductId: comp.product_id,
        limitingProductName: comp.product_name || product?.name || 'Unavailable item',
        limitingProductStock: 0,
        limitingQtyPerCombo: qtyPer,
      }
    }

    const stock = Math.max(0, Number(product.current_stock) || 0)
    const possible = Math.floor(stock / qtyPer)

    if (possible < minCombos) {
      minCombos = possible
      limitingProductId = comp.product_id
      limitingProductName = product.name || comp.product_name || 'Unknown'
      limitingProductStock = stock
      limitingQtyPerCombo = qtyPer
    }
  }

  if (minCombos === Infinity) minCombos = 0

  return {
    availableCombos: minCombos,
    limitingProductId,
    limitingProductName,
    limitingProductStock,
    limitingQtyPerCombo,
  }
}

const isMissingRpcError = (error) => {
  if (!error) return false
  const msg = String(error.message || '')
  return (
    error.code === 'PGRST202' ||
    msg.includes('Could not find the function') ||
    msg.includes('schema cache')
  )
}

/**
 * Adjusts product stock atomically via `adjust_product_stock` RPC when deployed,
 * falling back to an optimistic compare-and-swap update with compensating rollback
 * on movement failure if the RPC is not yet deployed.
 */
export async function adjustProductStock({
  supabaseClient = supabase,
  productId,
  movementType,
  quantity,
  currentStock,
  reason = null,
  performedBy = null,
}) {
  if (!productId) {
    return { success: false, error: 'Product ID is required.' }
  }

  const validation = validateStockAdjustment({ movementType, quantity, currentStock })
  if (!validation.valid) {
    return { success: false, error: validation.error }
  }

  if (typeof supabaseClient.rpc === 'function') {
    const { data: rpcData, error: rpcErr } = await supabaseClient.rpc('adjust_product_stock', {
      p_product_id: productId,
      p_movement_type: movementType,
      p_quantity: validation.quantity,
      p_reason: reason || null,
      p_performed_by: performedBy || null,
    })

    if (!rpcErr) {
      if (rpcData?.success) {
        return {
          success: true,
          previousStock: rpcData.previous_stock,
          newStock: rpcData.new_stock,
        }
      }
      return {
        success: false,
        error: rpcData?.error || 'Stock adjustment failed.',
      }
    }

    if (!isMissingRpcError(rpcErr)) {
      return { success: false, error: rpcErr.message || 'Stock adjustment failed.' }
    }
  }

  // Fallback when adjust_product_stock RPC is not yet deployed:
  // Optimistic compare-and-swap against expected current_stock
  const { data: updatedRow, error: updateErr } = await supabaseClient
    .from('products')
    .update({ current_stock: validation.newStock })
    .eq('id', productId)
    .eq('current_stock', validation.previousStock)
    .select('id, current_stock')
    .maybeSingle()

  if (updateErr) {
    return { success: false, error: updateErr.message || 'Failed to update product stock.' }
  }

  if (!updatedRow) {
    return {
      success: false,
      error: 'Stock changed concurrently. Please refresh and try again.',
    }
  }

  const { error: movErr } = await supabaseClient.from('inventory_movements').insert({
    product_id: productId,
    movement_type: movementType,
    quantity: validation.deltaQty,
    previous_stock: validation.previousStock,
    new_stock: validation.newStock,
    reason: reason || null,
    performed_by: performedBy || null,
  })

  if (movErr) {
    // Compensate product stock so partial update does not persist without movement audit
    const { data: rollbackRow, error: rollbackErr } = await supabaseClient
      .from('products')
      .update({ current_stock: validation.previousStock })
      .eq('id', productId)
      .eq('current_stock', validation.newStock)
      .select('id')
      .maybeSingle()

    if (rollbackErr || !rollbackRow) {
      return {
        success: false,
        error: `Inventory movement failed (${movErr.message || 'unknown error'}) and automatic stock rollback did not complete. Please refresh and verify stock.`,
      }
    }

    return {
      success: false,
      error: movErr.message || 'Failed to record inventory movement; stock change reverted.',
    }
  }

  return {
    success: true,
    previousStock: validation.previousStock,
    newStock: validation.newStock,
  }
}

/**
 * Deducts accessory variant stock atomically via `deduct_accessory_stock` RPC when deployed,
 * or via bounded compare-and-swap (CAS) fallback when the RPC is not yet deployed.
 */
export async function deductAccessoryStock({
  supabaseClient = supabase,
  variantId,
  quantity,
  referenceId = null,
  performedBy = null,
  maxRetries = 3,
}) {
  const qty = Number(quantity)
  if (!variantId) {
    return { success: false, error: 'Accessory variant ID is required.' }
  }
  if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty <= 0) {
    return { success: false, error: 'Deduction quantity must be a positive whole number.' }
  }

  if (typeof supabaseClient.rpc === 'function') {
    const { data: rpcData, error: rpcErr } = await supabaseClient.rpc('deduct_accessory_stock', {
      p_variant_id: variantId,
      p_quantity: qty,
      p_reference_id: referenceId || null,
      p_performed_by: performedBy || null,
    })

    if (!rpcErr) {
      if (rpcData?.success) {
        return {
          success: true,
          previousStock: rpcData.previous_stock,
          newStock: rpcData.new_stock,
        }
      }
      return {
        success: false,
        available: rpcData?.available ?? 0,
        error: rpcData?.error || 'Insufficient accessory stock.',
      }
    }

    if (!isMissingRpcError(rpcErr)) {
      return { success: false, error: rpcErr.message || 'Accessory stock deduction failed.' }
    }
  }

  // Bounded compare-and-swap fallback when deduct_accessory_stock RPC is not yet deployed
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const { data: currentRow, error: readErr } = await supabaseClient
      .from('accessory_variants')
      .select('id, quantity')
      .eq('id', variantId)
      .maybeSingle()

    if (readErr) {
      return { success: false, error: readErr.message || 'Failed to read accessory stock.' }
    }
    if (!currentRow) {
      return { success: false, error: 'Accessory variant not found.' }
    }

    const available = Math.max(0, Number(currentRow.quantity) || 0)
    if (available < qty) {
      return {
        success: false,
        available,
        error: `Insufficient accessory stock (available: ${available}, requested: ${qty}).`,
      }
    }

    const newStock = available - qty
    const { data: updatedRow, error: updateErr } = await supabaseClient
      .from('accessory_variants')
      .update({ quantity: newStock })
      .eq('id', variantId)
      .eq('quantity', available)
      .select('id, quantity')
      .maybeSingle()

    if (updateErr) {
      return { success: false, error: updateErr.message || 'Failed to update accessory stock.' }
    }

    if (updatedRow) {
      return {
        success: true,
        previousStock: available,
        newStock: updatedRow.quantity,
      }
    }
  }

  return {
    success: false,
    error: 'Concurrent accessory stock update conflict. Please retry.',
  }
}
