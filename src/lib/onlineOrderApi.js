/**
 * POS client integration for online order cancellation and verified Razorpay refunds.
 *
 * Rules enforced here:
 * - SHIPPED, DELIVERED, and RETURNED orders are blocked from ordinary cancellation.
 * - Unpaid PENDING/FAILED orders can be cancelled cleanly via the Website API (or authorized
 *   DB update without touching inventory / calling return_combo when unconfigured).
 * - Paid orders MUST go through the authenticated server-side WRAP-WEB API
 *   (/api/admin/orders + /api/razorpay/refund) using the POS staff user's Supabase JWT.
 * - Never fabricates refund_status='PROCESSED' or payment_status='REFUNDED' client-side.
 * - Blocks duplicate refund initiation when refund_status is PENDING or PROCESSED.
 */

export const NON_CANCELLABLE_STATUSES = new Set(['SHIPPED', 'DELIVERED', 'RETURNED'])
export const ALLOWED_CANCEL_STATUSES = new Set([
  'PENDING',
  'AWAITING_PAYMENT',
  'CONFIRMED',
  'PROCESSING',
  'PACKED',
  'READY_FOR_PICKUP',
])

export function getWebsiteApiBaseUrl() {
  try {
    const raw = import.meta?.env?.VITE_WEBSITE_API_URL || ''
    return String(raw).trim().replace(/\/+$/, '')
  } catch {
    return ''
  }
}

export async function cancelAndRefundOnlineOrderFromPos({
  order,
  reason,
  initiateRefund = true,
  refundOnly = false,
  supabaseClient,
  fetchFn = typeof fetch === 'function' ? fetch : null,
  websiteApiUrl = getWebsiteApiBaseUrl(),
  accessToken = null,
}) {
  if (!order?.id) {
    return { success: false, error: 'Order ID is required.' }
  }

  const cleanReason = String(reason || '').trim()
  if (!cleanReason) {
    return { success: false, error: 'Cancellation reason is required.' }
  }

  const orderStatus = String(order.order_status || 'PENDING').trim().toUpperCase()
  const paymentStatus = String(order.payment_status || 'PENDING').trim().toUpperCase()
  const refundStatus = String(order.refund_status || 'NONE').trim().toUpperCase()

  // A returned paid order can still be refunded (stock went back when it was marked Returned).
  // Only when the staff pressed the refund button (refundOnly), never as a "cancel".
  const isReturnedRefund =
    refundOnly && orderStatus === 'RETURNED' && paymentStatus === 'PAID' && initiateRefund
  if (isReturnedRefund) {
    if (refundStatus === 'PROCESSED' || refundStatus === 'PENDING') {
      return {
        success: false,
        code: 'DUPLICATE_REFUND',
        error: `Refund is already ${refundStatus}${order.refund_id ? ` (${order.refund_id})` : ''} for order #${order.order_number || order.id}.`,
      }
    }
  } else if (NON_CANCELLABLE_STATUSES.has(orderStatus)) {
    return {
      success: false,
      code: 'ORDER_NOT_CANCELLABLE',
      error: `Order #${order.order_number || order.id} is ${orderStatus}. Shipped, delivered, or returned orders cannot use ordinary cancellation.`,
    }
  }

  if (orderStatus === 'CANCELLED') {
    if (paymentStatus !== 'PAID' || !initiateRefund) {
      return {
        success: false,
        code: 'ALREADY_CANCELLED',
        error: `Order #${order.order_number || order.id} is already cancelled.`,
      }
    }
    if (refundStatus === 'PROCESSED' || refundStatus === 'PENDING') {
      return {
        success: false,
        code: 'DUPLICATE_REFUND',
        error: `Refund is already ${refundStatus}${order.refund_id ? ` (${order.refund_id})` : ''} for order #${order.order_number || order.id}.`,
      }
    }
  } else if (!isReturnedRefund && !ALLOWED_CANCEL_STATUSES.has(orderStatus)) {
    return {
      success: false,
      code: 'ORDER_NOT_CANCELLABLE',
      error: `Order status "${orderStatus}" cannot be cancelled directly.`,
    }
  }

  // Resolve POS staff Supabase Auth access token
  let token = accessToken
  if (!token && supabaseClient?.auth?.getSession) {
    const { data } = await supabaseClient.auth.getSession()
    token = data?.session?.access_token || null
  }

  const baseUrl = String(websiteApiUrl || '').trim().replace(/\/+$/, '')

  // Paid orders: MUST use authenticated server-side Website cancellation + Razorpay refund endpoints
  if (paymentStatus === 'PAID') {
    if (refundStatus === 'PROCESSED' || refundStatus === 'PENDING') {
      return {
        success: false,
        code: 'DUPLICATE_REFUND',
        error: `Refund is already ${refundStatus} for this paid order.`,
      }
    }

    if (!baseUrl) {
      return {
        success: false,
        code: 'WEBSITE_API_NOT_CONFIGURED',
        error:
          'Paid online order cancellation/refund requires VITE_WEBSITE_API_URL to point to the WRAP-WEB API (/api/admin/orders and /api/razorpay/refund). Complete this cancellation and Razorpay refund from the WRAP-WEB Admin Portal.',
      }
    }

    if (!token) {
      return {
        success: false,
        code: 'AUTH_REQUIRED',
        error: 'Valid Supabase staff session token is required to call the Website refund API.',
      }
    }

    if (typeof fetchFn !== 'function') {
      return {
        success: false,
        code: 'FETCH_UNAVAILABLE',
        error: 'HTTP fetch client is unavailable to call Website refund API.',
      }
    }

    // Refund only when the order is already CANCELLED or RETURNED and refund was NONE/FAILED
    const refundOnlyCall = orderStatus === 'CANCELLED' || orderStatus === 'RETURNED'
    const endpoint = refundOnlyCall
      ? `${baseUrl}/api/razorpay/refund`
      : `${baseUrl}/api/admin/orders`

    const payload =
      refundOnlyCall
        ? { orderId: order.id, reason: cleanReason }
        : {
            action: 'cancel',
            orderId: order.id,
            reason: cleanReason,
            initiateRefund: Boolean(initiateRefund),
          }

    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    })

    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.success) {
      return {
        success: false,
        code: data.code || 'WEBSITE_API_ERROR',
        error: data.error || `Website API returned HTTP ${res.status}.`,
        order: data.order || null,
      }
    }

    if (data.refundError) {
      return {
        success: false,
        code: data.refundError.code || 'REFUND_ERROR',
        error: `Order cancelled, but Razorpay refund did not succeed: ${data.refundError.message}`,
        partialCancelOrder: data.order || null,
      }
    }

    return {
      success: true,
      order: data.order || null,
      stockRestored: Boolean(data.stockRestored),
      refund: data.refund || (data.refundId ? {
        refundId: data.refundId,
        refundStatus: data.refundStatus,
        refundAmount: data.refundAmount,
      } : null),
    }
  }

  // Unpaid PENDING / FAILED orders: prefer Website API when configured, or authorized direct DB cancel (0 stock touched)
  if (baseUrl && token && typeof fetchFn === 'function') {
    const res = await fetchFn(`${baseUrl}/api/admin/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        action: 'cancel',
        orderId: order.id,
        reason: cleanReason,
        initiateRefund: false,
      }),
    })

    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.success) {
      return {
        success: false,
        code: data.code || 'WEBSITE_API_ERROR',
        error: data.error || `Website API returned HTTP ${res.status}.`,
      }
    }

    return {
      success: true,
      order: data.order || null,
      stockRestored: false,
      refund: null,
    }
  }

  // Unpaid order cancellation fallback via authenticated staff session (strictly guarded on unpaid PENDING/FAILED)
  if (!supabaseClient?.from) {
    return { success: false, error: 'Database client unavailable.' }
  }

  if (!['PENDING', 'AWAITING_PAYMENT'].includes(orderStatus)) {
    return {
      success: false,
      code: 'WEBSITE_API_NOT_CONFIGURED',
      error: 'Configure VITE_WEBSITE_API_URL to cancel post-pending orders via the Website backend.',
    }
  }

  const { data: updatedRow, error: updErr } = await supabaseClient
    .from('online_orders')
    .update({
      order_status: 'CANCELLED',
      cancelled_reason: cleanReason,
      refund_status: 'NONE',
      updated_at: new Date().toISOString(),
    })
    .eq('id', order.id)
    .neq('payment_status', 'PAID')
    .in('order_status', ['PENDING', 'AWAITING_PAYMENT'])
    .select('*')
    .maybeSingle()

  if (updErr) {
    return { success: false, error: updErr.message || 'Failed to cancel unpaid order.' }
  }
  if (!updatedRow) {
    return {
      success: false,
      code: 'CONCURRENT_STATE_CHANGE',
      error: 'Order status or payment status changed concurrently. Refresh orders and try again.',
    }
  }

  return {
    success: true,
    order: updatedRow,
    stockRestored: false,
    refund: null,
  }
}
