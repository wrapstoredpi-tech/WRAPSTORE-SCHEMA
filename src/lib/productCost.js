/**
 * Purchase cost and low-stock limit helpers.
 * Purchase cost lives in the staff-only product_costs table, never in
 * products.purchase_price (the public website can read the products table).
 */

/** Low-stock limit typed on the form. 0 is allowed (never warn); blank falls back. */
export function parseLowStockLimit(value, fallback = 5) {
  if (value === '' || value === null || value === undefined) return fallback
  const n = Math.floor(Number(value))
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

/** Purchase cost typed on the form, or null when blank / not a number. */
export function parseCost(value) {
  if (value === '' || value === null || value === undefined) return null
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null
}

/** Profit per piece and margin % on the selling price, or null when either is missing. */
export function marginFor(cost, sellingPrice) {
  const c = parseCost(cost)
  const s = Number(sellingPrice)
  if (!c || !Number.isFinite(s) || s <= 0) return null
  const amount = Math.round((s - c) * 100) / 100
  return { amount, percent: Math.round((amount / s) * 1000) / 10 }
}

/** Reads one product's purchase cost. Returns '' when none is saved. */
export async function loadProductCost(supabaseClient, productId) {
  if (!productId) return ''
  const { data, error } = await supabaseClient
    .from('product_costs')
    .select('purchase_price')
    .eq('product_id', productId)
    .maybeSingle()
  if (error || !data) return ''
  return Number(data.purchase_price) > 0 ? String(data.purchase_price) : ''
}

/** Reads purchase costs for many products: { [productId]: number }. */
export async function loadProductCosts(supabaseClient, productIds) {
  const ids = (productIds || []).filter(Boolean)
  if (!ids.length) return {}
  const { data, error } = await supabaseClient
    .from('product_costs')
    .select('product_id, purchase_price')
    .in('product_id', ids)
  if (error || !data) return {}
  return Object.fromEntries(data.map(r => [r.product_id, Number(r.purchase_price)]))
}

/**
 * Saves a purchase cost. Skips a blank or zero cost on a new product, so
 * nothing is stored until someone actually enters one.
 */
export async function saveProductCost(supabaseClient, { productId, cost, isEdit, userId }) {
  const value = parseCost(cost)
  if (!productId || String(productId).startsWith('prod-local-')) return { skipped: true }
  if (value === null || (value === 0 && !isEdit)) return { skipped: true }
  const row = { product_id: productId, purchase_price: value, updated_at: new Date().toISOString() }
  if (userId) row.updated_by = userId
  const { error } = await supabaseClient.from('product_costs').upsert(row, { onConflict: 'product_id' })
  return error ? { error: error.message } : { saved: true }
}
