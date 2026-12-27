import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SEEN_KEY, alertText, loadWaitingOrders, markSeen, titleWithCount } from './newOrderAlert.js'

const memory = (start = {}) => {
  const map = new Map(Object.entries(start))
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) }
}

// Just enough of the Supabase query builder to run the filters over rows
const fakeSupabase = (rows) => ({
  from: () => {
    let out = [...rows]
    const query = {
      select: () => query,
      order: (col) => { out.sort((a, b) => String(b[col]).localeCompare(String(a[col]))); return query },
      eq: (col, v) => { out = out.filter((r) => r[col] === v); return query },
      gt: (col, v) => { out = out.filter((r) => r[col] && r[col] > v); return query },
      not: (col) => { out = out.filter((r) => r[col] !== null); return query },
      limit: async (n) => ({ data: out.slice(0, n), error: null }),
    }
    return query
  },
})

const order = (n, extra = {}) => ({
  id: n, order_number: `WS-ONL-${n}`, grand_total: 500, payment_status: 'PAID', order_status: 'CONFIRMED',
  payment_verified_at: `2026-12-27T0${n}:00:00+00:00`, ...extra,
})

test('the first use of a device stays quiet and starts from the latest order', async () => {
  const storage = memory()
  assert.deepEqual(await loadWaitingOrders(fakeSupabase([order(1), order(2)]), storage), [])
  assert.equal(storage.getItem(SEEN_KEY), order(2).payment_verified_at)
  const next = await loadWaitingOrders(fakeSupabase([order(1), order(2), order(3)]), storage)
  assert.deepEqual(next.map((o) => o.id), [3])
})

test('a shop with no orders yet still hears about the first one', async () => {
  const storage = memory()
  await loadWaitingOrders(fakeSupabase([]), storage)
  assert.equal((await loadWaitingOrders(fakeSupabase([order(1)]), storage)).length, 1)
})

test('unpaid, cancelled and already packed orders do not ring', async () => {
  const storage = memory({ [SEEN_KEY]: '2026-12-27T00:00:00+00:00' })
  const rows = [
    order(1, { payment_status: 'PENDING', payment_verified_at: null }),
    order(2, { order_status: 'CANCELLED' }),
    order(3, { order_status: 'PACKED' }),
    order(4),
  ]
  assert.deepEqual((await loadWaitingOrders(fakeSupabase(rows), storage)).map((o) => o.id), [4])
})

test('marking as seen clears them, and later orders still ring', async () => {
  const storage = memory({ [SEEN_KEY]: '2026-12-27T00:00:00+00:00' })
  markSeen(storage, await loadWaitingOrders(fakeSupabase([order(1), order(2)]), storage))
  assert.deepEqual(await loadWaitingOrders(fakeSupabase([order(1), order(2)]), storage), [])
  assert.equal((await loadWaitingOrders(fakeSupabase([order(1), order(2), order(3)]), storage)).length, 1)
  markSeen(storage, [])
  assert.equal(storage.getItem(SEEN_KEY), order(2).payment_verified_at)
})

test('alert text for one and for several orders', () => {
  assert.deepEqual(alertText([order(1, { customer_name: 'Asha', shipping_state: 'Kerala', grand_total: 1250 })]), {
    title: 'New website order', body: 'WS-ONL-1 · Asha · Kerala · ₹1,250',
  })
  assert.deepEqual(alertText([order(1), order(2)]), { title: '2 new website orders', body: '₹1,000 in total' })
})

test('tab title count is added, updated and removed', () => {
  const one = titleWithCount('WrapStore POS', 1)
  assert.equal(one, '(1) New order · WrapStore POS')
  assert.equal(titleWithCount(one, 2), '(2) New orders · WrapStore POS')
  assert.equal(titleWithCount(one, 0), 'WrapStore POS')
})
