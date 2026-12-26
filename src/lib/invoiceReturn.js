// Whole-bill POS returns. Database side: database/20261226_pos_invoice_returns.sql

export const REFUND_METHODS = ['Cash', 'UPI', 'Card', 'Other']

export function isReturned(invoice) {
  return invoice?.payment_status === 'CANCELLED' || invoice?.order_status === 'cancelled'
}

export function invoiceStatusLabel(invoice) {
  if (isReturned(invoice)) return { text: 'Returned', badge: 'badge-danger' }
  if (invoice?.payment_status === 'PAID') return { text: 'Completed', badge: 'badge-success' }
  return { text: invoice?.payment_status || 'Unknown', badge: 'badge-warning' }
}

export function canReturnInvoice(invoice) {
  return Boolean(invoice) && invoice.payment_status === 'PAID' && (invoice.sale_channel || 'POS') === 'POS'
}

function isMissingRpc(error) {
  const msg = String(error?.message || '').toLowerCase()
  return error?.code === 'PGRST202' || error?.code === '42883' || msg.includes('could not find the function')
}

/** Returns { success, error?, invoice?, ret? }. Never throws for expected refusals. */
export async function returnInvoice(supabaseClient, { invoice, reason, refundMethod }) {
  const cleanReason = String(reason || '').trim()
  if (!cleanReason) return { success: false, error: 'Please give a reason for the return.' }
  if (!canReturnInvoice(invoice)) return { success: false, error: 'This bill cannot be returned.' }

  const { data, error } = await supabaseClient.rpc('return_pos_invoice', {
    p_invoice_id: invoice.id,
    p_reason: cleanReason,
    p_refund_method: REFUND_METHODS.includes(refundMethod) ? refundMethod : invoice.payment_method,
  })

  if (error) {
    if (isMissingRpc(error)) {
      return { success: false, error: 'Returns are not switched on yet: the database update has not been applied.' }
    }
    return { success: false, error: error.message || 'Return failed.' }
  }
  if (!data?.success) return { success: false, error: data?.error || 'Return failed.' }

  return {
    success: true,
    ret: data.return || null,
    invoice: { ...invoice, payment_status: 'CANCELLED', order_status: 'cancelled' },
  }
}
