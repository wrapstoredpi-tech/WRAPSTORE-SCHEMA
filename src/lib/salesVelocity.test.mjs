import test from 'node:test'
import assert from 'node:assert/strict'
import { unitsSoldByProduct } from './salesVelocity.js'

const now = Date.parse('2026-12-26T12:00:00Z')
const daysAgo = d => new Date(now - d * 86400000).toISOString()
const p = { id: 'uuid-a', product_id: 'WS-1' }

test('website orders count, unpaid and cancelled ones do not', () => {
  const s = unitsSoldByProduct({
    now,
    invoiceItems: [{ product_id: 'uuid-a', product_id_code: 'WS-1', quantity: 1, created_at: daysAgo(3) }],
    onlineOrders: [
      { id: 'o1', payment_status: 'PAID', order_status: 'CONFIRMED', created_at: daysAgo(5) },
      { id: 'o2', payment_status: 'PENDING', order_status: 'PENDING', created_at: daysAgo(5) },
      { id: 'o3', payment_status: 'PAID', order_status: 'CANCELLED', created_at: daysAgo(5) },
      { id: 'o4', payment_status: 'PAID', order_status: 'SHIPPED', created_at: daysAgo(45) },
    ],
    onlineOrderItems: ['o1', 'o2', 'o3', 'o4'].map(order_id => ({ order_id, product_id: 'uuid-a', product_id_code: 'WS-1', quantity: 2 })),
  }).forProduct(p)
  assert.deepEqual(s, { sold30: 3, sold60: 5, store30: 1, online30: 2 })
})

test('a website combo counts against each component', () => {
  const s = unitsSoldByProduct({
    now,
    onlineOrders: [{ id: 'o1', payment_status: 'PAID', order_status: 'CONFIRMED', created_at: daysAgo(1) }],
    onlineOrderItems: [{ order_id: 'o1', is_combo: true, quantity: 2, combo_components: [{ product_id: 'uuid-a', qty_per_combo: 1 }, { product_id: 'uuid-b', qty_per_combo: 3 }] }],
  })
  assert.equal(s.forProduct(p).online30, 2)
  assert.equal(s.forProduct({ id: 'uuid-b' }).sold30, 6)
})
