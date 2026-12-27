import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
  Globe, Package, Clock, CheckCircle2, XCircle, Truck, RefreshCw, Phone,
  ArrowRight, RotateCcw, Box, Check, X, Search, Download, Eye, MoreHorizontal,
  Copy, Printer, ChevronLeft, ChevronRight
} from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { updateCombosAfterProductStockChange } from '../lib/comboSync'
import { printInvoicePDF } from '../lib/invoicePdf'
import ProductImageHover from '../components/common/ProductImageHover'
import CustomCasePhoto, { signCustomCasePaths } from '../components/common/CustomCasePhoto'
import { cancelAndRefundOnlineOrderFromPos } from '../lib/onlineOrderApi'

const INR = (v) => '₹' + Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const INR_SHORT = (v) => '₹' + Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })

const isValidUuid = (val) => typeof val === 'string' && /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(val)

const getLocalDateString = (d = new Date()) => {
  const year = d.getFullYear()
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const formatDateTime = (dateStr) => {
  if (!dateStr) return '-'
  const d = new Date(dateStr)
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })
}

const formatTimelineDate = (dateStr) => {
  if (!dateStr) return '-'
  const d = new Date(dateStr)
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })
}

const STATUS_TABS = [
  { key: 'ALL', label: 'All Orders' },
  { key: 'NEW', label: 'New' },
  { key: 'PROCESSING', label: 'Processing' },
  { key: 'READY_TO_SHIP', label: 'Ready to Ship' },
  { key: 'SHIPPED', label: 'Shipped' },
  { key: 'DELIVERED', label: 'Delivered' },
  { key: 'CANCELLED', label: 'Cancelled' },
  { key: 'REFUNDED', label: 'Refunded' },
]

const STATUS_CONFIG = {
  PENDING:          { label: 'Pending',           color: '#d97706', bg: '#fef3c7', border: '#fcd34d', icon: Clock },
  CONFIRMED:        { label: 'Confirmed',          color: '#2563eb', bg: '#eff6ff', border: '#bfdbfe', icon: CheckCircle2 },
  PROCESSING:       { label: 'Processing',         color: '#7c3aed', bg: '#f5f3ff', border: '#ddd6fe', icon: Package },
  PACKED:           { label: 'Packed',             color: '#0284c7', bg: '#f0f9ff', border: '#bae6fd', icon: Box },
  READY_FOR_PICKUP: { label: 'Ready to Ship',      color: '#0284c7', bg: '#f0f9ff', border: '#bae6fd', icon: Box },
  SHIPPED:          { label: 'Shipped',            color: '#0284c7', bg: '#e0f2fe', border: '#7dd3fc', icon: Truck },
  DELIVERED:        { label: 'Delivered',          color: '#16a34a', bg: '#dcfce7', border: '#86efac', icon: CheckCircle2 },
  CANCELLED:        { label: 'Cancelled',          color: '#dc2626', bg: '#fef2f2', border: '#fecaca', icon: XCircle },
  RETURNED:         { label: 'Returned',           color: '#9d174d', bg: '#fdf2f8', border: '#fbcfe8', icon: RotateCcw },
}

// Label of the main button in the details panel
const NEXT_STEP_LABELS = {
  CONFIRMED: 'Confirm order',
  PROCESSING: 'Start processing',
  PACKED: 'Mark as packed',
  SHIPPED: 'Mark as shipped',
  DELIVERED: 'Mark as delivered',
  RETURNED: 'Mark as returned',
}

// Width from which list and details fit next to each other (same value in .oo-split, index.css)
const SIDE_BY_SIDE_WIDTH = 1100

const STATUS_TRANSITIONS = {
  PENDING:          ['CONFIRMED', 'CANCELLED'],
  CONFIRMED:        ['PROCESSING', 'CANCELLED'],
  PROCESSING:       ['PACKED', 'CANCELLED'],
  PACKED:           ['SHIPPED', 'CANCELLED'],
  READY_FOR_PICKUP: ['SHIPPED', 'CANCELLED'],
  SHIPPED:          ['DELIVERED'],
  DELIVERED:        ['RETURNED'],
  CANCELLED:        [],
  RETURNED:         [],
}

// Table Fulfillment Status Badge
const TableStatusBadge = ({ status }) => {
  const s = (status || '').toUpperCase()
  if (s === 'DELIVERED') {
    return (
      <span style={{
        display: 'inline-flex', alignItems: 'center', gap: 5,
        padding: '3px 10px', borderRadius: 20,
        background: '#dcfce7', color: '#15803d',
        fontSize: 11, fontWeight: 700,
      }}>
        <Check size={12} strokeWidth={2.5} /> Delivered
      </span>
    )
  }
  if (s === 'SHIPPED') {
    return (
      <span style={{
        display: 'inline-flex', alignItems: 'center', gap: 5,
        padding: '3px 10px', borderRadius: 20,
        background: '#e0f2fe', color: '#0369a1',
        fontSize: 11, fontWeight: 700,
      }}>
        <Truck size={12} strokeWidth={2} /> Shipped
      </span>
    )
  }
  if (s === 'PACKED' || s === 'READY_FOR_PICKUP') {
    return (
      <span style={{
        display: 'inline-flex', alignItems: 'center', gap: 5,
        padding: '3px 10px', borderRadius: 20,
        background: '#f3e8ff', color: '#7e22ce',
        fontSize: 11, fontWeight: 700,
      }}>
        <Box size={12} strokeWidth={2} /> Ready to Ship
      </span>
    )
  }
  if (s === 'PROCESSING') {
    return (
      <span style={{
        display: 'inline-flex', alignItems: 'center', gap: 5,
        padding: '3px 10px', borderRadius: 20,
        background: '#fff7ed', color: '#c2410c',
        fontSize: 11, fontWeight: 700,
      }}>
        <Package size={12} strokeWidth={2} /> Processing
      </span>
    )
  }
  if (s === 'CONFIRMED' || s === 'PENDING') {
    return (
      <span style={{
        display: 'inline-flex', alignItems: 'center', gap: 5,
        padding: '3px 10px', borderRadius: 20,
        background: '#eff6ff', color: '#1d4ed8',
        fontSize: 11, fontWeight: 700,
      }}>
        <Clock size={12} strokeWidth={2} /> New
      </span>
    )
  }
  if (s === 'CANCELLED') {
    return (
      <span style={{
        display: 'inline-flex', alignItems: 'center', gap: 5,
        padding: '3px 10px', borderRadius: 20,
        background: '#fef2f2', color: '#b91c1c',
        fontSize: 11, fontWeight: 700,
      }}>
        <X size={12} strokeWidth={2.5} /> Cancelled
      </span>
    )
  }
  if (s === 'RETURNED') {
    return (
      <span style={{
        display: 'inline-flex', alignItems: 'center', gap: 5,
        padding: '3px 10px', borderRadius: 20,
        background: '#fdf2f8', color: '#9d174d',
        fontSize: 11, fontWeight: 700,
      }}>
        <RotateCcw size={12} strokeWidth={2} /> Refunded
      </span>
    )
  }
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 5,
      padding: '3px 10px', borderRadius: 20,
      background: '#f3f4f6', color: '#4b5563',
      fontSize: 11, fontWeight: 700,
    }}>
      {status || 'Unknown'}
    </span>
  )
}

// Payment status shown under the amount
const PaymentText = ({ method, status }) => {
  const s = (status || '').toUpperCase()
  const [label, color] = s === 'PAID' ? ['Paid', '#15803d']
    : s === 'REFUNDED' ? ['Refunded', '#9d174d']
    : s === 'FAILED' ? ['Failed', '#b91c1c']
    : (method || '').toUpperCase() === 'COD' ? ['COD', '#c2410c']
    : ['Pending', '#b45309']
  return <span className="oo-pay" style={{ color }}><i /> {label}</span>
}

// ====================================================
// MAIN ONLINE ORDERS PAGE
// ====================================================
const OnlineOrders = () => {
  const { user } = useAuth()
  const [orders, setOrders] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [statusFilter, setStatusFilter] = useState('ALL')

  // Date Range state
  const [dateRange, setDateRange] = useState('all') // 'all', 'today', 'yesterday', 'week', 'month', 'custom'
  const [customStart, setCustomStart] = useState(getLocalDateString())
  const [customEnd, setCustomEnd] = useState(getLocalDateString())

  // Search & Secondary Filters
  const [searchQuery, setSearchQuery] = useState('')
  const [paymentFilter, setPaymentFilter] = useState('ALL')

  // Table selection & Drawer state
  const [selectedOrderId, setSelectedOrderId] = useState(null)
  const [selectedOrderIds, setSelectedOrderIds] = useState(new Set())
  const [actionMenu, setActionMenu] = useState(null)

  // Pagination
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  // Product Image & Details lookup cache for hover preview & gallery
  const [productImages, setProductImages] = useState({})
  const [productCodeImages, setProductCodeImages] = useState({})
  const [productNameImages, setProductNameImages] = useState({})
  const [productAllImages, setProductAllImages] = useState({})
  const [productCodeAllImages, setProductCodeAllImages] = useState({})
  const [productNameAllImages, setProductNameAllImages] = useState({})
  const [productsMap, setProductsMap] = useState({})
  const [productsByCode, setProductsByCode] = useState({})
  const [productsByName, setProductsByName] = useState({})

  // Modals for Ship and Cancel actions
  const [shipModalOrder, setShipModalOrder] = useState(null)
  const [trackingNumberInput, setTrackingNumberInput] = useState('')
  const [courierNameInput, setCourierNameInput] = useState('Delhivery')
  const [shippingSaving, setShippingSaving] = useState(false)

  const [cancelModalOrder, setCancelModalOrder] = useState(null)
  const [cancelReasonInput, setCancelReasonInput] = useState('Customer requested cancellation')
  const [cancelSaving, setCancelSaving] = useState(false)

  const hasAutoSelectedRef = useRef(false)
  const splitRef = useRef(null)

  // The Live label and Refresh button sit in the top header to save height
  const [headerSlot, setHeaderSlot] = useState(null)
  useEffect(() => setHeaderSlot(document.getElementById('header-page-slot')), [])

  const syncedOrdersRef = useRef(new Set())

  // Preload product details & all gallery images for rich hover & gallery modal
  useEffect(() => {
    // 1. Fetch full product features (pin_type, cable_type, magsafe, mah, strap_mm, etc.)
    supabase
      .from('products')
      .select('*, categories(name), subcategories(name)')
      .then(({ data: prods }) => {
        if (prods) {
          const byId = {}
          const byCode = {}
          const byName = {}
          prods.forEach(p => {
            if (p.id) byId[p.id] = p
            if (p.product_id) byCode[p.product_id] = p
            if (p.name) byName[p.name.trim().toLowerCase()] = p
          })
          setProductsMap(byId)
          setProductsByCode(byCode)
          setProductsByName(byName)
        }
      })
      .catch(pErr => console.warn('Product details lookup note:', pErr))

    // 2. Fetch all product images
    supabase
      .from('product_images')
      .select('product_id, public_url, is_primary')
      .order('is_primary', { ascending: false })
      .then(async ({ data: imgData }) => {
        if (imgData) {
          const primaryMap = {}
          const allMap = {}
          imgData.forEach(img => {
            if (img.product_id && img.public_url) {
              if (!primaryMap[img.product_id]) primaryMap[img.product_id] = img.public_url
              if (!allMap[img.product_id]) allMap[img.product_id] = []
              allMap[img.product_id].push(img.public_url)
            }
          })
          setProductImages(primaryMap)
          setProductAllImages(allMap)

          // Also map by product_id_code (e.g. WS-000273) and product name
          try {
            const { data: prodData } = await supabase.from('products').select('id, product_id, name')
            if (prodData) {
              const codeMap = {}
              const codeAllMap = {}
              const nameMap = {}
              const nameAllMap = {}
              prodData.forEach(p => {
                if (p.product_id) {
                  if (primaryMap[p.id]) codeMap[p.product_id] = primaryMap[p.id]
                  if (allMap[p.id]) codeAllMap[p.product_id] = allMap[p.id]
                }
                if (p.name) {
                  const key = p.name.trim().toLowerCase()
                  if (primaryMap[p.id]) nameMap[key] = primaryMap[p.id]
                  if (allMap[p.id]) nameAllMap[key] = allMap[p.id]
                }
              })
              setProductCodeImages(codeMap)
              setProductCodeAllImages(codeAllMap)
              setProductNameImages(nameMap)
              setProductNameAllImages(nameAllMap)
            }
          } catch (pErr) {
            console.warn('Product code mapping note:', pErr)
          }
        }
      })
      .catch(err => console.warn('Product images lookup note:', err))
  }, [])

  // Calculate Date bounds for dateRange
  const getDateBounds = useCallback(() => {
    const now = new Date()
    let start = new Date()
    let end = new Date()

    if (dateRange === 'today') {
      start.setHours(0, 0, 0, 0)
      end.setHours(23, 59, 59, 999)
    } else if (dateRange === 'yesterday') {
      start.setDate(now.getDate() - 1)
      start.setHours(0, 0, 0, 0)
      end.setDate(now.getDate() - 1)
      end.setHours(23, 59, 59, 999)
    } else if (dateRange === 'week') {
      const day = now.getDay()
      const diff = now.getDate() - day + (day === 0 ? -6 : 1)
      start.setDate(diff)
      start.setHours(0, 0, 0, 0)
      end.setHours(23, 59, 59, 999)
    } else if (dateRange === 'month') {
      start.setDate(1)
      start.setHours(0, 0, 0, 0)
      end.setHours(23, 59, 59, 999)
    } else if (dateRange === 'custom') {
      start = new Date(customStart + 'T00:00:00')
      end = new Date(customEnd + 'T23:59:59.999')
    }

    return { start, end }
  }, [dateRange, customStart, customEnd])

  // Fetch orders from Supabase without loop triggers
  const fetchOrders = useCallback(async (isSilent = false) => {
    if (!isSilent) setLoading(true)
    else setRefreshing(true)

    try {
      let q = supabase
        .from('online_orders')
        .select('*, online_order_items(*)')
        .order('created_at', { ascending: false })
        .limit(250)

      if (dateRange !== 'all') {
        const { start, end } = getDateBounds()
        q = q.gte('created_at', start.toISOString()).lte('created_at', end.toISOString())
      }

      const { data, error } = await q
      if (error) {
        toast.error('Failed to load online orders: ' + error.message)
      } else {
        const list = data || []
        setOrders(list)

        // Select the first order on first load if none selected
        if (!hasAutoSelectedRef.current && list.length > 0) {
          // On narrow screens the details cover the list, so wait for a click there
          if ((splitRef.current?.clientWidth || 0) >= SIDE_BY_SIDE_WIDTH) setSelectedOrderId(list[0].id)
          hasAutoSelectedRef.current = true
        }
      }
    } catch (err) {
      console.warn('Orders fetch error:', err)
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [dateRange, getDateBounds])

  // Initial and Date-Range trigger
  useEffect(() => {
    fetchOrders()
  }, [fetchOrders])

  // Realtime subscription on online_orders AND online_order_items
  useEffect(() => {
    let t1 = null
    let t2 = null
    const channel = supabase
      .channel('online-orders-live-sync-v4')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'online_orders' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          const newOrder = payload.new
          toast.success(
            `🔔 New Website Order! #${newOrder.order_number || ''} — ₹${Number(newOrder.grand_total || 0).toLocaleString('en-IN')}`,
            { duration: 6000 }
          )
        }
        fetchOrders(true)
        // Follow up fetches in case items were written immediately following the order header
        if (t1) clearTimeout(t1)
        if (t2) clearTimeout(t2)
        t1 = setTimeout(() => fetchOrders(true), 1000)
        t2 = setTimeout(() => fetchOrders(true), 2500)
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'online_order_items' }, () => {
        fetchOrders(true)
      })
      .subscribe()

    return () => {
      if (t1) clearTimeout(t1)
      if (t2) clearTimeout(t2)
      supabase.removeChannel(channel)
    }
  }, [fetchOrders])

  // Derived selected order based on selectedOrderId
  const selectedOrder = useMemo(() => {
    return orders.find(o => o.id === selectedOrderId) || null
  }, [orders, selectedOrderId])

  // Fallback direct item fetch if an order has empty online_order_items
  useEffect(() => {
    if (!selectedOrder?.id) return
    if (selectedOrder.online_order_items && selectedOrder.online_order_items.length > 0) return

    let active = true
    supabase
      .from('online_order_items')
      .select('*')
      .eq('order_id', selectedOrder.id)
      .then(({ data }) => {
        if (!active) return
        if (data && data.length > 0) {
          setOrders(prev => prev.map(o => o.id === selectedOrder.id ? { ...o, online_order_items: data } : o))
        }
      })

    return () => { active = false }
  }, [selectedOrder?.id, selectedOrder?.online_order_items?.length])

  // Signed URLs for customers' custom case photos (private bucket, staff can read)
  const [customPhotoUrls, setCustomPhotoUrls] = useState({})
  useEffect(() => {
    const missing = []
    for (const o of orders) {
      for (const it of o.online_order_items || []) {
        if (it.custom_image_path && !customPhotoUrls[it.custom_image_path]) missing.push(it.custom_image_path)
      }
    }
    if (missing.length === 0) return
    let active = true
    signCustomCasePaths(missing).then((map) => {
      if (active && Object.keys(map).length) setCustomPhotoUrls((prev) => ({ ...prev, ...map }))
    })
    return () => { active = false }
  }, [orders, customPhotoUrls])

  // Helper to resolve product thumbnail
  const getItemImage = useCallback((item) => {
    if (!item) return null
    if (item.image_url) return item.image_url
    if (item.product_id && productImages[item.product_id]) return productImages[item.product_id]
    if (item.product_id_code && productCodeImages[item.product_id_code]) return productCodeImages[item.product_id_code]
    const nameKey = (item.product_name || '').trim().toLowerCase()
    if (nameKey && productNameImages[nameKey]) return productNameImages[nameKey]
    return null
  }, [productImages, productCodeImages, productNameImages])

  // Helper to resolve all gallery images for the item
  const getItemAllImages = useCallback((item) => {
    if (!item) return []
    let list = []
    if (item.product_id && productAllImages[item.product_id]) {
      list = productAllImages[item.product_id]
    } else if (item.product_id_code && productCodeAllImages[item.product_id_code]) {
      list = productCodeAllImages[item.product_id_code]
    } else if (item.product_name) {
      const nameKey = item.product_name.trim().toLowerCase()
      if (productNameAllImages[nameKey]) {
        list = productNameAllImages[nameKey]
      }
    }
    if (list.length === 0) {
      const single = getItemImage(item)
      if (single) list = [single]
    }
    return list
  }, [productAllImages, productCodeAllImages, productNameAllImages, getItemImage])

  // Helper to resolve product features / specs for hover card & modal
  const getItemProduct = useCallback((item) => {
    if (!item) return null
    const nameKey = (item.product_name || '').trim().toLowerCase()
    const baseProd = (item.product_id && productsMap[item.product_id])
      || (item.product_id_code && productsByCode[item.product_id_code])
      || (nameKey && productsByName[nameKey])
      || null

    return {
      ...(baseProd || {}),
      name: item.product_name || baseProd?.name,
      product_id: item.product_id_code || baseProd?.product_id,
      product_id_code: item.product_id_code || baseProd?.product_id,
      mobile_brand: item.mobile_brand || baseProd?.mobile_brand,
      mobile_model: item.mobile_model || baseProd?.mobile_model,
      color: item.selected_color || item.color || baseProd?.color,
      selling_price: item.unit_price || baseProd?.selling_price,
      price: item.unit_price || baseProd?.selling_price,
      ordered_qty: item.quantity,
      line_total: item.line_total,
    }
  }, [productsMap, productsByCode, productsByName])

  // Status Tab Counts computed from loaded orders
  const statusCounts = useMemo(() => {
    const counts = {
      ALL: orders.length,
      NEW: 0,
      PROCESSING: 0,
      READY_TO_SHIP: 0,
      SHIPPED: 0,
      DELIVERED: 0,
      CANCELLED: 0,
      REFUNDED: 0,
    }

    orders.forEach(o => {
      const s = (o.order_status || '').toUpperCase()
      const p = (o.payment_status || '').toUpperCase()

      if (s === 'PENDING' || s === 'CONFIRMED') counts.NEW++
      else if (s === 'PROCESSING') counts.PROCESSING++
      else if (s === 'PACKED' || s === 'READY_FOR_PICKUP') counts.READY_TO_SHIP++
      else if (s === 'SHIPPED') counts.SHIPPED++
      else if (s === 'DELIVERED') counts.DELIVERED++
      else if (s === 'CANCELLED') counts.CANCELLED++

      if (s === 'RETURNED' || p === 'REFUNDED') counts.REFUNDED++
    })

    return counts
  }, [orders])

  // Total revenue (excluding cancelled and refunded)
  const totalRevenue = useMemo(() => orders
    .filter(o => o.order_status !== 'CANCELLED' && o.order_status !== 'RETURNED' && o.payment_status !== 'REFUNDED')
    .reduce((sum, o) => sum + Number(o.grand_total || 0), 0), [orders])

  // Client-side search and filters (instant, zero flicker)
  const filteredOrders = useMemo(() => {
    return orders.filter(o => {
      // Status Filter
      if (statusFilter !== 'ALL') {
        const s = (o.order_status || '').toUpperCase()
        const p = (o.payment_status || '').toUpperCase()

        if (statusFilter === 'NEW') {
          if (s !== 'PENDING' && s !== 'CONFIRMED') return false
        } else if (statusFilter === 'PROCESSING') {
          if (s !== 'PROCESSING') return false
        } else if (statusFilter === 'READY_TO_SHIP') {
          if (s !== 'PACKED' && s !== 'READY_FOR_PICKUP') return false
        } else if (statusFilter === 'SHIPPED') {
          if (s !== 'SHIPPED') return false
        } else if (statusFilter === 'DELIVERED') {
          if (s !== 'DELIVERED') return false
        } else if (statusFilter === 'CANCELLED') {
          if (s !== 'CANCELLED') return false
        } else if (statusFilter === 'REFUNDED') {
          if (s !== 'RETURNED' && p !== 'REFUNDED') return false
        }
      }

      // Search Filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim()
        const matchNum = (o.order_number || '').toLowerCase().includes(q)
        const matchName = (o.customer_name || '').toLowerCase().includes(q)
        const matchPhone = (o.customer_phone || '').includes(q)
        const matchEmail = (o.customer_email || '').toLowerCase().includes(q)
        const matchProduct = (o.online_order_items || []).some(item =>
          (item.product_name || '').toLowerCase().includes(q) ||
          (item.mobile_model || '').toLowerCase().includes(q)
        )
        const matchNotes = (o.notes || '').toLowerCase().includes(q)
        if (!matchNum && !matchName && !matchPhone && !matchEmail && !matchProduct && !matchNotes) {
          return false
        }
      }

      // Payment Filter
      if (paymentFilter !== 'ALL') {
        if (paymentFilter === 'COD') {
          if ((o.payment_method || '').toUpperCase() !== 'COD') return false
        } else if (paymentFilter === 'PAID') {
          if (o.payment_status !== 'PAID') return false
        } else if (paymentFilter === 'PENDING') {
          if (o.payment_status !== 'PENDING') return false
        } else if (paymentFilter === 'FAILED') {
          if (o.payment_status !== 'FAILED') return false
        }
      }

      return true
    })
  }, [orders, statusFilter, searchQuery, paymentFilter])

  // Reset to page 1 on filter changes
  useEffect(() => {
    setCurrentPage(1)
  }, [statusFilter, searchQuery, paymentFilter, dateRange])

  // Pagination calculation
  const totalPages = Math.ceil(filteredOrders.length / pageSize) || 1
  const paginatedOrders = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return filteredOrders.slice(start, start + pageSize)
  }, [filteredOrders, currentPage, pageSize])

  // Order status transitions handler
  const handleStatusChange = async (orderId, newStatus, order) => {
    if (newStatus === 'RETURNED') {
      try {
        const { data: retRes, error: retErr } = await supabase.rpc('return_combo', {
          p_reference: order.order_number,
          p_performed_by: isValidUuid(user?.id) ? user.id : null,
        })
        if (retErr) {
          console.warn('return_combo notice on RETURNED status:', retErr.message)
        } else if (retRes?.success) {
          toast.success(`Stock restored for returned order ${order.order_number}`)
        }
      } catch (e) {
        console.warn('Error calling return_combo on RETURNED:', e)
      }
    }

    let payload = { order_status: newStatus }
    let { error } = await supabase.from('online_orders').update(payload).eq('id', orderId)

    if (error && newStatus === 'PACKED' && (error.code === '23514' || error.message?.includes('check constraint'))) {
      const res = await supabase.from('online_orders').update({ order_status: 'READY_FOR_PICKUP' }).eq('id', orderId)
      error = res.error
    }

    if (error) {
      toast.error('Status update failed: ' + error.message)
    } else {
      toast.success(`Order ${order.order_number} → ${STATUS_CONFIG[newStatus]?.label || newStatus}`)
      setOrders(prev => prev.map(o => o.id === orderId ? { ...o, order_status: newStatus } : o))
    }
  }

  // Ship confirmation handler
  const handleConfirmShip = async () => {
    if (!shipModalOrder) return
    if (!trackingNumberInput.trim()) {
      toast.error('Please enter a tracking number')
      return
    }

    setShippingSaving(true)
    try {
      const trackingText = trackingNumberInput.trim()
      const courierText = courierNameInput.trim() || 'Courier'
      const noteWithTracking = `Dispatched via ${courierText} (Tracking: ${trackingText})`

      let { error } = await supabase
        .from('online_orders')
        .update({
          order_status: 'SHIPPED',
          tracking_number: trackingText,
          courier_name: courierText,
          notes: (shipModalOrder.notes ? shipModalOrder.notes + ' · ' : '') + noteWithTracking,
        })
        .eq('id', shipModalOrder.id)

      if (error && (error.message?.includes('column') || error.code === '42703')) {
        const res = await supabase
          .from('online_orders')
          .update({
            order_status: 'SHIPPED',
            notes: (shipModalOrder.notes ? shipModalOrder.notes + ' · ' : '') + noteWithTracking,
          })
          .eq('id', shipModalOrder.id)
        error = res.error
      }

      if (error) throw error

      toast.success(`Order ${shipModalOrder.order_number} marked SHIPPED with Tracking #${trackingText}`)
      setOrders(prev => prev.map(o => o.id === shipModalOrder.id ? {
        ...o,
        order_status: 'SHIPPED',
        tracking_number: trackingText,
        courier_name: courierText,
      } : o))
      setShipModalOrder(null)
      setTrackingNumberInput('')
    } catch (err) {
      toast.error('Shipping update failed: ' + err.message)
    } finally {
      setShippingSaving(false)
    }
  }

  // Cancel confirmation handler (routes paid orders strictly through verified Website Razorpay API)
  const handleConfirmCancel = async () => {
    if (!cancelModalOrder) return
    const reason = cancelReasonInput.trim() || 'Cancelled by staff'
    const targetOrder = cancelModalOrder

    setCancelSaving(true)
    try {
      const result = await cancelAndRefundOnlineOrderFromPos({
        order: targetOrder,
        reason,
        initiateRefund: targetOrder.payment_status === 'PAID',
        refundOnly: ['CANCELLED', 'RETURNED'].includes(targetOrder.order_status),
        supabaseClient: supabase,
      })

      if (!result.success) {
        if (result.partialCancelOrder) {
          setOrders(prev => prev.map(o => o.id === targetOrder.id ? { ...o, ...result.partialCancelOrder } : o))
          setSelectedOrder(prev => prev?.id === targetOrder.id ? { ...prev, ...result.partialCancelOrder } : prev)
        }
        toast.error(result.error || 'Cancellation failed.')
        return
      }

      const updatedOrder = result.order || (targetOrder.order_status === 'RETURNED'
        ? {
            ...targetOrder,
            ...(result.refund ? { refund_status: result.refund.refundStatus, refund_id: result.refund.refundId } : {}),
          }
        : {
            ...targetOrder,
            order_status: 'CANCELLED',
            cancelled_reason: reason,
          })

      setOrders(prev => prev.map(o => o.id === targetOrder.id ? { ...o, ...updatedOrder } : o))
      setSelectedOrder(prev => prev?.id === targetOrder.id ? { ...prev, ...updatedOrder } : prev)

      if (result.refund?.refundId && targetOrder.order_status === 'RETURNED') {
        toast.success(
          `Returned order #${targetOrder.order_number}: Razorpay refund ${result.refund.refundId} is ${result.refund.refundStatus}.`
        )
      } else if (result.refund?.refundId) {
        toast.success(
          `Order #${targetOrder.order_number} cancelled & Razorpay refund ${result.refund.refundId} is ${result.refund.refundStatus}.`
        )
      } else {
        toast.success(
          `Order #${targetOrder.order_number} cancelled${result.stockRestored ? ' and inventory restocked.' : '.'}`
        )
      }
      setCancelModalOrder(null)
    } catch (err) {
      toast.error('Cancellation failed: ' + err.message)
    } finally {
      setCancelSaving(false)
    }
  }

  // Print Invoice handler (Custom 4 × 4 in thermal layout)
  const handlePrintInvoice = async (order) => {
    if (!order) return
    const invoiceAdapter = {
      id: order.id,
      invoice_number: order.order_number,
      created_at: order.created_at,
      payment_method: order.payment_method || 'Online',
      payment_status: order.payment_status || 'PAID',
      customer_name: order.customer_name || 'Online Customer',
      customer_phone: order.customer_phone || '—',
      subtotal: order.subtotal || order.grand_total,
      discount_amount: order.discount_amount || 0,
      gst_amount: order.gst_amount || 0,
      grand_total: order.grand_total,
      notes: order.notes || (order.shipping_address ? `Ship to: ${order.shipping_address}` : ''),
    }

    const itemsAdapter = (order.online_order_items && order.online_order_items.length > 0)
      ? order.online_order_items.map(it => ({
          product_name: it.product_name,
          product_id_code: it.product_id_code || '—',
          mobile_model: it.mobile_model || 'Universal',
          quantity: it.quantity,
          unit_price: it.unit_price,
          discount_pct: it.discount_pct || 0,
          gst_pct: it.gst_pct || 0,
          line_total: it.line_total,
        }))
      : [{
          product_name: order.notes || 'Website Order Product',
          product_id_code: '—',
          mobile_model: 'Standard',
          quantity: 1,
          unit_price: order.subtotal || order.grand_total,
          discount_pct: 0,
          gst_pct: 0,
          line_total: order.subtotal || order.grand_total,
        }]

    try {
      await printInvoicePDF({
        invoice: invoiceAdapter,
        items: itemsAdapter,
        store: {
          store_name: 'WRAPSTORE',
          address: 'Railway Station Rd, Dharmapuri - 636701',
          phone: '+91 63839 40534',
          invoice_footer: 'Thank you for shopping at WrapStore!',
        },
      })
    } catch (e) {
      toast.error('Print failed: ' + e.message)
    }
  }

  // Export CSV handler
  const handleExportCSV = () => {
    if (!filteredOrders.length) {
      toast.error('No orders to export.')
      return
    }

    const headers = [
      'Order Number', 'Date', 'Customer Name', 'Phone', 'Email',
      'Items Count', 'Subtotal', 'Discount', 'Grand Total',
      'Payment Method', 'Payment Status', 'Order Status',
      'Courier', 'Tracking Number', 'Shipping Address'
    ]

    const rows = filteredOrders.map(o => [
      `"${o.order_number || ''}"`,
      `"${formatDateTime(o.created_at)}"`,
      `"${(o.customer_name || '').replace(/"/g, '""')}"`,
      `"${o.customer_phone || ''}"`,
      `"${o.customer_email || ''}"`,
      o.online_order_items?.length || 1,
      o.subtotal || o.grand_total || 0,
      o.discount_amount || 0,
      o.grand_total || 0,
      `"${o.payment_method || ''}"`,
      `"${o.payment_status || ''}"`,
      `"${o.order_status || ''}"`,
      `"${o.courier_name || ''}"`,
      `"${o.tracking_number || ''}"`,
      `"${(o.shipping_address || '').replace(/"/g, '""')}"`
    ])

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n')
    const encodedUri = encodeURI(csvContent)
    const link = document.createElement('a')
    link.setAttribute('href', encodedUri)
    link.setAttribute('download', `WrapStore_Online_Orders_${getLocalDateString()}.csv`)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    toast.success(`Exported ${filteredOrders.length} orders to CSV`)
  }

  // Generate timeline steps for selected order
  const getTimelineSteps = (order) => {
    if (!order) return []
    const s = (order.order_status || '').toUpperCase()
    const isPaid = (order.payment_status || '').toUpperCase() === 'PAID'
    const isCancelled = s === 'CANCELLED'

    if (isCancelled) {
      return [
        { name: 'Placed', completed: true, time: formatTimelineDate(order.created_at) },
        { name: 'Cancelled', completed: true, bad: true, time: formatTimelineDate(order.updated_at), detail: `Reason: ${order.cancelled_reason || 'By staff'}` },
      ]
    }

    if (s === 'RETURNED') {
      return [
        { name: 'Placed', completed: true, time: formatTimelineDate(order.created_at) },
        { name: 'Delivered', completed: true },
        { name: 'Returned', completed: true, bad: true, time: formatTimelineDate(order.updated_at) },
      ]
    }

    return [
      {
        name: 'Placed',
        completed: true,
        time: formatTimelineDate(order.created_at),
      },
      {
        name: 'Paid',
        completed: isPaid || s !== 'PENDING',
        active: !isPaid && s === 'PENDING',
        time: isPaid ? formatTimelineDate(order.created_at) : null,
      },
      {
        name: 'Packed',
        completed: ['PACKED', 'READY_FOR_PICKUP', 'SHIPPED', 'DELIVERED'].includes(s),
        active: s === 'PROCESSING',
        time: ['PACKED', 'READY_FOR_PICKUP', 'SHIPPED', 'DELIVERED'].includes(s) ? formatTimelineDate(order.updated_at) : null,
      },
      {
        name: 'Shipped',
        completed: ['SHIPPED', 'DELIVERED'].includes(s),
        active: s === 'PACKED' || s === 'READY_FOR_PICKUP',
        time: ['SHIPPED', 'DELIVERED'].includes(s) ? formatTimelineDate(order.updated_at) : null,
        detail: (order.tracking_number || order.courier_name) ? `${order.courier_name || 'Courier'} · AWB: ${order.tracking_number || 'Track'} ↗` : null,
      },
      {
        name: 'Delivered',
        completed: s === 'DELIVERED',
        active: s === 'SHIPPED',
        time: s === 'DELIVERED' ? formatTimelineDate(order.updated_at) : null,
      },
    ]
  }

  const timelineSteps = useMemo(() => getTimelineSteps(selectedOrder), [selectedOrder])

  const nextStatuses = selectedOrder ? (STATUS_TRANSITIONS[selectedOrder.order_status] || []) : []
  const forwardStatus = nextStatuses.find(ns => ns !== 'CANCELLED')
  const hasActiveFilters = Boolean(searchQuery) || statusFilter !== 'ALL' || paymentFilter !== 'ALL' || dateRange !== 'all'

  const resetFilters = () => {
    setSearchQuery('')
    setPaymentFilter('ALL')
    setStatusFilter('ALL')
    setDateRange('all')
  }

  // The menu is drawn on top of the page, because the scrolling list would cut it off
  const openActionMenu = (e, order) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const openUp = rect.bottom + 190 > window.innerHeight
    setActionMenu({
      order,
      right: window.innerWidth - rect.right,
      ...(openUp ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }),
    })
  }

  return (
    <div className="oo-page">
      {headerSlot && createPortal(
        <>
          <span className="oo-live"><i /> Live</span>
          <button
            type="button"
            className="oo-icon-btn"
            onClick={() => fetchOrders(true)}
            disabled={refreshing || loading}
            title="Refresh"
            aria-label="Refresh orders"
          >
            <RefreshCw size={15} className={refreshing || loading ? 'spin' : ''} />
          </button>
        </>,
        headerSlot
      )}

      {/* 1. Status counts, which are also the status filter */}
      <div className="oo-stats">
        {STATUS_TABS.map(({ key, label }) => (
          <button key={key} type="button" aria-pressed={statusFilter === key} onClick={() => setStatusFilter(key)}>
            <b>{statusCounts[key] ?? 0}</b>
            <span>{label}</span>
          </button>
        ))}
        <div title="Excludes cancelled and refunded orders">
          <b>{INR_SHORT(totalRevenue)}</b>
          <span>Revenue</span>
        </div>
      </div>

      {/* 2. Search and filters */}
      <div className="oo-filters">
        <label className="oo-search">
          <Search size={15} style={{ flexShrink: 0 }} />
          <input
            type="text"
            placeholder="Search order ID, name, phone, email or product"
            aria-label="Search orders"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button type="button" onClick={() => setSearchQuery('')} aria-label="Clear search">
              <X size={14} />
            </button>
          )}
        </label>
        <select value={paymentFilter} onChange={e => setPaymentFilter(e.target.value)} aria-label="Payment">
          <option value="ALL">All payments</option>
          <option value="PAID">Paid</option>
          <option value="COD">COD</option>
          <option value="PENDING">Pending</option>
          <option value="FAILED">Failed</option>
        </select>
        <select value={dateRange} onChange={e => setDateRange(e.target.value)} aria-label="Dates">
          <option value="all">All time</option>
          <option value="today">Today</option>
          <option value="yesterday">Yesterday</option>
          <option value="week">This week</option>
          <option value="month">This month</option>
          <option value="custom">Custom range</option>
        </select>
        {dateRange === 'custom' && (
          <>
            <input type="date" value={customStart} onChange={e => setCustomStart(e.target.value)} aria-label="From date" />
            <input type="date" value={customEnd} onChange={e => setCustomEnd(e.target.value)} aria-label="To date" />
          </>
        )}
        <button type="button" className="oo-icon-btn" onClick={handleExportCSV} title="Export to CSV" aria-label="Export to CSV">
          <Download size={15} />
        </button>
      </div>

      {/* 3. Orders list and order details */}
      <div className="oo-split" ref={splitRef}>
        <section className="oo-card oo-list">
          {loading ? (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '80px 0', flexDirection: 'column', gap: 12 }}>
              <div className="spinner" />
              <div style={{ fontSize: 13, color: '#64748b' }}>Loading online orders...</div>
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="empty-state" style={{ padding: '60px 20px', textAlign: 'center' }}>
              <div className="empty-state-icon" style={{ margin: '0 auto 12px' }}><Globe size={28} /></div>
              <h3 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 6px', color: '#111827' }}>No orders found</h3>
              <p style={{ fontSize: 13, color: '#4b5563', margin: '0 0 14px' }}>
                {hasActiveFilters
                  ? 'No orders match your search and filters.'
                  : 'Online orders placed on the website will stream in real time.'}
              </p>
              {hasActiveFilters && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={resetFilters}>Clear filters</button>
              )}
            </div>
          ) : (
            <div className="oo-rows">
              <table>
                <thead>
                  <tr>
                    <th className="oo-c-check">
                      <input
                        type="checkbox"
                        aria-label="Select all orders on this page"
                        checked={paginatedOrders.length > 0 && paginatedOrders.every(o => selectedOrderIds.has(o.id))}
                        onChange={(e) => {
                          const next = new Set(selectedOrderIds)
                          paginatedOrders.forEach(o => (e.target.checked ? next.add(o.id) : next.delete(o.id)))
                          setSelectedOrderIds(next)
                        }}
                      />
                    </th>
                    <th className="oo-c-order">Order</th>
                    <th className="oo-c-customer">Customer</th>
                    <th className="oo-c-items">Items</th>
                    <th className="oo-c-amount">Amount</th>
                    <th className="oo-c-status">Status</th>
                    <th className="oo-c-more" aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {paginatedOrders.map(order => {
                    const rawItems = order.online_order_items || []
                    const items = rawItems.length > 0
                      ? rawItems
                      : (order.notes ? [{
                          product_name: order.notes,
                          quantity: 1,
                          line_total: order.subtotal || order.grand_total,
                        }] : [])
                    return (
                      <tr
                        key={order.id}
                        className={selectedOrderId === order.id ? 'is-selected' : ''}
                        onClick={() => setSelectedOrderId(order.id)}
                      >
                        <td onClick={e => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={`Select ${order.order_number}`}
                            checked={selectedOrderIds.has(order.id)}
                            onChange={(e) => {
                              const next = new Set(selectedOrderIds)
                              if (e.target.checked) next.add(order.id)
                              else next.delete(order.id)
                              setSelectedOrderIds(next)
                            }}
                          />
                        </td>
                        <td>
                          <button type="button" className="oo-id">{order.order_number}</button>
                          <small title={formatDateTime(order.created_at)}>{formatTimelineDate(order.created_at)}</small>
                        </td>
                        <td>
                          <b title={order.customer_name}>{order.customer_name || 'Customer'}</b>
                          <small>{order.customer_phone}</small>
                        </td>
                        <td className="oo-thumbs-cell">
                          {items.length > 0 ? (
                            <div className="oo-thumbs">
                              {items.slice(0, items.length > 3 ? 2 : 3).map((item, i) => {
                                const img = getItemImage(item)
                                const allImgs = getItemAllImages(item)
                                const prod = getItemProduct(item)
                                return (
                                  <div
                                    key={i}
                                    onClick={(e) => e.stopPropagation()}
                                    style={{ display: 'inline-flex' }}
                                  >
                                    {item.custom_image_path ? (
                                      <CustomCasePhoto
                                        path={item.custom_image_path}
                                        url={customPhotoUrls[item.custom_image_path]}
                                        model={item.mobile_model}
                                        orderNumber={order.order_number}
                                        size={32}
                                      />
                                    ) : (
                                    <ProductImageHover
                                      src={img}
                                      images={allImgs.length > 0 ? allImgs : (img ? [img] : [])}
                                      title={item.product_name || prod?.name || 'Product'}
                                      alt={item.product_name || prod?.name || 'Product'}
                                      size={32}
                                      product={prod}
                                      position="right"
                                    />
                                    )}
                                  </div>
                                )
                              })}
                              {items.length > 3 && <em>+{items.length - 2}</em>}
                            </div>
                          ) : (
                            <small>1 item</small>
                          )}
                        </td>
                        <td>
                          <b>{INR(order.grand_total)}</b>
                          <PaymentText method={order.payment_method} status={order.payment_status} />
                        </td>
                        <td><TableStatusBadge status={order.order_status} /></td>
                        <td onClick={e => e.stopPropagation()}>
                          <button
                            type="button"
                            className="oo-icon-btn oo-icon-btn-sm"
                            onClick={e => openActionMenu(e, order)}
                            title="More actions"
                            aria-label={`More actions for ${order.order_number}`}
                          >
                            <MoreHorizontal size={15} />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          {!loading && filteredOrders.length > 0 && (
            <div className="oo-foot">
              <div>
                {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, filteredOrders.length)} of {filteredOrders.length} orders
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-icon"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  style={{ width: 28, height: 28, borderRadius: 6, border: '1px solid #e5e7eb' }}
                >
                  <ChevronLeft size={14} />
                </button>
                {Array.from({ length: totalPages }, (_, i) => i + 1)
                  .slice(Math.max(0, currentPage - 3), Math.min(totalPages, currentPage + 2))
                  .map(page => (
                    <button
                      key={page}
                      type="button"
                      onClick={() => setCurrentPage(page)}
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 6,
                        border: 'none',
                        background: currentPage === page ? '#111827' : 'transparent',
                        color: currentPage === page ? '#ffffff' : '#374151',
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      {page}
                    </button>
                  ))}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-icon"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                  style={{ width: 28, height: 28, borderRadius: 6, border: '1px solid #e5e7eb' }}
                >
                  <ChevronRight size={14} />
                </button>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span>Rows per page</span>
                <select
                  value={pageSize}
                  onChange={e => setPageSize(Number(e.target.value))}
                  style={{
                    padding: '3px 8px',
                    fontSize: 12,
                    borderRadius: 6,
                    border: '1px solid #e5e7eb',
                    background: '#ffffff',
                    color: '#374151',
                    fontWeight: 600,
                    outline: 'none',
                    cursor: 'pointer',
                  }}
                >
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </div>
            </div>
          )}
        </section>

        {selectedOrder && (
          <aside className="oo-card oo-panel" aria-label="Order details">
            <header>
              <div>
                <b>{selectedOrder.order_number}</b>
                <small>{formatDateTime(selectedOrder.created_at)}</small>
              </div>
              <TableStatusBadge status={selectedOrder.order_status} />
              <button type="button" className="oo-close" onClick={() => setSelectedOrderId(null)} title="Close" aria-label="Close order details">
                <X size={18} />
              </button>
            </header>

            <div className="oo-panel-body">
              <div>
                <ol className="oo-steps">
                  {timelineSteps.map(step => (
                    <li key={step.name} className={step.bad ? 'is-bad' : step.completed ? 'is-done' : ''} title={step.completed && step.time ? step.time : undefined}>
                      {step.name}
                      {step.completed && step.time && <small>{step.time.split(',')[0]}</small>}
                    </li>
                  ))}
                </ol>
                {timelineSteps.filter(step => step.detail).map(step => (
                  <p key={step.name} className="oo-step-note">{step.detail}</p>
                ))}
              </div>

              <div className="oo-who">
                <b>{selectedOrder.customer_name || 'Customer'}</b>
                <p>
                  {selectedOrder.customer_phone}
                  {selectedOrder.customer_phone && (
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(selectedOrder.customer_phone)
                        toast.success('Phone copied to clipboard!')
                      }}
                      title="Copy phone number"
                      aria-label="Copy phone number"
                    >
                      <Copy size={12} />
                    </button>
                  )}
                </p>
                {selectedOrder.customer_email && <p>{selectedOrder.customer_email}</p>}
                <p>{selectedOrder.shipping_address || 'Address provided at checkout'}</p>
              </div>

              <div>
                <h3>Items ({selectedOrder.online_order_items?.length || 1})</h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {(selectedOrder.online_order_items && selectedOrder.online_order_items.length > 0) ? (
                    selectedOrder.online_order_items.map((item, i) => {
                      const img = getItemImage(item)
                      const allImgs = getItemAllImages(item)
                      const prod = getItemProduct(item)
                      return (
                        <div
                          key={i}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 12,
                            padding: '6px 8px',
                            borderRadius: 8,
                            transition: 'background 0.15s ease',
                          }}
                          onMouseEnter={e => e.currentTarget.style.background = '#f8fafc'}
                          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                        >
                          <div style={{ flexShrink: 0 }}>
                            {item.custom_image_path ? (
                              <CustomCasePhoto
                                path={item.custom_image_path}
                                url={customPhotoUrls[item.custom_image_path]}
                                model={item.mobile_model}
                                orderNumber={selectedOrder.order_number}
                                size={44}
                              />
                            ) : (
                            <ProductImageHover
                              src={img}
                              images={allImgs.length > 0 ? allImgs : (img ? [img] : [])}
                              title={item.product_name || prod?.name || 'Product'}
                              alt={item.product_name || prod?.name || 'Product'}
                              size={44}
                              product={prod}
                              position="left"
                            />
                            )}
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div
                              style={{
                                fontSize: 13,
                                fontWeight: 600,
                                color: '#111827',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                              title={item.product_name}
                            >
                              {item.product_name}
                            </div>
                            <div style={{ fontSize: 11, color: '#64748b', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                              {item.mobile_model && item.mobile_model.toLowerCase() !== 'universal' && (
                                <span style={{
                                  fontSize: 10,
                                  fontWeight: 600,
                                  color: '#2563eb',
                                  background: '#eff6ff',
                                  padding: '1px 6px',
                                  borderRadius: 4,
                                }}>
                                  {item.mobile_model}
                                </span>
                              )}
                              {item.product_id_code && (
                                <span style={{ fontSize: 10, color: '#94a3b8' }}>
                                  {item.product_id_code}
                                </span>
                              )}
                              {item.selected_color && <span>· {item.selected_color}</span>}
                              {prod?.pin_type && (
                                <span style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  background: '#f5f3ff',
                                  color: '#6d28d9',
                                  border: '1px solid #ddd6fe',
                                  padding: '1px 5px',
                                  borderRadius: 4,
                                }}>
                                  {prod.pin_type}
                                </span>
                              )}
                              {prod?.cable_type && (
                                <span style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  background: '#fdf2f8',
                                  color: '#be185d',
                                  border: '1px solid #fbcfe8',
                                  padding: '1px 5px',
                                  borderRadius: 4,
                                }}>
                                  {prod.cable_type}
                                </span>
                              )}
                              {prod?.magsafe && (
                                <span style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  background: '#eff6ff',
                                  color: '#1d4ed8',
                                  border: '1px solid #bfdbfe',
                                  padding: '1px 5px',
                                  borderRadius: 4,
                                }}>
                                  ⚡ MagSafe
                                </span>
                              )}
                              {prod?.mah && (
                                <span style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  background: '#ecfdf5',
                                  color: '#047857',
                                  border: '1px solid #a7f3d0',
                                  padding: '1px 5px',
                                  borderRadius: 4,
                                }}>
                                  🔋 {prod.mah}
                                </span>
                              )}
                            </div>
                          </div>
                          <div style={{ textAlign: 'right', flexShrink: 0 }}>
                            <div style={{ fontSize: 11, color: '#64748b' }}>Qty: {item.quantity}</div>
                            <div style={{ fontSize: 12, fontWeight: 700, color: '#111827' }}>{INR(item.line_total)}</div>
                          </div>
                        </div>
                      )
                    })
                  ) : (
                    (() => {
                      const noteText = selectedOrder.notes?.trim()
                      const parsedItems = []
                      if (noteText) {
                        const parts = noteText.split(',').map(s => s.trim()).filter(Boolean)
                        for (const part of parts) {
                          const match = part.match(/^(?:(\d+)x\s+)?([^(]+)(?:\(([^)]+)\))?$/)
                          if (match) {
                            parsedItems.push({
                              product_name: (match[2] || part).trim(),
                              quantity: parseInt(match[1], 10) || 1,
                              mobile_model: match[3] ? match[3].trim() : null,
                              line_total: selectedOrder.subtotal || selectedOrder.grand_total,
                            })
                          } else {
                            parsedItems.push({
                              product_name: part,
                              quantity: 1,
                              line_total: selectedOrder.subtotal || selectedOrder.grand_total,
                            })
                          }
                        }
                      }
                      const itemsToRender = parsedItems.length > 0 ? parsedItems : [{
                        product_name: selectedOrder.notes || 'Website Order Item',
                        quantity: 1,
                        line_total: selectedOrder.subtotal || selectedOrder.grand_total,
                      }]

                      return itemsToRender.map((fallbackItem, fIdx) => {
                        const img = getItemImage(fallbackItem)
                        const allImgs = getItemAllImages(fallbackItem)
                        const prod = getItemProduct(fallbackItem)
                        return (
                          <div
                            key={fIdx}
                            style={{
                              padding: '10px 12px',
                              background: '#f8fafc',
                              borderRadius: 8,
                              border: '1px solid #e2e8f0',
                              display: 'flex',
                              alignItems: 'center',
                              gap: 12,
                            }}
                          >
                            <div style={{ flexShrink: 0 }}>
                              <ProductImageHover
                                src={img}
                                images={allImgs.length > 0 ? allImgs : (img ? [img] : [])}
                                title={fallbackItem.product_name}
                                alt={fallbackItem.product_name}
                                size={40}
                                product={prod}
                                position="left"
                              />
                            </div>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontSize: 12, fontWeight: 600, color: '#111827' }}>
                                {fallbackItem.product_name}
                              </div>
                              <div style={{ fontSize: 11, color: '#64748b', marginTop: 1 }}>
                                {fallbackItem.quantity} unit · Subtotal {INR(fallbackItem.line_total)}
                              </div>
                            </div>
                            <div style={{ textAlign: 'right', flexShrink: 0 }}>
                              <div style={{ fontSize: 12, fontWeight: 700, color: '#111827' }}>
                                {INR(fallbackItem.line_total)}
                              </div>
                            </div>
                          </div>
                        )
                      })
                    })()
                  )}
                </div>
              </div>

              <div className="oo-totals">
                <div style={{ display: 'flex', justifyContent: 'space-between', color: '#64748b' }}>
                  <span>Subtotal</span>
                  <span>{INR(selectedOrder.subtotal || selectedOrder.grand_total)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: '#64748b' }}>
                  <span>Shipping</span>
                  <span>{selectedOrder.shipping_amount > 0 ? INR(selectedOrder.shipping_amount) : 'Free'}</span>
                </div>
                {selectedOrder.discount_amount > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#16a34a', fontWeight: 600 }}>
                    <span>Discount</span>
                    <span>− {INR(selectedOrder.discount_amount)}</span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, fontWeight: 800, color: '#111827', paddingTop: 6, borderTop: '1px solid #f1f5f9', marginTop: 3 }}>
                  <span>Total Paid</span>
                  <span>{INR(selectedOrder.grand_total)}</span>
                </div>
              </div>
            </div>

            <footer>
              {forwardStatus && (
                <button
                  type="button"
                  className={`btn oo-next ${forwardStatus === 'RETURNED' ? 'btn-secondary' : 'btn-primary'}`}
                  onClick={() => {
                    if (forwardStatus === 'SHIPPED') setShipModalOrder(selectedOrder)
                    else handleStatusChange(selectedOrder.id, forwardStatus, selectedOrder)
                  }}
                >
                  {NEXT_STEP_LABELS[forwardStatus]}
                </button>
              )}
              {['CANCELLED', 'RETURNED'].includes(selectedOrder.order_status) &&
                selectedOrder.payment_status === 'PAID' &&
                ['NONE', 'FAILED', ''].includes(String(selectedOrder.refund_status || 'NONE').toUpperCase()) && (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => {
                      setCancelReasonInput(
                        selectedOrder.order_status === 'RETURNED'
                          ? 'Customer refund for returned order'
                          : (selectedOrder.cancelled_reason || 'Customer refund for cancelled order')
                      )
                      setCancelModalOrder(selectedOrder)
                    }}
                    style={{ fontSize: 12 }}
                  >
                    <RotateCcw size={12} />
                    Initiate Razorpay Refund
                  </button>
                )}
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => handlePrintInvoice(selectedOrder)}
                title="Print invoice"
                aria-label="Print invoice"
              >
                <Printer size={15} />{!forwardStatus && ' Print invoice'}
              </button>
              {nextStatuses.includes('CANCELLED') && (
                <button type="button" className="btn oo-cancel" onClick={() => setCancelModalOrder(selectedOrder)}>
                  Cancel
                </button>
              )}
            </footer>
          </aside>
        )}
      </div>

      {/* Row actions menu */}
      {actionMenu && createPortal((() => {
        const { order, ...position } = actionMenu
        return (
          <>
            <div onClick={() => setActionMenu(null)} style={{ position: 'fixed', inset: 0, zIndex: 150 }} />
            <div className="oo-menu" style={position}>
              <div
                onClick={() => { setSelectedOrderId(order.id); setActionMenu(null); }}
                style={{ padding: '8px 12px', fontSize: 12, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, color: '#374151' }}
                onMouseEnter={e => e.currentTarget.style.background = '#f9fafb'}
                onMouseLeave={e => e.currentTarget.style.background = '#ffffff'}
              >
                <Eye size={13} /> View Details
              </div>
              <div
                onClick={() => { handlePrintInvoice(order); setActionMenu(null); }}
                style={{ padding: '8px 12px', fontSize: 12, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, color: '#374151' }}
                onMouseEnter={e => e.currentTarget.style.background = '#f9fafb'}
                onMouseLeave={e => e.currentTarget.style.background = '#ffffff'}
              >
                <Printer size={13} /> Print Invoice
              </div>
              {(STATUS_TRANSITIONS[order.order_status] || []).map(ns => {
                const isCancel = ns === 'CANCELLED'
                return (
                  <div
                    key={ns}
                    onClick={() => {
                      setActionMenu(null)
                      if (ns === 'SHIPPED') setShipModalOrder(order)
                      else if (ns === 'CANCELLED') setCancelModalOrder(order)
                      else handleStatusChange(order.id, ns, order)
                    }}
                    style={{
                      padding: '8px 12px',
                      fontSize: 12,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      color: isCancel ? '#dc2626' : '#2563eb',
                      borderTop: isCancel ? '1px solid #f1f5f9' : 'none',
                      fontWeight: 600,
                    }}
                    onMouseEnter={e => e.currentTarget.style.background = '#f9fafb'}
                    onMouseLeave={e => e.currentTarget.style.background = '#ffffff'}
                  >
                    <ArrowRight size={13} /> {STATUS_CONFIG[ns]?.label || ns}
                  </div>
                )
              })}
            </div>
          </>
        )
      })(), document.body)}

      {/* Modal: Shipped with Tracking Number */}
      {shipModalOrder && (
        <div className="modal-overlay" onClick={() => setShipModalOrder(null)}>
          <div className="modal modal-md" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">Mark Order #{shipModalOrder.order_number} as Shipped</span>
              <button className="btn btn-ghost btn-icon" onClick={() => setShipModalOrder(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body space-y-4">
              <div className="form-group">
                <label className="form-label">Courier Partner <span className="required">*</span></label>
                <select
                  className="filter-select"
                  style={{ width: '100%', padding: '8px 12px' }}
                  value={courierNameInput}
                  onChange={e => setCourierNameInput(e.target.value)}
                >
                  <option value="Delhivery">Delhivery</option>
                  <option value="BlueDart">BlueDart</option>
                  <option value="DTDC">DTDC</option>
                  <option value="Shadowfax">Shadowfax</option>
                  <option value="XpressBees">XpressBees</option>
                  <option value="India Post">India Post</option>
                  <option value="Ekart">Ekart</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">AWB / Tracking Number <span className="required">*</span></label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Enter tracking or AWB number..."
                  value={trackingNumberInput}
                  onChange={e => setTrackingNumberInput(e.target.value)}
                  autoFocus
                />
              </div>

              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Customer: <strong>{shipModalOrder.customer_name}</strong> · {shipModalOrder.customer_phone}
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setShipModalOrder(null)}>
                Cancel
              </button>
              <button
                className="btn btn-primary"
                onClick={handleConfirmShip}
                disabled={shippingSaving || !trackingNumberInput.trim()}
              >
                {shippingSaving ? <div className="btn-spinner" /> : <Check size={14} />}
                Confirm Shipment
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Cancel with Reason */}
      {cancelModalOrder && (
        <div className="modal-overlay" onClick={() => setCancelModalOrder(null)}>
          <div className="modal modal-md" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title" style={{ color: 'var(--danger)' }}>
                {['CANCELLED', 'RETURNED'].includes(cancelModalOrder.order_status)
                  ? `Refund Order #${cancelModalOrder.order_number}`
                  : `Cancel Order #${cancelModalOrder.order_number}`}
              </span>
              <button className="btn btn-ghost btn-icon" onClick={() => setCancelModalOrder(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body space-y-4">
              <p style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                {['CANCELLED', 'RETURNED'].includes(cancelModalOrder.order_status) ? (
                  <>
                    This refunds the full amount the customer paid ({'\u20B9'}{Number(cancelModalOrder.grand_total || 0).toLocaleString('en-IN')}) through Razorpay. Stock is not changed here{cancelModalOrder.order_status === 'RETURNED' ? ': it was added back when the order was marked Returned' : ''}.
                  </>
                ) : cancelModalOrder.payment_status === 'PAID' ? (
                  <>
                    Paid order cancellation &amp; refund must be confirmed via the <strong>WRAP-WEB Razorpay server API</strong>. Stock is restored once atomically, and refund status updates strictly from verified Razorpay gateway responses.
                  </>
                ) : (
                  <>
                    Cancelling an unpaid pending order safely closes the checkout without modifying product inventory or calling Razorpay.
                  </>
                )}
              </p>
              <div className="form-group">
                <label className="form-label">
                  {['CANCELLED', 'RETURNED'].includes(cancelModalOrder.order_status) ? 'Refund Reason' : 'Cancellation Reason'}{' '}
                  <span className="required">*</span>
                </label>
                <select
                  className="filter-select"
                  style={{ width: '100%', padding: '8px 12px', marginBottom: 8 }}
                  value={cancelReasonInput}
                  onChange={e => setCancelReasonInput(e.target.value)}
                >
                  <option value="Customer requested cancellation">Customer requested cancellation</option>
                  <option value="Product out of stock / defect">Product out of stock / defect</option>
                  <option value="Incorrect shipping address">Incorrect shipping address</option>
                  <option value="Customer unreachable by phone">Customer unreachable by phone</option>
                  <option value="Duplicate order">Duplicate order</option>
                  <option value="Other">Other</option>
                </select>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Provide specific reason..."
                  value={cancelReasonInput}
                  onChange={e => setCancelReasonInput(e.target.value)}
                />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setCancelModalOrder(null)}>
                Keep Order
              </button>
              <button
                className="btn btn-danger"
                onClick={handleConfirmCancel}
                disabled={cancelSaving || !cancelReasonInput.trim()}
              >
                {cancelSaving ? <div className="btn-spinner" /> : <RotateCcw size={14} />}
                {['CANCELLED', 'RETURNED'].includes(cancelModalOrder.order_status)
                  ? 'Refund via Razorpay'
                  : 'Confirm Cancellation & Restock'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default OnlineOrders
