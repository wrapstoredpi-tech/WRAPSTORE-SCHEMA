import test from 'node:test'
import assert from 'node:assert/strict'
import { cancelAndRefundOnlineOrderFromPos } from './onlineOrderApi.js'

test('1. Rejects SHIPPED, DELIVERED, and RETURNED orders from ordinary POS cancellation', async () => {
  for (const status of ['SHIPPED', 'DELIVERED', 'RETURNED']) {
    const res = await cancelAndRefundOnlineOrderFromPos({
      order: { id: 'ord-1', order_number: 'WS-1', order_status: status, payment_status: 'PAID' },
      reason: 'Customer changed mind',
      websiteApiUrl: 'https://www.wrapstore.in',
      accessToken: 'jwt-staff',
    })
    assert.equal(res.success, false)
    assert.equal(res.code, 'ORDER_NOT_CANCELLABLE')
  }
})

test('2. Paid order FAILS CLOSED when Website API URL is not configured (never fakes REFUNDED)', async () => {
  let dbUpdateCalled = false
  const mockSupabase = {
    auth: { getSession: async () => ({ data: { session: { access_token: 'jwt' } } }) },
    from: () => {
      dbUpdateCalled = true
      throw new Error('Must never directly update online_orders for paid cancellation')
    },
  }
  const res = await cancelAndRefundOnlineOrderFromPos({
    order: { id: 'ord-2', order_number: 'WS-2', order_status: 'CONFIRMED', payment_status: 'PAID', refund_status: 'NONE' },
    reason: 'Out of stock',
    supabaseClient: mockSupabase,
    websiteApiUrl: '',
  })
  assert.equal(res.success, false)
  assert.equal(res.code, 'WEBSITE_API_NOT_CONFIGURED')
  assert.equal(dbUpdateCalled, false)
})

test('3. Duplicate refund request on PENDING or PROCESSED refund is blocked before gateway call', async () => {
  for (const rs of ['PENDING', 'PROCESSED']) {
    let fetchCalled = false
    const res = await cancelAndRefundOnlineOrderFromPos({
      order: {
        id: 'ord-3',
        order_number: 'WS-3',
        order_status: 'CANCELLED',
        payment_status: 'PAID',
        refund_status: rs,
        refund_id: 'rfnd_123',
      },
      reason: 'Retry',
      websiteApiUrl: 'https://www.wrapstore.in',
      accessToken: 'jwt',
      fetchFn: async () => {
        fetchCalled = true
        return { ok: true, json: async () => ({}) }
      },
    })
    assert.equal(res.success, false)
    assert.equal(res.code, 'DUPLICATE_REFUND')
    assert.equal(fetchCalled, false)
  }
})

test('4. Paid order routes through Website /api/admin/orders (cancel + Razorpay refund) and preserves actual gateway status', async () => {
  const calls = []
  const res = await cancelAndRefundOnlineOrderFromPos({
    order: {
      id: 'ord-4',
      order_number: 'WS-4',
      order_status: 'PACKED',
      payment_status: 'PAID',
      refund_status: 'NONE',
    },
    reason: 'Customer requested cancel',
    websiteApiUrl: 'https://www.wrapstore.in/',
    accessToken: 'staff-jwt-123',
    fetchFn: async (url, opts) => {
      calls.push({ url, opts })
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          stockRestored: true,
          refund: { refundId: 'rfnd_ok', refundStatus: 'PENDING', refundAmount: 699 },
          order: { id: 'ord-4', order_status: 'CANCELLED', refund_status: 'PENDING', payment_status: 'PAID' },
        }),
      }
    },
  })

  assert.equal(res.success, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://www.wrapstore.in/api/admin/orders')
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer staff-jwt-123')
  const parsedBody = JSON.parse(calls[0].opts.body)
  assert.equal(parsedBody.action, 'cancel')
  assert.equal(parsedBody.initiateRefund, true)
  assert.equal(res.refund.refundStatus, 'PENDING')
  assert.equal(res.order.payment_status, 'PAID')
})

test('5. Unpaid PENDING order cancels cleanly without touching inventory or faking refunds', async () => {
  let updatePayload = null
  const mockSupabase = {
    auth: { getSession: async () => ({ data: { session: { access_token: 'jwt' } } }) },
    from: () => ({
      update: (payload) => {
        updatePayload = payload
        return {
          eq: () => ({
            neq: () => ({
              in: () => ({
                select: () => ({
                  maybeSingle: async () => ({
                    data: { id: 'ord-5', order_status: 'CANCELLED', payment_status: 'PENDING', refund_status: 'NONE' },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        }
      },
    }),
  }

  const res = await cancelAndRefundOnlineOrderFromPos({
    order: { id: 'ord-5', order_number: 'WS-5', order_status: 'PENDING', payment_status: 'PENDING' },
    reason: 'Payment timed out',
    supabaseClient: mockSupabase,
    websiteApiUrl: '',
  })
  assert.equal(res.success, true)
  assert.equal(res.stockRestored, false)
  assert.equal(updatePayload.order_status, 'CANCELLED')
  assert.equal(updatePayload.refund_status, 'NONE')
})

test('6. Returned paid order: the refund button refunds through /api/razorpay/refund', async () => {
  const calls = []
  const res = await cancelAndRefundOnlineOrderFromPos({
    order: { id: 'ord-6', order_number: 'WS-6', order_status: 'RETURNED', payment_status: 'PAID', refund_status: 'NONE' },
    reason: 'Customer refund for returned order',
    refundOnly: true,
    websiteApiUrl: 'https://www.wrapstore.in',
    accessToken: 'jwt',
    fetchFn: async (url, opts) => {
      calls.push({ url, body: JSON.parse(opts.body) })
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, refundId: 'rfnd_r', refundStatus: 'PENDING', refundAmount: 499 }),
      }
    },
  })
  assert.equal(res.success, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://www.wrapstore.in/api/razorpay/refund')
  assert.equal(calls[0].body.orderId, 'ord-6')
  assert.equal(res.refund.refundId, 'rfnd_r')
})

test('7. Returned order refund is blocked when a refund is already under way', async () => {
  const res = await cancelAndRefundOnlineOrderFromPos({
    order: { id: 'ord-7', order_number: 'WS-7', order_status: 'RETURNED', payment_status: 'PAID', refund_status: 'PENDING' },
    reason: 'Retry',
    refundOnly: true,
    websiteApiUrl: 'https://www.wrapstore.in',
    accessToken: 'jwt',
    fetchFn: async () => assert.fail('no gateway call'),
  })
  assert.equal(res.code, 'DUPLICATE_REFUND')
})
