import test from 'node:test'
import assert from 'node:assert/strict'
import { stockLevel, pageByStockLevel, needsClientStockFilter } from './stockFilter.js'

test('stock level uses each product own minimum', () => {
  assert.equal(stockLevel({ current_stock: 0, min_stock_level: 5 }), 'out')
  assert.equal(stockLevel({ current_stock: 5, min_stock_level: 5 }), 'low')
  assert.equal(stockLevel({ current_stock: 3, min_stock_level: 2 }), 'in')
  assert.equal(stockLevel({ current_stock: 997, min_stock_level: 0 }), 'in')
})

test('low filter covers the whole list and pages the result', () => {
  // 40 products: every 4th one is low, spread over what used to be 3 pages
  const list = Array.from({ length: 40 }, (_, i) => ({ id: i, current_stock: i % 4 === 0 ? 2 : 20, min_stock_level: 5 }))
  const first = pageByStockLevel(list, 'low', 1, 15)
  assert.equal(first.total, 10)
  assert.equal(first.rows.length, 10)
  const inStock = pageByStockLevel(list, 'in', 2, 15)
  assert.equal(inStock.total, 30)
  assert.equal(inStock.rows.length, 15)
  assert.equal(needsClientStockFilter('out'), false)
})
