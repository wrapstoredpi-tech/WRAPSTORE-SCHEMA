import React, { useState, useEffect } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import Sidebar from './Sidebar'
import Header from './Header'

// On laptops the menu starts as icons, so pages get the width. Each screen type remembers its own choice.
const PHONE_QUERY = '(max-width: 768px)'
const LAPTOP_QUERY = '(min-width: 769px) and (max-width: 1699px)'
const WIDE_KEY = 'wrapstore_sidebar_collapsed'
const LAPTOP_KEY = 'wrapstore_sidebar_collapsed_laptop'

const readCollapsed = (isLaptop) => {
  const saved = localStorage.getItem(isLaptop ? LAPTOP_KEY : WIDE_KEY)
  return saved === null ? isLaptop : saved === 'true'
}

const Layout = () => {
  const [isLaptop, setIsLaptop] = useState(() => window.matchMedia(LAPTOP_QUERY).matches)
  const [isCollapsed, setIsCollapsed] = useState(() => readCollapsed(isLaptop))

  // Moving the window between a laptop and a monitor applies that screen's own choice
  useEffect(() => {
    const query = window.matchMedia(LAPTOP_QUERY)
    const onChange = () => {
      setIsLaptop(query.matches)
      setIsCollapsed(readCollapsed(query.matches))
    }
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  // On phones the menu is hidden and slides in over the page
  const [isPhone, setIsPhone] = useState(() => window.matchMedia(PHONE_QUERY).matches)
  const [phoneMenuOpen, setPhoneMenuOpen] = useState(false)
  const { pathname } = useLocation()
  useEffect(() => {
    const query = window.matchMedia(PHONE_QUERY)
    const onChange = () => { setIsPhone(query.matches); setPhoneMenuOpen(false) }
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  useEffect(() => setPhoneMenuOpen(false), [pathname])

  const toggleSidebar = () => {
    if (isPhone) { setPhoneMenuOpen(open => !open); return }
    const next = !isCollapsed
    localStorage.setItem(isLaptop ? LAPTOP_KEY : WIDE_KEY, String(next))
    setIsCollapsed(next)
  }

  const sidebarCollapsed = isPhone ? false : isCollapsed

  return (
    <div className={`app-layout ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      <Sidebar isCollapsed={sidebarCollapsed} isOpen={isPhone && phoneMenuOpen} toggleSidebar={toggleSidebar} />
      {isPhone && phoneMenuOpen && <div className="sidebar-backdrop" onClick={() => setPhoneMenuOpen(false)} />}
      <div className="main-content">
        <Header isCollapsed={isPhone ? !phoneMenuOpen : isCollapsed} toggleSidebar={toggleSidebar} />
        <main className="page-content">
          <Outlet />
        </main>
      </div>
    </div>
  )
}

export default Layout
