import React, { useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'

// How long after page load an update still counts as "they just arrived".
// Inside this window the page has no unsaved work by definition, so a waiting
// update is applied silently instead of asking. After it, the user is mid-task
// and gets the banner instead — reloading under them could lose a part-filled
// import or placement form.
const SILENT_UPDATE_WINDOW_MS = 10_000

// Per-tab marker that a silent update has already been attempted. sessionStorage
// (not local) so it clears with the tab: the next visit gets a fresh attempt.
const SILENT_TRIED_KEY = 'pos.swSilentUpdateTried'

/**
 * Activate the waiting service worker, then reload once it controls the page.
 *
 * Reload ONLY after the new worker is actually in control. An earlier version
 * reloaded on a blind 1.5s timer, which often fired before the handover — so
 * the browser re-served the OLD precached assets and the update "didn't
 * reflect". The correct trigger is 'controllerchange', which fires exactly
 * when the new worker claims the page. The 10s timer is a last-resort net for
 * the rare case the event never arrives at all.
 *
 * @param {() => void} activate asks the waiting worker to skipWaiting
 */
function applyUpdate(activate) {
  let reloaded = false
  const doReload = () => { if (!reloaded) { reloaded = true; window.location.reload() } }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', doReload, { once: true })
  }
  try { activate() } catch (_) { /* the safety net below covers this */ }
  setTimeout(doReload, 10_000)
}

// Shows a small banner when a new deployed version is available, so users on an
// always-open tab aren't stuck on stale code. Clicking "Reload" applies the
// waiting service worker and refreshes. Registration failures are swallowed —
// the app must never break because the SW couldn't register.
//
// Why this is not registerType:'autoUpdate': that forces skipWaiting, which
// activates a new SW under an already-rendered page. Every page in this app is
// lazy-loaded (App.jsx), so the old page would then request chunk hashes the
// new deploy no longer has — a white screen mid-session. Updates therefore
// wait, and we choose deliberately when to apply them.
export default function PwaUpdatePrompt() {
  const [reloading, setReloading] = useState(false)
  // Set once the update is being applied without asking, so the banner stays
  // hidden rather than flashing for the moment before the reload lands.
  const [silent, setSilent] = useState(false)
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisterError(err) { console.warn('SW registration failed', err) },
    // A returning visitor's browser finds the new SW within a second or two of
    // load. Applying it right then costs them nothing — the page has just
    // opened — and saves them reading a banner to get the current version.
    // This is the "hasn't logged in for weeks" case.
    onNeedRefresh() {
      if (performance.now() > SILENT_UPDATE_WINDOW_MS) return  // mid-session: banner
      // Guard against a reload loop. If the handover fails (or the new worker
      // somehow never takes control) the safety-net timer reloads, the new
      // page sees a waiting worker again, and we would reload forever. One
      // silent attempt per tab; after that fall back to the banner, which is
      // visible and under the user's control.
      if (sessionStorage.getItem(SILENT_TRIED_KEY)) return
      try { sessionStorage.setItem(SILENT_TRIED_KEY, '1') } catch (_) { return }
      setSilent(true)
      applyUpdate(() => updateServiceWorker(true))
    },
    // A browser only re-checks the service worker on navigation, so a tab
    // left open for days never learns a new version shipped — and a tab
    // reopened from history can restore without a real navigation at all.
    // Poll hourly, and whenever the tab becomes visible again, which is
    // exactly the "I came back to an old tab" case.
    onRegisteredSW(swUrl, registration) {
      if (!registration) return
      const check = () => {
        if (document.visibilityState !== 'visible') return
        registration.update().catch(() => { /* offline: try again later */ })
      }
      check()
      const id = setInterval(check, 60 * 60 * 1000)
      document.addEventListener('visibilitychange', check)
      window.addEventListener('focus', check)
      // Never torn down: this component lives for the life of the app, and a
      // cleanup here would stop the checks it exists to make.
      void id
    },
  })

  const handleReload = () => {
    setReloading(true)
    applyUpdate(() => updateServiceWorker(true))
  }

  // Hidden while a silent update is in flight: the reload is already coming,
  // so a banner would appear for a few hundred milliseconds and vanish.
  if (!needRefresh || silent) return null

  return (
    <div
      role="status"
      style={{
        position: 'fixed', zIndex: 2000, left: 16, right: 16, bottom: 16,
        maxWidth: 420, margin: '0 auto',
        display: 'flex', alignItems: 'center', gap: 12,
        padding: '12px 14px', borderRadius: 12,
        background: '#1d3557', color: '#fff',
        boxShadow: '0 6px 24px rgba(0,0,0,0.25)',
        fontFamily: 'system-ui, -apple-system, sans-serif', fontSize: 14,
      }}
    >
      <span style={{ flex: 1 }}>A new version is available.</span>
      <button
        onClick={handleReload}
        disabled={reloading}
        style={{
          border: 'none', cursor: reloading ? 'default' : 'pointer', borderRadius: 8,
          padding: '7px 14px', fontWeight: 700, fontSize: 13,
          background: '#fff', color: '#1d3557', fontFamily: 'inherit', opacity: reloading ? 0.7 : 1,
        }}
      >
        {reloading ? 'Reloading…' : 'Reload'}
      </button>
      <button
        onClick={() => setNeedRefresh(false)}
        aria-label="Dismiss"
        style={{
          border: 'none', cursor: 'pointer', background: 'transparent',
          color: 'rgba(255,255,255,0.7)', fontSize: 18, lineHeight: 1, padding: '0 4px',
        }}
      >
        ×
      </button>
    </div>
  )
}
