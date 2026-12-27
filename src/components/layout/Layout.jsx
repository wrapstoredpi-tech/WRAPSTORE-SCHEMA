import React, { useState, useEffect } from 'react'
import { Outlet } from 'react-router-dom'
import Sidebar from './Sidebar'
import Header from './Header'

// On laptops the menu starts as icons, so pages get the width. Each screen type remembers its own choice.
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

  const toggleSidebar = () => {
    const next = !isCollapsed
    localStorage.setItem(isLaptop ? LAPTOP_KEY : WIDE_KEY, String(next))
    setIsCollapsed(next)
  }

  return (
    <div className={`app-layout ${isCollapsed ? 'sidebar-collapsed' : ''}`}>
      <Sidebar isCollapsed={isCollapsed} toggleSidebar={toggleSidebar} />
      <div className="main-content">
        <Header isCollapsed={isCollapsed} toggleSidebar={toggleSidebar} />
        <main className="page-content">
          <Outlet />
        </main>
      </div>
    </div>
  )
}

export default Layout
