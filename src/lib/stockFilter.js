/**
 * Inventory page stock filters.
 * "Low" and "In stock" compare each product's stock with its own minimum, which the
 * database query cannot do, so those two are filtered here over the whole list.
 */
export function stockLevel(product) {
  const stock = Math.max(0, Number(product?.current_stock) || 0)
  const min = Number(product?.min_stock_level ?? 5)
  if (stock <= 0) return 'out'
  if (stock <= min) return 'low'
  return 'in'
}

/** True when this filter is checked here rather than in the database query. */
export const needsClientStockFilter = (filter) => filter === 'low' || filter === 'in'

/** Filters the full list, then returns one page of it and the filtered total. */
export function pageByStockLevel(products = [], filter, page, pageSize) {
  const matching = products.filter(p => stockLevel(p) === filter)
  const start = (page - 1) * pageSize
  return { rows: matching.slice(start, start + pageSize), total: matching.length }
}
