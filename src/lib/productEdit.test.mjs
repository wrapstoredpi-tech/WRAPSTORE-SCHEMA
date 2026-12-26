import test from 'node:test'
import assert from 'node:assert/strict'
import { approvalStatusForEdit, buildEditPayload, stockChangeForEdit } from './productEdit.js'

const payload = {
  name: 'Case', selling_price: 499, current_stock: 5, min_stock_level: 5,
  purchase_price: 0, approval_status: 'PENDING_APPROVAL',
}

test('super admin editing an approved product keeps it live and never writes stock', () => {
  assert.deepEqual(
    buildEditPayload(payload, { currentStatus: 'APPROVED', isSuperAdmin: true }),
    { name: 'Case', selling_price: 499, min_stock_level: 5 },
  )
})

test('store manager edits and rejected products go to approval', () => {
  assert.equal(approvalStatusForEdit({ currentStatus: 'APPROVED', isSuperAdmin: false }), 'PENDING_APPROVAL')
  assert.equal(approvalStatusForEdit({ currentStatus: 'REJECTED', isSuperAdmin: true }), 'PENDING_APPROVAL')
  assert.equal(approvalStatusForEdit({ currentStatus: 'PENDING_APPROVAL', isSuperAdmin: true }), 'PENDING_APPROVAL')
})

test('only a changed quantity produces a stock movement', () => {
  assert.equal(stockChangeForEdit(5, '5'), null)
  assert.equal(stockChangeForEdit(5, ''), null)
  assert.deepEqual(stockChangeForEdit(5, '8'), { movementType: 'ADD_STOCK', quantity: 3 })
  assert.deepEqual(stockChangeForEdit('5', '0'), { movementType: 'REMOVE_STOCK', quantity: 5 })
})
