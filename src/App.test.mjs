import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import fs from 'node:fs'
import os from 'node:os'
import esbuild from 'esbuild'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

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
      this.childNodes = val === '' || val == null ? [] : [new MiniText(val, this.ownerDocument)]
    }
    get textContent() {
      if (this.nodeType === 3) return this.nodeValue || ''
      return this.childNodes.map(c => c.textContent).join(' ')
    }
  }

  class MiniElement extends MiniNode {
    constructor(tagName, ownerDocument) {
      super(1, ownerDocument)
      this.tagName = tagName.toUpperCase()
      this.nodeName = this.tagName
      this.attributes = {}
      this.value = ''
    }
    setAttribute(k, v) { this.attributes[k] = String(v) }
    removeAttribute(k) { delete this.attributes[k] }
    getAttribute(k) { return this.attributes[k] ?? null }
    focus() {}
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
  globalThis.addEventListener = () => {}
  globalThis.removeEventListener = () => {}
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
const ReactRouterDom = await import('react-router-dom')
const { MemoryRouter, Routes, Route, useLocation } = ReactRouterDom
const LucideReact = await import('lucide-react')

globalThis.__REACT_MODULE__ = React
globalThis.__RRD_MODULE__ = ReactRouterDom
globalThis.__LUCIDE_MODULE__ = LucideReact

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapstore-pos-routes-test-'))
const entryWrapper = path.join(tmpDir, 'entry.js')
const bundledOut = path.join(tmpDir, 'PosRoutes.bundle.mjs')

fs.writeFileSync(
  entryWrapper,
  `
  export { AuthProvider, useAuth, UNAUTHORIZED_POS_MESSAGE } from ${JSON.stringify(path.join(__dirname, 'contexts', 'AuthContext.jsx'))};
  export { ProtectedRoute, PublicOnlyRoute } from ${JSON.stringify(path.join(__dirname, 'App.jsx'))};
  export { default as Login } from ${JSON.stringify(path.join(__dirname, 'pages', 'Login.jsx'))};
  export { default as Sidebar } from ${JSON.stringify(path.join(__dirname, 'components', 'layout', 'Sidebar.jsx'))};
  `
)

await esbuild.build({
  entryPoints: [entryWrapper],
  bundle: true,
  format: 'esm',
  outfile: bundledOut,
  plugins: [
    {
      name: 'mock-externals',
      setup(build) {
        build.onResolve({ filter: /^react$/ }, () => ({ path: 'm-react', namespace: 'm-react' }))
        build.onLoad({ filter: /.*/, namespace: 'm-react' }, () => ({
          contents: `
            const R = globalThis.__REACT_MODULE__;
            export default R;
            export const createContext = R.createContext;
            export const useCallback = R.useCallback;
            export const useContext = R.useContext;
            export const useEffect = R.useEffect;
            export const useRef = R.useRef;
            export const useState = R.useState;
          `,
          loader: 'js',
        }))

        build.onResolve({ filter: /^react-router-dom$/ }, () => ({ path: 'm-rrd', namespace: 'm-rrd' }))
        build.onLoad({ filter: /.*/, namespace: 'm-rrd' }, () => ({
          contents: `
            const RRD = globalThis.__RRD_MODULE__;
            export const BrowserRouter = RRD.BrowserRouter;
            export const Routes = RRD.Routes;
            export const Route = RRD.Route;
            export const Navigate = RRD.Navigate;
            export const NavLink = RRD.NavLink;
            export const useLocation = RRD.useLocation;
            export const useNavigate = RRD.useNavigate;
          `,
          loader: 'js',
        }))

        build.onResolve({ filter: /^lucide-react$/ }, () => ({ path: 'm-lucide', namespace: 'm-lucide' }))
        build.onLoad({ filter: /.*/, namespace: 'm-lucide' }, () => ({
          contents: `
            const L = globalThis.__LUCIDE_MODULE__;
            export const Eye = L.Eye;
            export const EyeOff = L.EyeOff;
            export const AlertCircle = L.AlertCircle;
            export const LogIn = L.LogIn;
            export const LayoutDashboard = L.LayoutDashboard;
            export const ShoppingBag = L.ShoppingBag;
            export const Tag = L.Tag;
            export const Package = L.Package;
            export const Warehouse = L.Warehouse;
            export const Settings = L.Settings;
            export const LogOut = L.LogOut;
            export const ShieldCheck = L.ShieldCheck;
            export const Smartphone = L.Smartphone;
            export const Receipt = L.Receipt;
            export const FileText = L.FileText;
            export const Users = L.Users;
            export const TrendingUp = L.TrendingUp;
            export const Sparkles = L.Sparkles;
            export const BarChart2 = L.BarChart2;
            export const FileBarChart = L.FileBarChart;
            export const Activity = L.Activity;
            export const Globe = L.Globe;
            export const PackagePlus = L.PackagePlus;
          `,
          loader: 'js',
        }))

        build.onResolve({ filter: /supabase$/ }, () => ({ path: 'm-supa', namespace: 'm-supa' }))
        build.onLoad({ filter: /.*/, namespace: 'm-supa' }, () => ({
          contents: `
            export const supabase = new Proxy({}, {
              get(_t, prop) { return globalThis.__MOCK_SUPABASE__[prop]; }
            });
            export default supabase;
          `,
          loader: 'js',
        }))

        // Stub page/asset imports pulled in by App.jsx / Login.jsx / Sidebar.jsx
        build.onResolve({ filter: /\.(png|jpg|jpeg|svg|css)$/ }, () => ({ path: 'm-asset', namespace: 'm-asset' }))
        build.onLoad({ filter: /.*/, namespace: 'm-asset' }, () => ({
          contents: 'export default "mock-asset.png";',
          loader: 'js',
        }))

        build.onResolve({ filter: /\/pages\// }, (args) => {
          if (args.path.includes('Login')) return null
          return { path: args.path, namespace: 'm-page' }
        })
        build.onLoad({ filter: /.*/, namespace: 'm-page' }, () => ({
          contents: 'export default function StubPage() { return null; }',
          loader: 'js',
        }))

        build.onResolve({ filter: /\/components\/layout\/Layout/ }, () => ({ path: 'm-layout', namespace: 'm-layout' }))
        build.onLoad({ filter: /.*/, namespace: 'm-layout' }, () => ({
          contents: 'export default function StubLayout() { return null; }',
          loader: 'js',
        }))

        build.onResolve({ filter: /^react-hot-toast$/ }, () => ({ path: 'm-toast', namespace: 'm-toast' }))
        build.onLoad({ filter: /.*/, namespace: 'm-toast' }, () => ({
          contents: 'export const Toaster = () => null; export default { success: () => {}, error: () => {} };',
          loader: 'js',
        }))
      },
    },
  ],
})

const {
  AuthProvider,
  useAuth,
  UNAUTHORIZED_POS_MESSAGE,
  ProtectedRoute,
  PublicOnlyRoute,
  Login,
  Sidebar,
} = await import(pathToFileURL(bundledOut).href)

fs.rmSync(tmpDir, { recursive: true, force: true })

function createDeferred() {
  let resolve
  const promise = new Promise((res) => { resolve = res })
  return { promise, resolve }
}

function createSupabaseMock({
  initialSession = null,
  profileHandler = async () => ({ data: null, error: null }),
  signInHandler = async () => ({ data: { user: null, session: null }, error: null }),
  signOutHandler = async () => ({ error: null }),
} = {}) {
  const listeners = new Set()
  return {
    auth: {
      getSession: async () => ({ data: { session: initialSession }, error: null }),
      onAuthStateChange: (cb) => {
        listeners.add(cb)
        return { data: { subscription: { unsubscribe: () => listeners.delete(cb) } } }
      },
      signInWithPassword: signInHandler,
      signOut: signOutHandler,
    },
    from: (table) => {
      if (table === 'products') {
        const q = {
          select: () => q,
          eq: () => Promise.resolve({ count: 0, data: [] }),
        }
        return q
      }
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
    channel: () => {
      const ch = { on: () => ch, subscribe: () => ch }
      return ch
    },
    removeChannel: () => {},
  }
}

function findNode(root, predicate) {
  if (!root) return null
  if (predicate(root)) return root
  for (const child of root.childNodes || []) {
    const found = findNode(child, predicate)
    if (found) return found
  }
  return null
}

async function renderRoutesApp({ initialEntries = ['/dashboard'], supabaseMock }) {
  globalThis.__MOCK_SUPABASE__ = supabaseMock
  const container = globalThis.document.createElement('div')
  const root = createRoot(container)
  let currentPath = null
  let latestAuth = null

  function RouteSpy({ label }) {
    const loc = useLocation()
    latestAuth = useAuth()
    currentPath = loc.pathname
    return React.createElement('div', { 'data-testid': label }, label)
  }

  function LoginWithPathSpy() {
    const loc = useLocation()
    latestAuth = useAuth()
    currentPath = loc.pathname
    return React.createElement(Login)
  }

  await act(async () => {
    root.render(
      React.createElement(
        MemoryRouter,
        { initialEntries },
        React.createElement(
          AuthProvider,
          null,
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/login',
              element: React.createElement(PublicOnlyRoute, null, React.createElement(LoginWithPathSpy)),
            }),
            React.createElement(Route, {
              path: '/dashboard',
              element: React.createElement(ProtectedRoute, null, React.createElement(RouteSpy, { label: 'DASHBOARD' })),
            }),
            React.createElement(Route, {
              path: '/products/approval',
              element: React.createElement(
                ProtectedRoute,
                { requireSuperAdmin: true },
                React.createElement(RouteSpy, { label: 'APPROVALS' })
              ),
            })
          )
        )
      )
    )
  })

  return {
    container,
    getPath: () => currentPath,
    getAuth: () => latestAuth,
    unmount: async () => act(async () => { root.unmount() }),
  }
}

test('Active Super Admin can access /dashboard and /products/approval', async () => {
  const mock = createSupabaseMock({
    initialSession: { user: { id: 'sa-1', email: 'owner@wrapstore.in' } },
    profileHandler: async (id) => ({
      data: { id, full_name: 'Owner Admin', email: 'owner@wrapstore.in', role: 'super_admin', is_active: true },
      error: null,
    }),
  })

  const dash = await renderRoutesApp({ initialEntries: ['/dashboard'], supabaseMock: mock })
  assert.equal(dash.getPath(), '/dashboard')
  assert.ok(dash.container.textContent.includes('DASHBOARD'))
  await dash.unmount()

  const appr = await renderRoutesApp({ initialEntries: ['/products/approval'], supabaseMock: mock })
  assert.equal(appr.getPath(), '/products/approval')
  assert.ok(appr.container.textContent.includes('APPROVALS'))
  await appr.unmount()
})

test('Active Store Manager can access /dashboard but is redirected from /products/approval', async () => {
  const mock = createSupabaseMock({
    initialSession: { user: { id: 'sm-1', email: 'staff@wrapstore.in' } },
    profileHandler: async (id) => ({
      data: { id, full_name: 'Store Staff', email: 'staff@wrapstore.in', role: 'store_manager', is_active: true },
      error: null,
    }),
  })

  const dash = await renderRoutesApp({ initialEntries: ['/dashboard'], supabaseMock: mock })
  assert.equal(dash.getPath(), '/dashboard')
  assert.ok(dash.container.textContent.includes('DASHBOARD'))
  await dash.unmount()

  const appr = await renderRoutesApp({ initialEntries: ['/products/approval'], supabaseMock: mock })
  assert.equal(appr.getPath(), '/dashboard')
  await appr.unmount()
})

test('Unauthorized authenticated sessions (missing, inactive, unknown role, customer) are denied /dashboard and see unauthorized message on /login', async () => {
  const unauthorizedCases = [
    {
      name: 'Missing profile',
      profileRes: { data: null, error: { message: 'No rows' } },
    },
    {
      name: 'Inactive profile',
      profileRes: { data: { id: 'u-1', role: 'super_admin', is_active: false }, error: null },
    },
    {
      name: 'Unknown role',
      profileRes: { data: { id: 'u-1', role: 'cashier', is_active: true }, error: null },
    },
    {
      name: 'Authenticated ecommerce/customer account',
      profileRes: { data: { id: 'u-1', role: 'customer', is_active: true }, error: null },
    },
  ]

  for (const c of unauthorizedCases) {
    const mock = createSupabaseMock({
      initialSession: { user: { id: 'u-1', email: 'user@example.com' } },
      profileHandler: async () => c.profileRes,
    })

    // Simulate refreshing /dashboard as an unauthorized authenticated user
    const app = await renderRoutesApp({ initialEntries: ['/dashboard'], supabaseMock: mock })
    assert.equal(app.getPath(), '/login', `${c.name}: must redirect /dashboard -> /login`)
    assert.ok(
      app.container.textContent.includes(UNAUTHORIZED_POS_MESSAGE),
      `${c.name}: /login must display unauthorized message`
    )
    await app.unmount()

    // PublicOnlyRoute on /login must NOT redirect unauthorized user to /dashboard
    const loginView = await renderRoutesApp({ initialEntries: ['/login'], supabaseMock: mock })
    assert.equal(loginView.getPath(), '/login', `${c.name}: /login must stay on /login`)
    assert.ok(loginView.container.textContent.includes(UNAUTHORIZED_POS_MESSAGE))
    await loginView.unmount()
  }
})

test('ProtectedRoute waits on loading state without premature redirect until profile resolves', async () => {
  const deferredProfile = createDeferred()
  const mock = createSupabaseMock({
    initialSession: { user: { id: 'sm-1', email: 'staff@wrapstore.in' } },
    profileHandler: () => deferredProfile.promise,
  })

  const app = await renderRoutesApp({ initialEntries: ['/dashboard'], supabaseMock: mock })
  // While profile is still loading, must NOT prematurely redirect to /login
  assert.equal(app.getPath(), null)
  assert.ok(findNode(app.container, n => n.attributes?.class === 'spinner'))

  await act(async () => {
    deferredProfile.resolve({
      data: { id: 'sm-1', full_name: 'Staff', role: 'store_manager', is_active: true },
      error: null,
    })
    await Promise.resolve()
  })

  assert.equal(app.getPath(), '/dashboard')
  await app.unmount()
})

test('Login.jsx blocks customer/unauthorized login, clears session, and displays exact unauthorized error', async () => {
  let signOutCalled = 0
  const mock = createSupabaseMock({
    initialSession: null,
    profileHandler: async () => ({ data: null, error: { message: 'No rows' } }),
    signInHandler: async ({ email }) => ({
      data: { user: { id: 'cust-99', email }, session: { user: { id: 'cust-99', email } } },
      error: null,
    }),
    signOutHandler: async () => {
      signOutCalled += 1
      return { error: null }
    },
  })

  const app = await renderRoutesApp({ initialEntries: ['/login'], supabaseMock: mock })
  assert.equal(app.getPath(), '/login')

  // Simulate submitting the login form
  const form = findNode(app.container, n => n.tagName === 'FORM')
  const emailInput = findNode(app.container, n => n.attributes?.id === 'email')
  const passInput = findNode(app.container, n => n.attributes?.id === 'password')
  assert.ok(form && emailInput && passInput)

  // Call signIn directly via form's React onSubmit prop or useAuth to verify Login handler
  await act(async () => {
    const res = await app.getAuth().signIn('customer@example.com', 'DemoUser@123')
    assert.equal(res.error.message, UNAUTHORIZED_POS_MESSAGE)
  })

  assert.equal(signOutCalled, 1)
  assert.equal(app.getPath(), '/login')
  await app.unmount()
})

test('Sidebar does not display fallback "Admin User" or "Store Manager" when profile is missing, and shows real details for authorized staff', async () => {
  // 1. Missing profile
  const noProfMock = createSupabaseMock({
    initialSession: { user: { id: 'u-1', email: 'u1@example.com' } },
    profileHandler: async () => ({ data: null, error: { message: 'No rows' } }),
  })
  globalThis.__MOCK_SUPABASE__ = noProfMock
  const c1 = globalThis.document.createElement('div')
  const r1 = createRoot(c1)
  await act(async () => {
    r1.render(
      React.createElement(MemoryRouter, null, React.createElement(AuthProvider, null, React.createElement(Sidebar)))
    )
  })
  assert.ok(!c1.textContent.includes('Admin User'), 'Must not render Admin User fallback')
  assert.ok(!c1.textContent.includes('Store Manager'), 'Must not render Store Manager fallback')
  await act(async () => { r1.unmount() })

  // 2. Authorized Store Manager
  const smMock = createSupabaseMock({
    initialSession: { user: { id: 'sm-1', email: 'priya@wrapstore.in' } },
    profileHandler: async (id) => ({
      data: { id, full_name: 'Priya Manager', email: 'priya@wrapstore.in', role: 'store_manager', is_active: true },
      error: null,
    }),
  })
  globalThis.__MOCK_SUPABASE__ = smMock
  const c2 = globalThis.document.createElement('div')
  const r2 = createRoot(c2)
  await act(async () => {
    r2.render(
      React.createElement(MemoryRouter, null, React.createElement(AuthProvider, null, React.createElement(Sidebar)))
    )
  })
  assert.ok(c2.textContent.includes('Priya Manager'))
  assert.ok(c2.textContent.includes('Store Manager'))
  assert.ok(!c2.textContent.includes('Approvals'), 'Store Manager must not see Admin Approvals nav')
  await act(async () => { r2.unmount() })
})
