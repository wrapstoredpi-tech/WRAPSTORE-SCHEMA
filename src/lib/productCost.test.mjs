import test from 'node:test'
import assert from 'node:assert/strict'
import { parseLowStockLimit, parseCost, marginFor, saveProductCost } from './productCost.js'

test('low-stock limit keeps 0 and falls back only when blank or invalid', () => {
  assert.equal(parseLowStockLimit('0'), 0)
  assert.equal(parseLowStockLimit('12'), 12)
  assert.equal(parseLowStockLimit(''), 5)
  assert.equal(parseLowStockLimit('-3'), 5)
  assert.equal(parseLowStockLimit('abc', 2), 2)
})

test('cost parsing and margin', () => {
  assert.equal(parseCost(''), null)
  assert.equal(parseCost('120.456'), 120.46)
  assert.deepEqual(marginFor('120', '299'), { amount: 179, percent: 59.9 })
  assert.equal(marginFor('', '299'), null)
  assert.equal(marginFor('0', '299'), null)
  assert.deepEqual(marginFor('350', '299'), { amount: -51, percent: -17.1 })
})

test('saveProductCost writes to product_costs, never products', async () => {
  const calls = []
  const client = { from: (t) => ({ upsert: (row, opts) => { calls.push({ t, row, opts }); return Promise.resolve({ error: null }) } }) }
  assert.deepEqual(await saveProductCost(client, { productId: 'p1', cost: '', isEdit: false }), { skipped: true })
  assert.deepEqual(await saveProductCost(client, { productId: 'p1', cost: '0', isEdit: false }), { skipped: true })
  assert.deepEqual(await saveProductCost(client, { productId: 'prod-local-1', cost: '50' }), { skipped: true })
  assert.deepEqual(await saveProductCost(client, { productId: 'p1', cost: '120', isEdit: false, userId: 'u1' }), { saved: true })
  assert.deepEqual(await saveProductCost(client, { productId: 'p2', cost: '0', isEdit: true }), { saved: true })
  assert.equal(calls.length, 2)
  assert.equal(calls[0].t, 'product_costs')
  assert.equal(calls[0].row.purchase_price, 120)
  assert.equal(calls[0].row.updated_by, 'u1')
  assert.equal(calls[0].opts.onConflict, 'product_id')
})
