/**
 * Units sold per product for Smart Inventory, from store bills and website orders.
 * Combo lines on website orders count against each component product.
 */
import { isCountedOnlineOrder } from './salesChannel.js'

function addTo(map, key, qty) {
  if (!key) return
  map[key] = (map[key] || 0) + qty
}

/**
 * Returns { byKey: { [productUuidOrCode]: { sold30, sold60, store30, online30 } } }.
 * Each sale is filed under both the product's UUID and its product code, as the page looks up either.
 */
export function unitsSoldByProduct({ invoiceItems = [], onlineOrders = [], onlineOrderItems = [], now = Date.now() }) {
  const since30 = now - 30 * 86400000
  const totals = { sold30: {}, sold60: {}, store30: {}, online30: {} }

  const record = ({ productId, code, qty, at, channel }) => {
    if (!qty) return
    const recent = new Date(at).getTime() >= since30
    const keys = new Set([productId, code].filter(Boolean))
    keys.forEach(k => {
      addTo(totals.sold60, k, qty)
      if (recent) {
        addTo(totals.sold30, k, qty)
        addTo(channel === 'online' ? totals.online30 : totals.store30, k, qty)
      }
    })
  }

  invoiceItems.forEach(it => record({
    productId: it.product_id,
    code: it.product_id_code,
    qty: Number(it.quantity || 0),
    at: it.created_at,
    channel: 'store',
  }))

  const counted = new Map(onlineOrders.filter(isCountedOnlineOrder).map(o => [o.id, o]))
  onlineOrderItems.forEach(it => {
    const order = counted.get(it.order_id)
    if (!order) return
    const at = order.created_at || it.created_at
    const qty = Number(it.quantity || 0)
    if (it.is_combo && Array.isArray(it.combo_components)) {
      it.combo_components.forEach(c => record({
        productId: c.product_id,
        code: c.product_code || c.product_id_code,
        qty: qty * Number(c.qty_per_combo ?? c.quantity ?? 1),
        at,
        channel: 'online',
      }))
    } else {
      record({ productId: it.product_id, code: it.product_id_code, qty, at, channel: 'online' })
    }
  })

  const lookup = (map, p) => map[p.id] || map[p.product_id] || 0
  return {
    forProduct: (p) => ({
      sold30: lookup(totals.sold30, p),
      sold60: lookup(totals.sold60, p),
      store30: lookup(totals.store30, p),
      online30: lookup(totals.online30, p),
    }),
  }
}
