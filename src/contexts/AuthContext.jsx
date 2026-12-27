import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

const AuthContext = createContext({})

export const UNAUTHORIZED_POS_MESSAGE =
  'Your account is not authorized to access the WrapStore POS. Contact your administrator.'

export const SESSION_LOST_MESSAGE = 'You were signed out. Please sign in again.'

const SESSION_CHECK_MS = 30_000

export const useAuth = () => {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}

export const deriveAuthPermissions = (user, profile) => {
  const hasValidUser = Boolean(user && typeof user.id === 'string' && user.id.trim().length > 0)
  const hasValidProfile = Boolean(
    hasValidUser &&
    profile &&
    typeof profile === 'object' &&
    !Array.isArray(profile) &&
    typeof profile.id === 'string' &&
    profile.id === user.id &&
    profile.is_active === true
  )

  if (!hasValidProfile) {
    return {
      isSuperAdmin: false,
      isStoreManager: false,
    }
  }

  const isSuperAdmin = profile.role === 'super_admin'
  const isStoreManager = profile.role === 'store_manager' || isSuperAdmin

  return {
    isSuperAdmin,
    isStoreManager,
  }
}

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null)
  const [profile, setProfile] = useState(null)
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(true)
  const [sessionLost, setSessionLost] = useState(false)

  const mountedRef = useRef(true)
  const latestRequestIdRef = useRef(0)
  const activeUserIdRef = useRef(null)
  const authEventSeenRef = useRef(false)
  const inFlightFetchRef = useRef(null)

  const clearAuthState = useCallback((stopLoading = false) => {
    latestRequestIdRef.current += 1
    activeUserIdRef.current = null
    inFlightFetchRef.current = null
    if (!mountedRef.current) return
    setSession(null)
    setUser(null)
    setProfile(null)
    if (stopLoading) {
      setLoading(false)
    }
  }, [])

  const fetchProfile = useCallback(async (userId) => {
    if (!userId) {
      if (mountedRef.current) {
        setProfile(null)
        setLoading(false)
      }
      return null
    }

    const requestId = ++latestRequestIdRef.current
    if (activeUserIdRef.current !== userId) {
      activeUserIdRef.current = userId
      if (mountedRef.current) {
        setProfile(null)
      }
    }

    const fetchPromise = (async () => {
      try {
        const { data, error } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', userId)
          .single()

        if (
          !mountedRef.current ||
          requestId !== latestRequestIdRef.current ||
          activeUserIdRef.current !== userId
        ) {
          return null
        }

        if (error) throw error

        if (!data || data.id !== userId) {
          setProfile(null)
          return null
        }

        setProfile(data)
        return data
      } catch (err) {
        console.warn('Profile fetch note:', err?.message || err)
        if (
          mountedRef.current &&
          requestId === latestRequestIdRef.current &&
          activeUserIdRef.current === userId
        ) {
          setProfile(null)
        }
        return null
      } finally {
        if (inFlightFetchRef.current?.requestId === requestId) {
          inFlightFetchRef.current = null
        }
        if (mountedRef.current && requestId === latestRequestIdRef.current) {
          setLoading(false)
        }
      }
    })()

    inFlightFetchRef.current = { userId, requestId, promise: fetchPromise }
    return fetchPromise
  }, [])

  const syncSession = useCallback(async (nextSession) => {
    const nextUser = nextSession?.user
    const nextUserId = typeof nextUser?.id === 'string' && nextUser.id.trim().length > 0 ? nextUser.id : null
    if (!nextUserId) {
      clearAuthState(true)
      return null
    }

    if (activeUserIdRef.current !== nextUserId) {
      activeUserIdRef.current = nextUserId
      if (mountedRef.current) {
        setProfile(null)
      }
    }

    if (mountedRef.current) {
      setSession(nextSession)
      setUser(nextUser)
      setSessionLost(false)
    }

    return fetchProfile(nextUserId)
  }, [clearAuthState, fetchProfile])

  useEffect(() => {
    let isCurrentEffect = true
    mountedRef.current = true
    authEventSeenRef.current = false

    // Get initial session
    supabase.auth.getSession()
      .then(async ({ data: { session: initialSession } }) => {
        if (!isCurrentEffect || !mountedRef.current || authEventSeenRef.current) return
        if (initialSession?.user) {
          await syncSession(initialSession)
        } else {
          clearAuthState(true)
        }
      })
      .catch(err => {
        console.error('Error fetching session:', err)
        if (!isCurrentEffect || !mountedRef.current || authEventSeenRef.current) return
        clearAuthState(true)
      })
      .finally(() => {
        if (isCurrentEffect && mountedRef.current && !authEventSeenRef.current && !inFlightFetchRef.current) {
          setLoading(false)
        }
      })

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (_event, nextSession) => {
        if (!isCurrentEffect || !mountedRef.current) return
        authEventSeenRef.current = true
        if (nextSession?.user) {
          await syncSession(nextSession)
        } else {
          clearAuthState(true)
        }
      }
    )

    return () => {
      isCurrentEffect = false
      mountedRef.current = false
      subscription?.unsubscribe()
    }
  }, [clearAuthState, syncSession])

  // Clearing the browser's site data removes the saved login without any auth event.
  // The page would then stay open while every request goes out signed out.
  useEffect(() => {
    let active = true

    const checkSession = async () => {
      const userId = activeUserIdRef.current
      if (!userId) return
      try {
        const { data, error } = await supabase.auth.getSession()
        // An error can be a dropped connection during a token refresh, so keep the page open
        if (!active || error || data?.session || activeUserIdRef.current !== userId) return
        clearAuthState(true)
        setSessionLost(true)
      } catch (err) {
        console.warn('Session check failed, trying again shortly:', err?.message || err)
      }
    }

    const interval = setInterval(checkSession, SESSION_CHECK_MS)
    window.addEventListener('focus', checkSession)
    document.addEventListener('visibilitychange', checkSession)
    return () => {
      active = false
      clearInterval(interval)
      window.removeEventListener('focus', checkSession)
      document.removeEventListener('visibilitychange', checkSession)
    }
  }, [clearAuthState])

  const signIn = useCallback(async (email, password) => {
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) throw error
      if (data?.session?.user) {
        let fetchedProfile = null
        if (inFlightFetchRef.current?.userId === data.session.user.id) {
          fetchedProfile = await inFlightFetchRef.current.promise
        } else {
          fetchedProfile = await syncSession(data.session)
        }

        const { isStoreManager: hasStaffAccess } = deriveAuthPermissions(data.session.user, fetchedProfile)
        if (!hasStaffAccess) {
          clearAuthState(true)
          try {
            await supabase.auth.signOut()
          } catch {
            // ignore signOut cleanup error; local state is already cleared
          }
          return {
            data: null,
            error: { message: UNAUTHORIZED_POS_MESSAGE, code: 'UNAUTHORIZED_POS_ACCESS' },
          }
        }
      }
      return { data, error: null }
    } catch (error) {
      return { data: null, error }
    }
  }, [clearAuthState, syncSession])

  const signOut = useCallback(async () => {
    clearAuthState(false)
    if (mountedRef.current) {
      setLoading(true)
    }
    try {
      await supabase.auth.signOut()
    } catch (error) {
      console.error('Sign out error:', error)
    } finally {
      if (mountedRef.current) {
        if (activeUserIdRef.current === null) {
          setUser(null)
          setProfile(null)
          setSession(null)
          setLoading(false)
        }
      }
    }
  }, [clearAuthState])

  const refreshProfile = useCallback(() => {
    const targetUserId = activeUserIdRef.current
    return targetUserId ? fetchProfile(targetUserId) : null
  }, [fetchProfile])

  const { isSuperAdmin, isStoreManager } = deriveAuthPermissions(user, profile)

  const value = {
    user,
    profile,
    session,
    loading,
    sessionLost,
    signIn,
    signOut,
    isSuperAdmin,
    isStoreManager,
    refreshProfile,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export default AuthContext
