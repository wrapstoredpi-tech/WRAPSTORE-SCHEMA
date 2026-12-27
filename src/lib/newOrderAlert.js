// New website order alerts. The same file is used by the POS (wrapstore-schema)
// and the web admin (wrap-web): keep both copies in step.

export const SEEN_KEY = 'wrapstore_orders_seen_until'
export const ALERTS_KEY = 'wrapstore_order_alerts'

const FIELDS = 'id, order_number, customer_name, shipping_state, grand_total, payment_verified_at'

const paidOrders = (supabase) =>
  supabase
    .from('online_orders')
    .select(FIELDS)
    .eq('payment_status', 'PAID')
    .order('payment_verified_at', { ascending: false })

/**
 * Paid orders nobody has looked at on this device and nobody has started packing.
 * The first time a device is used it starts from the latest order, so old orders
 * do not ring. Times come from the database, never from this device's clock.
 */
export async function loadWaitingOrders(supabase, storage) {
  const seenUntil = storage.getItem(SEEN_KEY)
  if (!seenUntil) {
    const { data, error } = await paidOrders(supabase).not('payment_verified_at', 'is', null).limit(1)
    if (error) throw error
    storage.setItem(SEEN_KEY, data?.[0]?.payment_verified_at || '1970-01-01T00:00:00+00:00')
    return []
  }
  const { data, error } = await paidOrders(supabase)
    .eq('order_status', 'CONFIRMED')
    .gt('payment_verified_at', seenUntil)
    .limit(20)
  if (error) throw error
  return data || []
}

/** Orders arrive newest first, so the first one marks how far this device has seen. */
export function markSeen(storage, orders) {
  if (orders[0]?.payment_verified_at) storage.setItem(SEEN_KEY, orders[0].payment_verified_at)
}

export function alertText(orders) {
  const total = '₹' + orders.reduce((sum, o) => sum + Number(o.grand_total || 0), 0).toLocaleString('en-IN')
  if (orders.length !== 1) return { title: `${orders.length} new website orders`, body: `${total} in total` }
  const [o] = orders
  return {
    title: 'New website order',
    body: [o.order_number, o.customer_name, o.shipping_state].filter(Boolean).join(' · ') + ` · ${total}`,
  }
}

const TITLE_PREFIX = /^\(\d+\) New orders? · /

export function titleWithCount(title, count) {
  const base = title.replace(TITLE_PREFIX, '')
  return count > 0 ? `(${count}) New order${count === 1 ? '' : 's'} · ${base}` : base
}
