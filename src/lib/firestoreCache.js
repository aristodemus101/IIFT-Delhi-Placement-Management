import { useState, useEffect, useCallback, useRef } from 'react'
import { collection, query, onSnapshot, getDocs } from 'firebase/firestore'
import { db, auth } from './firebase'

/**
 * Two caching patterns for Firestore collections, in one place.
 *
 * THE PROBLEM THEY SOLVE. Every data hook in this app used to do:
 *
 *   useEffect(() => {
 *     const unsub = onSnapshot(q, ...)
 *     return () => unsub()        // dies the moment the tab unmounts
 *   }, [])
 *
 * so switching tabs tore the listener down and refetched from scratch —
 * ~35,000 documents across alumni (22,427), outreachContacts (9,035),
 * intel (3,260), students (492) and opportunities (198). That is both the
 * slowness and a per-read bill.
 *
 * WHY TWO PATTERNS, NOT ONE. The right fix depends on how a collection
 * actually changes:
 *
 *   useLiveCollection   — ONE shared listener for the whole app, which stays
 *                         open across unmounts. For data other people change
 *                         while you watch: Outreach (Apollo's webhook fills
 *                         phone numbers minutes later), students, opportunities.
 *
 *   useCachedCollection — fetch once, serve later mounts from memory, refresh
 *                         on demand. For data that changes in batches rather
 *                         than continuously: Intel. Holding a socket open all
 *                         session for 3,260 rarely-edited rows is waste.
 *
 * Both are keyed by uid and cleared on sign-out, so a second user on the same
 * browser never sees the first one's data IN THESE MAPS. That guarantee stops
 * here: the Firestore IndexedDB cache underneath is keyed by project, not by
 * user, and nothing in this app calls clearIndexedDbPersistence() on sign-out.
 * clearAllCaches() below empties these two Maps only. It is safe today because
 * every read goes to the server, so a cleared Map means a refetch that the
 * rules are evaluated against — but anything that starts reading from the
 * persistent cache would bypass that, and must clear it on sign-out.
 *
 * Both share an in-flight promise, so two components mounting together make
 * one request rather than two.
 */

// ── Shared state ─────────────────────────────────────────────────────────────
const live = new Map()    // path -> { rows, err, subs:Set, unsub, loading, uid }
const cached = new Map()  // path -> { rows, err, subs:Set, at, uid, inflight }

const notify = (e) => { for (const fn of e.subs) fn() }

/**
 * Drop everything. Called on sign-out so no data outlives the session.
 *
 * BOTH unsubscribes must run. `e.unsub` is the AUTH observer; `e.snap` is the
 * Firestore listener. Closing only the first leaves the onSnapshot stream
 * attached, and `live.clear()` below then drops the last reference to it — so
 * it can never be closed and keeps billing reads for the life of the page.
 * That leak was costing ~9,000 reads per sign-out cycle on outreachContacts.
 */
export function clearAllCaches() {
  for (const e of live.values()) {
    if (e.unsub) e.unsub()   // auth observer
    if (e.snap) e.snap()     // the Firestore listener itself
    e.snap = null
    e.rows = null
    notify(e)
  }
  live.clear()
  for (const e of cached.values()) { e.rows = null; e.inflight = null; notify(e) }
  cached.clear()
}

let signOutWired = false
function wireSignOut() {
  if (signOutWired) return
  signOutWired = true
  let last = auth.currentUser?.uid || null
  auth.onAuthStateChanged((u) => {
    const uid = u?.uid || null
    if (uid !== last) { clearAllCaches(); last = uid }
  })
}

const sortRows = (rows, sort) => (sort ? [...rows].sort(sort) : rows)

// ── Pattern A: shared live listener ──────────────────────────────────────────
/**
 * A collection that stays subscribed for the whole session.
 *
 * The listener is NOT closed when the last component unmounts: reopening the
 * tab is then instant, and the data is still live. That is the entire point —
 * a collaborative page should not pay to rebuild its socket every time someone
 * looks at another tab.
 *
 * @param path        collection path, or null to subscribe to nothing
 * @param constraints array of Firestore query constraints (stable identity!)
 * @param sort        optional comparator applied after each snapshot
 */
export function useLiveCollection(path, { constraints = [], sort = null, enabled = true } = {}) {
  wireSignOut()
  const key = path
  const existing = key ? live.get(key) : null

  const [rows, setRows] = useState(() => existing?.rows || [])
  const [loading, setLoading] = useState(() => !existing?.rows)
  const [error, setError] = useState(() => existing?.err || null)

  // Constraints are rebuilt on every render by most callers; capture them once
  // so the effect does not resubscribe on each render.
  const constraintsRef = useRef(constraints)
  const sortRef = useRef(sort)
  sortRef.current = sort

  useEffect(() => {
    if (!key || !enabled) { setRows([]); setLoading(false); return undefined }

    let e = live.get(key)
    if (!e) {
      e = { rows: null, err: null, subs: new Set(), unsub: null, loading: true, uid: null }
      live.set(key, e)
    }

    const onChange = () => {
      setRows(e.rows ? sortRows(e.rows, sortRef.current) : [])
      setLoading(e.loading)
      setError(e.err)
    }
    e.subs.add(onChange)
    if (e.rows) onChange()

    if (!e.unsub) {
      e.unsub = auth.onAuthStateChanged((u) => {
        if (!u) {
          // Signed out: close the stream rather than stranding it.
          if (e.snap) { e.snap(); e.snap = null }
          e.uid = null
          e.rows = []; e.loading = false; notify(e); return
        }
        // onAuthStateChanged also fires on silent ID-token refresh (~hourly).
        // Without this guard each refresh opened a SECOND listener on the same
        // collection and re-billed its full initial sync, so an idle open tab
        // cost ~9,000 reads/hour on outreachContacts and grew without bound.
        if (e.snap && e.uid === u.uid) return
        if (e.snap) { e.snap(); e.snap = null }
        e.uid = u.uid
        e.snap = onSnapshot(
          query(collection(db, key), ...constraintsRef.current),
          (snap) => {
            e.rows = snap.docs.map((d) => ({ id: d.id, _id: d.id, ...d.data() }))
            e.loading = false
            e.err = null
            notify(e)
          },
          (err) => { e.err = err?.message || String(err); e.loading = false; notify(e) },
        )
      })
    }

    // Deliberately does NOT close the listener — see the note above.
    return () => { e.subs.delete(onChange) }
  }, [key, enabled])

  return { rows, loading, error }
}

// ── Pattern B: cached fetch ──────────────────────────────────────────────────
/**
 * A collection fetched once and served from memory afterwards.
 *
 * No socket. `refresh()` refetches, and `stale` says whether the data is older
 * than `staleMs` so a page can offer a visible Refresh rather than pretending
 * to be live.
 */
export function useCachedCollection(path, {
  constraints = [], sort = null, enabled = true, staleMs = 5 * 60 * 1000,
} = {}) {
  wireSignOut()
  const key = path
  const existing = key ? cached.get(key) : null

  const [rows, setRows] = useState(() => existing?.rows || [])
  const [loading, setLoading] = useState(() => !existing?.rows)
  const [error, setError] = useState(() => existing?.err || null)
  const [fetchedAt, setFetchedAt] = useState(() => existing?.at || 0)

  const constraintsRef = useRef(constraints)
  const sortRef = useRef(sort)
  sortRef.current = sort

  const load = useCallback(async (force = false) => {
    if (!key) return
    let e = cached.get(key)
    if (!e) {
      e = { rows: null, err: null, subs: new Set(), at: 0, uid: null, inflight: null }
      cached.set(key, e)
    }
    const uid = auth.currentUser?.uid || null
    const fresh = e.rows && e.uid === uid && !force
    if (fresh) { setRows(sortRows(e.rows, sortRef.current)); setLoading(false); setFetchedAt(e.at); return }
    if (e.inflight) { await e.inflight; return }

    setLoading(true)
    e.inflight = (async () => {
      try {
        const snap = await getDocs(query(collection(db, key), ...constraintsRef.current))
        e.rows = snap.docs.map((d) => ({ id: d.id, _id: d.id, ...d.data() }))
        e.at = Date.now()
        e.uid = uid
        e.err = null
      } catch (err) {
        e.err = err?.message || String(err)
      } finally {
        e.inflight = null
        notify(e)
      }
    })()
    await e.inflight
    setLoading(false)
  }, [key])

  useEffect(() => {
    if (!key || !enabled) { setRows([]); setLoading(false); return undefined }
    let e = cached.get(key)
    if (!e) {
      e = { rows: null, err: null, subs: new Set(), at: 0, uid: null, inflight: null }
      cached.set(key, e)
    }
    const onChange = () => {
      setRows(e.rows ? sortRows(e.rows, sortRef.current) : [])
      setError(e.err)
      setFetchedAt(e.at)
      setLoading(false)
    }
    e.subs.add(onChange)

    const unsubAuth = auth.onAuthStateChanged((u) => {
      if (!u) { setRows([]); setLoading(false); return }
      load(false)
    })
    return () => { e.subs.delete(onChange); unsubAuth() }
  }, [key, enabled, load])

  const refresh = useCallback(() => load(true), [load])
  const stale = fetchedAt > 0 && Date.now() - fetchedAt > staleMs

  return { rows, loading, error, refresh, fetchedAt, stale }
}

/** Human "updated 3m ago", for a page that is cached rather than live. */
export function freshnessLabel(fetchedAt) {
  if (!fetchedAt) return ''
  const sec = Math.floor((Date.now() - fetchedAt) / 1000)
  if (sec < 45) return 'just now'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  return `${hr}h ago`
}
