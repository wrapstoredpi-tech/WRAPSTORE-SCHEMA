import { test } from 'node:test'
import assert from 'node:assert/strict'
import { returnInvoice, invoiceStatusLabel, canReturnInvoice, isReturned } from './invoiceReturn.js'

const INV = { id: 'i1', payment_status: 'PAID', order_status: 'confirmed', sale_channel: 'POS', payment_method: 'UPI' }
const fake = (answer) => {
  const calls = []
  return { calls, rpc: async (name, args) => { calls.push({ name, args }); return answer } }
}

test('status labels', () => {
  assert.equal(invoiceStatusLabel(INV).text, 'Completed')
  assert.equal(invoiceStatusLabel({ ...INV, payment_status: 'CANCELLED' }).text, 'Returned')
  assert.ok(isReturned({ order_status: 'cancelled' }))
})

test('only paid POS bills can be returned', () => {
  assert.ok(canReturnInvoice(INV))
  assert.ok(!canReturnInvoice({ ...INV, payment_status: 'CANCELLED' }))
  assert.ok(!canReturnInvoice({ ...INV, sale_channel: 'MANUAL' }))
})

test('reason is required and nothing is called without it', async () => {
  const db = fake({ data: { success: true }, error: null })
  const r = await returnInvoice(db, { invoice: INV, reason: '   ' })
  assert.equal(r.success, false)
  assert.equal(db.calls.length, 0)
})

test('success marks the bill returned and passes the refund method', async () => {
  const db = fake({ data: { success: true, return: { refund_amount: 748 } }, error: null })
  const r = await returnInvoice(db, { invoice: INV, reason: ' wrong model ', refundMethod: 'Cash' })
  assert.equal(r.success, true)
  assert.equal(r.invoice.payment_status, 'CANCELLED')
  assert.deepEqual(db.calls[0], { name: 'return_pos_invoice', args: { p_invoice_id: 'i1', p_reason: 'wrong model', p_refund_method: 'Cash' } })
})

test('unknown refund method falls back to how the bill was paid', async () => {
  const db = fake({ data: { success: true }, error: null })
  await returnInvoice(db, { invoice: INV, reason: 'x', refundMethod: 'Bitcoin' })
  assert.equal(db.calls[0].args.p_refund_method, 'UPI')
})

test('database refusals and a missing migration come back as messages', async () => {
  let r = await returnInvoice(fake({ data: { success: false, error: 'This bill has already been returned.' }, error: null }), { invoice: INV, reason: 'x' })
  assert.match(r.error, /already been returned/)
  r = await returnInvoice(fake({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }), { invoice: INV, reason: 'x' })
  assert.match(r.error, /not switched on yet/)
})
