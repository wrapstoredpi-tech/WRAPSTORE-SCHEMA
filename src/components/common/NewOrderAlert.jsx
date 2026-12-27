import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bell, BellOff, ShoppingBag, X } from 'lucide-react'
import { supabase, supabaseConfigured } from '../../lib/supabase'
import { ALERTS_KEY, SEEN_KEY, alertText, loadWaitingOrders, markSeen, titleWithCount } from '../../lib/newOrderAlert'

const CHECK_EVERY_MS = 60_000 // in case the live connection drops
const RING_EVERY_MS = 30_000
const MAX_RINGS = 10

let audio = null
const getAudio = () => {
  const Context = window.AudioContext || window.webkitAudioContext
  if (!audio && Context) audio = new Context()
  return audio
}

function ring() {
  const ctx = getAudio()
  if (!ctx || ctx.state !== 'running') return
  ;[880, 1175, 880, 1175].forEach((frequency, i) => {
    const start = ctx.currentTime + i * 0.18
    const tone = ctx.createOscillator()
    const volume = ctx.createGain()
    tone.frequency.value = frequency
    volume.gain.setValueAtTime(0.0001, start)
    volume.gain.exponentialRampToValueAtTime(0.35, start + 0.02)
    volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.17)
    tone.connect(volume).connect(ctx.destination)
    tone.start(start)
    tone.stop(start + 0.18)
  })
}

function showDesktopNotice(orders, onClick) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return
  const { title, body } = alertText(orders)
  try {
    const notice = new Notification(title, { body, tag: 'wrapstore-new-order', renotify: true })
    notice.onclick = () => { window.focus(); onClick(); notice.close() }
  } catch {
    // Android browsers only allow these from a service worker; the sound and card still work
  }
}

/**
 * Bell button for the top bar, plus a card with sound when a paid website order comes in.
 * It rings until someone opens or dismisses the card.
 */
export default function NewOrderAlert({ onOpen }) {
  const [orders, setOrders] = useState([])
  const [alertsOn, setAlertsOn] = useState(() => localStorage.getItem(ALERTS_KEY) !== 'off')
  const [soundReady, setSoundReady] = useState(false)
  const announced = useRef(new Set())
  const latest = useRef({})

  const dismiss = useCallback(() => {
    markSeen(localStorage, latest.current.orders)
    setOrders([])
  }, [])

  const open = useCallback(() => {
    const opened = latest.current.orders
    dismiss()
    latest.current.onOpen?.(opened)
  }, [dismiss])

  useEffect(() => { latest.current = { orders, onOpen, alertsOn } })

  // Browsers keep a page silent until it is clicked once
  useEffect(() => {
    const wake = () => {
      const ctx = getAudio()
      ctx?.resume().then(() => setSoundReady(ctx.state === 'running')).catch(() => {})
    }
    window.addEventListener('pointerdown', wake)
    window.addEventListener('keydown', wake)
    return () => {
      window.removeEventListener('pointerdown', wake)
      window.removeEventListener('keydown', wake)
    }
  }, [])

  useEffect(() => {
    if (!supabaseConfigured) return
    let active = true
    let timer = null

    const check = async () => {
      try {
        const waiting = await loadWaitingOrders(supabase, localStorage)
        if (!active) return
        setOrders(waiting)
        const fresh = waiting.filter((o) => !announced.current.has(o.id))
        fresh.forEach((o) => announced.current.add(o.id))
        if (fresh.length > 0 && latest.current.alertsOn) showDesktopNotice(fresh, open)
      } catch (err) {
        console.warn('New order check failed, trying again shortly:', err?.message || err)
      }
    }
    const checkSoon = () => { clearTimeout(timer); timer = setTimeout(check, 400) }
    // Opened or dismissed in another tab
    const onStorage = (e) => { if (e.key === SEEN_KEY) checkSoon() }

    check()
    const interval = setInterval(check, CHECK_EVERY_MS)
    window.addEventListener('focus', checkSoon)
    window.addEventListener('storage', onStorage)
    const channel = supabase
      .channel(`new-order-alert-${Math.random().toString(36).slice(2, 9)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'online_orders' }, checkSoon)
      .subscribe()

    return () => {
      active = false
      clearTimeout(timer)
      clearInterval(interval)
      window.removeEventListener('focus', checkSoon)
      window.removeEventListener('storage', onStorage)
      supabase.removeChannel(channel)
    }
  }, [open])

  // Ring now, then again until someone opens or dismisses it. Another new order starts it over.
  const newestId = orders[0]?.id
  useEffect(() => {
    if (!newestId || !alertsOn || !soundReady) return
    ring()
    let rings = 1
    const interval = setInterval(() => {
      ring()
      rings += 1
      if (rings >= MAX_RINGS) clearInterval(interval)
    }, RING_EVERY_MS)
    return () => clearInterval(interval)
  }, [newestId, alertsOn, soundReady])

  // Count in the browser tab, also when a page changes its own title
  useEffect(() => {
    const apply = () => {
      const next = titleWithCount(document.title, orders.length)
      if (next !== document.title) document.title = next
    }
    apply()
    const titleTag = document.querySelector('title')
    if (!titleTag) return
    const observer = new MutationObserver(apply)
    observer.observe(titleTag, { childList: true })
    return () => observer.disconnect()
  }, [orders.length])

  const toggleAlerts = () => {
    const next = !alertsOn
    localStorage.setItem(ALERTS_KEY, next ? 'on' : 'off')
    setAlertsOn(next)
    if (!next) return
    getAudio()?.resume().then(ring).catch(() => {})
    askForPopups()
  }

  const canAskForPopups = 'Notification' in window && Notification.permission === 'default'
  const [popupsAsked, setPopupsAsked] = useState(false)
  const askForPopups = () => {
    if (!('Notification' in window) || Notification.permission !== 'default') return
    Promise.resolve(Notification.requestPermission()).finally(() => setPopupsAsked(true))
  }

  const label = alertsOn ? 'New order sound is on. Click to turn it off.' : 'New order sound is off. Click to turn it on.'
  const text = orders.length > 0 ? alertText(orders) : null

  return (
    <>
      <button type="button" onClick={toggleAlerts} title={label} aria-label={label} aria-pressed={alertsOn} style={styles.bell}>
        {alertsOn ? <Bell size={16} /> : <BellOff size={16} color="#b91c1c" />}
        {orders.length > 0 && <span style={styles.count}>{orders.length}</span>}
      </button>

      {text && createPortal(
        <div role="alert" style={styles.card}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
            <span style={styles.icon}><ShoppingBag size={18} /></span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={styles.title}>{text.title}</p>
              <p style={styles.body}>{text.body}</p>
            </div>
            <button type="button" onClick={dismiss} aria-label="Dismiss" style={styles.close}><X size={16} /></button>
          </div>
          {alertsOn && !soundReady && <p style={styles.hint}>Click anywhere on the page to hear the alert sound.</p>}
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button type="button" onClick={open} style={styles.open}>
              {orders.length === 1 ? 'Open order' : 'Open orders'}
            </button>
            {canAskForPopups && !popupsAsked && (
              <button type="button" onClick={askForPopups} style={styles.popups}>Turn on pop-ups</button>
            )}
          </div>
        </div>,
        document.body
      )}
    </>
  )
}

const button = { border: 'none', borderRadius: 8, cursor: 'pointer', fontSize: 13, fontWeight: 600, minHeight: 40, padding: '0 14px' }

const styles = {
  bell: {
    position: 'relative', width: 34, height: 34, flexShrink: 0, borderRadius: 8, background: '#fff',
    border: '1px solid #e5e5e3', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    cursor: 'pointer', color: '#141414',
  },
  count: {
    position: 'absolute', top: -6, right: -6, minWidth: 18, height: 18, padding: '0 4px', borderRadius: 9,
    background: '#dc2626', color: '#fff', fontSize: 11, fontWeight: 700, lineHeight: '18px', textAlign: 'center',
  },
  card: {
    position: 'fixed', right: 16, bottom: 16, zIndex: 9999, width: 'min(360px, calc(100vw - 32px))',
    boxSizing: 'border-box', padding: 16, borderRadius: 12, background: '#fff', color: '#141414',
    border: '2px solid #15803d', boxShadow: '0 16px 40px rgba(0,0,0,0.22)', fontFamily: "'Inter', sans-serif",
  },
  icon: {
    width: 36, height: 36, borderRadius: 8, background: '#dcfce7', color: '#15803d', flexShrink: 0,
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  },
  title: { margin: 0, fontSize: 15, fontWeight: 700 },
  body: { margin: '3px 0 0', fontSize: 13, color: '#525252', lineHeight: 1.45, overflowWrap: 'anywhere' },
  close: { background: 'none', border: 'none', padding: 6, margin: -6, cursor: 'pointer', color: '#6b6b6b' },
  hint: { margin: '10px 0 0', fontSize: 12, color: '#92400e' },
  open: { ...button, background: '#15803d', color: '#fff', flex: 1 },
  popups: { ...button, background: '#f4f4f3', color: '#141414' },
}
