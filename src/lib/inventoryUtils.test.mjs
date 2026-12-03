import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import fs from 'node:fs'
import os from 'node:os'
import esbuild from 'esbuild'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const inventoryUtilsPath = path.join(__dirname, 'inventoryUtils.js')
const comboSyncPath = path.join(__dirname, 'comboSync.js')

async function loadModules() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapstore-inv-test-'))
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

  const invOut = path.join(tempDir, 'inventoryUtils.mjs')
  const comboOut = path.join(tempDir, 'comboSync.mjs')

  await esbuild.build({
    entryPoints: [inventoryUtilsPath],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: invOut,
    plugins: [stubSupabasePlugin],
  })

  await esbuild.build({
    entryPoints: [comboSyncPath],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: comboOut,
    plugins: [stubSupabasePlugin],
  })

  const inventoryUtils = await import(pathToFileURL(invOut).href)
  const comboSync = await import(pathToFileURL(comboOut).href)

  return {
    ...inventoryUtils,
    ...comboSync,
    cleanup: () => fs.rmSync(tempDir, { recursive: true, force: true }),
  }
}

const UUID_1 = '11111111-1111-4111-8111-111111111111'
const UUID_2 = '22222222-2222-4222-8222-222222222222'
const UUID_3 = '33333333-3333-4333-8333-333333333333'
const COMBO_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const VARIANT_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

test('1. validateStockAdjustment & adjustProductStock: addition and deduction', async () => {
  const mod = await loadModules()
  try {
    const addRes = mod.validateStockAdjustment({
      movementType: 'ADD_STOCK',
      quantity: 5,
      currentStock: 10,
    })
    assert.equal(addRes.valid, true)
    assert.equal(addRes.previousStock, 10)
    assert.equal(addRes.newStock, 15)
    assert.equal(addRes.deltaQty, 5)

    const remRes = mod.validateStockAdjustment({
      movementType: 'REMOVE_STOCK',
      quantity: 4,
      currentStock: 10,
    })
    assert.equal(remRes.valid, true)
    assert.equal(remRes.newStock, 6)

    // RPC path
    const rpcCalls = []
    const mockRpcClient = {
      rpc: async (fn, params) => {
        rpcCalls.push({ fn, params })
        return { data: { success: true, previous_stock: 10, new_stock: 15 }, error: null }
      },
    }
    const res = await mod.adjustProductStock({
      supabaseClient: mockRpcClient,
      productId: UUID_1,
      movementType: 'ADD_STOCK',
      quantity: 5,
      currentStock: 10,
      reason: 'Restock',
      performedBy: UUID_2,
    })
    assert.equal(res.success, true)
    assert.equal(res.previousStock, 10)
    assert.equal(res.newStock, 15)
    assert.equal(rpcCalls[0].fn, 'adjust_product_stock')
    assert.equal(rpcCalls[0].params.p_quantity, 5)
  } finally {
    mod.cleanup()
  }
})

test('2. validateStockAdjustment & adjustProductStock: reject invalid and negative adjustments', async () => {
  const mod = await loadModules()
  try {
    assert.equal(
      mod.validateStockAdjustment({ movementType: 'REMOVE_STOCK', quantity: 11, currentStock: 10 }).valid,
      false
    )
    assert.equal(
      mod.validateStockAdjustment({ movementType: 'DAMAGED', quantity: 0, currentStock: 10 }).valid,
      false
    )
    assert.equal(
      mod.validateStockAdjustment({ movementType: 'MANUAL_ADJUSTMENT', quantity: -3, currentStock: 10 }).valid,
      false
    )
    assert.equal(
      mod.validateStockAdjustment({ movementType: 'MANUAL_ADJUSTMENT', quantity: 0, currentStock: 10 }).newStock,
      0
    )
    assert.equal(
      mod.validateStockAdjustment({ movementType: 'UNKNOWN_TYPE', quantity: 1, currentStock: 10 }).valid,
      false
    )

    const res = await mod.adjustProductStock({
      supabaseClient: {},
      productId: UUID_1,
      movementType: 'REMOVE_STOCK',
      quantity: 20,
      currentStock: 5,
    })
    assert.equal(res.success, false)
    assert.match(res.error, /Cannot remove more than current stock/i)
  } finally {
    mod.cleanup()
  }
})

test('3. calculateComboAvailability: MIN(FLOOR(stock / qty_per_combo)) without reserved_stock', async () => {
  const mod = await loadModules()
  try {
    const productLookup = new Map([
      [UUID_1, { id: UUID_1, name: 'Wrap A', current_stock: 10, reserved_stock: 9, is_active: true, approval_status: 'APPROVED' }],
      [UUID_2, { id: UUID_2, name: 'Wrap B', current_stock: 7, reserved_stock: 5, is_active: true, approval_status: 'APPROVED' }],
    ])

    const avail = mod.calculateComboAvailability(
      [
        { product_id: UUID_1, qty_per_combo: 2 }, // floor(10/2) = 5
        { product_id: UUID_2, qty_per_combo: 3 }, // floor(7/3) = 2 -> limiting
      ],
      productLookup
    )

    assert.equal(avail.availableCombos, 2)
    assert.equal(avail.limitingProductId, UUID_2)
    assert.equal(avail.limitingProductName, 'Wrap B')
    assert.equal(avail.limitingQtyPerCombo, 3)

    // Inactive component forces 0
    productLookup.set(UUID_2, { id: UUID_2, name: 'Wrap B', current_stock: 7, is_active: false, approval_status: 'APPROVED' })
    const inactiveAvail = mod.calculateComboAvailability(
      [
        { product_id: UUID_1, qty_per_combo: 1 },
        { product_id: UUID_2, qty_per_combo: 1 },
      ],
      productLookup
    )
    assert.equal(inactiveAvail.availableCombos, 0)
    assert.equal(inactiveAvail.limitingProductId, UUID_2)
  } finally {
    mod.cleanup()
  }
})

test('4 & 5. comboSync: multi-component & qty_per_combo > 1 availability sync', async () => {
  const mod = await loadModules()
  try {
    const updatedComboItems = []
    const updatedCombos = []

    const mockClient = {
      from: (table) => {
        if (table === 'combos') {
          return {
            select: () => ({
              eq: async () => ({
                data: [
                  {
                    id: COMBO_1,
                    is_active: true,
                    items: [
                      { product_id: UUID_1, qty_per_combo: 3, allotted_qty: 99 },
                      { product_id: UUID_2, qty_per_combo: 2, allotted_qty: 99 },
                    ],
                  },
                ],
                error: null,
              }),
            }),
            update: (payload) => ({
              eq: async (_col, id) => {
                updatedCombos.push({ id, payload })
                return { error: null }
              },
            }),
          }
        }
        if (table === 'products') {
          return {
            select: () => ({
              in: async () => ({
                data: [
                  { id: UUID_1, current_stock: 10, is_active: true, approval_status: 'APPROVED' }, // floor(10/3) = 3
                  { id: UUID_2, current_stock: 5, is_active: true, approval_status: 'APPROVED' },  // floor(5/2) = 2
                ],
                error: null,
              }),
            }),
          }
        }
        if (table === 'combo_items') {
          return {
            update: (payload) => ({
              eq: async (_col, id) => {
                updatedComboItems.push({ id, payload })
                return { error: null }
              },
            }),
          }
        }
        return {}
      },
    }

    await mod.updateCombosAfterProductStockChange([UUID_1], mockClient)
    assert.equal(updatedComboItems.length, 1)
    assert.equal(updatedComboItems[0].payload.allotted_qty, 2)
    assert.equal(updatedCombos.length, 1)
    assert.equal(updatedCombos[0].payload.items[0].allotted_qty, 2)
    assert.equal(updatedCombos[0].payload.items[1].allotted_qty, 2)
  } finally {
    mod.cleanup()
  }
})

test('6 & 7. duplicate component product IDs & insufficient component stock', async () => {
  const mod = await loadModules()
  try {
    const aggregated = mod.aggregateComboComponents([
      { product_id: UUID_1, qty_per_combo: 2, product_name: 'Wrap A' },
      { product_id: UUID_1, qty_per_combo: 3, product_name: 'Wrap A' },
      { product_id: UUID_2, qty_per_combo: 1, product_name: 'Wrap B' },
    ])
    assert.equal(aggregated.length, 2)
    assert.equal(aggregated.find((x) => x.product_id === UUID_1).qty_per_combo, 5)

    // Product 1 has 8 units, total required per combo is 2 + 3 = 5 -> floor(8/5) = 1
    const lookup = new Map([
      [UUID_1, { id: UUID_1, name: 'Wrap A', current_stock: 8, is_active: true, approval_status: 'APPROVED' }],
      [UUID_2, { id: UUID_2, name: 'Wrap B', current_stock: 20, is_active: true, approval_status: 'APPROVED' }],
    ])
    const avail = mod.calculateComboAvailability(
      [
        { product_id: UUID_1, qty_per_combo: 2 },
        { product_id: UUID_1, qty_per_combo: 3 },
        { product_id: UUID_2, qty_per_combo: 1 },
      ],
      lookup
    )
    assert.equal(avail.availableCombos, 1)
    assert.equal(avail.limitingProductId, UUID_1)
    assert.equal(avail.limitingQtyPerCombo, 5)

    // Insufficient stock (4 < 5) -> 0 available combos
    lookup.set(UUID_1, { id: UUID_1, name: 'Wrap A', current_stock: 4, is_active: true, approval_status: 'APPROVED' })
    const insufficient = mod.calculateComboAvailability(
      [
        { product_id: UUID_1, qty_per_combo: 2 },
        { product_id: UUID_1, qty_per_combo: 3 },
      ],
      lookup
    )
    assert.equal(insufficient.availableCombos, 0)
  } finally {
    mod.cleanup()
  }
})

test('8 & 9. concurrent conflict handling & atomic movement logging with rollback', async () => {
  const mod = await loadModules()
  try {
    // 8a. adjustProductStock CAS conflict when RPC is missing
    const conflictClient = {
      rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }),
      from: (table) => {
        if (table === 'products') {
          return {
            update: () => ({
              eq: () => ({
                eq: () => ({
                  select: () => ({
                    maybeSingle: async () => ({ data: null, error: null }),
                  }),
                }),
              }),
            }),
          }
        }
        return {}
      },
    }

    const conflictRes = await mod.adjustProductStock({
      supabaseClient: conflictClient,
      productId: UUID_1,
      movementType: 'REMOVE_STOCK',
      quantity: 2,
      currentStock: 10,
    })
    assert.equal(conflictRes.success, false)
    assert.match(conflictRes.error, /concurrently/i)

    // 9a. Movement record created on fallback success
    const insertedMovements = []
    const successClient = {
      rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }),
      from: (table) => {
        if (table === 'products') {
          return {
            update: () => ({
              eq: () => ({
                eq: () => ({
                  select: () => ({
                    maybeSingle: async () => ({ data: { id: UUID_1, current_stock: 7 }, error: null }),
                  }),
                }),
              }),
            }),
          }
        }
        if (table === 'inventory_movements') {
          return {
            insert: async (payload) => {
              insertedMovements.push(payload)
              return { error: null }
            },
          }
        }
        return {}
      },
    }

    const okRes = await mod.adjustProductStock({
      supabaseClient: successClient,
      productId: UUID_1,
      movementType: 'DAMAGED',
      quantity: 3,
      currentStock: 10,
      reason: 'Scratched',
      performedBy: UUID_3,
    })
    assert.equal(okRes.success, true)
    assert.equal(insertedMovements.length, 1)
    assert.equal(insertedMovements[0].movement_type, 'DAMAGED')
    assert.equal(insertedMovements[0].previous_stock, 10)
    assert.equal(insertedMovements[0].new_stock, 7)
    assert.equal(insertedMovements[0].quantity, 3)

    // 9b. Compensating rollback if movement insert fails
    const productUpdates = []
    const rollbackClient = {
      rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }),
      from: (table) => {
        if (table === 'products') {
          return {
            update: (payload) => {
              productUpdates.push(payload)
              return {
                eq: () => ({
                  eq: () => ({
                    select: () => ({
                      maybeSingle: async () => ({ data: { id: UUID_1, current_stock: 15 }, error: null }),
                    }),
                  }),
                  then: undefined,
                }),
              }
            },
          }
        }
        if (table === 'inventory_movements') {
          return {
            insert: async () => ({ error: { message: 'RLS denied' } }),
          }
        }
        return {}
      },
    }

    const rollbackRes = await mod.adjustProductStock({
      supabaseClient: rollbackClient,
      productId: UUID_1,
      movementType: 'ADD_STOCK',
      quantity: 5,
      currentStock: 10,
    })
    assert.equal(rollbackRes.success, false)
    assert.equal(productUpdates.length, 2)
    assert.equal(productUpdates[0].current_stock, 15)
    assert.equal(productUpdates[1].current_stock, 10)
  } finally {
    mod.cleanup()
  }
})

test('10. deductAccessoryStock: RPC, CAS retry, insufficient stock & invalid quantity', async () => {
  const mod = await loadModules()
  try {
    // Invalid quantity
    const badQty = await mod.deductAccessoryStock({
      supabaseClient: {},
      variantId: VARIANT_1,
      quantity: 0,
    })
    assert.equal(badQty.success, false)

    // RPC success
    const rpcClient = {
      rpc: async (fn, params) => {
        assert.equal(fn, 'deduct_accessory_stock')
        assert.equal(params.p_variant_id, VARIANT_1)
        assert.equal(params.p_quantity, 2)
        return { data: { success: true, previous_stock: 8, new_stock: 6 }, error: null }
      },
    }
    const rpcRes = await mod.deductAccessoryStock({
      supabaseClient: rpcClient,
      variantId: VARIANT_1,
      quantity: 2,
      referenceId: 'INV-1',
    })
    assert.equal(rpcRes.success, true)
    assert.equal(rpcRes.newStock, 6)

    // CAS retry on concurrent conflict, succeeds on attempt 2
    let readCount = 0
    const retryClient = {
      rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }),
      from: (table) => {
        assert.equal(table, 'accessory_variants')
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => {
                readCount += 1
                return { data: { id: VARIANT_1, quantity: readCount === 1 ? 10 : 7 }, error: null }
              },
            }),
          }),
          update: (payload) => ({
            eq: () => ({
              eq: () => ({
                select: () => ({
                  maybeSingle: async () => {
                    if (readCount === 1) return { data: null, error: null } // simulated conflict
                    return { data: { id: VARIANT_1, quantity: payload.quantity }, error: null }
                  },
                }),
              }),
            }),
          }),
        }
      },
    }
    const retryRes = await mod.deductAccessoryStock({
      supabaseClient: retryClient,
      variantId: VARIANT_1,
      quantity: 3,
    })
    assert.equal(retryRes.success, true)
    assert.equal(retryRes.previousStock, 7)
    assert.equal(retryRes.newStock, 4)

    // Insufficient accessory stock
    const lowClient = {
      rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }),
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { id: VARIANT_1, quantity: 1 }, error: null }),
          }),
        }),
      }),
    }
    const lowRes = await mod.deductAccessoryStock({
      supabaseClient: lowClient,
      variantId: VARIANT_1,
      quantity: 3,
    })
    assert.equal(lowRes.success, false)
    assert.match(lowRes.error, /Insufficient accessory stock/i)
  } finally {
    mod.cleanup()
  }
})
