import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import fs from 'node:fs'
import os from 'node:os'
import esbuild from 'esbuild'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const billingUtilsPath = path.join(__dirname, 'billingUtils.js')

async function loadBillingUtils() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapstore-bill-test-'))
  const stubSupabasePlugin = {
    name: 'stub-supabase',
    setup(build) {
      build.onResolve({ filter: /supabase\.js$/ }, () => ({
        path: 'supabase-stub',
        namespace: 'stub',
      }))
      build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
        contents: 'export const supabase = {}',
        loader: 'js',
      }))
    },
  }

  const outFile = path.join(tempDir, 'billingUtils.mjs')
  await esbuild.build({
    entryPoints: [billingUtilsPath],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: outFile,
    plugins: [stubSupabasePlugin],
  })

  const mod = await import(pathToFileURL(outFile).href)
  return {
    ...mod,
    cleanup: () => fs.rmSync(tempDir, { recursive: true, force: true }),
  }
}

const PROD_1 = '11111111-1111-4111-8111-111111111111'
const PROD_2 = '22222222-2222-4222-8222-222222222222'
const COMBO_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ACC_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const CUST_1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const USER_1 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

test('1 & 2. Single and multiple product invoice totals and snapshot', async () => {
  const mod = await loadBillingUtils()
  try {
    const cart = [
      { id: PROD_1, product_id: 'WS-1', name: 'Carbon Wrap', selling_price: 299, qty: 2, discount_percentage: 0, gst_percentage: 18 },
      { id: PROD_2, product_id: 'WS-2', name: 'Matte Skin', selling_price: 199, qty: 1, discount_percentage: 0, gst_percentage: 18 },
    ]
    const totals = mod.computeBillTotals(cart, 0, 0)
    assert.equal(totals.subtotal, 797)
    assert.equal(totals.discountAmount, 0)
    assert.equal(totals.taxableAmount, 797)
    // Selling prices are final: product gst_percentage is ignored, no GST is added.
    assert.equal(totals.gstAmount, 0)
    assert.equal(totals.grandTotal, 797)

    const items = mod.buildInvoiceItemsPayload(cart, 'inv-1')
    assert.equal(items.length, 2)
    assert.equal(items[0].product_id, PROD_1)
    assert.equal(items[0].quantity, 2)
    assert.equal(items[0].gst_pct, 0)
    assert.equal(items[0].line_total, 598)
    assert.equal(items[1].line_total, 199)
    assert.equal(items[1].product_name, 'Matte Skin')
  } finally {
    mod.cleanup()
  }
})

test('3 & 4. Combo invoice with multiple components, qty_per_combo > 1, and duplicate IDs', async () => {
  const mod = await loadBillingUtils()
  try {
    const mockClient = {
      from: () => ({
        select: () => ({
          eq: (_col, id) => ({
            single: async () => ({
              data: id === PROD_1
                ? { current_stock: 5, name: 'Wrap A' } // duplicate 2+2 = 4 per combo, qty 2 => needs 8 > 5!
                : { current_stock: 10, name: 'Wrap B' },
              error: null,
            }),
          }),
        }),
      }),
    }

    const cart = [
      {
        id: COMBO_1,
        isCombo: true,
        name: 'Duo Combo',
        selling_price: 499,
        qty: 2,
        combo_items: [
          { product_id: PROD_1, qty_per_combo: 2, product_name: 'Wrap A' },
          { product_id: PROD_1, qty_per_combo: 2, product_name: 'Wrap A' },
          { product_id: PROD_2, qty_per_combo: 1, product_name: 'Wrap B' },
        ],
      },
    ]

    const errors = await mod.validateCartStock(mockClient, cart)
    assert.equal(errors.length, 1)
    assert.equal(errors[0].requested, 8)
    assert.equal(errors[0].available, 5)
  } finally {
    mod.cleanup()
  }
})

test('5, 6 & 8. Accessory, mixed cart validation, and insufficient stock', async () => {
  const mod = await loadBillingUtils()
  try {
    const mockClient = {
      from: (table) => ({
        select: () => ({
          eq: (_col, id) => ({
            single: async () => {
              if (table === 'accessory_variants') {
                return { data: { quantity: 1 }, error: null } // only 1 in stock
              }
              return { data: { current_stock: id === PROD_1 ? 10 : 5, name: 'Prod' }, error: null }
            },
          }),
        }),
      }),
    }

    const mixedCart = [
      { id: PROD_1, name: 'Skin A', selling_price: 200, qty: 2, discount_percentage: 0, gst_percentage: 0 },
      { id: COMBO_1, isCombo: true, name: 'Combo X', selling_price: 500, qty: 1, combo_items: [{ product_id: PROD_2, qty_per_combo: 2 }] },
      { id: ACC_1, isAccessory: true, name: 'MagSafe Ring', selling_price: 150, qty: 3 },
    ]

    const errors = await mod.validateCartStock(mockClient, mixedCart)
    assert.equal(errors.length, 1)
    assert.equal(errors[0].name, 'MagSafe Ring')
    assert.equal(errors[0].requested, 3)
    assert.equal(errors[0].available, 1)
  } finally {
    mod.cleanup()
  }
})

test('7. Discount (percentage + manual) and final amount calculation', async () => {
  const mod = await loadBillingUtils()
  try {
    const cart = [
      { id: PROD_1, name: 'Wrap', selling_price: 1000, qty: 1, discount_percentage: 10, gst_percentage: 18 },
    ]
    // bill discountPct = 5% of 1000 = 50, manual = 25 => totalDiscount = 75
    // no GST is added, so grandTotal = 1000 - 75 = 925
    const totals = mod.computeBillTotals(cart, 5, 25)
    assert.equal(totals.subtotal, 1000)
    assert.equal(totals.discountAmount, 75)
    assert.equal(totals.gstAmount, 0)
    assert.equal(totals.grandTotal, 925)
  } finally {
    mod.cleanup()
  }
})

test('9, 10, 11 & 12. Atomic RPC finalization, idempotency, stock failure, and persistence failure', async () => {
  const mod = await loadBillingUtils()
  try {
    const cart = [
      { id: PROD_1, product_id: 'WS-1', name: 'Wrap A', selling_price: 300, qty: 2, discount_percentage: 0, gst_percentage: 18 },
      { id: ACC_1, isAccessory: true, name: 'Cable', selling_price: 100, qty: 1, discount_percentage: 0, gst_percentage: 18 },
    ]
    const totals = mod.computeBillTotals(cart, 0, 0)

    // 9 & 12: Successful atomic call + idempotency
    let capturedParams = null
    const okClient = {
      rpc: async (fn, params) => {
        assert.equal(fn, 'finalize_pos_invoice')
        capturedParams = params
        return {
          data: {
            success: true,
            idempotent: true,
            invoice: { id: 'inv-123', invoice_number: params.p_invoice_number, grand_total: totals.grandTotal },
            affected_product_ids: [PROD_1],
          },
          error: null,
        }
      },
    }

    const okRes = await mod.finalizePosInvoiceAtomic({
      supabaseClient: okClient,
      invoiceNumber: 'WS-INV-100001',
      customerId: CUST_1,
      customerName: 'Walk-in',
      customerPhone: '9999999999',
      totals,
      paymentMethod: 'UPI',
      performedBy: USER_1,
      cart,
    })
    assert.equal(okRes.handled, true)
    assert.equal(okRes.success, true)
    assert.equal(okRes.invoice.id, 'inv-123')
    assert.equal(capturedParams.p_stock_items.length, 2)
    assert.equal(capturedParams.p_invoice_items.length, 2)

    // 10: Failed stock deduction (atomic rollback)
    const stockFailClient = {
      rpc: async () => ({
        data: {
          success: false,
          error: 'Insufficient stock for one or more items.',
          stock_errors: [{ name: 'Wrap A', requested: 2, available: 1 }],
        },
        error: null,
      }),
    }
    const stockFailRes = await mod.finalizePosInvoiceAtomic({
      supabaseClient: stockFailClient,
      invoiceNumber: 'WS-INV-100002',
      customerId: CUST_1,
      customerName: 'Walk-in',
      customerPhone: '9999999999',
      totals,
      paymentMethod: 'Cash',
      cart,
    })
    assert.equal(stockFailRes.handled, true)
    assert.equal(stockFailRes.success, false)
    assert.equal(stockFailRes.stockErrors.length, 1)

    // 11: Failed invoice persistence (DB error) & missing RPC fallback
    const dbErrClient = {
      rpc: async () => ({ data: null, error: { message: 'Unique constraint violation' } }),
    }
    const dbErrRes = await mod.finalizePosInvoiceAtomic({
      supabaseClient: dbErrClient,
      invoiceNumber: 'WS-INV-100003',
      customerId: CUST_1,
      customerName: 'Walk-in',
      customerPhone: '9999999999',
      totals,
      paymentMethod: 'Card',
      cart,
    })
    assert.equal(dbErrRes.handled, true)
    assert.equal(dbErrRes.success, false)
    assert.match(dbErrRes.error, /Unique constraint/i)

    const missingRpcClient = {
      rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }),
    }
    const missingRes = await mod.finalizePosInvoiceAtomic({
      supabaseClient: missingRpcClient,
      invoiceNumber: 'WS-INV-100004',
      customerId: CUST_1,
      customerName: 'Walk-in',
      customerPhone: '9999999999',
      totals,
      paymentMethod: 'Cash',
      cart,
    })
    assert.equal(missingRes.handled, true)
    assert.equal(missingRes.success, false)
    assert.equal(missingRes.migrationRequired, true)
    assert.match(missingRes.error, /migration/i)
  } finally {
    mod.cleanup()
  }
})

test('13. validateCartStock aggregates duplicate product demand across standalone and combo lines using current_stock', async () => {
  const mod = await loadBillingUtils()
  try {
    const mockClient = {
      from: () => ({
        select: () => ({
          eq: () => ({
            single: async () => ({
              data: { current_stock: 4, reserved_stock: 4, name: 'Wrap A' },
              error: null,
            }),
          }),
        }),
      }),
    }
    const cart = [
      { id: PROD_1, name: 'Wrap A', selling_price: 299, qty: 2 },
      {
        id: COMBO_1,
        isCombo: true,
        name: 'Duo Combo',
        selling_price: 499,
        qty: 1,
        combo_items: [{ product_id: PROD_1, qty_per_combo: 3, product_name: 'Wrap A' }],
      },
    ]
    // Combined demand = 2 + 3 = 5 > current_stock=4 (must fail with requested=5, available=4)
    const errors = await mod.validateCartStock(mockClient, cart)
    assert.equal(errors.length, 1)
    assert.equal(errors[0].requested, 5)
    assert.equal(errors[0].available, 4)
  } finally {
    mod.cleanup()
  }
})
