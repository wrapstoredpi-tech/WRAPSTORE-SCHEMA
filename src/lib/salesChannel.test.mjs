import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isCountedOnlineOrder, onlineOrderAmount, pickChannel, productTypeBucket } from './salesChannel.js'

test('only paid, live website orders count', () => {
  assert.equal(isCountedOnlineOrder({ payment_status: 'PAID', order_status: 'CONFIRMED' }), true)
  assert.equal(isCountedOnlineOrder({ payment_status: 'PAID', order_status: 'DELIVERED', refund_status: 'NONE' }), true)
  assert.equal(isCountedOnlineOrder({ payment_status: 'PENDING', order_status: 'PENDING' }), false)
  assert.equal(isCountedOnlineOrder({ payment_status: 'PAID', order_status: 'CANCELLED' }), false)
  assert.equal(isCountedOnlineOrder({ payment_status: 'PAID', order_status: 'CONFIRMED', refund_status: 'PROCESSED' }), false)
})

test('online amount uses grand_total', () => {
  assert.equal(onlineOrderAmount({ grand_total: '354.00' }), 354)
  assert.equal(onlineOrderAmount({ total_amount: 10 }), 10)
  assert.equal(onlineOrderAmount({}), 0)
})

test('channel filter', () => {
  const data = { invoices: [1], invoiceItems: [2], onlineOrders: [3], onlineOrderItems: [4] }
  assert.deepEqual(pickChannel('all', data), data)
  assert.deepEqual(pickChannel('store', data), { invoices: [1], invoiceItems: [2], onlineOrders: [], onlineOrderItems: [] })
  assert.deepEqual(pickChannel('online', data), { invoices: [], invoiceItems: [], onlineOrders: [3], onlineOrderItems: [4] })
})

test('product type buckets', () => {
  assert.equal(productTypeBucket('case'), 'iphone_case')
  assert.equal(productTypeBucket('accessories'), 'accessories')
  assert.equal(productTypeBucket(null), 'other')
  assert.equal(productTypeBucket('custom_case'), 'custom_case')
})
