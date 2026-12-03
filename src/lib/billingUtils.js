import { supabase } from './supabase.js'
import { aggregateComboComponents, deductAccessoryStock } from './inventoryUtils.js'

const isValidUuid = (val) =>
  typeof val === 'string' &&
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(val)

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100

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
 * Computes subtotal, discounts, GST, and grand total with 2-decimal rounding.
 */
export function computeBillTotals(cartItems = [], discountPct = 0, manualDiscountAmt = 0) {
  let subtotal = 0
  let totalGst = 0

  for (const item of cartItems) {
    const price = Number(item.selling_price) || 0
    const qty = Number(item.qty) || 0
    const itemDiscPct = Number(item.discount_percentage) || 0
    const gstPct = Number(item.gst_percentage) || 0

    const lineSubtotal = price * qty
    const discAmt = lineSubtotal * (itemDiscPct / 100)
    const taxable = lineSubtotal - discAmt
    const gst = taxable * (gstPct / 100)

    subtotal += lineSubtotal
    totalGst += gst
  }

  const pctDiscountAmt = subtotal * ((Number(discountPct) || 0) / 100)
  const manualAmt = Math.max(0, Number(manualDiscountAmt) || 0)
  const totalDiscountAmt = pctDiscountAmt + manualAmt
  const taxableAmount = Math.max(0, subtotal - totalDiscountAmt)
  const grandTotal = Math.max(0, taxableAmount + totalGst)

  return {
    subtotal: round2(subtotal),
    pctDiscountAmt: round2(pctDiscountAmt),
    manualDiscountAmt: round2(manualAmt),
    discountAmount: round2(totalDiscountAmt),
    taxableAmount: round2(taxableAmount),
    gstAmount: round2(totalGst),
    grandTotal: round2(grandTotal),
  }
}

/**
 * Generates a unique POS invoice number.
 */
export function generateInvoiceNumber() {
  const ts = Date.now().toString().slice(-6)
  const rand = Math.floor(10 + Math.random() * 90)
  return `WS-INV-${ts}${rand}`
}

/**
 * Builds invoice_items snapshot rows from cart items.
 */
export function buildInvoiceItemsPayload(cart = [], invoiceId = null, getSupportedModelsFn = () => []) {
  return cart.map((item) => {
    const price = Number(item.selling_price) || 0
    const qty = Number(item.qty) || 0
    const itemDiscPct = Number(item.discount_percentage) || 0
    const gstPct = Number(item.gst_percentage) || 0

    const lineSubtotal = price * qty
    const discAmt = lineSubtotal * (itemDiscPct / 100)
    const taxable = lineSubtotal - discAmt
    const gst = taxable * (gstPct / 100)
    const lineTotal = round2(taxable + gst)

    const supported = getSupportedModelsFn(item)
    const chosenModel =
      item.billed_model || (supported.length === 1 ? supported[0] : item.mobile_model || null)

    return {
      ...(invoiceId ? { invoice_id: invoiceId } : {}),
      product_id: item.isCombo || item.isAccessory ? null : isValidUuid(item.id) ? item.id : null,
      product_id_code: item.product_id || null,
      product_name: item.name,
      product_type: item.product_type || (item.isCombo ? 'combo' : item.isAccessory ? 'accessory' : 'general'),
      mobile_brand: item.mobile_brand || null,
      mobile_model: item.mobile_model || null,
      billed_model: chosenModel,
      quantity: qty,
      unit_price: price,
      discount_pct: itemDiscPct,
      gst_pct: gstPct,
      line_total: lineTotal,
    }
  })
}

/**
 * Validates live current_stock for all cart items (products, aggregated combo
 * components, and accessories), summing shared product_ids across multiple cart lines.
 */
export async function validateCartStock(supabaseClient = supabase, cart = []) {
  const stockCheckErrors = []
  const productDemand = new Map()
  const accessoryDemand = new Map()

  for (const item of cart) {
    const qty = Math.max(0, Number(item.qty) || 0)
    if (item.isCombo) {
      const aggregated = aggregateComboComponents(item.combo_items || [])
      for (const ci of aggregated) {
        if (!ci.product_id || !isValidUuid(ci.product_id)) continue
        const reqQty = ci.qty_per_combo * qty
        const prev = productDemand.get(ci.product_id) || {
          reqQty: 0,
          label: `${item.name} (${ci.product_name || 'Component'})`,
        }
        prev.reqQty += reqQty
        productDemand.set(ci.product_id, prev)
      }
      continue
    }

    if (item.isAccessory) {
      const prev = accessoryDemand.get(item.id) || { reqQty: 0, label: item.name }
      prev.reqQty += qty
      accessoryDemand.set(item.id, prev)
      continue
    }

    const prev = productDemand.get(item.id) || { reqQty: 0, label: item.name }
    prev.reqQty += qty
    productDemand.set(item.id, prev)
  }

  for (const [productId, info] of productDemand.entries()) {
    const { data: freshProduct } = await supabaseClient
      .from('products')
      .select('current_stock, name, product_id')
      .eq('id', productId)
      .single()

    const avail = Math.max(0, Number(freshProduct?.current_stock) || 0)
    if (!freshProduct || avail < info.reqQty) {
      stockCheckErrors.push({
        name: info.label || freshProduct?.name || 'Product',
        requested: info.reqQty,
        available: avail,
      })
    }
  }

  for (const [variantId, info] of accessoryDemand.entries()) {
    const { data: variant } = await supabaseClient
      .from('accessory_variants')
      .select('quantity')
      .eq('id', variantId)
      .single()

    const avail = Math.max(0, Number(variant?.quantity) || 0)
    if (!variant || avail < info.reqQty) {
      stockCheckErrors.push({
        name: info.label,
        requested: info.reqQty,
        available: avail,
      })
    }
  }

  return stockCheckErrors
}

/**
 * Finalizes a POS invoice atomically via `finalize_pos_invoice` RPC when deployed.
 * Returns `{ handled: true, ... }` if the RPC responded, or `{ handled: false }` if the RPC
 * is not yet deployed (`PGRST202` / schema cache) so the caller can run the fallback.
 */
export async function finalizePosInvoiceAtomic({
  supabaseClient = supabase,
  invoiceNumber,
  customerId,
  customerName,
  customerPhone,
  totals,
  paymentMethod,
  notes,
  performedBy,
  cart,
  getSupportedModelsFn = () => [],
}) {
  if (typeof supabaseClient.rpc !== 'function') {
    return {
      handled: true,
      success: false,
      migrationRequired: true,
      error: 'POS billing migration required: finalize_pos_invoice RPC is not available. Apply database/20261203_pos_billing_atomic.sql before billing.',
    }
  }

  const itemsPayload = buildInvoiceItemsPayload(cart, null, getSupportedModelsFn)
  const stockItemsPayload = cart.map((item) => ({
    kind: item.isCombo ? 'combo' : item.isAccessory ? 'accessory' : 'product',
    id: item.id,
    name: item.name,
    qty: Number(item.qty) || 0,
  }))

  const { data, error } = await supabaseClient.rpc('finalize_pos_invoice', {
    p_invoice_number: invoiceNumber,
    p_customer_id: customerId,
    p_customer_name: customerName,
    p_customer_phone: customerPhone,
    p_subtotal: totals.subtotal,
    p_discount_amount: totals.discountAmount,
    p_taxable_amount: totals.taxableAmount,
    p_gst_amount: totals.gstAmount,
    p_grand_total: totals.grandTotal,
    p_payment_method: paymentMethod,
    p_notes: notes || null,
    p_performed_by: isValidUuid(performedBy) ? performedBy : null,
    p_invoice_items: itemsPayload,
    p_stock_items: stockItemsPayload,
  })

  if (error) {
    if (isMissingRpcError(error)) {
      return {
        handled: true,
        success: false,
        migrationRequired: true,
        error: 'POS billing migration required: finalize_pos_invoice RPC is not deployed. Apply database/20261203_pos_billing_atomic.sql before billing.',
      }
    }
    return {
      handled: true,
      success: false,
      error: error.message || 'Failed to finalize POS invoice.',
    }
  }

  if (!data?.success) {
    return {
      handled: true,
      success: false,
      error: data?.error || 'Insufficient stock or invoice finalization failed.',
      stockErrors: data?.stock_errors || null,
    }
  }

  return {
    handled: true,
    success: true,
    invoice: data.invoice,
    affectedProductIds: Array.isArray(data.affected_product_ids) ? data.affected_product_ids : [],
  }
}

export { deductAccessoryStock }
