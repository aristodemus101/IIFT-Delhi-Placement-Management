/**
 * localStorage polyfill for jsdom tests.
 *
 * Node 22 exposes an experimental global `localStorage` that is `undefined`
 * unless the process is started with --localstorage-file. That global shadows
 * the implementation jsdom installs, so `window.localStorage` ends up
 * undefined and any component that touches it throws under test — which is
 * why layout.test.jsx was failing on all 25 of its cases.
 *
 * A minimal in-memory implementation is enough: the app only uses
 * getItem / setItem (Layout.jsx remembers the sidebar collapse state).
 *
 * Not a test file — it is loaded via `setupFiles` in vite.config.js, so it
 * must not be matched by the suite's include pattern.
 */
function createStorage() {
  let store = new Map()
  return {
    getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
    setItem: (k, v) => { store.set(String(k), String(v)) },
    removeItem: (k) => { store.delete(String(k)) },
    clear: () => { store = new Map() },
    key: (i) => [...store.keys()][i] ?? null,
    get length() { return store.size },
  }
}

if (typeof window !== 'undefined') {
  if (!window.localStorage) {
    Object.defineProperty(window, 'localStorage', {
      value: createStorage(), configurable: true, writable: true,
    })
  }
  if (!window.sessionStorage) {
    Object.defineProperty(window, 'sessionStorage', {
      value: createStorage(), configurable: true, writable: true,
    })
  }
  // Mirror onto globalThis so a bare `localStorage.clear()` resolves too.
  if (!globalThis.localStorage) {
    Object.defineProperty(globalThis, 'localStorage', {
      value: window.localStorage, configurable: true, writable: true,
    })
  }
}
