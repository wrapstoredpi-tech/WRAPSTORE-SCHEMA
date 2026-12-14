/**
 * Custom printed case ("Build your own case" on the storefront).
 * The customer's framed photo lives in the private custom-case-uploads bucket;
 * online_order_items.custom_image_path points at it. Staff can read it.
 */
export const CUSTOM_CASE_BUCKET = 'custom-case-uploads'

/**
 * Which camera cut-out to draw for a phone model (kept in step with the storefront).
 *  iphone-17-pro  full-width camera plateau
 *  iphone-pro     square bump, 3 lenses
 *  iphone-pill    square bump, 2 lenses in a vertical pill (16, 17)
 *  iphone-dual    square bump, 2 lenses on a diagonal
 *  samsung-ultra  3 big lenses in a column + periscope
 *  samsung        3 lenses in a column + flash
 */
export function getCameraLayout(model = '') {
  const m = String(model || '').toLowerCase()
  if (m.includes('samsung') || m.includes('galaxy')) return m.includes('ultra') ? 'samsung-ultra' : 'samsung'
  if (/iphone 17 pro/.test(m)) return 'iphone-17-pro'
  if (m.includes('pro')) return 'iphone-pro'
  if (/iphone 1[67]\b/.test(m)) return 'iphone-pill'
  return 'iphone-dual'
}

/** File name for the downloaded print file, e.g. WS-ONL-000074_iPhone-17-Pro.jpg */
export function customCaseFileName(orderNumber, model, path = '') {
  const ext = (String(path).match(/\.(jpe?g|png)$/i)?.[1] || 'jpg').toLowerCase()
  const clean = (s) => String(s || '').trim().replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  const parts = [clean(orderNumber), clean(model)].filter(Boolean)
  return `${parts.length ? parts.join('_') : 'custom-case'}.${ext === 'jpeg' ? 'jpg' : ext}`
}
