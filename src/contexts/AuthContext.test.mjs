import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import fs from 'node:fs'
import os from 'node:os'
import esbuild from 'esbuild'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const authContextPath = path.join(__dirname, 'AuthContext.jsx')

// Minimal DOM shim for react-dom/client in Node (zero external deps needed)
function installMinimalDom() {
  class MiniNode {
    constructor(type, ownerDocument) {
      this.nodeType = type
      this.ownerDocument = ownerDocument
      this.childNodes = []
      this.parentNode = null
      this.style = {}
      this._listeners = new Map()
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child)
      child.parentNode = this
      this.childNodes.push(child)
      return child
    }
    insertBefore(newChild, refChild) {
      if (!refChild) return this.appendChild(newChild)
      if (newChild.parentNode) newChild.parentNode.removeChild(newChild)
      const idx = this.childNodes.indexOf(refChild)
      newChild.parentNode = this
      if (idx === -1) this.childNodes.push(newChild)
      else this.childNodes.splice(idx, 0, newChild)
      return newChild
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child)
      if (idx !== -1) {
        this.childNodes.splice(idx, 1)
        child.parentNode = null
      }
      return child
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set())
      this._listeners.get(type).add(fn)
    }
    removeEventListener(type, fn) {
      this._listeners.get(type)?.delete(fn)
    }
    set textContent(val) {
      this.childNodes = []
      this.nodeValue = String(val ?? '')
    }
    get textContent() {
      if (this.nodeType === 3) return this.nodeValue || ''
      return this.childNodes.map(c => c.textContent).join('')
    }
  }

  class MiniElement extends MiniNode {
    constructor(tagName, ownerDocument) {
      super(1, ownerDocument)
      this.tagName = tagName.toUpperCase()
      this.nodeName = this.tagName
      this.attributes = {}
    }
    setAttribute(k, v) { this.attributes[k] = String(v) }
    removeAttribute(k) { delete this.attributes[k] }
  }

  class MiniText extends MiniNode {
    constructor(text, ownerDocument) {
      super(3, ownerDocument)
      this.nodeName = '#text'
      this.nodeValue = String(text ?? '')
    }
  }

  class MiniComment extends MiniNode {
    constructor(text, ownerDocument) {
      super(8, ownerDocument)
      this.nodeName = '#comment'
      this.nodeValue = String(text ?? '')
    }
  }

  const doc = {
    nodeType: 9,
    createElement: (tag) => new MiniElement(tag, doc),
    createElementNS: (_ns, tag) => new MiniElement(tag, doc),
    createTextNode: (text) => new MiniText(text, doc),
    createComment: (text) => new MiniComment(text, doc),
    addEventListener: () => {},
    removeEventListener: () => {},
    contains: () => false,
    documentElement: null,
    activeElement: null,
  }
  doc.documentElement = new MiniElement('html', doc)
  doc.body = new MiniElement('body', doc)

  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  globalThis.window = globalThis
  const windowEvents = new EventTarget()
  globalThis.addEventListener = windowEvents.addEventListener.bind(windowEvents)
  globalThis.removeEventListener = windowEvents.removeEventListener.bind(windowEvents)
  globalThis.dispatchEvent = windowEvents.dispatchEvent.bind(windowEvents)
  globalThis.document = doc
  globalThis.HTMLElement = MiniElement
  globalThis.HTMLInputElement = MiniElement
  globalThis.HTMLTextAreaElement = MiniElement
  globalThis.HTMLSelectElement = MiniElement
  globalThis.HTMLIFrameElement = MiniElement
  globalThis.Element = MiniElement
  globalThis.Node = MiniNode
  if (!globalThis.navigator) {
    globalThis.navigator = { userAgent: 'node' }
  }
}

installMinimalDom()

const React = await import('react')
const { act } = React
const { createRoot } = await import('react-dom/client')
globalThis.__REACT_MODULE__ = React

// Build AuthContext.jsx into a temp ES module that delegates `supabase` and `react`
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapstore-auth-test-'))
const bundledOut = path.join(tmpDir, 'AuthContext.bundle.mjs')

await esbuild.build({
  entryPoints: [authContextPath],
  bundle: true,
  format: 'esm',
  outfile: bundledOut,
  plugins: [
    {
      name: 'mock-deps',
      setup(build) {
        build.onResolve({ filter: /^react$/ }, () => ({
          path: 'mock-react',
          namespace: 'mock-react-ns',
        }))
        build.onLoad({ filter: /.*/, namespace: 'mock-react-ns' }, () => ({
          contents: `
            const React = globalThis.__REACT_MODULE__;
            export default React;
            export const createContext = React.createContext;
            export const useCallback = React.useCallback;
            export const useContext = React.useContext;
            export const useEffect = React.useEffect;
            export const useRef = React.useRef;
            export const useState = React.useState;
          `,
          loader: 'js',
        }))
        build.onResolve({ filter: /supabase$/ }, () => ({
          path: 'mock-supabase',
          namespace: 'mock-supabase-ns',
        }))
        build.onLoad({ filter: /.*/, namespace: 'mock-supabase-ns' }, () => ({
          contents: `
            export const supabase = new Proxy({}, {
              get(_t, prop) {
                return globalThis.__MOCK_SUPABASE__[prop];
              }
            });
            export default supabase;
          `,
          loader: 'js',
        }))
      },
    },
  ],
})

const { AuthProvider, useAuth, deriveAuthPermissions } = await import(pathToFileURL(bundledOut).href)
fs.rmSync(tmpDir, { recursive: true, force: true })

function createDeferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function createSupabaseMock({
  initialSession = null,
  profileHandler = async () => ({ data: null, error: null }),
  signInHandler = async () => ({ data: { user: null, session: null }, error: null }),
  signOutHandler = async () => ({ error: null }),
} = {}) {
  const listeners = new Set()
  let unsubscribeCount = 0

  const mock = {
    auth: {
      getSession: async () => ({ data: { session: initialSession }, error: null }),
      onAuthStateChange: (cb) => {
        listeners.add(cb)
        return {
          data: {
            subscription: {
              unsubscribe: () => {
                unsubscribeCount += 1
                listeners.delete(cb)
              },
            },
          },
        }
      },
      signInWithPassword: signInHandler,
      signOut: signOutHandler,
    },
    from: (table) => {
      assert.equal(table, 'profiles')
      const state = { id: null }
      const builder = {
        select: () => builder,
        eq: (col, val) => {
          if (col === 'id') state.id = val
          return builder
        },
        single: () => profileHandler(state.id),
      }
      return builder
    },
    emitAuthChange: async (event, session) => {
      for (const cb of Array.from(listeners)) {
        await cb(event, session)
      }
    },
    getUnsubscribeCount: () => unsubscribeCount,
    getListenerCount: () => listeners.size,
  }

  return mock
}

async function mountAuthConsumer(supabaseMock) {
  globalThis.__MOCK_SUPABASE__ = supabaseMock
  const container = globalThis.document.createElement('div')
  const root = createRoot(container)
  let latestAuth = null

  function Consumer() {
    latestAuth = useAuth()
    return null
  }

  await act(async () => {
    root.render(
      React.createElement(
        AuthProvider,
        null,
        React.createElement(Consumer)
      )
    )
  })

  return {
    getAuth: () => latestAuth,
    unmount: async () => {
      await act(async () => {
        root.unmount()
      })
    },
  }
}

// ============================================================================
// 1. PURE PERMISSION MATRIX TESTS (deriveAuthPermissions)
// ============================================================================
test('deriveAuthPermissions enforces strict role, user match, and active status matrix', () => {
  const matrix = [
    {
      name: 'Active super_admin',
      user: { id: 'u-sa', email: 'owner@wrapstore.in' },
      profile: { id: 'u-sa', email: 'owner@wrapstore.in', role: 'super_admin', is_active: true },
      expected: { isSuperAdmin: true, isStoreManager: true },
    },
    {
      name: 'Active store_manager',
      user: { id: 'u-sm', email: 'staff@wrapstore.in' },
      profile: { id: 'u-sm', email: 'staff@wrapstore.in', role: 'store_manager', is_active: true },
      expected: { isSuperAdmin: false, isStoreManager: true },
    },
    {
      name: 'Inactive super_admin',
      user: { id: 'u-isa', email: 'owner@wrapstore.in' },
      profile: { id: 'u-isa', email: 'owner@wrapstore.in', role: 'super_admin', is_active: false },
      expected: { isSuperAdmin: false, isStoreManager: false },
    },
    {
      name: 'Inactive store_manager',
      user: { id: 'u-ism', email: 'staff@wrapstore.in' },
      profile: { id: 'u-ism', email: 'staff@wrapstore.in', role: 'store_manager', is_active: false },
      expected: { isSuperAdmin: false, isStoreManager: false },
    },
    {
      name: 'Missing profile',
      user: { id: 'u-miss', email: 'admin@wrapstore.in' },
      profile: null,
      expected: { isSuperAdmin: false, isStoreManager: false },
    },
    {
      name: 'Unrecognized role',
      user: { id: 'u-unk', email: 'admin@wrapstore.in' },
      profile: { id: 'u-unk', email: 'admin@wrapstore.in', role: 'cashier', is_active: true },
      expected: { isSuperAdmin: false, isStoreManager: false },
    },
    {
      name: 'No authenticated user',
      user: null,
      profile: { id: 'u-sa', email: 'owner@wrapstore.in', role: 'super_admin', is_active: true },
      expected: { isSuperAdmin: false, isStoreManager: false },
    },
    {
      name: 'Store Manager email containing "admin"',
      user: { id: 'u-sm-adm', email: 'store.admin@wrapstore.in' },
      profile: { id: 'u-sm-adm', email: 'store.admin@wrapstore.in', role: 'store_manager', is_active: true },
      expected: { isSuperAdmin: false, isStoreManager: true },
    },
    {
      name: 'Profile belonging to another user ID',
      user: { id: 'u-1', email: 'user1@wrapstore.in' },
      profile: { id: 'u-2', email: 'owner@wrapstore.in', role: 'super_admin', is_active: true },
      expected: { isSuperAdmin: false, isStoreManager: false },
    },
    {
      name: 'Non-boolean is_active',
      user: { id: 'u-str', email: 'owner@wrapstore.in' },
      profile: { id: 'u-str', email: 'owner@wrapstore.in', role: 'super_admin', is_active: 'true' },
      expected: { isSuperAdmin: false, isStoreManager: false },
    },
    {
      name: 'Whitespace-only user id',
      user: { id: '   ', email: 'owner@wrapstore.in' },
      profile: { id: '   ', email: 'owner@wrapstore.in', role: 'super_admin', is_active: true },
      expected: { isSuperAdmin: false, isStoreManager: false },
    },
    {
      name: 'Array profile object',
      user: { id: 'u-arr', email: 'owner@wrapstore.in' },
      profile: [{ id: 'u-arr', role: 'super_admin', is_active: true }],
      expected: { isSuperAdmin: false, isStoreManager: false },
    },
  ]

  for (const row of matrix) {
    const actual = deriveAuthPermissions(row.user, row.profile)
    assert.deepEqual(actual, row.expected, `Matrix case failed: ${row.name}`)
  }
})

// ============================================================================
// 2. MOUNTED AuthProvider INTEGRATION TESTS
// ============================================================================
test('AuthProvider grants expected permissions across all 8 user states', async () => {
  const cases = [
    {
      name: 'Active super_admin',
      session: { user: { id: 'u-1', email: 'owner@wrapstore.in' } },
      profileRes: { data: { id: 'u-1', email: 'owner@wrapstore.in', role: 'super_admin', is_active: true }, error: null },
      isSuperAdmin: true,
      isStoreManager: true,
    },
    {
      name: 'Active store_manager',
      session: { user: { id: 'u-2', email: 'cashier@wrapstore.in' } },
      profileRes: { data: { id: 'u-2', email: 'cashier@wrapstore.in', role: 'store_manager', is_active: true }, error: null },
      isSuperAdmin: false,
      isStoreManager: true,
    },
    {
      name: 'Inactive super_admin',
      session: { user: { id: 'u-3', email: 'owner@wrapstore.in' } },
      profileRes: { data: { id: 'u-3', email: 'owner@wrapstore.in', role: 'super_admin', is_active: false }, error: null },
      isSuperAdmin: false,
      isStoreManager: false,
    },
    {
      name: 'Inactive store_manager',
      session: { user: { id: 'u-4', email: 'cashier@wrapstore.in' } },
      profileRes: { data: { id: 'u-4', email: 'cashier@wrapstore.in', role: 'store_manager', is_active: false }, error: null },
      isSuperAdmin: false,
      isStoreManager: false,
    },
    {
      name: 'Missing profile',
      session: { user: { id: 'u-5', email: 'admin@wrapstore.in' } },
      profileRes: { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned' } },
      isSuperAdmin: false,
      isStoreManager: false,
    },
    {
      name: 'Unrecognized role',
      session: { user: { id: 'u-6', email: 'admin@wrapstore.in' } },
      profileRes: { data: { id: 'u-6', email: 'admin@wrapstore.in', role: 'viewer', is_active: true }, error: null },
      isSuperAdmin: false,
      isStoreManager: false,
    },
    {
      name: 'No authenticated user',
      session: null,
      profileRes: { data: null, error: null },
      isSuperAdmin: false,
      isStoreManager: false,
    },
    {
      name: 'Store Manager email containing "admin"',
      session: { user: { id: 'u-8', email: 'store.admin@wrapstore.in' } },
      profileRes: { data: { id: 'u-8', email: 'store.admin@wrapstore.in', role: 'store_manager', is_active: true }, error: null },
      isSuperAdmin: false,
      isStoreManager: true,
    },
  ]

  for (const c of cases) {
    const mock = createSupabaseMock({
      initialSession: c.session,
      profileHandler: async () => c.profileRes,
    })
    const { getAuth, unmount } = await mountAuthConsumer(mock)
    const auth = getAuth()
    assert.equal(auth.loading, false, `${c.name}: loading should be false`)
    assert.equal(auth.isSuperAdmin, c.isSuperAdmin, `${c.name}: isSuperAdmin`)
    assert.equal(auth.isStoreManager, c.isStoreManager, `${c.name}: isStoreManager`)
    await unmount()
    assert.equal(mock.getUnsubscribeCount(), 1, `${c.name}: should unsubscribe on unmount`)
  }
})

test('AuthProvider clears cached profile when refreshProfile fails', async () => {
  let shouldFail = false
  const mock = createSupabaseMock({
    initialSession: { user: { id: 'u-1', email: 'owner@wrapstore.in' } },
    profileHandler: async (id) => {
      if (shouldFail) return { data: null, error: new Error('Network failure') }
      return { data: { id, role: 'super_admin', is_active: true }, error: null }
    },
  })

  const { getAuth, unmount } = await mountAuthConsumer(mock)
  assert.equal(getAuth().isSuperAdmin, true)
  assert.equal(getAuth().isStoreManager, true)
  assert.equal(getAuth().profile.id, 'u-1')

  shouldFail = true
  await act(async () => {
    await getAuth().refreshProfile()
  })

  assert.equal(getAuth().profile, null)
  assert.equal(getAuth().isSuperAdmin, false)
  assert.equal(getAuth().isStoreManager, false)
  await unmount()
})

test('AuthProvider clears user, profile, session, and permissions on logout', async () => {
  const mock = createSupabaseMock({
    initialSession: { access_token: 'tok-1', user: { id: 'u-1', email: 'owner@wrapstore.in' } },
    profileHandler: async (id) => ({
      data: { id, role: 'super_admin', is_active: true },
      error: null,
    }),
  })

  const { getAuth, unmount } = await mountAuthConsumer(mock)
  assert.equal(getAuth().isSuperAdmin, true)

  await act(async () => {
    await getAuth().signOut()
  })

  assert.equal(getAuth().user, null)
  assert.equal(getAuth().profile, null)
  assert.equal(getAuth().session, null)
  assert.equal(getAuth().isSuperAdmin, false)
  assert.equal(getAuth().isStoreManager, false)
  assert.equal(getAuth().refreshProfile(), null)
  await unmount()
})

test('AuthProvider signs out when the saved login disappears without an auth event', async () => {
  const session = { access_token: 'tok-1', user: { id: 'u-1', email: 'owner@wrapstore.in' } }
  const mock = createSupabaseMock({
    initialSession: session,
    profileHandler: async (id) => ({ data: { id, role: 'super_admin', is_active: true }, error: null }),
  })
  const { getAuth, unmount } = await mountAuthConsumer(mock)
  const focusTab = () => act(async () => { globalThis.dispatchEvent(new Event('focus')) })

  await focusTab()
  assert.equal(getAuth().isSuperAdmin, true, 'a valid login is kept')

  mock.auth.getSession = async () => ({ data: { session: null }, error: { message: 'Failed to fetch' } })
  await focusTab()
  assert.equal(getAuth().isSuperAdmin, true, 'a dropped connection does not sign staff out')

  mock.auth.getSession = async () => ({ data: { session: null }, error: null })
  await focusTab()
  assert.equal(getAuth().user, null)
  assert.equal(getAuth().isStoreManager, false)
  assert.equal(getAuth().loading, false)
  assert.equal(getAuth().sessionLost, true)

  await act(async () => { await mock.emitAuthChange('SIGNED_IN', session) })
  assert.equal(getAuth().isSuperAdmin, true)
  assert.equal(getAuth().sessionLost, false)
  await unmount()
})

test('AuthProvider clears stale profile immediately when switching users', async () => {
  const deferredB = createDeferred()
  const mock = createSupabaseMock({
    initialSession: { user: { id: 'user-a', email: 'a@wrapstore.in' } },
    profileHandler: async (id) => {
      if (id === 'user-a') {
        return { data: { id: 'user-a', role: 'super_admin', is_active: true }, error: null }
      }
      return deferredB.promise
    },
  })

  const { getAuth, unmount } = await mountAuthConsumer(mock)
  assert.equal(getAuth().profile.id, 'user-a')
  assert.equal(getAuth().isSuperAdmin, true)

  // Trigger switch to user-b without awaiting profile fetch completion yet
  let emitPromise
  await act(async () => {
    emitPromise = mock.emitAuthChange('SIGNED_IN', {
      user: { id: 'user-b', email: 'b@wrapstore.in' },
    })
    await Promise.resolve()
  })

  // While user-b's profile is still loading, user-a's profile and permissions MUST be gone
  assert.equal(getAuth().user.id, 'user-b')
  assert.equal(getAuth().profile, null)
  assert.equal(getAuth().isSuperAdmin, false)
  assert.equal(getAuth().isStoreManager, false)

  // Resolve user-b's profile
  await act(async () => {
    deferredB.resolve({
      data: { id: 'user-b', role: 'store_manager', is_active: true },
      error: null,
    })
    await emitPromise
  })

  assert.equal(getAuth().profile.id, 'user-b')
  assert.equal(getAuth().isSuperAdmin, false)
  assert.equal(getAuth().isStoreManager, true)
  await unmount()
})

test('AuthProvider prevents older overlapping profile request from overwriting newer user profile', async () => {
  const deferredA = createDeferred()
  const deferredB = createDeferred()

  const mock = createSupabaseMock({
    initialSession: { user: { id: 'user-a', email: 'a@wrapstore.in' } },
    profileHandler: async (id) => {
      if (id === 'user-a') return deferredA.promise
      return deferredB.promise
    },
  })

  globalThis.__MOCK_SUPABASE__ = mock
  const container = globalThis.document.createElement('div')
  const root = createRoot(container)
  let latestAuth = null
  function Consumer() {
    latestAuth = useAuth()
    return null
  }

  // Mount without blocking on deferredA
  await act(async () => {
    root.render(React.createElement(AuthProvider, null, React.createElement(Consumer)))
    await Promise.resolve()
  })

  // User B signs in while User A's profile request is still pending
  let emitBPromise
  await act(async () => {
    emitBPromise = mock.emitAuthChange('SIGNED_IN', {
      user: { id: 'user-b', email: 'b@wrapstore.in' },
    })
    await Promise.resolve()
  })

  // User B resolves FIRST as store_manager
  await act(async () => {
    deferredB.resolve({
      data: { id: 'user-b', role: 'store_manager', is_active: true },
      error: null,
    })
    await emitBPromise
  })

  assert.equal(latestAuth.user.id, 'user-b')
  assert.equal(latestAuth.profile.id, 'user-b')
  assert.equal(latestAuth.isSuperAdmin, false)
  assert.equal(latestAuth.isStoreManager, true)

  // Now User A's stale super_admin response resolves LATE
  await act(async () => {
    deferredA.resolve({
      data: { id: 'user-a', role: 'super_admin', is_active: true },
      error: null,
    })
    await Promise.resolve()
    await Promise.resolve()
  })

  // Must remain User B's profile and permissions
  assert.equal(latestAuth.user.id, 'user-b')
  assert.equal(latestAuth.profile.id, 'user-b')
  assert.equal(latestAuth.isSuperAdmin, false)
  assert.equal(latestAuth.isStoreManager, true)

  await act(async () => {
    root.unmount()
  })
})

test('AuthProvider ignores in-flight profile response if user logs out first', async () => {
  const deferredA = createDeferred()
  const mock = createSupabaseMock({
    initialSession: { user: { id: 'user-a', email: 'a@wrapstore.in' } },
    profileHandler: async () => deferredA.promise,
  })

  globalThis.__MOCK_SUPABASE__ = mock
  const container = globalThis.document.createElement('div')
  const root = createRoot(container)
  let latestAuth = null
  function Consumer() {
    latestAuth = useAuth()
    return null
  }

  await act(async () => {
    root.render(React.createElement(AuthProvider, null, React.createElement(Consumer)))
    await Promise.resolve()
  })

  await act(async () => {
    await latestAuth.signOut()
  })

  await act(async () => {
    deferredA.resolve({
      data: { id: 'user-a', role: 'super_admin', is_active: true },
      error: null,
    })
    await Promise.resolve()
  })

  assert.equal(latestAuth.user, null)
  assert.equal(latestAuth.profile, null)
  assert.equal(latestAuth.isSuperAdmin, false)
  assert.equal(latestAuth.isStoreManager, false)

  await act(async () => {
    root.unmount()
  })
})

test('AuthProvider rejects profile whose id does not match authenticated user id', async () => {
  const mock = createSupabaseMock({
    initialSession: { user: { id: 'user-a', email: 'a@wrapstore.in' } },
    profileHandler: async () => ({
      data: { id: 'user-other', role: 'super_admin', is_active: true },
      error: null,
    }),
  })

  const { getAuth, unmount } = await mountAuthConsumer(mock)
  assert.equal(getAuth().user.id, 'user-a')
  assert.equal(getAuth().profile, null)
  assert.equal(getAuth().isSuperAdmin, false)
  assert.equal(getAuth().isStoreManager, false)
  await unmount()
})

test('AuthProvider ignores older failed refreshProfile when a newer refreshProfile succeeds', async () => {
  let callNum = 0
  const d1 = createDeferred()
  const d2 = createDeferred()

  const mock = createSupabaseMock({
    initialSession: { user: { id: 'user-a', email: 'a@wrapstore.in' } },
    profileHandler: async () => {
      callNum += 1
      if (callNum === 1) {
        return { data: { id: 'user-a', role: 'store_manager', is_active: true }, error: null }
      }
      if (callNum === 2) return d1.promise
      return d2.promise
    },
  })

  const { getAuth, unmount } = await mountAuthConsumer(mock)
  assert.equal(getAuth().isStoreManager, true)

  let p1, p2
  await act(async () => {
    p1 = getAuth().refreshProfile()
    p2 = getAuth().refreshProfile()
    d2.resolve({ data: { id: 'user-a', role: 'super_admin', is_active: true }, error: null })
    await p2
  })

  assert.equal(getAuth().isSuperAdmin, true)

  await act(async () => {
    d1.resolve({ data: null, error: new Error('Timed out old request') })
    await p1
  })

  assert.equal(getAuth().profile.id, 'user-a')
  assert.equal(getAuth().isSuperAdmin, true)
  assert.equal(getAuth().isStoreManager, true)
  await unmount()
})

test('AuthProvider supports signIn flow and preserves loading=false across TOKEN_REFRESHED', async () => {
  let mockRef
  const mock = createSupabaseMock({
    initialSession: null,
    profileHandler: async (id) => ({
      data: { id, role: 'store_manager', is_active: true },
      error: null,
    }),
    signInHandler: async ({ email }) => {
      const nextSession = { access_token: 'tok-sm', user: { id: 'sm-1', email } }
      await mockRef.emitAuthChange('SIGNED_IN', nextSession)
      return { data: { user: nextSession.user, session: nextSession }, error: null }
    },
  })
  mockRef = mock

  const { getAuth, unmount } = await mountAuthConsumer(mock)
  assert.equal(getAuth().user, null)
  assert.equal(getAuth().isStoreManager, false)

  await act(async () => {
    const res = await getAuth().signIn('store.admin@wrapstore.in', 'secret')
    assert.equal(res.error, null)
  })

  assert.equal(getAuth().user.id, 'sm-1')
  assert.equal(getAuth().profile.id, 'sm-1')
  assert.equal(getAuth().isSuperAdmin, false)
  assert.equal(getAuth().isStoreManager, true)
  assert.equal(getAuth().loading, false)

  // TOKEN_REFRESHED should not flip loading back to true
  await act(async () => {
    await mock.emitAuthChange('TOKEN_REFRESHED', {
      access_token: 'tok-sm-2',
      user: { id: 'sm-1', email: 'store.admin@wrapstore.in' },
    })
  })
  assert.equal(getAuth().loading, false)
  assert.equal(getAuth().isStoreManager, true)
  await unmount()
})

test('AuthProvider works under React.StrictMode and isolates stale first-mount getSession', async () => {
  let getSessionCount = 0
  const staleFirstMountSession = createDeferred()
  const mock = createSupabaseMock({
    profileHandler: async (id) => ({
      data: { id, role: id === 'remount-user' ? 'store_manager' : 'super_admin', is_active: true },
      error: null,
    }),
  })
  mock.auth.getSession = async () => {
    getSessionCount += 1
    if (getSessionCount === 1) {
      return staleFirstMountSession.promise
    }
    return {
      data: { session: { user: { id: 'remount-user', email: 'sm@wrapstore.in' } } },
      error: null,
    }
  }

  globalThis.__MOCK_SUPABASE__ = mock
  const container = globalThis.document.createElement('div')
  const root = createRoot(container)
  let latestAuth = null
  function Consumer() {
    latestAuth = useAuth()
    return null
  }

  await act(async () => {
    root.render(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(AuthProvider, null, React.createElement(Consumer))
      )
    )
  })

  // StrictMode remounted cleanly; active subscription count must be 1
  assert.equal(mock.getListenerCount(), 1)
  assert.equal(latestAuth.loading, false)
  assert.equal(latestAuth.user.id, 'remount-user')
  assert.equal(latestAuth.profile.id, 'remount-user')
  assert.equal(latestAuth.isSuperAdmin, false)
  assert.equal(latestAuth.isStoreManager, true)

  // Now resolve the stale getSession() from StrictMode's discarded first mount with a super_admin session
  await act(async () => {
    staleFirstMountSession.resolve({
      data: { session: { user: { id: 'stale-sa', email: 'sa@wrapstore.in' } } },
      error: null,
    })
    await Promise.resolve()
    await Promise.resolve()
  })

  // Must remain remount-user, and refreshProfile/signOut must still work (mountedRef is true)
  assert.equal(latestAuth.user.id, 'remount-user')
  assert.equal(latestAuth.isSuperAdmin, false)
  assert.equal(latestAuth.isStoreManager, true)

  await act(async () => {
    const refreshed = await latestAuth.refreshProfile()
    assert.equal(refreshed.id, 'remount-user')
  })

  await act(async () => {
    await latestAuth.signOut()
  })
  assert.equal(latestAuth.user, null)
  assert.equal(latestAuth.profile, null)
  assert.equal(latestAuth.isStoreManager, false)

  await act(async () => {
    root.unmount()
  })
  assert.equal(mock.getListenerCount(), 0)
})

test('AuthProvider ignores slow getSession() that resolves after a newer auth state event', async () => {
  const slowGetSession = createDeferred()
  const mock = createSupabaseMock({
    profileHandler: async (id) => ({
      data: { id, role: id === 'new-user' ? 'store_manager' : 'super_admin', is_active: true },
      error: null,
    }),
  })
  mock.auth.getSession = () => slowGetSession.promise

  globalThis.__MOCK_SUPABASE__ = mock
  const container = globalThis.document.createElement('div')
  const root = createRoot(container)
  let latestAuth = null
  function Consumer() {
    latestAuth = useAuth()
    return null
  }

  await act(async () => {
    root.render(React.createElement(AuthProvider, null, React.createElement(Consumer)))
    await Promise.resolve()
  })

  // Newer SIGNED_IN event arrives while getSession() is still pending
  await act(async () => {
    await mock.emitAuthChange('SIGNED_IN', {
      user: { id: 'new-user', email: 'new@wrapstore.in' },
    })
  })

  assert.equal(latestAuth.user.id, 'new-user')
  assert.equal(latestAuth.isSuperAdmin, false)
  assert.equal(latestAuth.isStoreManager, true)

  // Stale getSession() resolves late with an older super_admin user
  await act(async () => {
    slowGetSession.resolve({
      data: { session: { user: { id: 'old-sa', email: 'old@wrapstore.in' } } },
      error: null,
    })
    await Promise.resolve()
    await Promise.resolve()
  })

  assert.equal(latestAuth.user.id, 'new-user')
  assert.equal(latestAuth.profile.id, 'new-user')
  assert.equal(latestAuth.isSuperAdmin, false)
  assert.equal(latestAuth.isStoreManager, true)

  await act(async () => {
    root.unmount()
  })
})

test('AuthProvider handles signIn failure and direct signIn without auth event emission', async () => {
  let failLogin = true
  const mock = createSupabaseMock({
    initialSession: null,
    profileHandler: async (id) => ({
      data: { id, role: 'super_admin', is_active: true },
      error: null,
    }),
    signInHandler: async ({ email }) => {
      if (failLogin) {
        return { data: null, error: { message: 'Invalid login credentials' } }
      }
      const session = { access_token: 'tok-direct', user: { id: 'sa-direct', email } }
      return { data: { user: session.user, session }, error: null }
    },
  })

  const { getAuth, unmount } = await mountAuthConsumer(mock)

  await act(async () => {
    const res = await getAuth().signIn('bad@wrapstore.in', 'wrong')
    assert.equal(res.data, null)
    assert.equal(res.error.message, 'Invalid login credentials')
  })
  assert.equal(getAuth().loading, false)
  assert.equal(getAuth().user, null)
  assert.equal(getAuth().isSuperAdmin, false)

  failLogin = false
  await act(async () => {
    const res = await getAuth().signIn('owner@wrapstore.in', 'correct')
    assert.equal(res.error, null)
  })
  assert.equal(getAuth().loading, false)
  assert.equal(getAuth().user.id, 'sa-direct')
  assert.equal(getAuth().profile.id, 'sa-direct')
  assert.equal(getAuth().isSuperAdmin, true)
  assert.equal(getAuth().isStoreManager, true)

  await unmount()
})

test('AuthProvider rejects signIn when authenticated user lacks a valid active staff profile', async () => {
  let signOutCalled = 0
  const mock = createSupabaseMock({
    initialSession: null,
    profileHandler: async () => ({
      data: null,
      error: { message: 'No rows found' },
    }),
    signInHandler: async ({ email }) => {
      const session = { access_token: 'tok-cust', user: { id: 'cust-1', email } }
      return { data: { user: session.user, session }, error: null }
    },
    signOutHandler: async () => {
      signOutCalled += 1
      return { error: null }
    },
  })

  const { getAuth, unmount } = await mountAuthConsumer(mock)

  await act(async () => {
    const res = await getAuth().signIn('customer@example.com', 'DemoUser@123')
    assert.equal(res.data, null)
    assert.equal(
      res.error.message,
      'Your account is not authorized to access the WrapStore POS. Contact your administrator.'
    )
  })

  assert.equal(signOutCalled, 1)
  assert.equal(getAuth().user, null)
  assert.equal(getAuth().profile, null)
  assert.equal(getAuth().isSuperAdmin, false)
  assert.equal(getAuth().isStoreManager, false)
  await unmount()
})
