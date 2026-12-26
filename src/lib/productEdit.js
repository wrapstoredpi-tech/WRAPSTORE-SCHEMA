/**
 * Rules for saving an edit to a product that already exists.
 * Stock never travels with the edit itself: only the change the user typed is
 * applied, so sales made while the form was open are kept.
 */

/** Approval status to write on an edit, or null to leave it as it is. */
export function approvalStatusForEdit({ currentStatus, isSuperAdmin }) {
  if (currentStatus === 'REJECTED') return 'PENDING_APPROVAL' // resubmitting
  if (currentStatus === 'APPROVED' && isSuperAdmin) return null
  return 'PENDING_APPROVAL'
}

/** Turns a new-product payload into an edit payload. */
export function buildEditPayload(payload, { currentStatus, isSuperAdmin }) {
  // Stock is adjusted separately. Purchase cost is kept in product_costs
  // (staff only), never on the products row the website can read.
  const {
    current_stock: _stock,
    purchase_price: _purchasePrice,
    approval_status: _status,
    ...editPayload
  } = payload

  const status = approvalStatusForEdit({ currentStatus, isSuperAdmin })
  if (status) editPayload.approval_status = status
  return editPayload
}

/** Stock movement for an edit, or null when the quantity was not changed (or left blank). */
export function stockChangeForEdit(loadedStock, enteredStock) {
  if (enteredStock === '' || enteredStock === null || enteredStock === undefined) return null
  const change = Number(enteredStock) - (Number(loadedStock) || 0)
  if (!Number.isFinite(change) || change === 0) return null
  return {
    movementType: change > 0 ? 'ADD_STOCK' : 'REMOVE_STOCK',
    quantity: Math.abs(change),
  }
}
