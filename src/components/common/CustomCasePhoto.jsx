import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, ExternalLink, X, ImageOff, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '../../lib/supabase'
import { CUSTOM_CASE_BUCKET, getCameraLayout, customCaseFileName } from '../../lib/customCase'

/* ── Camera cut-out (SVG), same artwork as the storefront's Customise page ── */
function LensDefs({ id }) {
  return (
    <defs>
      <linearGradient id={`${id}-ring`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#F4F4F5" />
        <stop offset="0.35" stopColor="#B9BABD" />
        <stop offset="0.6" stopColor="#E6E6E8" />
        <stop offset="1" stopColor="#8D8E92" />
      </linearGradient>
      <radialGradient id={`${id}-glass`} cx="0.42" cy="0.38" r="0.7">
        <stop offset="0" stopColor="#3B4566" />
        <stop offset="0.45" stopColor="#151A2B" />
        <stop offset="1" stopColor="#05060A" />
      </radialGradient>
      <radialGradient id={`${id}-core`} cx="0.5" cy="0.5" r="0.5">
        <stop offset="0" stopColor="#1B2440" />
        <stop offset="0.7" stopColor="#0A0D18" />
        <stop offset="1" stopColor="#26304F" />
      </radialGradient>
      <radialGradient id={`${id}-flash`} cx="0.4" cy="0.35" r="0.7">
        <stop offset="0" stopColor="#FFFDF2" />
        <stop offset="0.6" stopColor="#E9E3CC" />
        <stop offset="1" stopColor="#B9B39E" />
      </radialGradient>
      <linearGradient id={`${id}-island`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#E3E3E5" />
        <stop offset="0.5" stopColor="#C9C9CC" />
        <stop offset="1" stopColor="#ADADB1" />
      </linearGradient>
      <linearGradient id={`${id}-lip`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#FFFFFF" />
        <stop offset="0.5" stopColor="#C2C3C6" />
        <stop offset="1" stopColor="#7E7F84" />
      </linearGradient>
    </defs>
  )
}

function SvgLens({ id, cx, cy, r }) {
  return (
    <g>
      <circle cx={cx} cy={cy + 0.8} r={r + 0.6} fill="rgba(0,0,0,0.28)" />
      <circle cx={cx} cy={cy} r={r} fill={`url(#${id}-ring)`} />
      <circle cx={cx} cy={cy} r={r * 0.86} fill="#141416" />
      <circle cx={cx} cy={cy} r={r * 0.72} fill={`url(#${id}-glass)`} />
      <circle cx={cx} cy={cy} r={r * 0.34} fill={`url(#${id}-core)`} />
      <ellipse cx={cx - r * 0.25} cy={cy - r * 0.3} rx={r * 0.22} ry={r * 0.13} fill="rgba(255,255,255,0.55)" transform={`rotate(-35 ${cx - r * 0.25} ${cy - r * 0.3})`} />
    </g>
  )
}

const Flash = ({ id, cx, cy, r }) => <circle cx={cx} cy={cy} r={r} fill={`url(#${id}-flash)`} stroke="#9C9A92" strokeWidth="0.6" />
const Sensor = ({ cx, cy, r }) => <circle cx={cx} cy={cy} r={r} fill="#1A1B1F" stroke="#8E8F93" strokeWidth="0.7" />

const camShadow = { position: 'absolute', pointerEvents: 'none', filter: 'drop-shadow(0 2px 3px rgba(0,0,0,0.25))' }

function CameraCutout({ layout, uid }) {
  const id = `pos-cam-${uid}-${layout}`
  if (layout === 'iphone-17-pro') {
    return (
      <svg viewBox="0 0 100 58" preserveAspectRatio="xMidYMin meet" style={{ ...camShadow, top: 0, left: 0, width: '100%' }} aria-hidden="true">
        <LensDefs id={id} />
        <path d="M0 0 H100 V48 Q100 56 92 56 H8 Q0 56 0 48 Z" fill={`url(#${id}-lip)`} />
        <path d="M0 0 H100 V45.5 Q100 53.5 92 53.5 H8 Q0 53.5 0 45.5 Z" fill={`url(#${id}-island)`} />
        <SvgLens id={id} cx={18} cy={15} r={11} />
        <SvgLens id={id} cx={18} cy={38.5} r={11} />
        <SvgLens id={id} cx={38.5} cy={27} r={11} />
        <Flash id={id} cx={84} cy={14} r={4.5} />
        <Sensor cx={84} cy={37} r={3.8} />
      </svg>
    )
  }
  if (layout === 'samsung-ultra') {
    return (
      <svg viewBox="0 0 60 100" style={{ ...camShadow, top: '3.5%', left: '6%', width: '30%' }} aria-hidden="true">
        <LensDefs id={id} />
        {[15, 42, 69].map((cy) => <SvgLens key={cy} id={id} cx={16} cy={cy} r={12.5} />)}
        <SvgLens id={id} cx={42} cy={15} r={8.5} />
        <Flash id={id} cx={42} cy={34} r={3.6} />
        <Sensor cx={42} cy={45} r={2.6} />
      </svg>
    )
  }
  if (layout === 'samsung') {
    return (
      <svg viewBox="0 0 44 100" style={{ ...camShadow, top: '3.5%', left: '6%', width: '24%' }} aria-hidden="true">
        <LensDefs id={id} />
        {[16, 44, 72].map((cy) => <SvgLens key={cy} id={id} cx={17} cy={cy} r={12} />)}
        <Flash id={id} cx={37} cy={16} r={3.4} />
      </svg>
    )
  }
  const isPro = layout === 'iphone-pro'
  const isPill = layout === 'iphone-pill'
  return (
    <svg viewBox="0 0 100 100" style={{ ...camShadow, top: '3.2%', left: '5.5%', width: isPro ? '50%' : '42%' }} aria-hidden="true">
      <LensDefs id={id} />
      <rect x="1" y="1" width="98" height="98" rx="25" fill={`url(#${id}-lip)`} />
      <rect x="3.5" y="3.5" width="93" height="93" rx="22.5" fill={`url(#${id}-island)`} />
      {isPro && (
        <>
          <SvgLens id={id} cx={29} cy={29} r={20} />
          <SvgLens id={id} cx={29} cy={71} r={20} />
          <SvgLens id={id} cx={71} cy={50} r={20} />
          <Flash id={id} cx={72} cy={19} r={6.2} />
          <Sensor cx={72} cy={81} r={5.2} />
        </>
      )}
      {isPill && (
        <>
          <rect x="13" y="8" width="44" height="84" rx="22" fill="#2A2B30" stroke={`url(#${id}-ring)`} strokeWidth="1.6" />
          <SvgLens id={id} cx={35} cy={30} r={18} />
          <SvgLens id={id} cx={35} cy={70} r={18} />
          <Flash id={id} cx={77} cy={22} r={7} />
        </>
      )}
      {!isPro && !isPill && (
        <>
          <SvgLens id={id} cx={30} cy={30} r={21} />
          <SvgLens id={id} cx={70} cy={70} r={21} />
          <Flash id={id} cx={73} cy={26} r={6.5} />
        </>
      )}
    </svg>
  )
}

/** The customer's photo printed on a case for their model. */
export function CaseMockup({ url, model, width = 240, uid = 'm' }) {
  const layout = getCameraLayout(model)
  const isSamsung = layout.startsWith('samsung')
  const outer = isSamsung ? 34 : 46
  const inner = isSamsung ? 26 : 38
  const k = width / 260
  return (
    <div style={{ position: 'relative', width, aspectRatio: '71.5 / 146.7', flexShrink: 0 }}>
      <div
        style={{
          position: 'absolute', inset: 0, borderRadius: outer * k,
          background: 'linear-gradient(100deg,#8E8F93 0%,#E9E9EB 6%,#B5B6BA 14%,#F2F2F4 45%,#C6C7CA 78%,#EDEDEF 92%,#86878B 100%)',
          boxShadow: '0 30px 50px -22px rgba(20,20,20,0.45), 0 6px 14px -6px rgba(20,20,20,0.25)',
        }}
      />
      <div style={{ position: 'absolute', inset: Math.max(4, 9 * k), borderRadius: inner * k, overflow: 'hidden', background: '#E7E4DD', boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.18)' }}>
        {url && <img src={url} alt={`Customer photo on a ${model || 'phone'} case`} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} draggable={false} />}
        <div style={{ pointerEvents: 'none', position: 'absolute', inset: 0, background: 'linear-gradient(115deg,rgba(255,255,255,0.28) 0%,rgba(255,255,255,0) 38%,rgba(255,255,255,0) 70%,rgba(255,255,255,0.10) 100%)' }} />
        <CameraCutout layout={layout} uid={uid} />
      </div>
    </div>
  )
}

/** Fetch short-lived signed URLs for custom case photos: { [path]: url }. */
export async function signCustomCasePaths(paths, expiresIn = 3600) {
  const unique = [...new Set((paths || []).filter(Boolean))]
  if (!unique.length || !supabase?.storage) return {}
  const { data, error } = await supabase.storage.from(CUSTOM_CASE_BUCKET).createSignedUrls(unique, expiresIn)
  if (error) {
    console.warn('[customCase] could not sign photo URLs:', error.message)
    return {}
  }
  const map = {}
  for (const row of data || []) if (row?.signedUrl && row.path) map[row.path] = row.signedUrl
  return map
}

const btn = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, height: 40, padding: '0 16px',
  borderRadius: 10, fontSize: 13, fontWeight: 600, cursor: 'pointer', border: '1px solid #111827', textDecoration: 'none',
}

/**
 * Thumbnail of a custom case order line. Click opens the photo on a case mockup
 * with buttons to download the print file and open it full size.
 */
export default function CustomCasePhoto({ path, url, model, orderNumber, size = 40 }) {
  const [open, setOpen] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const download = async () => {
    if (!path || downloading) return
    setDownloading(true)
    try {
      const { data, error } = await supabase.storage.from(CUSTOM_CASE_BUCKET).download(path)
      if (error || !data) throw error || new Error('No file')
      const href = URL.createObjectURL(data)
      const a = document.createElement('a')
      a.href = href
      a.download = customCaseFileName(orderNumber, model, path)
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(href), 2000)
    } catch (err) {
      console.error('[customCase] download failed', err)
      toast.error("Couldn't download the photo. Check you're signed in as staff and try again.")
    } finally {
      setDownloading(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); setOpen(true) }}
        title="Customer photo: click to view and download"
        style={{
          width: size, height: size, borderRadius: 8, overflow: 'hidden', padding: 0, cursor: 'pointer', flexShrink: 0,
          border: '2px solid #7c3aed', background: '#f5f3ff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        }}
      >
        {url && !failed ? (
          <img src={url} alt="Customer photo" onError={() => setFailed(true)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        ) : (
          <ImageOff size={Math.round(size * 0.45)} color="#7c3aed" />
        )}
      </button>

      {open && createPortal(
        <div
          onClick={() => setOpen(false)}
          style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(15,23,42,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Custom case photo"
            style={{ position: 'relative', background: '#fff', borderRadius: 16, padding: 24, width: 'min(640px, 100%)', maxHeight: '92vh', overflowY: 'auto', boxShadow: '0 25px 60px rgba(0,0,0,0.3)' }}
          >
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close"
              style={{ position: 'absolute', top: 12, right: 12, width: 32, height: 32, borderRadius: 999, border: 'none', background: '#111827', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
            >
              <X size={16} />
            </button>

            <div style={{ display: 'flex', gap: 28, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center' }}>
              <div style={{ padding: '8px 6px' }}>
                {url && !failed ? (
                  <CaseMockup url={url} model={model} width={230} uid={String(path || '').replace(/[^a-z0-9]/gi, '').slice(-12)} />
                ) : (
                  <div style={{ width: 230, height: 300, borderRadius: 16, background: '#f8fafc', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, color: '#64748b', fontSize: 13, textAlign: 'center', padding: 16 }}>
                    <ImageOff size={32} />
                    Photo preview unavailable. Try the download button.
                  </div>
                )}
              </div>

              <div style={{ flex: '1 1 220px', minWidth: 220 }}>
                <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#7c3aed' }}>Custom printed case</div>
                <div style={{ fontSize: 20, fontWeight: 700, color: '#111827', marginTop: 4 }}>{model || 'Model not set'}</div>
                {orderNumber && <div style={{ fontSize: 13, color: '#64748b', marginTop: 2 }}>Order {orderNumber}</div>}
                <p style={{ fontSize: 13, color: '#475569', lineHeight: 1.5, marginTop: 12 }}>
                  This is the customer's photo, already cropped the way they placed it on the case. Download it to send to print.
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 16 }}>
                  <button type="button" onClick={download} disabled={downloading} style={{ ...btn, background: '#111827', color: '#fff', opacity: downloading ? 0.7 : 1 }}>
                    {downloading ? <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> : <Download size={16} />}
                    {downloading ? 'Downloading…' : 'Download photo'}
                  </button>
                  {url && (
                    <a href={url} target="_blank" rel="noopener noreferrer" style={{ ...btn, background: '#fff', color: '#111827' }}>
                      <ExternalLink size={16} /> Open full size
                    </a>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  )
}
