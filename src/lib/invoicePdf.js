// ============================================================
// WRAPSTORE INVOICE PDF GENERATOR
// Spec: 4 × 4 inch custom thermal roll (288 × 288 pt), landscape, 30 pt side margins
// ============================================================

import _jsPDF from 'jspdf'
import _autoTable from 'jspdf-autotable'
import { getFormattedProductName } from './productUtils.js'
import { INVOICE_LOGO_BASE64 } from '../assets/invoice_logo_base64.js'

const jsPDF = _jsPDF?.jsPDF || _jsPDF
const autoTable = _autoTable?.default || _autoTable

// Format currency reliably for jsPDF standard fonts with non-breaking space
const INR = (val) =>
  'Rs.\u00A0' + Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const PAYMENT_METHOD_LABELS = {
  Cash: 'CASH',
  UPI: 'UPI',
  Card: 'DEBIT / CREDIT CARD',
  Other: 'OTHER',
}

// Convert an image URL to base64 for embedding in PDF
const urlToBase64 = async (url) => {
  try {
    const response = await fetch(url)
    const blob = await response.blob()
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onloadend = () => resolve(reader.result)
      reader.onerror = reject
      reader.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}

/**
 * Generate a WrapStore 4 × 4 inch (288 × 288 pt) thermal PDF invoice
 * Strict adherence to the typography and layout specifications.
 *
 * @param {Object} invoice   - Invoice record
 * @param {Array}  items     - invoice_items array
 * @param {Object} store     - store_settings record
 * @param {String} logoUrl   - URL to WrapStore logo image
 * @param {Boolean} autoPrint - Whether to attach open-action print trigger
 * @returns {jsPDF} - jsPDF document instance
 */
export const generateInvoicePDF = async ({ invoice = {}, items = [], store = {}, logoUrl, autoPrint = false }) => {
  // Page setup: Custom 4 × 4 inches = 288 × 288 pt in landscape orientation
  const doc = new jsPDF({
    unit: 'pt',
    format: [288, 288],
    orientation: 'landscape',
  })

  // Dimensions & margins (30 pt left/right keeps content inside the thermal print area)
  const PAGE_W = 288
  const PAGE_H = 288
  const MARGIN_LEFT = 30
  const MARGIN_RIGHT = 30
  const RIGHT_X = PAGE_W - MARGIN_RIGHT // 258 pt
  const MARGIN_TOP = 12
  const MARGIN_BOTTOM = 10
  const CONTENT_W = PAGE_W - MARGIN_LEFT - MARGIN_RIGHT // 228 pt
  const CONTENT_CENTER_X = PAGE_W / 2

  // Palette: mostly ink and greys, so it prints cleanly on thermal paper
  const INK = [15, 23, 42]          // #0F172A
  const MUTED = [100, 116, 139]     // #64748B
  const RULE = [203, 213, 225]      // #CBD5E1
  const GREEN_TEXT = [22, 101, 52]  // #166534
  const AMBER_TEXT = [180, 83, 9]   // #B45309

  const label = (text, x, yy, opts = {}) => {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(5)
    doc.setTextColor(...MUTED)
    doc.setCharSpace(0.6)
    doc.text(String(text).toUpperCase(), x, yy, opts)
    doc.setCharSpace(0)
  }

  const rule = (yy, x1 = MARGIN_LEFT, x2 = RIGHT_X, color = RULE, width = 0.4) => {
    doc.setDrawColor(...color)
    doc.setLineWidth(width)
    doc.line(x1, yy, x2, yy)
  }

  let y = MARGIN_TOP

  // ====================================================
  // 1. HEADER: logo left, store address and phone right
  // ====================================================
  const LOGO_W = 54
  const LOGO_H = 17.25
  let logoRendered = false
  const activeLogo = logoUrl || INVOICE_LOGO_BASE64

  if (activeLogo) {
    try {
      const b64 = activeLogo.startsWith('data:') ? activeLogo : await urlToBase64(activeLogo)
      if (b64) {
        doc.addImage(b64, 'PNG', MARGIN_LEFT, y, LOGO_W, LOGO_H)
        logoRendered = true
      }
    } catch {
      logoRendered = false
    }
  }

  if (!logoRendered) {
    // Vector fallback: [ WRAP ][ STORE ] inside an outer frame
    const innerMargin = 1.0
    const innerW = (LOGO_W - 2 * innerMargin) / 2
    const innerH = LOGO_H - 2 * innerMargin
    doc.setDrawColor(...INK)
    doc.setLineWidth(0.8)
    doc.rect(MARGIN_LEFT, y, LOGO_W, LOGO_H, 'D')
    doc.setFillColor(...INK)
    doc.rect(MARGIN_LEFT + innerMargin, y + innerMargin, innerW, innerH, 'F')
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(8)
    doc.setTextColor(255, 255, 255)
    doc.text('WRAP', MARGIN_LEFT + innerMargin + innerW / 2, y + innerMargin + innerH / 2 + 2.8, { align: 'center' })
    doc.setTextColor(...INK)
    doc.text('STORE', MARGIN_LEFT + innerMargin + innerW * 1.5, y + innerMargin + innerH / 2 + 2.8, { align: 'center' })
  }

  const storeName = store?.store_name || 'WRAPSTORE'
  const storeAddress = store?.address || 'Railway Station Rd, Dharmapuri, Tamil Nadu, India - 636701'
  const storePhoneRaw = (store?.phone && store.phone !== '+91 81227 47947') ? store.phone : '+91 63839 40534'
  const storePhone = storePhoneRaw.replace(/^Phone:\s*/i, '')
  const storeGstin = store?.gstin ? `GSTIN ${store.gstin}` : null

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(5.6)
  doc.setTextColor(...MUTED)
  const addressLines = doc.splitTextToSize(storeAddress, CONTENT_W - LOGO_W - 16)
  const storeLines = [...addressLines, [storePhone, storeGstin].filter(Boolean).join('  ·  ')]
  const storeLineH = 7.2
  const storeBlockH = storeLines.length * storeLineH
  let storeY = y + Math.max(0, (LOGO_H - storeBlockH) / 2) + 5
  storeLines.forEach((line) => {
    doc.text(line, RIGHT_X, storeY, { align: 'right' })
    storeY += storeLineH
  })

  y += Math.max(LOGO_H, storeBlockH) + 7
  rule(y)
  y += 12

  // ====================================================
  // 2. TITLE ROW: "Invoice" label left, invoice number right
  // ====================================================
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10)
  doc.setTextColor(...INK)
  doc.setCharSpace(1.2)
  doc.text('INVOICE', MARGIN_LEFT, y)
  doc.setCharSpace(0)
  doc.setFontSize(8)
  doc.text(String(invoice.invoice_number || ''), RIGHT_X, y, { align: 'right' })
  y += 13

  // ====================================================
  // 3. DETAILS: Date (left) | Billed to (right), label above value
  // ====================================================
  const invoiceDate = new Date(invoice.created_at || Date.now())
  const dateStr = invoiceDate.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  const timeStr = invoiceDate.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
  const rawMethod = invoice.payment_method || 'Cash'
  const paymentMethodLabel = PAYMENT_METHOD_LABELS[rawMethod] || String(rawMethod).toUpperCase()
  const paymentStatusStr = (invoice.payment_status || 'PAID').toUpperCase()

  const colGap = 12
  const colW = (CONTENT_W - colGap) / 2
  const col1X = MARGIN_LEFT
  const col2X = MARGIN_LEFT + colW + colGap

  label('Date', col1X, y)
  label('Billed to', col2X, y)

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7)
  doc.setTextColor(...INK)
  doc.text(dateStr, col1X, y + 12)
  const dateW = doc.getTextWidth(dateStr)
  const customerName = doc.splitTextToSize(invoice.customer_name || 'Walk-in Customer', colW)[0]
  doc.text(customerName, col2X, y + 12)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(6)
  doc.setTextColor(...MUTED)
  doc.text(timeStr, col1X + dateW + 5, y + 12)
  if (invoice.customer_phone) doc.text(String(invoice.customer_phone), col2X, y + 23)

  y += 33

  // ====================================================
  // 4. ITEMS TABLE: Item | Qty | Price | Amount
  //    Product name in ink, model / discount / combo line in grey below it
  // ====================================================
  const BODY_FONT = 6.8
  const META_FONT = 5.8
  const LINE_H = 8.2

  const rowMeta = []
  const tableRows = items.map((item) => {
    const rawProd = item.product || { name: item.product_name, color_variants: item.color_variants || item.color }
    const productName = getFormattedProductName(rawProd) || item.product_name || 'Product'

    const metaParts = []
    const modelToDisplay = item.billed_model || item.mobile_model
    if (modelToDisplay) metaParts.push(modelToDisplay)
    if (item.discount_pct > 0) metaParts.push(`Disc ${item.discount_pct}%`)
    if (Array.isArray(item.combo_items) && item.combo_items.length > 0) {
      metaParts.push('Includes: ' + item.combo_items.join(', '))
    }

    rowMeta.push({ name: productName, meta: metaParts.join(' · ') })
    return [
      [productName, metaParts.join(' · ')].filter(Boolean).join('\n'),
      item.quantity,
      INR(item.unit_price),
      INR(item.line_total),
    ]
  })

  const COL_QTY = 20
  const COL_PRICE = 46
  const COL_AMT = 50
  const COL_ITEM = CONTENT_W - COL_QTY - COL_PRICE - COL_AMT // 112 pt
  const CELL_PAD_Y = 4.5

  doc.setLineHeightFactor(LINE_H / BODY_FONT)

  autoTable(doc, {
    startY: y,
    head: [['ITEM', 'QTY', 'PRICE', 'AMOUNT']],
    body: tableRows,
    theme: 'plain',
    styles: {
      font: 'helvetica',
      overflow: 'linebreak',
      textColor: INK,
      fontSize: BODY_FONT,
      valign: 'top',
      cellPadding: { top: CELL_PAD_Y, bottom: CELL_PAD_Y, left: 0, right: 0 },
    },
    headStyles: {
      fontSize: 5,
      fontStyle: 'bold',
      textColor: MUTED,
      cellPadding: { top: 5, bottom: 4, left: 0, right: 0 },
      lineColor: INK,
      lineWidth: { top: 0.6, bottom: 0.6 },
    },
    bodyStyles: {
      lineColor: RULE,
      lineWidth: { bottom: 0.3 },
    },
    columnStyles: {
      0: { cellWidth: COL_ITEM, fontStyle: 'bold', cellPadding: { top: CELL_PAD_Y, bottom: CELL_PAD_Y, left: 0, right: 6 } },
      1: { cellWidth: COL_QTY, halign: 'center' },
      2: { cellWidth: COL_PRICE, halign: 'right' },
      3: { cellWidth: COL_AMT, halign: 'right', fontStyle: 'bold' },
    },
    didParseCell: (data) => {
      if (data.section === 'head') {
        data.cell.styles.halign = data.column.index === 0 ? 'left' : data.column.index === 1 ? 'center' : 'right'
      }
    },
    willDrawCell: (data) => {
      // Draw the item cell ourselves so the name and the grey detail line get their own styles
      if (data.section === 'body' && data.column.index === 0) {
        data.cell._lines = data.cell.text
        data.cell.text = []
      }
    },
    didDrawCell: (data) => {
      if (data.section !== 'body' || data.column.index !== 0) return
      const meta = rowMeta[data.row.index]
      if (!meta) return
      const textW = COL_ITEM - 6
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(BODY_FONT)
      const nameLines = doc.splitTextToSize(meta.name, textW)
      const total = (data.cell._lines || []).length
      let ty = data.cell.y + CELL_PAD_Y + BODY_FONT * 0.8
      doc.setTextColor(...INK)
      nameLines.forEach((line) => {
        doc.text(line, data.cell.x, ty)
        ty += LINE_H
      })
      if (meta.meta) {
        doc.setFont('helvetica', 'normal')
        doc.setFontSize(META_FONT)
        doc.setTextColor(...MUTED)
        const metaLines = doc.splitTextToSize(meta.meta, textW).slice(0, Math.max(1, total - nameLines.length))
        metaLines.forEach((line) => {
          doc.text(line, data.cell.x, ty - 0.6)
          ty += LINE_H
        })
      }
    },
    margin: { left: MARGIN_LEFT, right: MARGIN_RIGHT, top: MARGIN_TOP, bottom: MARGIN_BOTTOM },
  })

  doc.setLineHeightFactor(1.15)
  y = doc.lastAutoTable.finalY + 10

  // ====================================================
  // 5. TOTALS (right) with notes and payment status (left)
  // ====================================================
  const totalsW = 116
  const totalsX = RIGHT_X - totalsW
  const leftW = totalsX - MARGIN_LEFT - 12

  const hasDiscount = Number(invoice.discount_amount) > 0
  const totalsBlockH = (hasDiscount ? 2 : 1) * 11 + 22
  if (y + totalsBlockH + 30 > PAGE_H - MARGIN_BOTTOM) {
    doc.addPage([288, 288], 'landscape')
    y = MARGIN_TOP + 4
  }
  const totalsTop = y

  const totalsRows = [
    ['Subtotal', INR(invoice.subtotal)],
    hasDiscount ? ['Discount', '- ' + INR(invoice.discount_amount)] : null,
  ].filter(Boolean)

  totalsRows.forEach(([name, value]) => {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(6.5)
    doc.setTextColor(...MUTED)
    doc.text(name, totalsX, y + 5)
    doc.setTextColor(...INK)
    doc.text(String(value), RIGHT_X, y + 5, { align: 'right' })
    y += 11
  })

  y += 2
  rule(y, totalsX, RIGHT_X, INK, 0.6)
  y += 12
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7)
  doc.setTextColor(...INK)
  doc.text('Total', totalsX, y)
  doc.setFontSize(10.5)
  doc.text(INR(invoice.grand_total), RIGHT_X, y + 0.5, { align: 'right' })
  const totalsBottom = y + 6

  // Left column: payment status, then notes
  let ly = totalsTop
  const isPaid = paymentStatusStr === 'PAID' || paymentStatusStr === 'COMPLETED'
  label('Payment', MARGIN_LEFT, ly + 5)
  ly += 17
  const statusText = isPaid ? `PAID · ${paymentMethodLabel}` : `${paymentStatusStr} · ${paymentMethodLabel}`
  const statusCol = isPaid ? GREEN_TEXT : AMBER_TEXT
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(6.8)
  doc.setTextColor(...statusCol)
  let statusX = MARGIN_LEFT
  if (isPaid) {
    doc.setDrawColor(...statusCol)
    doc.setLineWidth(0.9)
    doc.line(statusX + 0.5, ly - 2.4, statusX + 2.3, ly - 0.4)
    doc.line(statusX + 2.3, ly - 0.4, statusX + 6, ly - 5)
    statusX += 9
  }
  const statusLines = doc.splitTextToSize(statusText, leftW - (statusX - MARGIN_LEFT))
  doc.text(statusLines, statusX, ly, { lineHeightFactor: 1.3 })
  ly += (statusLines.length - 1) * 8.8

  if (invoice.notes) {
    ly += 12
    label('Notes', MARGIN_LEFT, ly)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(5.8)
    doc.setTextColor(...MUTED)
    const noteLines = doc.splitTextToSize(String(invoice.notes).slice(0, 120), leftW).slice(0, 3)
    doc.text(noteLines, MARGIN_LEFT, ly + 8, { lineHeightFactor: 1.3 })
    ly += 8 + noteLines.length * 7.5
  }

  y = Math.max(totalsBottom, ly) + 12

  // ====================================================
  // 6. FOOTER
  // ====================================================
  if (y + 22 > PAGE_H - MARGIN_BOTTOM) {
    doc.addPage([288, 288], 'landscape')
    y = MARGIN_TOP + 4
  }

  rule(y)
  y += 11
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(6.8)
  doc.setTextColor(...INK)
  const thankYou = store?.invoice_footer || 'Thank you for shopping at WrapStore!'
  doc.text(thankYou, CONTENT_CENTER_X, y, { align: 'center' })

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(5.2)
  doc.setTextColor(...MUTED)
  doc.text(`Computer-generated invoice  ·  No signature required  ·  ${storeName}`, CONTENT_CENTER_X, y + 9, { align: 'center' })

  if (autoPrint && typeof doc.autoPrint === 'function') {
    doc.autoPrint()
  }

  return doc
}

/**
 * Download the invoice as a PDF file with exact 4 × 4 in dimensions
 */
export const downloadInvoicePDF = async (params) => {
  const doc = await generateInvoicePDF({ ...params, autoPrint: false })
  doc.save(`${params?.invoice?.invoice_number || 'invoice'}.pdf`)
}

/**
 * Open the 4 × 4 inch invoice PDF in browser print preview
 */
export const printInvoicePDF = async (params) => {
  const doc = await generateInvoicePDF({ ...params, autoPrint: true })
  const blob = doc.output('blob')
  const blobUrl = URL.createObjectURL(blob)

  // Open PDF directly in a new tab with autoPrint trigger
  const printWindow = window.open(blobUrl, '_blank')
  if (!printWindow) {
    // Fallback: If popup is blocked, print via hidden iframe
    const iframe = document.createElement('iframe')
    iframe.style.position = 'fixed'
    iframe.style.right = '0'
    iframe.style.bottom = '0'
    iframe.style.width = '0'
    iframe.style.height = '0'
    iframe.style.border = '0'
    iframe.src = blobUrl
    document.body.appendChild(iframe)
    iframe.onload = () => {
      try {
        iframe.contentWindow.focus()
        iframe.contentWindow.print()
      } catch (e) {
        console.warn('Iframe print fallback note:', e)
      }
    }
  }
}

/**
 * Get the PDF as a Blob for uploading to Supabase Storage
 */
export const getInvoicePDFBlob = async (params) => {
  const doc = await generateInvoicePDF({ ...params, autoPrint: false })
  return doc.output('blob')
}
