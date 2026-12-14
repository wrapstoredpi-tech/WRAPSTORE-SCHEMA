import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getCameraLayout, customCaseFileName } from './customCase.js'

test('camera layout by model', () => {
  assert.equal(getCameraLayout('iPhone 17 Pro Max'), 'iphone-17-pro')
  assert.equal(getCameraLayout('iPhone 16 Pro'), 'iphone-pro')
  assert.equal(getCameraLayout('iPhone 17'), 'iphone-pill')
  assert.equal(getCameraLayout('iPhone 15'), 'iphone-dual')
  assert.equal(getCameraLayout('Samsung Galaxy S25 Ultra'), 'samsung-ultra')
  assert.equal(getCameraLayout('Samsung Galaxy S24'), 'samsung')
  assert.equal(getCameraLayout(null), 'iphone-dual')
})

test('download file name', () => {
  assert.equal(customCaseFileName('WS-ONL-000074', 'iPhone 17 Pro', 'uploads/2026-12/a.jpg'), 'WS-ONL-000074_iPhone-17-Pro.jpg')
  assert.equal(customCaseFileName('', '', 'x.PNG'), 'custom-case.png')
  assert.equal(customCaseFileName('WS-1', 'S25', 'x.jpeg'), 'WS-1_S25.jpg')
})
