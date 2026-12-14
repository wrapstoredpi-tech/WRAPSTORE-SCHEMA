/**
 * Sales Analytics channel helpers.
 * Store = POS invoices. Website = paid online orders. Both = combined.
 */
export const SALES_CHANNELS = [
  { id: 'all', label: 'Combined' },
  { id: 'store', label: 'Store only' },
  { id: 'online', label: 'Website only' },
]

const NOT_A_SALE = new Set(['CANCELLED', 'REFUNDED', 'RETURNED', 'FAILED'])

/** A website order counts as a sale once it is paid and not cancelled, refunded or returned. */
export function isCountedOnlineOrder(o) {
  if (!o) return false
  const pay = String(o.payment_status || '').toUpperCase()
  const status = String(o.order_status || '').toUpperCase()
  const refund = String(o.refund_status || '').toUpperCase()
  if (!(pay === 'PAID' || pay === 'CAPTURED' || pay === 'COMPLETED')) return false
  if (NOT_A_SALE.has(status)) return false
  if (refund === 'PROCESSED' || refund === 'REFUNDED') return false
  return true
}

/** Amount a website order brought in (grand_total; older rows may only have total_amount). */
export function onlineOrderAmount(o) {
  return Number(o?.grand_total ?? o?.total_amount ?? 0) || 0
}

/** Keep only the data for the chosen channel. */
export function pickChannel(channel, { invoices = [], invoiceItems = [], onlineOrders = [], onlineOrderItems = [] }) {
  const showStore = channel !== 'online'
  const showOnline = channel !== 'store'
  return {
    invoices: showStore ? invoices : [],
    invoiceItems: showStore ? invoiceItems : [],
    onlineOrders: showOnline ? onlineOrders : [],
    onlineOrderItems: showOnline ? onlineOrderItems : [],
  }
}

/** Bucket used by "Sales by Product Type" for an item's product_type. */
export function productTypeBucket(type) {
  const t = String(type || '').toLowerCase()
  if (t === 'iphone_case' || t === 'case') return 'iphone_case'
  if (t === 'samsung_case') return 'samsung_case'
  if (t === 'custom_case') return 'custom_case'
  if (t === 'mobile_sticker') return 'mobile_sticker'
  if (t === 'combo') return 'combo'
  if (t === 'accessories' || t === 'accessory') return 'accessories'
  return 'other'
}
