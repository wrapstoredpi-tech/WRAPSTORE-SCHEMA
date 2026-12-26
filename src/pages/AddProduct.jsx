import React, { useEffect, useState, useRef } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Upload, X, Star, Image as ImageIcon, Save, Info, Edit3, Plus, AlertCircle } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { fetchMergedCategories } from '../lib/categoryStorage'
import { getMrp } from '../lib/productUtils'
import { compressImage, uploadToStorageWithRetry } from '../lib/imageUtils'
import { adjustProductStock } from '../lib/inventoryUtils'
import { updateCombosAfterProductStockChange } from '../lib/comboSync'
import { buildEditPayload, stockChangeForEdit } from '../lib/productEdit'
import { parseLowStockLimit, marginFor, loadProductCost, saveProductCost } from '../lib/productCost'

const IPHONE_MODELS = [
  'iPhone Duo',
  'iPhone 18 Pro Max', 'iPhone 18 Pro', 'iPhone 18 Plus', 'iPhone 18',
  'iPhone 17 Pro Max', 'iPhone 17 Pro', 'iPhone 17 Plus', 'iPhone 17',
  'iPhone 16 Pro Max', 'iPhone 16 Pro', 'iPhone 16 Plus', 'iPhone 16', 'iPhone 16e',
  'iPhone 15 Pro Max', 'iPhone 15 Pro', 'iPhone 15 Plus', 'iPhone 15',
  'iPhone 14 Pro Max', 'iPhone 14 Pro', 'iPhone 14 Plus', 'iPhone 14',
  'iPhone 13 Pro Max', 'iPhone 13 Pro', 'iPhone 13 Mini', 'iPhone 13',
  'iPhone 12 Pro Max', 'iPhone 12 Pro', 'iPhone 12 Mini', 'iPhone 12',
  'iPhone 11 Pro Max', 'iPhone 11 Pro', 'iPhone 11',
  'iPhone XS Max', 'iPhone XS', 'iPhone XR', 'iPhone X',
  'iPhone SE (3rd Gen)', 'iPhone SE (2nd Gen)', 'iPhone SE (1st Gen)',
  'iPhone 8 Plus', 'iPhone 8',
  'iPhone 7 Plus', 'iPhone 7',
  'iPhone 6s Plus', 'iPhone 6s', 'iPhone 6 Plus', 'iPhone 6',
  'iPhone 5s', 'iPhone 5c', 'iPhone 5',
  'iPhone 4s', 'iPhone 4',
  'iPhone 3GS', 'iPhone 3G', 'iPhone (1st Gen)',
]

const IPHONE_SERIES = [
  { label: 'iPhone Duo Series', filter: () => IPHONE_MODELS.filter(m => m.toLowerCase().includes('duo')) },
  { label: 'iPhone 18 Series', filter: () => IPHONE_MODELS.filter(m => m.startsWith('iPhone 18')) },
  { label: 'iPhone 17 Series', filter: () => IPHONE_MODELS.filter(m => m.startsWith('iPhone 17')) },
  { label: 'iPhone 16 Series', filter: () => IPHONE_MODELS.filter(m => m.startsWith('iPhone 16')) },
  { label: 'iPhone 15 Series', filter: () => IPHONE_MODELS.filter(m => m.startsWith('iPhone 15')) },
  { label: 'iPhone 14 Series', filter: () => IPHONE_MODELS.filter(m => m.startsWith('iPhone 14')) },
  { label: 'iPhone 13 Series', filter: () => IPHONE_MODELS.filter(m => m.startsWith('iPhone 13')) },
  { label: 'iPhone 12 Series', filter: () => IPHONE_MODELS.filter(m => m.startsWith('iPhone 12')) },
  { label: 'iPhone 11 Series', filter: () => IPHONE_MODELS.filter(m => m.startsWith('iPhone 11')) },
]

const IPAD_MODELS = [
  'iPad Pro 13" (M4)', 'iPad Pro 12.9" (6th Gen)', 'iPad Pro 12.9" (5th Gen)', 'iPad Pro 12.9" (4th Gen)', 'iPad Pro 12.9" (3rd Gen)',
  'iPad Pro 11" (M4)', 'iPad Pro 11" (4th Gen)', 'iPad Pro 11" (3rd Gen)', 'iPad Pro 11" (2nd Gen)', 'iPad Pro 11" (1st Gen)',
  'iPad Air 13" (M2)', 'iPad Air 11" (M2)', 'iPad Air (5th Gen 10.9")', 'iPad Air (4th Gen 10.9")', 'iPad Air (3rd Gen 10.5")',
  'iPad Mini (A17 Pro)', 'iPad Mini (6th Gen 8.3")', 'iPad Mini (5th Gen)',
  'iPad (10th Gen 10.9")', 'iPad (9th Gen 10.2")', 'iPad (8th Gen 10.2")', 'iPad (7th Gen 10.2")', 'iPad (6th Gen 9.7")',
]

const IPAD_SERIES = [
  { label: 'All iPad Models', filter: () => IPAD_MODELS },
  { label: 'iPad Pro Series', filter: () => IPAD_MODELS.filter(m => m.includes('iPad Pro')) },
  { label: 'iPad Air Series', filter: () => IPAD_MODELS.filter(m => m.includes('iPad Air')) },
  { label: 'iPad Mini Series', filter: () => IPAD_MODELS.filter(m => m.includes('iPad Mini')) },
  { label: 'iPad Standard Series', filter: () => IPAD_MODELS.filter(m => m.startsWith('iPad (')) },
]

const SAMSUNG_MODELS = [
  'Samsung Galaxy S24 Ultra',
  'Samsung Galaxy S25 Ultra',
  'Samsung Galaxy S26 Ultra',
  'Samsung Galaxy Z Fold 7',
  'Samsung Galaxy Z Fold 8',
  'Samsung Galaxy Z Fold 8 Ultra',
]

const SAMSUNG_SERIES = [
  { label: 'All Samsung', filter: () => SAMSUNG_MODELS },
  { label: 'Galaxy S Series', filter: () => SAMSUNG_MODELS.filter(m => m.includes('Ultra') && !m.includes('Fold')) },
  { label: 'Galaxy Fold Series', filter: () => SAMSUNG_MODELS.filter(m => m.includes('Fold')) },
]

const DEFAULT_CATEGORIES = [
  { id: 'cat-cases', name: 'Mobile Cases', slug: 'iphone_case' },
  { id: 'cat-access', name: 'Access', slug: 'accessories' },
  { id: 'cat-gadgets', name: 'Gadgets', slug: 'accessories' },
]

const DEFAULT_GENERIC_COLORS = ['Black', 'White', 'Clear', 'Blue', 'Red', 'Purple']

const DEFAULT_COLOR_HEX = {
  Black: '#111827',
  White: '#FFFFFF',
  Clear: '#E5E7EB',
  Blue: '#2563EB',
  Red: '#DC2626',
  Purple: '#7C3AED',
}

const MAH_OPTIONS = ['5000mah', '10000mah', '15000mah', '20000mah']
const STRAP_MM_OPTIONS = ['38', '40', '41', '42', '44', '45', '46', '49']
const PIN_TYPE_OPTIONS = ['Type C to C', 'Lightning Cable']
const CABLE_TYPE_OPTIONS = ['Braided', 'Normal']

const TARGET_COLOUR_SUBCATEGORIES = [
  'power bank',
  'watch strap',
  'ipad case',
  'cables',
  'cable',
  'airpods cases',
  'airpods case',
  'wallet',
  'watch cases',
  'watch case',
  'phone stand',
  'adapters',
  'adapter',
  'lens protector',
]

const isColourVariantSubcategory = (subcatName) => {
  if (!subcatName || typeof subcatName !== 'string') return false
  const nameLower = subcatName.toLowerCase().trim()
  return TARGET_COLOUR_SUBCATEGORIES.some(target => nameLower.includes(target) || target.includes(nameLower))
}

const parseModels = (val) => {
  if (!val) return []
  if (Array.isArray(val)) return val
  return String(val).split(',').map(s => s.trim()).filter(Boolean)
}

const isModelSelected = (modelName, currentModelVal) => {
  const current = Array.isArray(currentModelVal) ? currentModelVal : parseModels(currentModelVal)
  if (current.includes(modelName)) return true
  if (modelName === 'iPhone Duo' && current.includes('Duo')) return true
  if (modelName === 'Duo' && current.includes('iPhone Duo')) return true
  if (modelName === 'Samsung Galaxy Z Fold 7' && (current.includes('Fold 7') || current.includes('Samsung Galaxy Fold 7') || current.includes('Samsung Fold 7'))) return true
  if (modelName === 'Samsung Galaxy Z Fold 8' && (current.includes('Fold 8') || current.includes('Samsung Galaxy Fold 8') || current.includes('Samsung Fold 8'))) return true
  if (modelName === 'Samsung Galaxy Z Fold 8 Ultra' && (current.includes('Fold 8 Ultra') || current.includes('Samsung Galaxy Fold 8 Ultra') || current.includes('Samsung Fold 8 Ultra'))) return true
  if (modelName === 'Samsung Galaxy S24 Ultra' && (current.includes('Samsung S24 Ultra') || current.includes('S24 Ultra'))) return true
  if (modelName === 'Samsung Galaxy S25 Ultra' && (current.includes('Samsung S25 Ultra') || current.includes('S25 Ultra'))) return true
  if (modelName === 'Samsung Galaxy S26 Ultra' && (current.includes('Samsung S26 Ultra') || current.includes('S26 Ultra'))) return true
  return false
}

const isValidUuid = (val) => typeof val === 'string' && /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(val)

const AddProduct = ({ prefillData = null, onSave = null }) => {
  const navigate = useNavigate()
  const { id: productId } = useParams()
  const { user, isSuperAdmin } = useAuth()

  const [categories, setCategories] = useState([])
  const [subcategories, setSubcategories] = useState([])
  const [images, setImages] = useState([]) // Array of { file, preview, isPrimary, id }
  const [deletedImageIds, setDeletedImageIds] = useState([]) // Tracks IDs of existing images deleted by admin
  const [uploadingImages, setUploadingImages] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const fileRef = useRef()
  const variantFileRef = useRef()

  // Tempered Glass Variant State
  const [temperedBorder, setTemperedBorder] = useState('Border')
  const [temperedPrivacy, setTemperedPrivacy] = useState('Normal')

  // Product Variants Builder State
  const [variantsList, setVariantsList] = useState([])
  const [editingVariantId, setEditingVariantId] = useState(null)
  const [variantDraft, setVariantDraft] = useState({
    name: '',
    brand_name: '',
    description: '',
    purchase_price: '0',
    mrp: '',
    selling_price: '',
    quantity: '',
    color: '',
    color_hex: '',
    model: '',
    mah: '',
    strap_mm: '',
    pin_type: '',
    cable_type: '',
    images: [],
  })

  const handleVariantImageSelect = async (e) => {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return

    const newImgs = files.map((file, idx) => ({
      file,
      preview: URL.createObjectURL(file),
      id: `vimg-${Date.now()}-${idx}-${Math.random().toString(36).slice(2)}`,
      isPrimary: false,
    }))

    setVariantDraft(prev => {
      const existing = prev.images || []
      const combined = [...existing, ...newImgs]
      // Ensure at least one image is marked as primary
      if (!combined.some(img => img.isPrimary) && combined.length > 0) {
        combined[0].isPrimary = true
      }
      return {
        ...prev,
        images: combined,
      }
    })

    if (variantFileRef.current) {
      variantFileRef.current.value = ''
    }

    // Compress in background so subsequent uploads are lightweight and instant
    for (const item of newImgs) {
      try {
        const compressed = await compressImage(item.file)
        if (compressed && compressed !== item.file) {
          setVariantDraft(prev => ({
            ...prev,
            images: (prev.images || []).map(img => img.id === item.id ? { ...img, file: compressed } : img),
          }))
        }
      } catch (err) {
        console.warn('Background image compression note:', err)
      }
    }
  }

  const setPrimaryVariantImage = (id) => {
    setVariantDraft(prev => ({
      ...prev,
      images: (prev.images || []).map(img => ({
        ...img,
        isPrimary: img.id === id,
      })),
    }))
  }

  const clearVariantImages = () => {
    setVariantDraft(prev => ({
      ...prev,
      images: [],
    }))
    if (variantFileRef.current) {
      variantFileRef.current.value = ''
    }
  }

  const removeVariantImage = (id) => {
    setVariantDraft(prev => {
      const remaining = (prev.images || []).filter(img => img.id !== id)
      if (remaining.length > 0 && !remaining.some(img => img.isPrimary)) {
        remaining[0].isPrimary = true
      }
      return {
        ...prev,
        images: remaining,
      }
    })
    setImages(prev => (prev || []).filter(img => img.id !== id))
    if (id && !String(id).startsWith('vimg-')) {
      setDeletedImageIds(prev => Array.from(new Set([...prev, id])))
    }
  }

  const handleSplitImagesToVariants = () => {
    if (!variantDraft.images || variantDraft.images.length <= 1) return

    const requiresModel = shouldShowModelSelection && (form.mobile_brand === 'Apple' || form.mobile_brand === 'Samsung') && modelOptions.length > 0
    if (requiresModel && !variantDraft.model) {
      toast.error('Please select a Model before adding variants.')
      return
    }

    const defaultProdTitle = form.name && form.name.trim()
      ? form.name.trim()
      : (isTemperedGlass ? 'Tempered Glass' : (isWatchStrap ? 'Watch Strap' : (isCable ? 'Cable' : 'Product')))
    const baseVarName = variantDraft.name.trim() || defaultProdTitle
    const assignedColorHex = variantDraft.color
      ? (colorHexMap[variantDraft.color] || DEFAULT_COLOR_HEX[variantDraft.color] || variantDraft.color_hex || null)
      : null

    const newVariants = variantDraft.images.map((img, idx) => {
      const singleImg = { ...img, isPrimary: true }
      return {
        ...variantDraft,
        color: variantDraft.color || null,
        color_hex: assignedColorHex,
        model: variantDraft.model || null,
        mah: isPowerBank ? (variantDraft.mah || null) : null,
        strap_mm: isWatchStrap ? (variantDraft.strap_mm || null) : null,
        pin_type: isCable ? (variantDraft.pin_type || null) : null,
        cable_type: isCable ? (variantDraft.cable_type || null) : null,
        images: [singleImg],
        purchase_price: '0',
        id: `variant-${Date.now()}-${idx}-${Math.random().toString(36).slice(2)}`,
        name: variantDraft.name.trim() || `${baseVarName} ${variantsList.length + idx + 1}`,
      }
    })

    setVariantsList(prev => [...prev, ...newVariants])
    toast.success(`Added ${newVariants.length} product variants (1 per image)!`)

    // Reset draft completely
    setVariantDraft({
      name: '',
      brand_name: '',
      description: '',
      purchase_price: '0',
      mrp: '',
      selling_price: '',
      quantity: '',
      color: '',
      model: '',
      mah: '',
      strap_mm: '',
      pin_type: '',
      cable_type: '',
      images: [],
    })

    if (variantFileRef.current) {
      variantFileRef.current.value = ''
    }
  }

  const handleAddOrUpdateVariant = () => {
    if (!variantDraft.name.trim() && !variantDraft.selling_price && !variantDraft.mrp) {
      toast.error('Please enter variant details before adding.')
      return
    }

    const requiresModel = shouldShowModelSelection && (form.mobile_brand === 'Apple' || form.mobile_brand === 'Samsung') && modelOptions.length > 0
    if (requiresModel && !variantDraft.model) {
      toast.error('Please select a Model for this variant.')
      return
    }

    if (isPowerBank && !variantDraft.mah) {
      toast.error('Please select mah for this power bank variant.')
      return
    }

    if (isWatchStrap && !variantDraft.strap_mm) {
      toast.error('Please select Strap mm for this watch strap variant.')
      return
    }

    if (isCable && !variantDraft.pin_type) {
      toast.error('Please select Pin Type for this cable variant.')
      return
    }

    if (isCable && !variantDraft.cable_type) {
      toast.error('Please select Cable Type for this cable variant.')
      return
    }

    const temperedVariantName = `${temperedBorder} - ${temperedPrivacy}`
    const assignedColor = isTemperedGlass
      ? temperedVariantName
      : (shouldShowColourVariants ? (variantDraft.color || null) : null)

    const assignedColorHex = assignedColor
      ? (colorHexMap[assignedColor] || DEFAULT_COLOR_HEX[assignedColor] || variantDraft.color_hex || null)
      : null

    const assignedModel = variantDraft.model || null
    const assignedMah = isPowerBank ? (variantDraft.mah || null) : null
    const assignedStrapMm = isWatchStrap ? (variantDraft.strap_mm || null) : null
    const assignedPinType = isCable ? (variantDraft.pin_type || null) : null
    const assignedCableType = isCable ? (variantDraft.cable_type || null) : null

    // Image resolution:
    // 1. Explicitly uploaded images in the draft
    // 2. If multi-image uploaded in draft with color selection, use primary/first and keep rest for next colors
    // 3. If no new images uploaded in draft, check if another variant in variantsList already has images for the SAME color
    let currentImgs = []
    let remainingDraftImgs = []

    if (variantDraft.images && variantDraft.images.length > 0) {
      if (variantDraft.images.length > 1 && shouldShowColourVariants && assignedColor) {
        const primaryIdx = variantDraft.images.findIndex(img => img.isPrimary)
        const chosenIdx = primaryIdx >= 0 ? primaryIdx : 0
        currentImgs = [variantDraft.images[chosenIdx]]
        remainingDraftImgs = variantDraft.images.filter((_, idx) => idx !== chosenIdx)
        if (remainingDraftImgs.length > 0 && !remainingDraftImgs.some(img => img.isPrimary)) {
          remainingDraftImgs[0].isPrimary = true
        }
      } else {
        currentImgs = [...variantDraft.images]
        remainingDraftImgs = []
      }
    } else if (assignedColor) {
      const normColor = assignedColor.trim().toLowerCase()
      const sameColorSibling = variantsList.find(v =>
        (v.color || v.color_variant || v.color_variants || '').trim().toLowerCase() === normColor &&
        v.images && v.images.length > 0
      )
      if (sameColorSibling) {
        currentImgs = [...sameColorSibling.images]
      }
    }

    if (editingVariantId) {
      setVariantsList(prev => prev.map(v => v.id === editingVariantId ? {
        ...variantDraft,
        color: assignedColor || null,
        color_hex: assignedColorHex,
        model: assignedModel || v.model || null,
        mah: assignedMah || v.mah || null,
        strap_mm: assignedStrapMm || v.strap_mm || null,
        pin_type: assignedPinType || v.pin_type || null,
        cable_type: assignedCableType || v.cable_type || null,
        images: currentImgs,
        id: editingVariantId,
      } : v))
      setEditingVariantId(null)
      toast.success('Product variant updated!')
    } else {
      const defaultProdTitle = form.name && form.name.trim() ? form.name.trim() : (isTemperedGlass ? 'Tempered Glass' : (isWatchStrap ? 'Watch Strap' : (isCable ? 'Cable' : 'Product')))
      const strapSuffix = assignedStrapMm ? `${assignedStrapMm}mm` : null
      const cableSuffix = [assignedPinType, assignedCableType].filter(Boolean).join(' • ')
      const varSuffixes = [assignedColor, strapSuffix, assignedMah, cableSuffix].filter(Boolean).join(' - ')
      const newVar = {
        ...variantDraft,
        color: assignedColor || null,
        color_hex: assignedColorHex,
        model: assignedModel,
        mah: assignedMah,
        strap_mm: assignedStrapMm,
        pin_type: assignedPinType,
        cable_type: assignedCableType,
        images: currentImgs,
        purchase_price: '0',
        id: (productId || prefillData?.id) && variantsList.length === 0
          ? `variant-existing-${productId || prefillData?.id}`
          : `variant-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        name: variantDraft.name.trim() || (varSuffixes ? `${defaultProdTitle} - ${varSuffixes}` : `${defaultProdTitle} ${variantsList.length + 1}`),
      }

      setVariantsList(prev => {
        const normColor = (assignedColor || '').trim().toLowerCase()
        const updatedPrev = prev.map(v => {
          const vColor = (v.color || v.color_variant || v.color_variants || '').trim().toLowerCase()
          if (normColor && vColor === normColor && (!v.images || v.images.length === 0) && currentImgs.length > 0) {
            return { ...v, images: [...currentImgs] }
          }
          return v
        })
        return [...updatedPrev, newVar]
      })

      if (remainingDraftImgs.length > 0) {
        toast.success(`Added "${assignedColor || 'variant'}"! (${remainingDraftImgs.length} photo${remainingDraftImgs.length > 1 ? 's' : ''} ready for next color)`)
      } else {
        toast.success('Product variant added!')
      }
    }

    // Reset variantDraft, keeping remaining draft images if multi-image sequence is in progress
    setVariantDraft({
      name: '',
      brand_name: '',
      description: '',
      purchase_price: '0',
      mrp: '',
      selling_price: '',
      quantity: '',
      color: '',
      color_hex: '',
      model: '',
      mah: '',
      strap_mm: '',
      pin_type: '',
      cable_type: '',
      images: remainingDraftImgs,
    })

    if (remainingDraftImgs.length === 0 && variantFileRef.current) {
      variantFileRef.current.value = ''
    }
  }

  const handleEditVariant = (variant) => {
    setEditingVariantId(variant.id)
    const rawModel = variant.model || variant.mobile_model || ''
    const assignedColor = variant.color || variant.color_variants || ''
    const hex = variant.color_hex || (assignedColor ? colorHexMap[assignedColor] || DEFAULT_COLOR_HEX[assignedColor] : '')
    setVariantDraft({
      ...variant,
      model: rawModel,
      color: assignedColor,
      color_hex: hex || '',
      mah: variant.mah || '',
      strap_mm: variant.strap_mm || '',
      pin_type: variant.pin_type || '',
      cable_type: variant.cable_type || '',
    })
    setSelectedModels(parseModels(rawModel))
    if (isTemperedGlass && variant.color) {
      if (variant.color.includes('Borderless')) setTemperedBorder('Borderless')
      else if (variant.color.includes('Border')) setTemperedBorder('Border')

      if (variant.color.includes('360 Degree privacy')) setTemperedPrivacy('360 Degree privacy')
      else if (variant.color.includes('Matte Privacy')) setTemperedPrivacy('Matte Privacy')
      else if (variant.color.includes('Normal')) setTemperedPrivacy('Normal')
    }
  }

  const handleDeleteVariant = (variantId) => {
    setVariantsList(prev => prev.filter(v => v.id !== variantId))
    if (editingVariantId === variantId) {
      setEditingVariantId(null)
      setVariantDraft({
        name: '',
        brand_name: '',
        description: '',
        purchase_price: '',
        mrp: '',
        selling_price: '',
        quantity: '',
        color: '',
        model: '',
        mah: '',
        strap_mm: '',
        pin_type: '',
        cable_type: '',
        images: [],
      })
    }
    toast.success('Variant removed')
  }

  const handleTableVariantImageUpload = async (variantId, e) => {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return

    const targetVariant = variantsList.find(v => v.id === variantId)
    const targetColor = (targetVariant?.color || targetVariant?.color_variant || targetVariant?.color_variants || '').trim().toLowerCase()

    const newImgs = files.map((file, idx) => ({
      file,
      preview: URL.createObjectURL(file),
      id: `vimg-${Date.now()}-${idx}-${Math.random().toString(36).slice(2)}`,
      isPrimary: idx === 0,
    }))

    setVariantsList(prev => prev.map(v => {
      const isTarget = v.id === variantId
      const vColor = (v.color || v.color_variant || v.color_variants || '').trim().toLowerCase()
      const isSameColor = targetColor && vColor === targetColor

      if (isTarget || isSameColor) {
        const existing = isTarget ? (v.images || []) : []
        const combined = [...existing, ...newImgs]
        if (!combined.some(img => img.isPrimary) && combined.length > 0) {
          combined[0].isPrimary = true
        }
        return {
          ...v,
          images: combined,
        }
      }
      return v
    }))

    if (targetColor) {
      const matchCount = variantsList.filter(v => (v.color || v.color_variant || v.color_variants || '').trim().toLowerCase() === targetColor).length
      if (matchCount > 1) {
        toast.success(`Image attached to all ${matchCount} "${targetVariant?.color}" variants!`)
      } else {
        toast.success('Image attached to variant!')
      }
    } else {
      toast.success('Image attached to variant!')
    }
    e.target.value = ''

    // Compress in background so subsequent uploads are lightweight and instant
    for (const item of newImgs) {
      try {
        const compressed = await compressImage(item.file)
        if (compressed && compressed !== item.file) {
          setVariantsList(prev => prev.map(v => {
            const isTarget = v.id === variantId
            const vColor = (v.color || v.color_variant || v.color_variants || '').trim().toLowerCase()
            const isSameColor = targetColor && vColor === targetColor
            if (isTarget || isSameColor) {
              return {
                ...v,
                images: (v.images || []).map(img => img.id === item.id ? { ...img, file: compressed } : img),
              }
            }
            return v
          }))
        }
      } catch (err) {
        console.warn('Background variant image compression note:', err)
      }
    }
  }

  const [form, setForm] = useState({
    name: '',
    product_type: '',
    category_id: '',
    subcategory_id: '',
    mobile_brand: '',
    mobile_model: '',
    collection: '',
    magsafe: false,
    description: '',
    selling_price: '',
    gst_percentage: '18',
    initial_stock: '',
    min_stock_level: '5',
    ...(prefillData || {}),
    ...(prefillData ? { magsafe: prefillData.magsafe === true || prefillData.magsafe === 'Yes' || prefillData.magsafe === 'true' } : {}),
  })

  const isEdit = Boolean(productId || prefillData?.id)
  const editStaysLive = isEdit && isSuperAdmin && form.approval_status === 'APPROVED'

  // Stock already saved for the product being edited, so a retry never applies the same change twice
  const savedStockRef = useRef(null)

  const [errors, setErrors] = useState({})

  useEffect(() => {
    fetchMergedCategories().then(res => setCategories(res.categories || []))
  }, [])

  useEffect(() => {
    if (form.category_id) {
      const selectedCat = categories.find(c => c.id === form.category_id)
      if (selectedCat && selectedCat.subcategories) {
        setSubcategories(selectedCat.subcategories)
      } else if (isValidUuid(form.category_id)) {
        supabase.from('subcategories').select('*').eq('category_id', form.category_id).order('sort_order')
          .then(({ data }) => setSubcategories(data || []))
      } else {
        setSubcategories([])
      }
    } else {
      setSubcategories([])
    }
  }, [form.category_id, categories])

  // Auto select initial category when categories load
  useEffect(() => {
    if (categories.length > 0) {
      const validCategory = categories.find(c => isValidUuid(c.id) && (c.id === form.category_id || c.slug === form.product_type)) || categories.find(c => isValidUuid(c.id))
      if (validCategory && isValidUuid(validCategory.id)) {
        setForm(prev => ({
          ...prev,
          category_id: validCategory.id,
          product_type: validCategory.slug || prev.product_type || 'iphone_case',
          mobile_brand: prev.mobile_brand || (validCategory.name.toLowerCase().includes('case') ? 'Apple' : 'Universal'),
        }))
      }
    }
  }, [categories])

  const activeCategories = categories.length > 0 ? categories : DEFAULT_CATEGORIES

  const selectedCatObj = categories.find(c => c.id === form.category_id || c.slug === form.product_type)
  const categoryName = selectedCatObj?.name || form.product_type || ''

  const selectedSubcatObj = subcategories.find(s => s.id === form.subcategory_id)
  const selectedSubcatName = selectedSubcatObj?.name || (typeof form.subcategory_id === 'string' ? form.subcategory_id : '')

  const isTemperedGlass = /tempered/i.test(selectedSubcatName) || selectedSubcatName.toLowerCase().includes('tempered glass')
  const isIpadCategory = /ipad/i.test(selectedSubcatName) || /ipad/i.test(form.product_type || '') || /ipad/i.test(form.name || '')
  const isMobileCase = (/mobile case|cases/i.test(categoryName) || form.product_type === 'iphone_case' || form.product_type === 'samsung_case') && !isIpadCategory
  const isMobileAccessoryWithModels = /lens|tempered/i.test(selectedSubcatName)
  const isAccessoriesCategory = categoryName.toLowerCase().includes('access') || form.product_type === 'accessories' || form.product_type === 'gadgets' || !isMobileCase
  const shouldShowColourVariants = isMobileCase || isColourVariantSubcategory(selectedSubcatName)

  const isPowerBank = /power\s*bank/i.test(selectedSubcatName) ||
    selectedSubcatName.toLowerCase().includes('power bank') ||
    /power\s*bank/i.test(form.name || '')

  const isWatchStrap = /watch\s*strap/i.test(selectedSubcatName) ||
    selectedSubcatName.toLowerCase().includes('watch strap') ||
    /watch\s*strap/i.test(form.name || '')

  const isCable = /cable/i.test(selectedSubcatName) ||
    selectedSubcatName.toLowerCase().includes('cable') ||
    /cable/i.test(form.name || '')

  const shouldShowModelSelection = isMobileCase || isIpadCategory || isMobileAccessoryWithModels

  useEffect(() => {
    if (isIpadCategory && form.mobile_brand === 'Universal') {
      setForm(prev => ({ ...prev, mobile_brand: 'Apple' }))
    }
  }, [form.subcategory_id, isIpadCategory])

  const modelOptions = isIpadCategory
    ? IPAD_MODELS
    : (form.mobile_brand === 'Apple' || form.product_type === 'iphone_case'
      ? IPHONE_MODELS
      : form.mobile_brand === 'Samsung' || form.product_type === 'samsung_case'
        ? SAMSUNG_MODELS
        : [])

  const seriesOptions = isIpadCategory
    ? IPAD_SERIES
    : (form.mobile_brand === 'Apple' || form.product_type === 'iphone_case'
      ? IPHONE_SERIES
      : form.mobile_brand === 'Samsung' || form.product_type === 'samsung_case'
        ? SAMSUNG_SERIES
        : [])

  const [selectedModels, setSelectedModels] = useState(() => parseModels(prefillData?.mobile_model))
  const [modelSearch, setModelSearch] = useState('')
  const [activeSeriesIdx, setActiveSeriesIdx] = useState(0)

  useEffect(() => {
    if (form.mobile_brand === 'Apple' || form.product_type === 'iphone_case') {
      setActiveSeriesIdx(0) // iPhone 18 Series
    } else if (form.mobile_brand === 'Samsung' || form.product_type === 'samsung_case') {
      setActiveSeriesIdx(0) // Galaxy S25 Series
    } else {
      setActiveSeriesIdx(0)
    }
  }, [form.mobile_brand, form.product_type, isIpadCategory])

  // Colour Variants State
  const [colorHexMap, setColorHexMap] = useState(() => {
    try {
      const saved = localStorage.getItem('wrapstore_color_hex_map')
      return saved ? { ...DEFAULT_COLOR_HEX, ...JSON.parse(saved) } : DEFAULT_COLOR_HEX
    } catch {
      return DEFAULT_COLOR_HEX
    }
  })
  const [availableColors, setAvailableColors] = useState(() => {
    const prefilled = parseModels(prefillData?.color_variants || prefillData?.color)
    let savedColorNames = []
    try {
      const saved = localStorage.getItem('wrapstore_color_hex_map')
      if (saved) {
        savedColorNames = Object.keys(JSON.parse(saved))
      }
    } catch {
      // ignore
    }
    return Array.from(new Set([...DEFAULT_GENERIC_COLORS, ...savedColorNames, ...prefilled]))
  })
  const [selectedColors, setSelectedColors] = useState(() => parseModels(prefillData?.color_variants || prefillData?.color))
  const [showAddColorInput, setShowAddColorInput] = useState(false)
  const [newColorHex, setNewColorHex] = useState('#111827')
  const [newColorName, setNewColorName] = useState('')
  const colorNameInputRef = useRef(null)

  useEffect(() => {
    if (prefillData) {
      const mrpValue = prefillData.mrp || getMrp(prefillData)
      const colorVal = prefillData.color_variants || prefillData.color || ''
      const prefilledColors = parseModels(colorVal)

      setSelectedColors(prefilledColors)
      setAvailableColors(prev => Array.from(new Set([...prev, ...prefilledColors])))

      if (prefillData.color_variants && prefillData.color_hex) {
        setColorHexMap(prev => ({ ...prev, [prefillData.color_variants]: prefillData.color_hex }))
      }

      if (prefillData.mobile_model) {
        setSelectedModels(parseModels(prefillData.mobile_model))
        setVariantDraft(prev => ({ ...prev, model: prefillData.mobile_model }))
      }

      if (prefillData.accessory_variants && prefillData.accessory_variants.length > 0) {
        const mappedVars = prefillData.accessory_variants.map(v => ({
          id: v.id,
          name: v.variant_name || '',
          brand_name: prefillData.brand_name || '',
          description: v.description || '',
          purchase_price: '0',
          mrp: v.mrp?.toString() || '0',
          selling_price: v.selling_price?.toString() || '0',
          quantity: v.quantity?.toString() || '0',
          color: v.attributes?.color || v.variant_name,
          strap_mm: v.attributes?.strap_mm || prefillData.strap_mm || '',
          pin_type: v.attributes?.pin_type || prefillData.pin_type || '',
          cable_type: v.attributes?.cable_type || prefillData.cable_type || '',
          model: prefillData.mobile_model || '',
          mah: prefillData.mah || '',
          images: (v.accessory_variant_images || []).map(img => ({
            id: img.id,
            preview: img.image_url,
            existing: true,
          })),
        }))
        setVariantsList([])
        if (mappedVars[0]) setVariantDraft({ ...mappedVars[0] })
      } else {
        const initialVariant = {
          id: `variant-existing-${prefillData.id || Date.now()}`,
          name: prefillData.name || '',
          description: prefillData.description || '',
          purchase_price: '',
          mrp: mrpValue ? mrpValue.toString() : '',
          selling_price: prefillData.selling_price?.toString() || '',
          quantity: (prefillData.current_stock ?? prefillData.initial_stock)?.toString() || '',
          color: colorVal,
          model: prefillData.mobile_model || '',
          mah: prefillData.mah || '',
          strap_mm: prefillData.strap_mm || '',
          pin_type: prefillData.pin_type || '',
          cable_type: prefillData.cable_type || '',
          images: (prefillData.product_images || [])
            .filter(img => (img.public_url || img.preview) && img.storage_path !== 'deleted')
            .map(img => ({
              id: img.id,
              preview: img.public_url || img.preview,
              public_url: img.public_url || img.preview,
              storage_path: img.storage_path || '',
              isPrimary: img.is_primary,
              existing: true,
            })),
        }

        setVariantDraft({ ...initialVariant })
        setVariantsList([])

        // Purchase cost is kept in the staff-only product_costs table
        if (prefillData.id) {
          loadProductCost(supabase, prefillData.id).then(cost => {
            if (cost) setVariantDraft(prev => ({ ...prev, purchase_price: cost }))
          })
        }
      }
    }
  }, [prefillData])

  // Fetch product for edit mode if prefillData was not passed directly
  useEffect(() => {
    if (!productId || prefillData) return
    setIsLoading(true)

    const loadEditProduct = async () => {
      // 1. Try Mobile Cases table
      const { data: prodData } = await supabase
        .from('products')
        .select('*, product_images(*)')
        .eq('id', productId)
        .maybeSingle()

      if (prodData) {
        const savedCost = await loadProductCost(supabase, prodData.id)
        const mrpValue = getMrp(prodData)
        const colorVal = prodData.color_variants || ''
        const colors = parseModels(colorVal)

        setForm({
          name: prodData.name || '',
          product_type: prodData.product_type || '',
          category_id: prodData.category_id || '',
          subcategory_id: prodData.subcategory_id || '',
          mobile_brand: prodData.mobile_brand || '',
          mobile_model: prodData.mobile_model || '',
          collection: prodData.collection || '',
          magsafe: prodData.magsafe === true || prodData.magsafe === 'Yes' || prodData.magsafe === 'true',
          description: prodData.description || '',
          purchase_price: savedCost,
          selling_price: prodData.selling_price?.toString() || '',
          discount_percentage: prodData.discount_percentage?.toString() || '0',
          gst_percentage: prodData.gst_percentage != null ? prodData.gst_percentage.toString() : '18',
          initial_stock: prodData.current_stock?.toString() || '',
          min_stock_level: prodData.min_stock_level?.toString() || '5',
          approval_status: prodData.approval_status,
        })
        setSelectedModels(parseModels(prodData.mobile_model))
        setSelectedColors(colors)

        const mappedImages = (prodData.product_images || [])
          .filter(img => img.public_url && img.public_url.trim() && img.storage_path !== 'deleted')
          .map(img => ({
            id: img.id,
            preview: img.public_url,
            public_url: img.public_url,
            storage_path: img.storage_path || '',
            isPrimary: img.is_primary,
            existing: true,
          }))

        if (mappedImages.length) setImages(mappedImages)

        if (colorVal && prodData.color_hex) {
          setColorHexMap(prev => ({ ...prev, [colorVal]: prodData.color_hex }))
        }

        const initialVariant = {
          id: `variant-existing-${prodData.id}`,
          name: prodData.name || '',
          description: prodData.description || '',
          purchase_price: savedCost,
          mrp: mrpValue ? mrpValue.toString() : '',
          selling_price: prodData.selling_price?.toString() || '',
          quantity: prodData.current_stock?.toString() || '',
          color: colorVal,
          color_hex: prodData.color_hex || '',
          model: prodData.mobile_model || '',
          mah: prodData.mah || '',
          strap_mm: prodData.strap_mm || '',
          pin_type: prodData.pin_type || '',
          cable_type: prodData.cable_type || '',
          images: mappedImages,
        }

        setVariantDraft({ ...initialVariant })
        setVariantsList([])
        setDeletedImageIds([])
        setIsLoading(false)
        return
      }

      // 2. Try Accessories table
      const { data: accData, error: accError } = await supabase
        .from('accessories')
        .select(`
          *,
          categories(name),
          subcategories(name),
          accessory_variants(
            *,
            accessory_variant_images(*)
          ),
          accessory_compatible_models(
            *,
            mobile_models(model_name)
          )
        `)
        .eq('id', productId)
        .maybeSingle()

      if (accError || !accData) {
        toast.error('Product not found')
        navigate('/products')
        return
      }

      const models = accData.accessory_compatible_models?.map(m => m.mobile_models?.model_name).filter(Boolean) || []
      const primaryVar = accData.accessory_variants?.[0]

      setForm({
        name: accData.product_name || '',
        product_type: 'accessories',
        category_id: accData.category_id || '',
        subcategory_id: accData.subcategory_id || '',
        mobile_brand: accData.compatibility_type ? accData.compatibility_type.charAt(0).toUpperCase() + accData.compatibility_type.slice(1) : 'Universal',
        mobile_model: models.join(', '),
        description: accData.description || '',
        purchase_price: '0',
        selling_price: primaryVar?.selling_price?.toString() || '0',
        discount_percentage: '0',
        gst_percentage: '18',
        initial_stock: primaryVar?.quantity?.toString() || '0',
        min_stock_level: '5',
      })
      setSelectedModels(models)

      if (accData.brand_name) {
        setVariantDraft(prev => ({ ...prev, brand_name: accData.brand_name }))
      }

      if (accData.accessory_variants && accData.accessory_variants.length > 0) {
        const mappedVars = accData.accessory_variants.map(v => ({
          id: v.id,
          name: v.variant_name || '',
          brand_name: accData.brand_name || '',
          description: v.description || '',
          purchase_price: '0',
          mrp: v.mrp?.toString() || '0',
          selling_price: v.selling_price?.toString() || '0',
          quantity: v.quantity?.toString() || '0',
          color: v.attributes?.color || v.variant_name,
          strap_mm: v.attributes?.strap_mm || accData.strap_mm || '',
          pin_type: v.attributes?.pin_type || accData.pin_type || '',
          cable_type: v.attributes?.cable_type || accData.cable_type || '',
          images: (v.accessory_variant_images || []).map(img => ({
            id: img.id,
            preview: img.image_url,
            existing: true,
          })),
        }))
        setVariantsList([])
        if (mappedVars[0]) setVariantDraft({ ...mappedVars[0] })

        const extractedColors = mappedVars.map(v => v.color).filter(Boolean)
        if (extractedColors.length > 0) {
          setSelectedColors(extractedColors)
          setAvailableColors(prev => Array.from(new Set([...DEFAULT_GENERIC_COLORS, ...prev, ...extractedColors])))
        }

        const allImgs = mappedVars.flatMap(v => v.images)
        if (allImgs.length > 0) setImages(allImgs)
      }

      setIsLoading(false)
    }

    loadEditProduct()
  }, [productId, prefillData, navigate])

  const set = (field, value) => setForm(f => ({ ...f, [field]: value }))

  const handleCategorySelect = (catObj) => {
    const slug = catObj.slug || catObj.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')
    setForm(f => ({
      ...f,
      category_id: catObj.id,
      product_type: slug,
      subcategory_id: '',
      mobile_brand: f.mobile_brand || (catObj.name.toLowerCase().includes('case') ? 'Apple' : 'Universal'),
    }))
  }

  // Model Selection Handlers (supports multiple models)
  const toggleModel = (m) => {
    const current = parseModels(variantDraft.model)
    const isPresent = isModelSelected(m, current)
    const aliases = [m]
    if (m === 'iPhone Duo' || m === 'Duo') aliases.push('iPhone Duo', 'Duo')
    if (m === 'Samsung Galaxy Z Fold 7') aliases.push('Fold 7', 'Samsung Galaxy Fold 7', 'Samsung Fold 7')
    if (m === 'Samsung Galaxy Z Fold 8') aliases.push('Fold 8', 'Samsung Galaxy Fold 8', 'Samsung Fold 8')
    if (m === 'Samsung Galaxy Z Fold 8 Ultra') aliases.push('Fold 8 Ultra', 'Samsung Galaxy Fold 8 Ultra', 'Samsung Fold 8 Ultra')
    if (m === 'Samsung Galaxy S24 Ultra') aliases.push('Samsung S24 Ultra', 'S24 Ultra')
    if (m === 'Samsung Galaxy S25 Ultra') aliases.push('Samsung S25 Ultra', 'S25 Ultra')
    if (m === 'Samsung Galaxy S26 Ultra') aliases.push('Samsung S26 Ultra', 'S26 Ultra')

    const updated = isPresent
      ? current.filter(x => !aliases.includes(x))
      : [...current, m]
    const updatedStr = updated.join(', ')
    setVariantDraft(prev => ({ ...prev, model: updatedStr }))
    setSelectedModels(updated)
  }

  const handleSeriesToggle = (filterFn) => {
    const current = parseModels(variantDraft.model)
    const modelsInSeries = typeof filterFn === 'function' ? filterFn() : []
    const allSelected = modelsInSeries.length > 0 && modelsInSeries.every(m => isModelSelected(m, current))
    const updated = allSelected
      ? current.filter(m => !modelsInSeries.some(sm => isModelSelected(sm, [m])))
      : Array.from(new Set([...current, ...modelsInSeries]))
    const updatedStr = updated.join(', ')
    setVariantDraft(prev => ({ ...prev, model: updatedStr }))
    setSelectedModels(updated)
  }

  const clearAllModels = () => {
    setVariantDraft(prev => ({ ...prev, model: '' }))
    setSelectedModels([])
  }

  // Color Selection Handlers
  const toggleColor = (color) => {
    setSelectedColors(prev =>
      prev.includes(color) ? prev.filter(c => c !== color) : [...prev, color]
    )
  }

  const handleAddCustomColor = () => {
    let trimmedHex = newColorHex.trim()
    const trimmedName = newColorName.trim()

    if (!trimmedHex && !trimmedName) {
      toast.error('Please enter both #hex code and color name.')
      return
    }
    if (!trimmedHex) {
      toast.error('Please enter a #hex code (e.g. #FF5733).')
      return
    }
    if (!trimmedHex.startsWith('#')) {
      trimmedHex = `#${trimmedHex}`
    }
    const hexRegex = /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/
    if (!hexRegex.test(trimmedHex)) {
      toast.error('Invalid hex code. Please enter a valid format like #10B981 or #000.')
      return
    }
    if (!trimmedName) {
      toast.error('Please enter a name for the hex code.')
      return
    }

    const formattedName = trimmedName.charAt(0).toUpperCase() + trimmedName.slice(1)
    const upperHex = trimmedHex.toUpperCase()

    if (!availableColors.includes(formattedName)) {
      setAvailableColors(prev => [...prev, formattedName])
    }

    const updatedHexMap = { ...colorHexMap, [formattedName]: upperHex }
    setColorHexMap(updatedHexMap)
    try {
      localStorage.setItem('wrapstore_color_hex_map', JSON.stringify(updatedHexMap))
    } catch (e) {
      console.error('Failed to save color hex map:', e)
    }

    setVariantDraft(prev => ({ ...prev, color: formattedName }))
    setNewColorName('')
    setNewColorHex('#111827')
    setShowAddColorInput(false)
    toast.success(`Added color "${formattedName}" (${upperHex})`)
  }

  // Upload images helper with batch deduplication cache
  const uploadImages = async (productUuid, targetImages = images, uploadCache = new Map(), isTargetOriginal = false) => {
    const results = []
    if (!targetImages || targetImages.length === 0 || !productUuid) return results

    for (let i = 0; i < targetImages.length; i++) {
      const img = targetImages[i]
      const isPrimary = img.isPrimary || i === 0

      // If image is already an existing DB image (has existing: true or preview URL)
      if (img.existing) {
        if (isTargetOriginal) {
          // This original product record already has this image row in DB, so skip re-inserting
          continue
        }
        // When batch-creating variants or applying existing images to another variant product
        results.push({
          product_id: productUuid,
          storage_path: img.storage_path || img.preview || '',
          public_url: img.public_url || img.preview || '',
          is_primary: isPrimary,
          sort_order: i,
          file_name: img.file_name || 'image.png',
          file_size: img.file_size || 0,
        })
        continue
      }

      if (img.file) {
        // Cache key based on file identity to prevent re-uploading the exact same binary repeatedly for 10+ variants
        const cacheKey = `${img.file.name}_${img.file.size}_${img.file.lastModified || 0}`
        let fileUploadInfo = uploadCache.get(cacheKey)

        if (!fileUploadInfo) {
          // 1. Client-side compression safeguard before uploading (converts heavy camera photos from 10MB to ~250KB)
          const fileToUpload = await compressImage(img.file)

          const ext = (fileToUpload.name || img.file.name || 'image.jpg').split('.').pop()
          const path = `products/${productUuid}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`

          const { publicUrl, error: uploadErr } = await uploadToStorageWithRetry(
            supabase,
            'product-images',
            path,
            fileToUpload,
            { contentType: fileToUpload.type || 'image/jpeg', cacheControl: '3600', upsert: true },
            2
          )

          if (uploadErr) {
            console.error('Supabase storage upload error after retries:', uploadErr)
            toast.error(`Image upload failed for ${img.file.name || 'variant'}: ${uploadErr.message || 'Network timeout'}`)
            continue
          }

          fileUploadInfo = {
            storage_path: path,
            public_url: publicUrl,
            file_name: fileToUpload.name || img.file.name,
            file_size: fileToUpload.size,
          }
          uploadCache.set(cacheKey, fileUploadInfo)
        }

        results.push({
          product_id: productUuid,
          storage_path: fileUploadInfo.storage_path,
          public_url: fileUploadInfo.public_url,
          is_primary: isPrimary,
          sort_order: i,
          file_name: fileUploadInfo.file_name,
          file_size: fileUploadInfo.file_size,
        })
      } else if ((img.public_url && typeof img.public_url === 'string' && img.public_url.startsWith('http')) || (img.preview && typeof img.preview === 'string' && img.preview.startsWith('http'))) {
        const finalUrl = (img.public_url && img.public_url.startsWith('http')) ? img.public_url : img.preview
        results.push({
          product_id: productUuid,
          storage_path: img.storage_path || finalUrl,
          public_url: finalUrl,
          is_primary: isPrimary,
          sort_order: i,
          file_name: img.file_name || 'image.png',
          file_size: img.file_size || 0,
        })
      }
    }
    return results
  }

  const validate = () => {
    const e = {}
    if (!form.product_type && !form.category_id) e.product_type = 'Product category is required'
    // Validate variants
    const effectiveVars = variantsList.length > 0 ? variantsList : (
      (variantDraft.name || variantDraft.purchase_price || variantDraft.selling_price || variantDraft.mrp) ? [variantDraft] : []
    )

    if (effectiveVars.length === 0) {
      e.variants = 'Please add at least one product variant with pricing details'
    } else {
      for (const v of effectiveVars) {
        if (!v.selling_price || Number(v.selling_price) <= 0) {
          e.selling_price = 'Valid selling price required in variant'
          break
        }
      }
    }
    const requiresModel = shouldShowModelSelection && (form.mobile_brand === 'Apple' || form.mobile_brand === 'Samsung') && modelOptions.length > 0
    if (requiresModel) {
      const hasMissingModel = effectiveVars.some(v => !v.model && !v.mobile_model)
      if (hasMissingModel) e.mobile_model = 'Select a compatible model for each variant'
    }
    if (isPowerBank) {
      const hasMissingMah = effectiveVars.some(v => !v.mah)
      if (hasMissingMah) e.mah = 'Select mah for each power bank variant'
    }
    if (isWatchStrap) {
      const hasMissingStrapMm = effectiveVars.some(v => !v.strap_mm)
      if (hasMissingStrapMm) e.strap_mm = 'Select Strap mm for each watch strap variant'
    }
    if (isCable) {
      const hasMissingPinType = effectiveVars.some(v => !v.pin_type)
      if (hasMissingPinType) e.pin_type = 'Select Pin Type for each cable variant'
      const hasMissingCableType = effectiveVars.some(v => !v.cable_type)
      if (hasMissingCableType) e.cable_type = 'Select Cable Type for each cable variant'
    }
    setErrors(e)
    return Object.keys(e).length === 0
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!validate()) { toast.error('Please fix the errors above.'); return }

    setSaving(true)
    try {
      const resolveProductType = () => {
        const rawType = (form.product_type || '').toLowerCase()
        if (isAccessoriesCategory || rawType.includes('access') || rawType === 'accessories') return 'accessories'
        if (['iphone_case', 'samsung_case', 'mobile_sticker'].includes(rawType)) return rawType
        if (rawType.includes('sticker')) return 'mobile_sticker'
        if (form.mobile_brand === 'Samsung') return 'samsung_case'
        if (form.mobile_brand === 'Apple') return 'iphone_case'
        return 'iphone_case'
      }

      const generateProductName = (varName = '') => {
        let baseName = form.name && form.name.trim() ? form.name.trim() : ''
        if (!baseName) {
          const catObj = activeCategories.find(c => c.id === form.category_id)
          baseName = catObj ? catObj.name : 'Product'
        }

        const vName = varName && varName.trim() ? varName.trim() : ''
        if (vName && vName.toLowerCase() !== baseName.toLowerCase() && !baseName.toLowerCase().includes(vName.toLowerCase())) {
          return `${baseName} - ${vName}`
        }

        return baseName
      }

      // Check effective variants list
      let effectiveVariants = [...variantsList]
      if (effectiveVariants.length === 0 && (variantDraft.name || variantDraft.purchase_price || variantDraft.selling_price || variantDraft.mrp)) {
        effectiveVariants.push({
          ...variantDraft,
          id: `variant-auto-${Date.now()}`,
          name: variantDraft.name.trim() || generateProductName(),
        })
      }

      if (effectiveVariants.length === 0) {
        toast.error('Please add at least one product variant.')
        setSaving(false)
        return
      }

      // Pre-flight same-color image synchronization across the entire batch
      // If ANY variant of a specific color has an image, ensure ALL variants of that same color share it
      const colorToImages = new Map()
      effectiveVariants.forEach(v => {
        const c = (v.color || v.color_variant || v.color_variants || '').trim().toLowerCase()
        if (c && v.images && v.images.length > 0 && !colorToImages.has(c)) {
          colorToImages.set(c, v.images)
        }
      })

      if (variantDraft.color && variantDraft.images && variantDraft.images.length > 0) {
        const c = variantDraft.color.trim().toLowerCase()
        if (!colorToImages.has(c)) {
          colorToImages.set(c, variantDraft.images)
        }
      }

      effectiveVariants = effectiveVariants.map(v => {
        const c = (v.color || v.color_variant || v.color_variants || '').trim().toLowerCase()
        if (c && (!v.images || v.images.length === 0) && colorToImages.has(c)) {
          return { ...v, images: [...colorToImages.get(c)] }
        }
        return v
      })

      // Ensure category_id and subcategory_id are valid UUIDs or null
      let resolvedCategoryId = isValidUuid(form.category_id) ? form.category_id : null
      if (!resolvedCategoryId && categories.length > 0) {
        const dbCat = categories.find(c => isValidUuid(c.id) && (c.slug === form.product_type || c.id === form.category_id))
          || categories.find(c => isValidUuid(c.id))
        if (dbCat) resolvedCategoryId = dbCat.id
      }

      let resolvedSubcategoryId = isValidUuid(form.subcategory_id) ? form.subcategory_id : null
      if (!resolvedSubcategoryId && subcategories.length > 0) {
        const dbSub = subcategories.find(s => isValidUuid(s.id))
        if (dbSub) resolvedSubcategoryId = dbSub.id
      }

      // ============================================================
      // EXISTING MOBILE CASES SAVE FLOW (UNTOUCHED & PRESERVED)
      // ============================================================
      // Verify created_by ID against DB profiles table to prevent products_created_by_fkey error
      let validCreatedBy = null
      if (isValidUuid(user?.id)) {
        try {
          const { data: profileCheck } = await supabase.from('profiles').select('id').eq('id', user.id).single()
          if (profileCheck?.id) validCreatedBy = profileCheck.id
        } catch {
          validCreatedBy = null
        }
      }

      const getLocalProducts = () => {
        try {
          const stored = localStorage.getItem('wrapstore_custom_products_v1')
          return stored ? JSON.parse(stored) : []
        } catch {
          return []
        }
      }

      const saveLocalProduct = (p) => {
        const local = getLocalProducts()
        const idx = local.findIndex(item => item.id === p.id)
        if (idx !== -1) local[idx] = p
        else local.unshift(p)
        localStorage.setItem('wrapstore_custom_products_v1', JSON.stringify(local))
      }

      let createdCount = 0
      let imageUploadFailedCount = 0

      // In-memory batch upload cache to avoid uploading identical image files repeatedly across 10+ variants
      const batchUploadCache = new Map()

      // Iterate through variants and create EACH variant as a single standalone product
      for (let i = 0; i < effectiveVariants.length; i++) {
        const v = effectiveVariants[i]
        const targetId = (productId || prefillData?.id) && i === 0 ? (productId || prefillData?.id) : null
        const purchasePrice = 0
        const sellingPrice = Number(v.selling_price || 0)
        const mrpPrice = Number(v.mrp || 0)
        const quantity = Number(v.quantity || 0)

        // Assign unique color for THIS variant instance (null if no color chosen)
        const variantColor = v.color || v.color_variant || v.color_variants || null
        const variantColorHex = v.color_hex || (variantColor ? (colorHexMap[variantColor] || DEFAULT_COLOR_HEX[variantColor] || null) : null)

        // Assign unique model for THIS variant instance
        const variantModel = v.model || v.mobile_model || (selectedModels.length > 0 ? (selectedModels[i] || selectedModels[0]) : (form.mobile_model || null))

        // Assign mah for THIS variant instance if it's a power bank
        const variantMah = v.mah || (isPowerBank ? variantDraft.mah : null) || null

        // Assign strap_mm for THIS variant instance if it's a watch strap
        const variantStrapMm = v.strap_mm || (isWatchStrap ? variantDraft.strap_mm : null) || null

        // Assign pin_type for THIS variant instance if it's a cable
        const variantPinType = v.pin_type || (isCable ? variantDraft.pin_type : null) || null

        // Assign cable_type for THIS variant instance if it's a cable
        const variantCableType = v.cable_type || (isCable ? variantDraft.cable_type : null) || null

        const prodName = (targetId && v.name && v.name.trim()) ? v.name.trim() : (v.name && v.name.trim() ? v.name.trim() : generateProductName(v.name))

        const newProductPayload = {
          name: prodName,
          product_type: resolveProductType(),
          category_id: resolvedCategoryId,
          subcategory_id: resolvedSubcategoryId,
          mobile_brand: v.brand_name || form.mobile_brand || null,
          mobile_model: variantModel,
          color_variants: variantColor,
          color_hex: variantColorHex,
          mah: variantMah,
          strap_mm: variantStrapMm,
          pin_type: variantPinType,
          cable_type: variantCableType,
          collection: form.collection && form.collection.trim() ? form.collection.trim() : null,
          magsafe: isCable ? false : Boolean(form.magsafe),
          description: v.description || form.description || null,
          purchase_price: 0,
          selling_price: sellingPrice,
          mrp: mrpPrice,
          discount_percentage: Number(form.discount_percentage) || 0,
          gst_percentage: isNaN(Number(form.gst_percentage)) ? 0 : Number(form.gst_percentage),
          current_stock: quantity,
          min_stock_level: parseLowStockLimit(form.min_stock_level),
          approval_status: 'PENDING_APPROVAL',
        }
        const payload = targetId
          ? buildEditPayload(newProductPayload, { currentStatus: form.approval_status, isSuperAdmin })
          : newProductPayload

        if (validCreatedBy) {
          payload.created_by = validCreatedBy
        }

        let productUuid = null
        let isLocalFallback = false

        let data, error
        if (targetId) {
          const res = await supabase.from('products').update(payload).eq('id', targetId).select().single()
          data = res.data
          error = res.error
        } else {
          const res = await supabase.from('products').insert(payload).select().single()
          data = res.data
          error = res.error
        }

        if (error) {
          console.warn('DB Insert error for product variant:', error.message)
          // Strip foreign key or optional fields if DB rejected them
          let currentPayload = { ...payload }
          delete currentPayload.created_by

          if (error.message?.includes('magsafe') || error.code === 'PGRST204') {
            delete currentPayload.magsafe
          }
          if (error.message?.includes('mah') || error.code === 'PGRST204') {
            delete currentPayload.mah
          }
          if (error.message?.includes('strap_mm') || error.code === 'PGRST204') {
            delete currentPayload.strap_mm
          }
          if (error.message?.includes('pin_type') || error.code === 'PGRST204') {
            delete currentPayload.pin_type
          }
          if (error.message?.includes('cable_type') || error.code === 'PGRST204') {
            delete currentPayload.cable_type
          }
          if (error.message?.includes('mrp') || error.code === 'PGRST204') {
            delete currentPayload.mrp
            if (mrpPrice > 0 && !currentPayload.description?.includes('MRP:')) {
              currentPayload.description = currentPayload.description ? `${currentPayload.description}\n\nMRP: ₹${mrpPrice}` : `MRP: ₹${mrpPrice}`
            }
          }
          if (error.message?.includes('color_variants')) {
            delete currentPayload.color_variants
          }
          if (error.message?.includes('color_hex') || error.code === 'PGRST204') {
            delete currentPayload.color_hex
          }
          if (error.message?.includes('collection')) {
            delete currentPayload.collection
          }

          const retry = targetId
            ? await supabase.from('products').update(currentPayload).eq('id', targetId).select().single()
            : await supabase.from('products').insert(currentPayload).select().single()
          if (retry.error && targetId) {
            throw new Error(`Changes were not saved: ${retry.error.message}`)
          }
          if (retry.error) {
            const localUuid = `prod-local-${Date.now()}-${i}`
            const localRecord = {
              id: localUuid,
              product_id: `WS-${Math.floor(100000 + Math.random() * 900000)}`,
              ...currentPayload,
              mah: variantMah,
              strap_mm: variantStrapMm,
              pin_type: variantPinType,
              cable_type: variantCableType,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            }
            saveLocalProduct(localRecord)
            productUuid = localUuid
            isLocalFallback = true
          } else {
            data = retry.data
            productUuid = data?.id || `prod-local-${Date.now()}-${i}`
            // Also cache locally with mah, strap_mm, pin_type & cable_type
            saveLocalProduct({
              id: productUuid,
              product_id: data?.product_id || `WS-${Math.floor(100000 + Math.random() * 900000)}`,
              ...payload,
              ...(targetId ? data : {}),
              mah: variantMah,
              strap_mm: variantStrapMm,
              pin_type: variantPinType,
              cable_type: variantCableType,
              created_at: data?.created_at || new Date().toISOString(),
              updated_at: data?.updated_at || new Date().toISOString(),
            })
          }
        } else {
          productUuid = data?.id || `prod-local-${Date.now()}-${i}`
          // Cache locally with mah, strap_mm, pin_type & cable_type
          saveLocalProduct({
            id: productUuid,
            product_id: data?.product_id || `WS-${Math.floor(100000 + Math.random() * 900000)}`,
            ...payload,
            ...(targetId ? data : {}),
            mah: variantMah,
            strap_mm: variantStrapMm,
            pin_type: variantPinType,
            cable_type: variantCableType,
            created_at: data?.created_at || new Date().toISOString(),
            updated_at: data?.updated_at || new Date().toISOString(),
          })
        }

        if (!isLocalFallback && productUuid) {
          const costRes = await saveProductCost(supabase, {
            productId: productUuid,
            cost: v.purchase_price,
            isEdit: Boolean(targetId),
            userId: validCreatedBy,
          })
          if (costRes.error) {
            toast.error(`Product saved, but purchase cost was not: ${costRes.error}`, { duration: 8000 })
          }
        }

        if (targetId) {
          // Apply only the quantity change typed in the form, on top of the live stock
          const loadedStock = savedStockRef.current ?? form.current_stock ?? form.initial_stock
          const stockChange = stockChangeForEdit(loadedStock, v.quantity)
          if (stockChange) {
            const stockRes = await adjustProductStock({
              supabaseClient: supabase,
              productId: targetId,
              ...stockChange,
              currentStock: data.current_stock,
              reason: 'Quantity changed on product edit',
              performedBy: validCreatedBy,
            })
            if (stockRes.success) {
              savedStockRef.current = quantity
              await updateCombosAfterProductStockChange([targetId], supabase)
            } else {
              toast.error(`Product details saved, but stock was not changed: ${stockRes.error}`, { duration: 8000 })
            }
          }
        } else if (!isLocalFallback && productUuid && quantity > 0) {
          // Record initial stock movement
          const movementPayload = {
            product_id: productUuid,
            movement_type: 'INITIAL_STOCK',
            quantity: quantity,
            previous_stock: 0,
            new_stock: quantity,
            reason: 'Initial stock on product creation',
          }
          if (validCreatedBy) movementPayload.performed_by = validCreatedBy
          const movementRes = await supabase.from('inventory_movements').insert(movementPayload)
          if (movementRes.error && movementPayload.performed_by) {
            delete movementPayload.performed_by
            await supabase.from('inventory_movements').insert(movementPayload)
          }
        }

        // Upload images for this product variant
        // Priority order:
        // 1. Direct images explicitly attached to this variant instance
        // 2. Same-color variant fallback: If another variant with the exact same color has images, share that color's image
        // 3. Draft images fallback (if user uploaded images in the builder draft)
        // 4. Batch fallback (if user provided any image in this batch or product, ensure no variant gets an empty broken placeholder)
        let resolvedImgs = (v.images && v.images.length > 0) ? v.images : []

        if (resolvedImgs.length === 0 && variantColor) {
          const normColor = variantColor.trim().toLowerCase()
          const sameColorSibling = effectiveVariants.find(
            other => (other.color || other.color_variant || other.color_variants || '').trim().toLowerCase() === normColor && other.images && other.images.length > 0
          )
          if (sameColorSibling) {
            resolvedImgs = sameColorSibling.images
          }
        }

        if (resolvedImgs.length === 0 && variantDraft.images && variantDraft.images.length > 0) {
          resolvedImgs = variantDraft.images
        }

        if (resolvedImgs.length === 0 && !variantColor) {
          // For items without color variants (e.g. single universal accessory), fallback to any available image in this submission
          const anySiblingWithImgs = effectiveVariants.find(other => other.images && other.images.length > 0)
          if (anySiblingWithImgs) {
            resolvedImgs = anySiblingWithImgs.images
          } else if (images && images.length > 0) {
            resolvedImgs = images
          }
        }

        const targetImgs = targetId
          ? (v.images !== undefined ? v.images : (resolvedImgs || []))
          : resolvedImgs

        if (productUuid) {
          setUploadingImages(true)

          // 1. If updating an existing product (targetId), handle deletions, primary assignment, and uploads
          if (targetId) {
            const keepImageIds = (targetImgs || []).filter(img => img.existing && img.id).map(img => String(img.id))
            const keepUrls = (targetImgs || []).filter(img => img.existing && (img.preview || img.public_url)).map(img => img.preview || img.public_url)

            const { data: existingDbImages } = await supabase
              .from('product_images')
              .select('id, public_url, storage_path, is_primary')
              .eq('product_id', productUuid)

            const toRemove = (existingDbImages || []).filter(dbImg =>
              deletedImageIds.includes(dbImg.id) ||
              (!keepImageIds.includes(String(dbImg.id)) && !keepUrls.includes(dbImg.public_url))
            )

            if (toRemove.length > 0) {
              const removeIds = toRemove.map(r => r.id)

              // 1. Clean up physical files via Supabase Storage API safely
              const removePaths = toRemove.map(r => r.storage_path).filter(Boolean)
              if (removePaths.length > 0) {
                try {
                  // Only remove from storage if NO other product references the same storage_path
                  const { data: sharedUsage } = await supabase
                    .from('product_images')
                    .select('storage_path')
                    .in('storage_path', removePaths)
                    .neq('product_id', productUuid)

                  const sharedPathsSet = new Set((sharedUsage || []).map(r => r.storage_path))
                  const safeToRemove = removePaths.filter(p => !sharedPathsSet.has(p))

                  if (safeToRemove.length > 0) {
                    await supabase.storage.from('product-images').remove(safeToRemove)
                  }
                } catch (sErr) {
                  console.warn('Storage image removal note:', sErr)
                }
              }

              // 2. Delete rows from product_images table
              const { error: delErr } = await supabase.from('product_images').delete().in('id', removeIds)
              if (delErr) {
                console.warn('Direct product_images row deletion note:', delErr.message)
                // If a legacy DB trigger blocks direct row deletion with "Direct deletion from storage tables",
                // gracefully deactivate the image in the DB so it is completely unlinked and never loaded
                await supabase.from('product_images').update({
                  public_url: null,
                  storage_path: 'deleted',
                  is_primary: false,
                }).in('id', removeIds)
              }
            }

            // Determine surviving images in DB
            const remainingDbImages = (existingDbImages || []).filter(dbImg => !toRemove.some(r => r.id === dbImg.id))

            // Upload any newly added image files or URLs
            const newImagesToUpload = (targetImgs || []).filter(img => !img.existing)
            let newImageRecords = []
            if (newImagesToUpload.length > 0) {
              newImageRecords = await uploadImages(productUuid, newImagesToUpload, batchUploadCache, false)
              if (newImageRecords.length > 0) {
                // If there are no existing primary images, make the first new image primary
                if (remainingDbImages.length === 0 && newImageRecords[0]) {
                  newImageRecords[0].is_primary = true
                }
                const { error: insertImgErr } = await supabase.from('product_images').insert(newImageRecords)
                if (insertImgErr) {
                  console.error('Failed to insert product_images rows:', insertImgErr)
                  toast.error(`Database error adding image: ${insertImgErr.message}`)
                }
              }
            }

            // If primary image was removed and remaining images have no primary, set first remaining image as primary
            if (remainingDbImages.length > 0 && !remainingDbImages.some(r => r.is_primary) && !newImageRecords.some(r => r.is_primary)) {
              await supabase.from('product_images').update({ is_primary: true }).eq('id', remainingDbImages[0].id)
            }

            // Sync localStorage cache if used
            const localProds = getLocalProducts()
            const idx = localProds.findIndex(p => p.id === productUuid)
            if (idx !== -1) {
              localProds[idx].product_images = [
                ...remainingDbImages,
                ...newImageRecords
              ]
              localStorage.setItem('wrapstore_custom_products_v1', JSON.stringify(localProds))
            }
          } else {
            // Creating a new product or variant
            if (targetImgs && targetImgs.length > 0) {
              const newImageRecords = await uploadImages(productUuid, targetImgs, batchUploadCache, false)
              if (newImageRecords.length > 0) {
                const { error: insertImgErr } = await supabase.from('product_images').insert(newImageRecords)
                if (insertImgErr) {
                  console.error('Failed to insert product_images rows:', insertImgErr)
                  toast.error(`Image upload failed: ${insertImgErr.message}`)
                }
              } else {
                imageUploadFailedCount++
              }

              // Always sync local storage cache with product images
              const localProds = getLocalProducts()
              const idx = localProds.findIndex(p => p.id === productUuid)
              if (idx !== -1) {
                localProds[idx].product_images = [...(localProds[idx].product_images || []), ...newImageRecords]
                localStorage.setItem('wrapstore_custom_products_v1', JSON.stringify(localProds))
              }
            }
          }
          setUploadingImages(false)
        }

        createdCount++
      }

      if (imageUploadFailedCount > 0) {
        toast.error(`Products created, but ${imageUploadFailedCount} variant image(s) could not be uploaded due to network interruption. You can edit the products to attach images.`, { duration: 6000 })
      }
      if (isEdit && createdCount === 1) {
        toast.success(editStaysLive ? 'Product updated!' : 'Product updated and submitted for approval!')
      } else toast.success(createdCount === 1 ? '1 product submitted for approval!' : `${createdCount} products submitted for approval!`)

      if (onSave) onSave()
      else navigate('/products')
    } catch (err) {
      toast.error(err.message || 'Failed to save products')
      setUploadingImages(false)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={{ maxWidth: '1050px', margin: '0 auto', paddingBottom: '40px' }}>
      <div className="section-header" style={{ marginBottom: '20px' }}>
        <div>
          <div className="section-title">{productId ? 'Edit Product' : 'Add Product'}</div>
          <div className="section-subtitle">{productId ? 'Update product details' : 'Create new product listings'}</div>
        </div>
      </div>

      <div style={{ marginBottom: '20px' }}>
        <button className="btn btn-ghost" onClick={() => onSave ? onSave() : navigate('/products')}>
          <ArrowLeft size={14} /> Back to Products
        </button>
      </div>

      <form onSubmit={handleSubmit} id="add-product-form">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>

          {/* Basic Info */}
          <div className="card">
            <div className="card-header"><span className="card-title">Basic Information</span></div>
            <div className="card-body">
              <div className="form-group">
                <label className="form-label">Product Category <span className="required">*</span></label>
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  {activeCategories.map(cat => {
                    const slug = cat.slug || cat.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')
                    const isSelected = form.category_id === cat.id || form.product_type === slug || form.product_type === cat.id
                    return (
                      <label
                        key={cat.id || slug}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          padding: '9px 14px',
                          border: `2px solid ${isSelected ? 'var(--brand-black)' : 'var(--border-strong)'}`,
                          borderRadius: 'var(--radius)',
                          cursor: 'pointer',
                          fontSize: '13px',
                          fontWeight: 500,
                          transition: 'all var(--transition)',
                          background: isSelected ? '#f3f4f6' : 'white',
                        }}
                        onClick={() => handleCategorySelect(cat)}
                      >
                        <input
                          type="radio"
                          name="product_category"
                          value={cat.id}
                          checked={isSelected}
                          onChange={() => handleCategorySelect(cat)}
                          style={{ display: 'none' }}
                        />
                        <div style={{
                          width: '14px', height: '14px', borderRadius: '50%',
                          border: `2px solid ${isSelected ? 'var(--brand-black)' : 'var(--border-strong)'}`,
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                        }}>
                          {isSelected && <div style={{ width: '6px', height: '6px', borderRadius: '50%', background: 'var(--brand-black)' }} />}
                        </div>
                        {cat.name}
                      </label>
                    )
                  })}
                </div>
                {errors.product_type && <div className="form-error">{errors.product_type}</div>}
              </div>

              {/* Brand Compatibility & Category / Subcategory */}
              <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap', alignItems: 'flex-start', marginBottom: '24px' }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Brand Compatibility</label>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    {['Apple', 'Samsung', 'Universal'].map(b => (
                      <button
                        key={b}
                        type="button"
                        className={`btn btn-sm ${form.mobile_brand === b ? 'btn-primary' : 'btn-secondary'}`}
                        style={{ padding: '6px 12px', fontSize: '12px' }}
                        onClick={() => {
                          set('mobile_brand', b)
                          setSelectedModels([])
                        }}
                      >
                        {b}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="form-group" style={{ flex: '1 1 200px', marginBottom: 0 }}>
                  <label className="form-label">Category</label>
                  <select
                    id="category-select"
                    className="form-select"
                    value={form.category_id}
                    onChange={e => { set('category_id', e.target.value); set('subcategory_id', '') }}
                  >
                    <option value="">Select category...</option>
                    {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>

                <div className="form-group" style={{ flex: '1 1 200px', marginBottom: 0 }}>
                  <label className="form-label">Subcategory</label>
                  <select
                    id="subcategory-select"
                    className="form-select"
                    value={form.subcategory_id}
                    onChange={e => {
                      set('subcategory_id', e.target.value)
                      setSelectedModels([])
                    }}
                    disabled={!form.category_id || subcategories.length === 0}
                  >
                    <option value="">Select subcategory...</option>
                    {subcategories.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
              </div>



              {/* Product Variant Builder Section */}
              <hr style={{ margin: '24px 0', border: 'none', borderTop: '1px solid var(--border)' }} />

              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <h3 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>
                  Product Variant
                </h3>

                {/* Add Image (Multi Image Select) */}
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <label className="form-label" style={{ marginBottom: 0 }}>Add Image</label>
                      <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>(Multi Image Select)</span>
                    </div>

                    {variantDraft.images && variantDraft.images.length > 0 && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        {variantDraft.images.length > 1 && (
                          <button
                            type="button"
                            onClick={handleSplitImagesToVariants}
                            style={{
                              fontSize: '11px',
                              fontWeight: 700,
                              color: '#1d4ed8',
                              background: '#eff6ff',
                              border: '1px solid #bfdbfe',
                              borderRadius: '4px',
                              padding: '3px 8px',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                            title="Quickly create a separate product variant for each of the selected images"
                          >
                            ⚡ Add {variantDraft.images.length} variants (1 per image)
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={clearVariantImages}
                          style={{
                            fontSize: '11px',
                            color: 'var(--text-muted)',
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            textDecoration: 'underline',
                            padding: 0,
                          }}
                        >
                          Clear images
                        </button>
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <div
                      onClick={() => variantFileRef.current?.click()}
                      style={{
                        width: '96px',
                        height: '96px',
                        background: '#e5e7eb',
                        border: '2px dashed #9ca3af',
                        borderRadius: '8px',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                        textAlign: 'center',
                        padding: '6px',
                        transition: 'all 0.15s ease',
                      }}
                      title="Click to select images"
                    >
                      <Upload size={18} style={{ color: '#4b5563', marginBottom: '4px' }} />
                      <span style={{ fontSize: '10px', fontWeight: 700, color: '#374151', lineHeight: '1.2' }}>
                        (Multi Image Select)
                      </span>
                    </div>
                    <input
                      ref={variantFileRef}
                      type="file"
                      accept="image/*"
                      multiple
                      style={{ display: 'none' }}
                      onChange={handleVariantImageSelect}
                    />

                    {/* Draft Image Previews */}
                    {variantDraft.images && variantDraft.images.map(img => (
                      <div
                        key={img.id}
                        onClick={() => setPrimaryVariantImage(img.id)}
                        style={{
                          position: 'relative',
                          width: '96px',
                          height: '96px',
                          borderRadius: '8px',
                          overflow: 'hidden',
                          border: img.isPrimary ? '2px solid #10b981' : '1px solid var(--border-strong)',
                          background: '#ffffff',
                          cursor: 'pointer',
                        }}
                        title={img.isPrimary ? 'Primary thumbnail image' : 'Click to set as Primary thumbnail'}
                      >
                        <img src={img.preview} alt="variant-preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        {img.isPrimary && (
                          <span style={{
                            position: 'absolute',
                            bottom: '4px',
                            left: '4px',
                            background: '#10b981',
                            color: '#ffffff',
                            fontSize: '9px',
                            fontWeight: 800,
                            padding: '1px 5px',
                            borderRadius: '3px',
                            boxShadow: '0 1px 2px rgba(0,0,0,0.2)',
                          }}>
                            PRIMARY
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            removeVariantImage(img.id)
                          }}
                          style={{
                            position: 'absolute',
                            top: '4px',
                            right: '4px',
                            width: '20px',
                            height: '20px',
                            borderRadius: '50%',
                            background: 'rgba(0,0,0,0.7)',
                            color: '#ffffff',
                            border: 'none',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                          }}
                          title="Remove image"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Colour Variants, Model, mAh, Strap mm & Cable Specs Row */}
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: ((shouldShowColourVariants || isTemperedGlass) && (shouldShowModelSelection || isPowerBank || isWatchStrap || isCable))
                    ? 'repeat(auto-fit, minmax(320px, 1fr))'
                    : '1fr',
                  gap: '24px',
                  alignItems: 'flex-start',
                }}>
                  {/* Colour / Tempered Glass Variants Selection */}
                  {isTemperedGlass ? (
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <label className="form-label" style={{ marginBottom: 0 }}>
                          Variants
                        </label>
                      </div>
                      <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap', alignItems: 'center', background: '#fafafa', padding: '14px', borderRadius: 'var(--radius)', border: '1px solid var(--border)' }}>
                        {/* 1st Selection: Dropdown for Border / Borderless */}
                        <div style={{ flex: '0 1 200px' }}>
                          <label className="form-label" style={{ fontSize: '12px', marginBottom: '6px', color: 'var(--text-muted)' }}>
                            Border Option
                          </label>
                          <select
                            className="form-select"
                            value={temperedBorder}
                            onChange={e => setTemperedBorder(e.target.value)}
                            style={{ fontSize: '13px', height: '38px', background: '#ffffff' }}
                          >
                            <option value="Border">Border</option>
                            <option value="Borderless">Borderless</option>
                          </select>
                        </div>

                        {/* 2nd Selection: Privacy Selection Buttons */}
                        <div style={{ flex: '1 1 340px' }}>
                          <label className="form-label" style={{ fontSize: '12px', marginBottom: '6px', color: 'var(--text-muted)' }}>
                            Privacy Option
                          </label>
                          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                            {['Normal', '360 Degree privacy', 'Matte Privacy'].map(type => {
                              const isSelected = temperedPrivacy === type
                              return (
                                <button
                                  key={type}
                                  type="button"
                                  onClick={() => setTemperedPrivacy(type)}
                                  style={{
                                    fontSize: '12px',
                                    padding: '7px 14px',
                                    borderRadius: 'var(--radius-full)',
                                    border: isSelected ? '1.5px solid #111827' : '1px solid #d1d5db',
                                    background: isSelected ? '#111827' : '#ffffff',
                                    color: isSelected ? '#ffffff' : '#374151',
                                    fontWeight: isSelected ? 700 : 500,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    transition: 'all 0.15s ease',
                                    boxShadow: isSelected ? '0 2px 4px rgba(0,0,0,0.08)' : 'none',
                                  }}
                                >
                                  {isSelected && <span style={{ fontSize: '11px', fontWeight: 800 }}>✓</span>}
                                  {type}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : shouldShowColourVariants ? (
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <div style={{ marginBottom: '8px' }}>
                        <label className="form-label" style={{ marginBottom: 0 }}>
                          Colour Variants
                        </label>
                      </div>

                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                        {availableColors.map(color => {
                          const isSelected = variantDraft.color === color
                          const hex = colorHexMap[color] || DEFAULT_COLOR_HEX[color]
                          const isLight = hex && (hex.toLowerCase() === '#ffffff' || hex.toLowerCase() === '#fff' || hex.toLowerCase() === '#e5e7eb')
                          return (
                            <button
                              key={color}
                              type="button"
                              onClick={() => {
                                setVariantDraft(prev => ({ ...prev, color: prev.color === color ? '' : color }))
                              }}
                              style={{
                                fontSize: '12px',
                                padding: '6px 14px',
                                borderRadius: 'var(--radius-full)',
                                border: isSelected ? '1.5px solid #111827' : '1px solid #d1d5db',
                                background: isSelected ? '#111827' : '#ffffff',
                                color: isSelected ? '#ffffff' : '#374151',
                                fontWeight: isSelected ? 700 : 500,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                transition: 'all 0.15s ease',
                                boxShadow: isSelected ? '0 2px 4px rgba(0,0,0,0.08)' : 'none',
                              }}
                            >
                              {hex && (
                                <span
                                  style={{
                                    width: '10px',
                                    height: '10px',
                                    borderRadius: '50%',
                                    backgroundColor: hex,
                                    border: isLight
                                      ? '1px solid #9ca3af'
                                      : (isSelected ? '1px solid rgba(255,255,255,0.7)' : '1px solid rgba(0,0,0,0.15)'),
                                    display: 'inline-block',
                                    flexShrink: 0,
                                  }}
                                />
                              )}
                              {isSelected && <span style={{ fontSize: '11px', fontWeight: 800 }}>✓</span>}
                              {color}
                            </button>
                          )
                        })}

                        {/* + Add New Button / Inline Dual Inputs */}
                        {showAddColorInput ? (
                          <div
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '8px',
                              padding: '5px 10px',
                              borderRadius: '8px',
                              background: '#f8fafc',
                              border: '1.5px solid #cbd5e1',
                              boxShadow: '0 2px 6px rgba(0, 0, 0, 0.05)',
                              flexWrap: 'wrap',
                            }}
                          >
                            {/* 1. #Hex Code Input with Visual Swatch Picker */}
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <label
                                style={{
                                  fontSize: '11px',
                                  fontWeight: 700,
                                  color: '#475569',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                #Hex:
                              </label>
                              <input
                                type="color"
                                value={/^#[0-9A-Fa-f]{6}$/.test(newColorHex) ? newColorHex : '#111827'}
                                onChange={e => setNewColorHex(e.target.value.toUpperCase())}
                                title="Pick color swatch"
                                style={{
                                  width: '26px',
                                  height: '28px',
                                  padding: 0,
                                  border: '1px solid #cbd5e1',
                                  borderRadius: '4px',
                                  cursor: 'pointer',
                                  background: 'none',
                                }}
                              />
                              <input
                                type="text"
                                className="form-input"
                                placeholder="#Hex code"
                                value={newColorHex}
                                onChange={e => setNewColorHex(e.target.value)}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault()
                                    if (newColorHex.trim() && !newColorName.trim()) {
                                      colorNameInputRef.current?.focus()
                                    } else {
                                      handleAddCustomColor()
                                    }
                                  }
                                }}
                                style={{
                                  fontSize: '12px',
                                  padding: '4px 8px',
                                  width: '95px',
                                  height: '28px',
                                  fontFamily: 'monospace',
                                  fontWeight: 600,
                                }}
                              />
                            </div>

                            {/* 2. Color Name Input */}
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <label
                                style={{
                                  fontSize: '11px',
                                  fontWeight: 700,
                                  color: '#475569',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                Name:
                              </label>
                              <input
                                ref={colorNameInputRef}
                                type="text"
                                className="form-input"
                                placeholder="Color name"
                                value={newColorName}
                                onChange={e => setNewColorName(e.target.value)}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault()
                                    handleAddCustomColor()
                                  }
                                }}
                                autoFocus
                                style={{
                                  fontSize: '12px',
                                  padding: '4px 8px',
                                  width: '135px',
                                  height: '28px',
                                }}
                              />
                            </div>

                            {/* Add & Cancel Buttons */}
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={handleAddCustomColor}
                                style={{ padding: '4px 10px', fontSize: '12px', height: '28px', whiteSpace: 'nowrap' }}
                              >
                                Add
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                onClick={() => {
                                  setShowAddColorInput(false)
                                  setNewColorHex('#111827')
                                  setNewColorName('')
                                }}
                                style={{ padding: '4px 6px', fontSize: '12px', height: '28px', color: '#64748b' }}
                                title="Cancel"
                              >
                                ✕
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setNewColorHex('#111827')
                              setNewColorName('')
                              setShowAddColorInput(true)
                            }}
                            style={{
                              fontSize: '12px',
                              padding: '6px 14px',
                              borderRadius: 'var(--radius-full)',
                              border: '1.5px dashed #9ca3af',
                              background: '#f9fafb',
                              color: '#4b5563',
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              transition: 'all 0.15s ease',
                            }}
                          >
                            + Add New
                          </button>
                        )}
                      </div>

                      {/* Selected colour shown below colors */}
                      {variantDraft.color && (
                        <div style={{
                          marginTop: '8px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          fontSize: '12px',
                          fontWeight: 700,
                          color: '#10b981',
                        }}>
                          {colorHexMap[variantDraft.color] && (
                            <span
                              style={{
                                width: '10px',
                                height: '10px',
                                borderRadius: '50%',
                                backgroundColor: colorHexMap[variantDraft.color],
                                border: '1px solid rgba(0,0,0,0.15)',
                                display: 'inline-block',
                              }}
                            />
                          )}
                          <span>
                            ✓ {variantDraft.color}
                            {colorHexMap[variantDraft.color] ? ` (${colorHexMap[variantDraft.color]})` : ''}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : null}

                  {/* Model Selection Row / Column next to Colour Variant */}
                  {shouldShowModelSelection && (
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <label className="form-label" style={{ marginBottom: 0 }}>
                          Model <span className="required">*</span>
                        </label>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          {parseModels(variantDraft.model).length > 0 && (
                            <button
                              type="button"
                              id="clear-all-models-btn"
                              onClick={clearAllModels}
                              style={{
                                background: 'none',
                                border: 'none',
                                color: 'var(--text-muted)',
                                fontSize: '11px',
                                cursor: 'pointer',
                                textDecoration: 'underline',
                                padding: 0,
                              }}
                            >
                              Clear all
                            </button>
                          )}
                          {parseModels(variantDraft.model).length > 0 && (
                            <span id="selected-models-count" style={{ fontSize: '12px', fontWeight: 700, color: '#10b981' }}>
                              ✓ {parseModels(variantDraft.model).length === 1 ? parseModels(variantDraft.model)[0] : `${parseModels(variantDraft.model).length} Models Selected`}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Selected Models Badges Display */}
                      <div
                        id="selected-models-container"
                        style={{
                          background: '#ffffff',
                          minHeight: '38px',
                          border: !variantDraft.model && errors.mobile_model ? '1.5px solid var(--danger)' : '1px solid var(--border-strong)',
                          borderRadius: 'var(--radius)',
                          padding: '6px 10px',
                          display: 'flex',
                          flexWrap: 'wrap',
                          gap: '6px',
                          alignItems: 'center',
                          marginBottom: '8px',
                        }}
                      >
                        {parseModels(variantDraft.model).length === 0 ? (
                          <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
                            Click pills below or choose from dropdown to select models (multiple allowed)
                          </span>
                        ) : (
                          parseModels(variantDraft.model).map(m => (
                            <span
                              key={m}
                              id={`selected-badge-${m.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                background: '#111827',
                                color: '#ffffff',
                                padding: '3px 9px',
                                borderRadius: 'var(--radius-full)',
                                fontSize: '12px',
                                fontWeight: 600,
                              }}
                            >
                              <span>✓ {m}</span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  toggleModel(m)
                                }}
                                style={{
                                  background: 'none',
                                  border: 'none',
                                  color: '#d1d5db',
                                  cursor: 'pointer',
                                  padding: 0,
                                  fontSize: '13px',
                                  lineHeight: 1,
                                  display: 'flex',
                                  alignItems: 'center',
                                }}
                                title={`Remove ${m}`}
                              >
                                ×
                              </button>
                            </span>
                          ))
                        )}
                      </div>

                      {/* Model Dropdown to quickly pick additional models */}
                      <select
                        id="model-dropdown-select"
                        className="form-select"
                        value=""
                        onChange={e => {
                          if (e.target.value) {
                            toggleModel(e.target.value)
                            e.target.value = ''
                          }
                        }}
                        style={{
                          background: '#ffffff',
                          fontSize: '13px',
                          height: '38px',
                          marginBottom: '8px',
                          color: '#374151',
                        }}
                      >
                        <option value="">+ Add model from dropdown...</option>
                        {modelOptions
                          .filter(m => !isModelSelected(m, variantDraft.model))
                          .map(m => (
                            <option key={m} value={m}>{m}</option>
                          ))}
                      </select>

                      {/* Quick Series & Model Select Pills */}
                      {seriesOptions.length > 1 && (
                        <div style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px',
                          background: '#fafafa',
                          padding: '10px 12px',
                          borderRadius: 'var(--radius)',
                          border: '1px solid var(--border)',
                        }}>
                          {/* Series Quick Filter */}
                          <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', alignItems: 'center' }}>
                            <span style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em', marginRight: '4px' }}>
                              Series:
                            </span>
                            {seriesOptions.map((series, idx) => {
                              const isSeriesActive = activeSeriesIdx === idx
                              return (
                                <button
                                  key={idx}
                                  id={`series-btn-${idx}`}
                                  type="button"
                                  onClick={() => setActiveSeriesIdx(idx)}
                                  style={{
                                    fontSize: '11px',
                                    padding: '3px 8px',
                                    borderRadius: 'var(--radius-full)',
                                    border: isSeriesActive ? '1px solid #111827' : '1px solid #d1d5db',
                                    background: isSeriesActive ? '#111827' : '#ffffff',
                                    color: isSeriesActive ? '#ffffff' : '#374151',
                                    fontWeight: isSeriesActive ? 700 : 500,
                                    cursor: 'pointer',
                                    transition: 'all 0.15s ease',
                                  }}
                                >
                                  {series.label.replace(' Series', '').replace(' Models', '')}
                                </button>
                              )
                            })}
                          </div>

                          {/* Line separating below Series */}
                          <div style={{ width: '100%', height: '1px', background: 'var(--border)', margin: '4px 0' }} />

                          {/* Variant Label, Quick Series Toggle & Quick Model Pills */}
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                VARIANT (SELECT MULTIPLE):
                              </span>
                              {activeSeriesIdx >= 0 && seriesOptions[activeSeriesIdx] && (
                                <button
                                  type="button"
                                  id="toggle-series-selection-btn"
                                  onClick={() => handleSeriesToggle(seriesOptions[activeSeriesIdx]?.filter || (() => []))}
                                  style={{
                                    background: 'none',
                                    border: 'none',
                                    color: 'var(--brand-black, #111827)',
                                    fontSize: '10px',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    textDecoration: 'underline',
                                    padding: 0,
                                  }}
                                >
                                  {(seriesOptions[activeSeriesIdx]?.filter() || []).length > 0 &&
                                    (seriesOptions[activeSeriesIdx]?.filter() || []).every(m => isModelSelected(m, variantDraft.model))
                                    ? 'Deselect series'
                                    : 'Select all in series'}
                                </button>
                              )}
                            </div>

                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center', maxHeight: '130px', overflowY: 'auto' }}>
                              {(seriesOptions[activeSeriesIdx]?.filter() || modelOptions).map(m => {
                                const isSelected = isModelSelected(m, variantDraft.model)
                                const displayName = (m === 'iPhone Duo' || m === 'Duo') ? 'Duo' : m
                                return (
                                  <button
                                    key={m}
                                    id={`model-pill-${m.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                                    type="button"
                                    onClick={() => toggleModel(m)}
                                    style={{
                                      fontSize: '11px',
                                      padding: '4px 10px',
                                      borderRadius: 'var(--radius-full)',
                                      border: isSelected ? '1.5px solid #111827' : '1px solid #d1d5db',
                                      background: isSelected ? '#111827' : '#ffffff',
                                      color: isSelected ? '#ffffff' : '#374151',
                                      fontWeight: isSelected ? 700 : 500,
                                      cursor: 'pointer',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                      transition: 'all 0.15s ease',
                                      boxShadow: isSelected ? '0 2px 4px rgba(0,0,0,0.08)' : 'none',
                                    }}
                                  >
                                    {isSelected && <span style={{ fontSize: '10px', fontWeight: 800 }}>✓</span>}
                                    {displayName}
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* mAh Selection for Power Bank */}
                  {isPowerBank && (
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <label className="form-label" style={{ marginBottom: 0 }}>
                          mah <span className="required">*</span>
                        </label>
                        {variantDraft.mah && (
                          <span style={{ fontSize: '12px', fontWeight: 700, color: '#10b981' }}>
                            ✓ {variantDraft.mah}
                          </span>
                        )}
                      </div>

                      {/* mAh Dropdown */}
                      <select
                        className="form-select"
                        id="powerbank-mah-select"
                        value={variantDraft.mah || ''}
                        onChange={e => setVariantDraft(prev => ({ ...prev, mah: e.target.value }))}
                        style={{
                          background: '#ffffff',
                          fontSize: '13px',
                          height: '38px',
                          marginBottom: '8px',
                          border: !variantDraft.mah && errors.mah ? '1.5px solid var(--danger)' : undefined,
                        }}
                      >
                        <option value="">Select mah...</option>
                        {MAH_OPTIONS.map(opt => (
                          <option key={opt} value={opt}>{opt}</option>
                        ))}
                      </select>

                      {/* Quick Select mAh Pills */}
                      <div style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                        background: '#fafafa',
                        padding: '10px 12px',
                        borderRadius: 'var(--radius)',
                        border: '1px solid var(--border)',
                      }}>
                        <span style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                          Types:
                        </span>
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                          {MAH_OPTIONS.map(type => {
                            const isSelected = variantDraft.mah === type
                            return (
                              <button
                                key={type}
                                type="button"
                                onClick={() => setVariantDraft(prev => ({ ...prev, mah: prev.mah === type ? '' : type }))}
                                style={{
                                  fontSize: '12px',
                                  padding: '5px 12px',
                                  borderRadius: 'var(--radius-full)',
                                  border: isSelected ? '1.5px solid #111827' : '1px solid #d1d5db',
                                  background: isSelected ? '#111827' : '#ffffff',
                                  color: isSelected ? '#ffffff' : '#374151',
                                  fontWeight: isSelected ? 700 : 500,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  transition: 'all 0.15s ease',
                                  boxShadow: isSelected ? '0 2px 4px rgba(0,0,0,0.08)' : 'none',
                                }}
                              >
                                {isSelected && <span style={{ fontSize: '11px', fontWeight: 800 }}>✓</span>}
                                {type}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Strap mm Selection for Watch Strap */}
                  {isWatchStrap && (
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <div style={{ marginBottom: '8px' }}>
                        <label className="form-label" style={{ marginBottom: 0 }}>
                          Strap mm <span className="required">*</span>
                        </label>
                      </div>

                      {/* Strap mm Dropdown */}
                      <select
                        className="form-select"
                        id="watchstrap-mm-select"
                        value={variantDraft.strap_mm || ''}
                        onChange={e => setVariantDraft(prev => ({ ...prev, strap_mm: e.target.value }))}
                        style={{
                          background: '#ffffff',
                          fontSize: '13px',
                          height: '38px',
                          marginBottom: '8px',
                          border: !variantDraft.strap_mm && errors.strap_mm ? '1.5px solid var(--danger)' : undefined,
                        }}
                      >
                        <option value="">Select Strap mm...</option>
                        {STRAP_MM_OPTIONS.map(opt => (
                          <option key={opt} value={opt}>{opt} mm</option>
                        ))}
                      </select>

                      {/* Quick Select Strap mm Pills */}
                      <div style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                        background: '#fafafa',
                        padding: '10px 12px',
                        borderRadius: 'var(--radius)',
                        border: '1px solid var(--border)',
                      }}>
                        <span style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                          Sizes (mm):
                        </span>
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                          {STRAP_MM_OPTIONS.map(size => {
                            const isSelected = variantDraft.strap_mm === size
                            return (
                              <button
                                key={size}
                                type="button"
                                onClick={() => setVariantDraft(prev => ({ ...prev, strap_mm: prev.strap_mm === size ? '' : size }))}
                                style={{
                                  fontSize: '12px',
                                  padding: '5px 12px',
                                  borderRadius: 'var(--radius-full)',
                                  border: isSelected ? '1.5px solid #111827' : '1px solid #d1d5db',
                                  background: isSelected ? '#111827' : '#ffffff',
                                  color: isSelected ? '#ffffff' : '#374151',
                                  fontWeight: isSelected ? 700 : 500,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  transition: 'all 0.15s ease',
                                  boxShadow: isSelected ? '0 2px 4px rgba(0,0,0,0.08)' : 'none',
                                }}
                              >
                                {isSelected && <span style={{ fontSize: '11px', fontWeight: 800 }}>✓</span>}
                                {size}
                              </button>
                            )
                          })}
                        </div>

                        {/* Selected Strap mm shown below sizes */}
                        {variantDraft.strap_mm && (
                          <div style={{
                            marginTop: '4px',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px',
                            fontSize: '12px',
                            fontWeight: 700,
                            color: '#10b981',
                          }}>
                            <span>✓ {variantDraft.strap_mm} mm</span>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Pin Type & Cable Type Selection for Cables */}
                  {isCable && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                      {/* 1. Pin Type Selection */}
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                          <label className="form-label" style={{ marginBottom: 0 }}>
                            Pin Type <span className="required">*</span>
                          </label>
                        </div>

                        {/* Pin Type Dropdown */}
                        <select
                          className="form-select"
                          id="cable-pin-type-select"
                          value={variantDraft.pin_type || ''}
                          onChange={e => setVariantDraft(prev => ({ ...prev, pin_type: e.target.value }))}
                          style={{
                            background: '#ffffff',
                            fontSize: '13px',
                            height: '38px',
                            marginBottom: '8px',
                            border: !variantDraft.pin_type && errors.pin_type ? '1.5px solid var(--danger)' : undefined,
                          }}
                        >
                          <option value="">Select Pin Type...</option>
                          {PIN_TYPE_OPTIONS.map(opt => (
                            <option key={opt} value={opt}>{opt}</option>
                          ))}
                        </select>

                        {/* Quick Select Pin Type Pills */}
                        <div style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px',
                          background: '#fafafa',
                          padding: '10px 12px',
                          borderRadius: 'var(--radius)',
                          border: '1px solid var(--border)',
                        }}>
                          <span style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                            Pin Options:
                          </span>
                          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                            {PIN_TYPE_OPTIONS.map(type => {
                              const isSelected = variantDraft.pin_type === type
                              return (
                                <button
                                  key={type}
                                  type="button"
                                  onClick={() => setVariantDraft(prev => ({ ...prev, pin_type: prev.pin_type === type ? '' : type }))}
                                  style={{
                                    fontSize: '12px',
                                    padding: '5px 12px',
                                    borderRadius: 'var(--radius-full)',
                                    border: isSelected ? '1.5px solid #111827' : '1px solid #d1d5db',
                                    background: isSelected ? '#111827' : '#ffffff',
                                    color: isSelected ? '#ffffff' : '#374151',
                                    fontWeight: isSelected ? 700 : 500,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    transition: 'all 0.15s ease',
                                    boxShadow: isSelected ? '0 2px 4px rgba(0,0,0,0.08)' : 'none',
                                  }}
                                >
                                  {isSelected && <span style={{ fontSize: '11px', fontWeight: 800 }}>✓</span>}
                                  {type}
                                </button>
                              )
                            })}
                          </div>

                          {/* Selected Pin Type preview */}
                          {variantDraft.pin_type && (
                            <div style={{
                              marginTop: '4px',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontSize: '12px',
                              fontWeight: 700,
                              color: '#10b981',
                            }}>
                              <span>✓ {variantDraft.pin_type}</span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* 2. Cable Type Selection */}
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                          <label className="form-label" style={{ marginBottom: 0 }}>
                            Cable Type <span className="required">*</span>
                          </label>
                        </div>

                        {/* Cable Type Dropdown */}
                        <select
                          className="form-select"
                          id="cable-type-select"
                          value={variantDraft.cable_type || ''}
                          onChange={e => setVariantDraft(prev => ({ ...prev, cable_type: e.target.value }))}
                          style={{
                            background: '#ffffff',
                            fontSize: '13px',
                            height: '38px',
                            marginBottom: '8px',
                            border: !variantDraft.cable_type && errors.cable_type ? '1.5px solid var(--danger)' : undefined,
                          }}
                        >
                          <option value="">Select Cable Type...</option>
                          {CABLE_TYPE_OPTIONS.map(opt => (
                            <option key={opt} value={opt}>{opt}</option>
                          ))}
                        </select>

                        {/* Quick Select Cable Type Pills */}
                        <div style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px',
                          background: '#fafafa',
                          padding: '10px 12px',
                          borderRadius: 'var(--radius)',
                          border: '1px solid var(--border)',
                        }}>
                          <span style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                            Cable Material / Form:
                          </span>
                          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                            {CABLE_TYPE_OPTIONS.map(type => {
                              const isSelected = variantDraft.cable_type === type
                              return (
                                <button
                                  key={type}
                                  type="button"
                                  onClick={() => setVariantDraft(prev => ({ ...prev, cable_type: prev.cable_type === type ? '' : type }))}
                                  style={{
                                    fontSize: '12px',
                                    padding: '5px 12px',
                                    borderRadius: 'var(--radius-full)',
                                    border: isSelected ? '1.5px solid #111827' : '1px solid #d1d5db',
                                    background: isSelected ? '#111827' : '#ffffff',
                                    color: isSelected ? '#ffffff' : '#374151',
                                    fontWeight: isSelected ? 700 : 500,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    transition: 'all 0.15s ease',
                                    boxShadow: isSelected ? '0 2px 4px rgba(0,0,0,0.08)' : 'none',
                                  }}
                                >
                                  {isSelected && <span style={{ fontSize: '11px', fontWeight: 800 }}>✓</span>}
                                  {type}
                                </button>
                              )
                            })}
                          </div>

                          {/* Selected Cable Type preview */}
                          {variantDraft.cable_type && (
                            <div style={{
                              marginTop: '4px',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontSize: '12px',
                              fontWeight: 700,
                              color: '#10b981',
                            }}>
                              <span>✓ {variantDraft.cable_type}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Collection & MagSafe Row */}
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '32px', marginTop: '16px', flexWrap: 'wrap' }}>
                  {/* Collection Input */}
                  <div className="form-group" style={{ flex: '1 1 340px', maxWidth: '400px', marginBottom: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <label className="form-label" style={{ marginBottom: 0 }}>
                        Collection
                      </label>
                    </div>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. Summer Collection, Anime Series, Leather Edition..."
                      value={form.collection || ''}
                      onChange={e => setForm(prev => ({ ...prev, collection: e.target.value }))}
                      style={{ background: '#ffffff', width: '100%' }}
                    />
                  </div>

                  {/* MagSafe Radio Options (Hidden for Cables) */}
                  {!isCable && (
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', marginBottom: '8px' }}>
                        <label className="form-label" style={{ marginBottom: 0 }}>
                          MagSafe
                        </label>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '20px', height: '38px' }}>
                        <label
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '8px',
                            cursor: 'pointer',
                            fontSize: '14px',
                            fontWeight: 500,
                            color: 'var(--text-primary)',
                            userSelect: 'none',
                          }}
                        >
                          <input
                            type="radio"
                            name="magsafe"
                            value="Yes"
                            checked={form.magsafe === true}
                            onChange={() => setForm(prev => ({ ...prev, magsafe: true }))}
                            style={{
                              cursor: 'pointer',
                              accentColor: 'var(--brand-black, #111827)',
                              width: '16px',
                              height: '16px',
                              margin: 0,
                            }}
                          />
                          <span>Yes</span>
                        </label>

                        <label
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '8px',
                            cursor: 'pointer',
                            fontSize: '14px',
                            fontWeight: 500,
                            color: 'var(--text-primary)',
                            userSelect: 'none',
                          }}
                        >
                          <input
                            type="radio"
                            name="magsafe"
                            value="No"
                            checked={form.magsafe === false}
                            onChange={() => setForm(prev => ({ ...prev, magsafe: false }))}
                            style={{
                              cursor: 'pointer',
                              accentColor: 'var(--brand-black, #111827)',
                              width: '16px',
                              height: '16px',
                              margin: 0,
                            }}
                          />
                          <span>No</span>
                        </label>
                      </div>
                    </div>
                  )}
                </div>

                {/* Product Details Section Heading */}
                <h3 style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)', margin: '12px 0 4px 0' }}>
                  Product details
                </h3>

                {/* Name, Brand Name & Description Row */}
                <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
                  <div className="form-group" style={{ flex: '1 1 200px', marginBottom: 0 }}>
                    <label className="form-label">Name</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="Variant Name"
                      value={variantDraft.name}
                      onChange={e => {
                        const val = e.target.value
                        setVariantDraft(prev => ({ ...prev, name: val }))
                        if (productId || prefillData) {
                          setForm(prev => ({ ...prev, name: val }))
                        }
                      }}
                    />
                  </div>
                  {isAccessoriesCategory && (
                    <div className="form-group" style={{ flex: '1 1 180px', marginBottom: 0 }}>
                      <label className="form-label">Brand Name</label>
                      <input
                        type="text"
                        className="form-input"
                        placeholder="Brand Name (e.g., Anker, Spigen)"
                        value={variantDraft.brand_name || ''}
                        onChange={e => setVariantDraft(prev => ({ ...prev, brand_name: e.target.value }))}
                      />
                    </div>
                  )}
                  <div className="form-group" style={{ flex: '2 1 260px', marginBottom: 0 }}>
                    <label className="form-label">Description</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="Variant description..."
                      value={variantDraft.description}
                      onChange={e => setVariantDraft(prev => ({ ...prev, description: e.target.value }))}
                    />
                  </div>
                </div>

                {/* MRP & Selling Price Row */}
                <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
                  <div className="form-group" style={{ flex: '1 1 180px', marginBottom: 0 }}>
                    <label className="form-label">MRP</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      className="form-input"
                      placeholder="0.00"
                      value={variantDraft.mrp}
                      onChange={e => setVariantDraft(prev => ({ ...prev, mrp: e.target.value }))}
                    />
                  </div>
                  <div className="form-group" style={{ flex: '1 1 180px', marginBottom: 0 }}>
                    <label className="form-label">Selling Price</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      className="form-input"
                      placeholder="0.00"
                      value={variantDraft.selling_price}
                      onChange={e => setVariantDraft(prev => ({ ...prev, selling_price: e.target.value }))}
                    />
                  </div>
                  <div className="form-group" style={{ flex: '1 1 180px', marginBottom: 0 }}>
                    <label className="form-label">Purchase Cost <span style={{ fontWeight: 400, color: 'var(--text-muted)', fontSize: 11 }}>(staff only)</span></label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      id="purchase-cost-input"
                      className="form-input"
                      placeholder="What you paid per piece"
                      value={variantDraft.purchase_price === '0' ? '' : variantDraft.purchase_price}
                      onChange={e => setVariantDraft(prev => ({ ...prev, purchase_price: e.target.value }))}
                    />
                    {(() => {
                      const m = marginFor(variantDraft.purchase_price, variantDraft.selling_price)
                      if (!m) return <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>Never shown on the website.</div>
                      return (
                        <div style={{ fontSize: 12, marginTop: 4, fontWeight: 600, color: m.amount < 0 ? '#dc2626' : '#059669' }}>
                          {m.amount < 0 ? 'Loss' : 'Profit'} ₹{Math.abs(m.amount).toLocaleString('en-IN')} per piece · {m.percent}% margin
                        </div>
                      )
                    })()}
                  </div>
                </div>

                {/* Quantity Row */}
                <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
                  <div className="form-group" style={{ flex: '0 1 200px', marginBottom: 0 }}>
                    <label className="form-label">Quantity</label>
                    <input
                      type="number"
                      min="0"
                      className="form-input"
                      placeholder="0"
                      value={variantDraft.quantity}
                      onChange={e => setVariantDraft(prev => ({ ...prev, quantity: e.target.value }))}
                    />
                  </div>
                  <div className="form-group" style={{ flex: '0 1 240px', marginBottom: 0 }}>
                    <label className="form-label">Low-stock Alert At</label>
                    <input
                      type="number"
                      min="0"
                      id="low-stock-limit-input"
                      className="form-input"
                      placeholder="5"
                      value={form.min_stock_level ?? ''}
                      onChange={e => setForm(prev => ({ ...prev, min_stock_level: e.target.value }))}
                    />
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                      Shows as "Low stock" at or below this. 0 turns the alert off.
                    </div>
                  </div>
                </div>

                {/* Add Product Variant Button */}
                <div style={{ display: 'flex', justifyContent: 'center', margin: '16px 0 8px 0' }}>
                  <button
                    type="button"
                    id="add-product-variant-btn"
                    onClick={handleAddOrUpdateVariant}
                    style={{
                      padding: '9px 22px',
                      fontSize: '13px',
                      fontWeight: 700,
                      borderRadius: 'var(--radius)',
                      border: '1.5px solid #111827',
                      background: '#ffffff',
                      color: '#111827',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    {editingVariantId ? '✓ Update Product Variant' : '+ Add Product Variant'}
                  </button>
                </div>

                {/* Product Variants List Table */}
                <div style={{
                  border: '1px solid var(--border-strong)',
                  borderRadius: 'var(--radius)',
                  overflow: 'hidden',
                  background: '#ffffff',
                  marginTop: '8px',
                }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px', textAlign: 'left' }}>
                    <thead>
                      <tr style={{ background: '#f9fafb', borderBottom: '2px solid var(--border-strong)', color: '#111827', fontWeight: 700 }}>
                        <th style={{ padding: '12px 14px' }}>Product Image</th>
                        <th style={{ padding: '12px 14px' }}>Product Name</th>
                        {(shouldShowColourVariants || isTemperedGlass) && (
                          <th style={{ padding: '12px 14px' }}>{isTemperedGlass ? 'Variant' : 'Colour Variant'}</th>
                        )}
                        {shouldShowModelSelection && (
                          <th style={{ padding: '12px 14px' }}>Model</th>
                        )}
                        {isPowerBank && (
                          <th style={{ padding: '12px 14px' }}>mah</th>
                        )}
                        {isWatchStrap && (
                          <th style={{ padding: '12px 14px' }}>Strap mm</th>
                        )}
                        {isCable && (
                          <>
                            <th style={{ padding: '12px 14px' }}>Pin Type</th>
                            <th style={{ padding: '12px 14px' }}>Cable Type</th>
                          </>
                        )}
                        <th style={{ padding: '12px 14px' }}>MRP</th>
                        <th style={{ padding: '12px 14px' }}>Selling Price</th>
                        <th style={{ padding: '12px 14px' }}>Quantity</th>
                        <th style={{ padding: '12px 14px', textAlign: 'right' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {variantsList.length === 0 ? (
                        <tr>
                          <td colSpan={5 + ((shouldShowColourVariants || isTemperedGlass) ? 1 : 0) + (shouldShowModelSelection ? 1 : 0) + (isPowerBank ? 1 : 0) + (isWatchStrap ? 1 : 0) + (isCable ? 2 : 0) + 1} style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
                            No product variants added yet. Add a variant above to configure products.
                          </td>
                        </tr>
                      ) : (
                        variantsList.map((variant, idx) => (
                          <tr key={variant.id} style={{ borderBottom: '1px solid var(--border)' }}>
                            <td style={{ padding: '10px 14px', verticalAlign: 'middle' }}>
                              <label
                                style={{ cursor: 'pointer', display: 'inline-block', position: 'relative' }}
                                title="Click to upload or change image for this variant"
                              >
                                <input
                                  type="file"
                                  accept="image/*"
                                  multiple
                                  style={{ display: 'none' }}
                                  onChange={(e) => handleTableVariantImageUpload(variant.id, e)}
                                />
                                {(() => {
                                  const primaryImg = variant.images?.find(img => img.isPrimary) || variant.images?.[0]
                                  return primaryImg ? (
                                    <div style={{ position: 'relative', width: '48px', height: '48px' }}>
                                      <img
                                        src={primaryImg.preview || primaryImg.public_url}
                                        alt="variant"
                                        style={{ width: '48px', height: '48px', objectFit: 'cover', borderRadius: '6px', border: '1px solid var(--border)' }}
                                      />
                                      {variant.images.length > 1 && (
                                        <span style={{
                                          position: 'absolute',
                                          top: '-4px',
                                          right: '-4px',
                                          background: '#111827',
                                          color: '#ffffff',
                                          fontSize: '9px',
                                          fontWeight: 700,
                                          padding: '1px 4px',
                                          borderRadius: '8px',
                                        }}>
                                          +{variant.images.length - 1}
                                        </span>
                                      )}
                                      <span style={{
                                        position: 'absolute',
                                        bottom: '-2px',
                                        right: '-2px',
                                        background: '#111827',
                                        color: '#ffffff',
                                        borderRadius: '50%',
                                        width: '16px',
                                        height: '16px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
                                      }}>
                                        <Upload size={9} />
                                      </span>
                                    </div>
                                  ) : (
                                    <div style={{
                                      width: '48px', height: '48px', background: '#fef2f2', borderRadius: '6px',
                                      border: '1.5px dashed #f87171',
                                      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: '#dc2626',
                                      transition: 'all 0.15s ease',
                                    }}>
                                      <Upload size={14} />
                                      <span style={{ fontSize: '8px', fontWeight: 700, marginTop: '2px' }}>Upload</span>
                                    </div>
                                  )
                                })()}
                              </label>
                            </td>
                            <td style={{ padding: '10px 14px', fontWeight: 600, color: 'var(--text-primary)', verticalAlign: 'middle' }}>
                              {variant.name}
                              {(variant.brand_name || variant.description) && (
                                <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 400, marginTop: '2px' }}>
                                  {variant.brand_name && <span><strong>Brand:</strong> {variant.brand_name}{variant.description ? ' • ' : ''}</span>}
                                  {variant.description}
                                </div>
                              )}
                            </td>
                            {(shouldShowColourVariants || isTemperedGlass) && (
                              <td style={{ padding: '10px 14px', verticalAlign: 'middle' }}>
                                <span style={{ fontSize: '12px', padding: '3px 10px', borderRadius: '12px', background: '#f3f4f6', color: '#111827', fontWeight: 700, border: '1px solid #e5e7eb' }}>
                                  {variant.color || '—'}
                                </span>
                              </td>
                            )}
                            {shouldShowModelSelection && (
                              <td style={{ padding: '10px 14px', verticalAlign: 'middle' }}>
                                <span style={{ fontSize: '12px', padding: '3px 10px', borderRadius: '12px', background: '#eff6ff', color: '#1d4ed8', fontWeight: 700, border: '1px solid #bfdbfe' }} title={variant.model || ''}>
                                  {variant.model
                                    ? (variant.model.split(',').length > 2
                                      ? `${variant.model.split(',').slice(0, 2).map(s => s.trim()).join(', ')} (+${variant.model.split(',').length - 2} more)`
                                      : variant.model)
                                    : '—'}
                                </span>
                              </td>
                            )}
                            {isPowerBank && (
                              <td style={{ padding: '10px 14px', verticalAlign: 'middle' }}>
                                <span style={{ fontSize: '12px', padding: '3px 10px', borderRadius: '12px', background: '#ecfdf5', color: '#047857', fontWeight: 700, border: '1px solid #a7f3d0' }}>
                                  {variant.mah || '—'}
                                </span>
                              </td>
                            )}
                            {isWatchStrap && (
                              <td style={{ padding: '10px 14px', verticalAlign: 'middle' }}>
                                <span style={{ fontSize: '12px', padding: '3px 10px', borderRadius: '12px', background: '#eff6ff', color: '#1d4ed8', fontWeight: 700, border: '1px solid #bfdbfe' }}>
                                  {variant.strap_mm ? (variant.strap_mm.includes('mm') ? variant.strap_mm : `${variant.strap_mm} mm`) : '—'}
                                </span>
                              </td>
                            )}
                            {isCable && (
                              <>
                                <td style={{ padding: '10px 14px', verticalAlign: 'middle' }}>
                                  <span style={{ fontSize: '12px', padding: '3px 10px', borderRadius: '12px', background: '#f5f3ff', color: '#6d28d9', fontWeight: 700, border: '1px solid #ddd6fe' }}>
                                    {variant.pin_type || '—'}
                                  </span>
                                </td>
                                <td style={{ padding: '10px 14px', verticalAlign: 'middle' }}>
                                  <span style={{ fontSize: '12px', padding: '3px 10px', borderRadius: '12px', background: '#fdf2f8', color: '#be185d', fontWeight: 700, border: '1px solid #fbcfe8' }}>
                                    {variant.cable_type || '—'}
                                  </span>
                                </td>
                              </>
                            )}
                            <td style={{ padding: '10px 14px', verticalAlign: 'middle' }}>
                              ₹{Number(variant.mrp || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </td>
                            <td style={{ padding: '10px 14px', fontWeight: 600, color: '#10b981', verticalAlign: 'middle' }}>
                              ₹{Number(variant.selling_price || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </td>
                            <td style={{ padding: '10px 14px', verticalAlign: 'middle' }}>
                              <span style={{ fontWeight: 600 }}>{variant.quantity || 0}</span>
                            </td>
                            <td style={{ padding: '10px 14px', textAlign: 'right', verticalAlign: 'middle' }}>
                              <div style={{ display: 'inline-flex', gap: '8px' }}>
                                <button
                                  type="button"
                                  onClick={() => handleEditVariant(variant)}
                                  style={{
                                    width: '32px',
                                    height: '32px',
                                    borderRadius: '50%',
                                    background: '#e5e7eb',
                                    border: 'none',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    cursor: 'pointer',
                                    color: '#374151',
                                    transition: 'all 0.15s ease',
                                  }}
                                  title="Edit variant"
                                >
                                  <Edit3 size={14} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteVariant(variant.id)}
                                  style={{
                                    width: '32px',
                                    height: '32px',
                                    borderRadius: '50%',
                                    background: '#e5e7eb',
                                    border: 'none',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    cursor: 'pointer',
                                    color: '#374151',
                                    transition: 'all 0.15s ease',
                                  }}
                                  title="Delete variant"
                                >
                                  <X size={14} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {variantsList.length > 0 && variantsList.some(v => !v.images || v.images.length === 0) && (
                  <div style={{
                    background: '#fffbeb',
                    border: '1px solid #fde68a',
                    borderRadius: 'var(--radius)',
                    padding: '10px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    fontSize: '12px',
                    color: '#92400e',
                    marginTop: '10px',
                  }}>
                    <AlertCircle size={16} style={{ flexShrink: 0, color: '#d97706' }} />
                    <span>
                      <strong>Missing images alert:</strong> {variantsList.filter(v => !v.images || v.images.length === 0).length} of {variantsList.length} variant(s) don't have images yet. Click the red <strong>Upload</strong> box on any row to attach photos (uploading for a color auto-applies to all models of that color).
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>


          {/* Bottom Action Bar: Approval Info & Submit Button */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '10px' }}>
            <div style={{
              background: '#eff6ff',
              border: '1px solid #bfdbfe',
              borderRadius: 'var(--radius)',
              padding: '14px 18px',
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              fontSize: '13px',
              color: '#1d4ed8'
            }}>
              <Info size={18} style={{ flexShrink: 0 }} />
              <div>
                <strong>{editStaysLive ? 'Product stays live' : 'Approval Required'}</strong>
                <div style={{ marginTop: '2px', color: '#3b82f6' }}>
                  {editStaysLive
                    ? 'Your changes apply straight away. Any extra variants you add are new products and still need approval.'
                    : variantsList.length > 1
                    ? `Each of the ${variantsList.length} product variants will be added as standalone products and submitted for Super Admin approval.`
                    : 'This product will be submitted for Super Admin approval before becoming active in inventory.'}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onSave ? onSave() : navigate('/products')}
                style={{ padding: '12px 24px' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary btn-lg"
                style={{ padding: '12px 32px', minWidth: '220px', justifyContent: 'center' }}
                disabled={saving || uploadingImages}
                id="submit-product-btn"
              >
                {saving || uploadingImages ? (
                  <><div className="btn-spinner" /> {uploadingImages ? 'Uploading images...' : 'Saving products...'}</>
                ) : (
                  <><Save size={16} /> {productId ? 'Update Product' : 'Submit for Approval'}</>
                )}
              </button>
            </div>
          </div>

        </div>
      </form>
    </div>
  )
}

export default AddProduct
