import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import {
  collection, doc, query, where, onSnapshot, getDocs, getDoc,
  setDoc, updateDoc, addDoc, deleteDoc, serverTimestamp, writeBatch, Timestamp,
} from 'firebase/firestore'
import { db, auth } from './firebase'
import { mergeShards } from './alumni'

/**
 * Alum Base data layer.
 *
 * LOADING STRATEGY — the one architectural decision that defines this screen.
 *
 * 22,427 alumni is roughly 30 MB of lean row data. Three options:
 *
 *  a) onSnapshot on the whole collection — 22k live reads held open, re-billed
 *     on reconnect, and a heavy socket for data that changes a few times a day.
 *  b) Server-side paging — cheap, but every keystroke becomes a round trip, so
 *     search can never feel instant, and 57 cohort filters each need an index.
 *  c) ONE getDocs, then filter, sort and page in memory.
 *
 * (c) wins on interaction: filtering 22k objects in memory is sub-millisecond,
 * so search is genuinely instant rather than "fast for a network app".
 *
 * WHAT THIS DOES NOT DO. An earlier version of this comment claimed the
 * Firestore IndexedDB cache (enabled in firebase.js) then serves repeat opens
 * from disk at ~0 reads. It does not. `getDocs` is documented to wait for the
 * server when online, so every fresh session re-reads all 22k documents; the
 * persistent cache is written but never read from. Making it cache-first is a
 * real win but NOT a drop-in change — `getDocsFromCache` can silently return a
 * partial result with no completeness flag (it would render a subset of the
 * directory as if whole), and Firestore's IndexedDB is keyed by project rather
 * than by user and is never cleared on sign-out, so a local cache read is
 * evaluated against no Firestore rule at all. Both must be solved first.
 *
 * Live collaboration does not need the big collection: assignments, comments
 * and call logs are small and DO get onSnapshot, so two PCs see each other's
 * work within seconds without streaming the directory.
 *
 * Contacts are never fetched with the list — they are a per-alum subcollection
 * read on demand when a profile opens, and rules deny them without
 * alum.contacts (docs/ALUM_BASE_PLAN.md §2).
 */

const ALUMNI = 'alumni'
const SHARDS = 'alumDirectoryShards'
const COHORTS = 'alumCohorts'
const COHORT_ASSIGNMENTS = 'alumCohortAssignments'
const PCS = 'alumPcs'

// ── Directory ────────────────────────────────────────────────────────────────
/**
 * MODULE-LEVEL CACHE. The directory is ~10k documents: fetching it per mount
 * made every tab switch re-download the whole corpus, and because both the
 * Directory and the Assignment tab use this hook, moving between them fetched
 * it twice. Holding the result outside React means it survives unmount, so the
 * fetch happens once per signed-in session and every later mount is instant.
 *
 * Keyed by uid so signing in as someone else never serves the previous user's
 * data. An in-flight promise is shared, so two components mounting together
 * make one request, not two.
 */
let cache = { uid: null, rows: null, at: 0 }
let inflight = null
const subscribers = new Set()

const notify = () => { for (const fn of subscribers) fn() }

/**
 * Drop the cache — used on sign-out and by an explicit refresh.
 *
 * Also closes the live listeners in `liveCache`. That Map was previously never
 * cleared on sign-out, so its streams outlived the session: a cost leak, and a
 * second user on the same browser could be served the first one's rows.
 */
export function clearAlumniCache() {
  cache = { uid: null, rows: null, at: 0 }
  inflight = null
  for (const e of liveCache.values()) {
    if (e.unsub) e.unsub()
    if (e.snap) e.snap()
    e.snap = null
    e.rows = null
    e.subs.forEach((f) => f())
  }
  liveCache.clear()
  notify()
}

/**
 * Load the directory: ~57 shard documents + a small live overlay, instead of
 * 22,427 alum documents. Firestore bills per DOCUMENT, so the same rows packed
 * into fewer documents cost proportionally less. Search is unaffected — the
 * client still holds every row.
 *
 * The overlay carries only the fields that change DURING a calling session
 * (callStatus, callCount, doNotContact). It is queried, not fetched whole:
 * only alumni someone has actually called or marked appear in it, so it is
 * near-empty today and grows with use rather than with corpus size.
 *
 * FALLS BACK to the full collection read if no shards exist yet — the first
 * deploy runs before the rebuild job has ever fired, and a directory that
 * silently showed nothing would be far worse than one that costs more.
 */
async function loadDirectory() {
  const shardSnap = await getDocs(collection(db, SHARDS))

  if (shardSnap.empty) {
    // No shards published yet. Read the real thing.
    const snap = await getDocs(query(collection(db, ALUMNI), where('deleted', '!=', true)))
    const out = new Array(snap.size)
    let i = 0
    snap.forEach((d) => { out[i++] = { id: d.id, ...d.data() } })
    return out
  }

  const shards = shardSnap.docs
    .map((d) => d.data())
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))

  // Call state is ALSO sharded (the rebuild writes it), so the overlay only
  // has to cover alumni edited SINCE the last rebuild — normally a handful,
  // never more than ~30 minutes' work.
  //
  // Querying "everyone ever called" instead would grow with the campaign:
  // at 50% called that is 11,271 reads and the saving halves; at 100% it
  // disappears entirely. Bounding by updatedAt keeps the cost flat no matter
  // how much calling has happened.
  const liveById = new Map()
  const since = shardSnap.docs.reduce((max, d) => {
    const t = d.data()?.builtAt?.toMillis?.() || 0
    return t > max ? t : max
  }, 0)

  if (since > 0) {
    const recent = await getDocs(query(
      collection(db, ALUMNI),
      where('updatedAt', '>', Timestamp.fromMillis(since)),
    ))
    recent.forEach((d) => {
      const v = d.data()
      liveById.set(d.id, {
        callStatus: v.callStatus ?? '',
        callCount: v.callCount ?? 0,
        doNotContact: v.doNotContact ?? false,
        commentCount: v.commentCount ?? 0,
      })
    })
  }

  return mergeShards(shards, liveById)
}

async function fetchAlumni(uid) {
  if (cache.uid === uid && cache.rows) return cache.rows
  if (inflight) return inflight
  inflight = (async () => {
    try {
      // Soft-deleted records stay in Firestore (restore must bring back
      // comments and calls), so they are filtered out here rather than
      // deleted. '!=' needs the field present, so the seed always writes it.
      const out = await loadDirectory()
      cache = { uid, rows: out, at: Date.now() }
      notify()
      return out
    } finally {
      inflight = null
    }
  })()
  return inflight
}

/**
 * @param enabled  false suppresses the fetch entirely. The directory is 22k+
 *   documents, so a page that only *might* need it (the Intel drawer's Alumni
 *   tab) must be able to mount this hook without paying for the read until the
 *   user actually asks.
 */
export function useAlumniDirectory({ enabled = true } = {}) {
  const [alumni, setAlumni] = useState(() => (enabled || cache.rows ? cache.rows || [] : []))
  // Never report "loading" for a fetch we are not going to make — a disabled
  // consumer that renders a spinner on `loading` would spin forever.
  const [loading, setLoading] = useState(() => enabled && !cache.rows)
  const [error, setError] = useState('')

  const load = useCallback(async (uid, { force = false } = {}) => {
    if (force) clearAlumniCache()
    if (cache.uid === uid && cache.rows) { setAlumni(cache.rows); setLoading(false); return }
    setLoading(true); setError('')
    try {
      setAlumni(await fetchAlumni(uid))
    } catch (e) {
      setError(e?.message || 'Could not load the alumni directory.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    // DELIBERATE DIVERGENCE from firestoreCache.js (:94, :190), which does
    // `setRows([])` when disabled. Here that would be wrong: the cache is
    // module-level and shared, so an AlumBasePage already showing 22k rows
    // would flash empty the moment some *other* component mounted this hook
    // disabled and cleared its own copy. A disabled consumer simply does not
    // trigger a fetch; if the cache is already warm it may read it for free.
    if (!enabled) { setLoading(false); return undefined }

    // Re-render this hook whenever the shared cache changes, so a refresh in
    // one mounted component reaches the others.
    const onChange = () => setAlumni(cache.rows || [])
    subscribers.add(onChange)
    const unsubAuth = auth.onAuthStateChanged((u) => {
      if (!u) { clearAlumniCache(); setAlumni([]); setLoading(false); return }
      load(u.uid)
    })
    return () => { subscribers.delete(onChange); unsubAuth() }
  }, [load, enabled])

  const reload = useCallback(
    () => load(auth.currentUser?.uid || null, { force: true }),
    [load],
  )

  return { alumni, loading, error, reload, setAlumni }
}

// ── Cohorts, their PC assignments, and the PC roster ──────────────────────────
// All three are small (≤31, ≤31, 29 docs) and shared, so they stream live:
// one PC assigning a cohort shows up on everyone else's screen.
// One shared listener per collection path, however many components mount it:
// a second subscriber joins the existing snapshot instead of opening another,
// and the last rows stay available so remounting shows data immediately
// rather than flashing a spinner.
const liveCache = new Map()   // path -> { rows, subs:Set, unsub, loading }

function useLiveCollection(path, { enabled = true } = {}) {
  const entry = liveCache.get(path)
  const [items, setItems] = useState(() => entry?.rows || [])
  const [loading, setLoading] = useState(() => !entry?.rows)

  useEffect(() => {
    if (!enabled) { setItems([]); setLoading(false); return undefined }

    let e = liveCache.get(path)
    if (!e) {
      e = { rows: null, subs: new Set(), unsub: null, loading: true }
      liveCache.set(path, e)
    }
    const onChange = () => { setItems(e.rows || []); setLoading(e.loading) }
    e.subs.add(onChange)
    if (e.rows) onChange()

    if (!e.unsub) {
      e.unsub = auth.onAuthStateChanged((u) => {
        if (!u) {
          if (e.snap) { e.snap(); e.snap = null }
          e.uid = null
          e.rows = []; e.loading = false; e.subs.forEach((f) => f()); return
        }
        // onAuthStateChanged re-fires on silent token refresh. Without this
        // guard every refresh opened another listener on the same path and
        // re-billed its initial sync. See firestoreCache.js for the same fix.
        if (e.snap && e.uid === u.uid) return
        if (e.snap) { e.snap(); e.snap = null }
        e.uid = u.uid
        e.snap = onSnapshot(
          collection(db, path),
          (snap) => {
            e.rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
            e.loading = false
            e.subs.forEach((f) => f())
          },
          () => { e.loading = false; e.subs.forEach((f) => f()) },
        )
      })
    }

    return () => {
      e.subs.delete(onChange)
      // Keep the listener alive while nothing is mounted: these collections
      // are tiny (<=31 docs) and tearing them down only to re-open on the next
      // tab switch is what made switching feel slow.
    }
  }, [path, enabled])

  return { items, loading }
}

export function useAlumCohorts() {
  const { items, loading } = useLiveCollection(COHORTS)
  // Chronological, with Unknown last: it is a data-quality bucket, not a year.
  const cohorts = useMemo(
    () => [...items].sort((a, b) => {
      if (a.kind === 'unknown') return 1
      if (b.kind === 'unknown') return -1
      return (b.from || 0) - (a.from || 0)
    }),
    [items],
  )
  return { cohorts, loading }
}

export function useAlumPcs() {
  const { items, loading } = useLiveCollection(PCS)
  const pcs = useMemo(
    () => [...items]
      .filter((p) => p.active !== false)
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''))),
    [items],
  )
  return { pcs, loading }
}

/** cohortId → pcIds[]. The map the whole assignment model hangs on. */
export function useCohortAssignments() {
  const { items, loading } = useLiveCollection(COHORT_ASSIGNMENTS)
  const assignments = useMemo(() => {
    const map = {}
    for (const row of items) map[row.id] = Array.isArray(row.pcIds) ? row.pcIds : []
    return map
  }, [items])
  return { assignments, loading }
}

/** Assign a whole cohort to a set of PC members (or none). One write. */
export async function setCohortAssignment(cohortId, pcIds) {
  const uid = auth.currentUser?.uid || null
  await setDoc(doc(db, COHORT_ASSIGNMENTS, cohortId), {
    cohortId,
    pcIds: [...new Set(pcIds)],
    assignedBy: uid,
    assignedAt: serverTimestamp(),
  }, { merge: true })
}

/**
 * Assign many cohorts at once — the "split 2000-2010 between five PCs" case.
 * Batched so it is one round trip, not one per cohort.
 */
export async function setCohortAssignmentsBulk(entries) {
  const uid = auth.currentUser?.uid || null
  const batch = writeBatch(db)
  for (const [cohortId, pcIds] of Object.entries(entries)) {
    batch.set(doc(db, COHORT_ASSIGNMENTS, cohortId), {
      cohortId,
      pcIds: [...new Set(pcIds)],
      assignedBy: uid,
      assignedAt: serverTimestamp(),
    }, { merge: true })
  }
  await batch.commit()
}

// ── One alum: contacts, comments, calls (loaded when a profile opens) ─────────

/**
 * Contact details. Lives in a subcollection that rules deny without
 * alum.contacts, so `denied` here is the real enforcement surfacing — not a
 * UI guess. Returns nulls rather than throwing so the panel can render.
 */
export function useAlumContact(alumniId, { enabled = true } = {}) {
  const [contact, setContact] = useState(null)
  const [loading, setLoading] = useState(false)
  const [denied, setDenied] = useState(false)

  useEffect(() => {
    if (!alumniId || !enabled) { setContact(null); setDenied(false); return }
    let cancelled = false
    setLoading(true); setDenied(false)
    getDoc(doc(db, ALUMNI, alumniId, 'contact', 'private'))
      .then((snap) => {
        if (cancelled) return
        setContact(snap.exists() ? snap.data() : { phone: [], email: [] })
      })
      .catch(() => { if (!cancelled) { setDenied(true); setContact(null) } })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [alumniId, enabled])

  return { contact, loading, denied }
}

export function useAlumComments(alumniId) {
  const [comments, setComments] = useState([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!alumniId) { setComments([]); return }
    setLoading(true)
    const unsub = onSnapshot(
      collection(db, ALUMNI, alumniId, 'comments'),
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
          .filter((c) => c.deleted !== true)
        // Oldest first: a thread reads like a conversation.
        rows.sort((a, b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0))
        setComments(rows)
        setLoading(false)
      },
      () => setLoading(false),
    )
    return () => unsub()
  }, [alumniId])

  return { comments, loading }
}

export function useAlumCalls(alumniId) {
  const [calls, setCalls] = useState([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!alumniId) { setCalls([]); return }
    setLoading(true)
    const unsub = onSnapshot(
      collection(db, ALUMNI, alumniId, 'calls'),
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
        rows.sort((a, b) => (b.loggedAt?.toMillis?.() || 0) - (a.loggedAt?.toMillis?.() || 0))
        setCalls(rows)
        setLoading(false)
      },
      () => setLoading(false),
    )
    return () => unsub()
  }, [alumniId])

  return { calls, loading }
}

// ── Writes ───────────────────────────────────────────────────────────────────
export async function postAlumComment(alumniId, body) {
  const uid = auth.currentUser?.uid
  if (!uid || !String(body || '').trim()) return
  await addDoc(collection(db, ALUMNI, alumniId, 'comments'), {
    author: uid,
    authorName: auth.currentUser?.displayName || auth.currentUser?.email || 'Unknown',
    body: String(body).trim().slice(0, 4000),
    deleted: false,
    createdAt: serverTimestamp(),
  })
}

/** Soft-delete: rules deny a hard delete, so this is the only removal path. */
export async function deleteAlumComment(alumniId, commentId) {
  await updateDoc(doc(db, ALUMNI, alumniId, 'comments', commentId), {
    deleted: true,
    deletedAt: serverTimestamp(),
  })
}

/**
 * Log a call. `callStatus` / `callCount` on the alum doc are maintained by the
 * `onAlumCallWritten` trigger, NOT here.
 *
 * This used to write them from the client, which silently failed for most of
 * the people who log calls: firestore.rules permits an alum-doc update only for
 * admin|officer (`canWriteAlumni`) or a do-not-contact toggle
 * (`onlyDncFieldsChanged`), and `callStatus`/`callCount` are in neither. A
 * plain `committee` member — who may log calls — had the entry save and the
 * status update denied, so the alum's status never moved. The status is derived
 * from the full call set by priority (strongest wins), so the server recomputes
 * it from the subcollection; see functions/index.js.
 */
export async function logAlumCall(alumniId, { status, note }) {
  const uid = auth.currentUser?.uid
  if (!uid || !status) return
  await addDoc(collection(db, ALUMNI, alumniId, 'calls'), {
    loggedBy: uid,
    loggedByName: auth.currentUser?.displayName || auth.currentUser?.email || 'Unknown',
    status,
    note: String(note || '').trim().slice(0, 2000),
    loggedAt: serverTimestamp(),
  })
}

export async function setAlumDoNotContact(alumniId, value) {
  const uid = auth.currentUser?.uid
  await updateDoc(doc(db, ALUMNI, alumniId), {
    doNotContact: !!value,
    dncBy: uid || null,
    dncAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    updatedBy: uid || null,
  })
}

/** Per-alum override. An empty array clears it, handing the alum back to its cohort. */
export async function setAlumManualPcs(alumniId, pcIds) {
  const uid = auth.currentUser?.uid
  await updateDoc(doc(db, ALUMNI, alumniId), {
    manualPcIds: [...new Set(pcIds)],
    manualAssignedBy: uid || null,
    manualAssignedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    updatedBy: uid || null,
  })
}

// ── Debounce ─────────────────────────────────────────────────────────────────
/**
 * Debounced mirror of a value. Search uses this at 250 ms so filtering runs
 * once the user pauses, not on every keystroke — while the input itself stays
 * fully responsive because it is not the thing being debounced.
 */
export function useDebounced(value, delay = 250) {
  const [debounced, setDebounced] = useState(value)
  const first = useRef(true)

  useEffect(() => {
    if (first.current) { first.current = false; setDebounced(value); return }
    const t = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(t)
  }, [value, delay])

  return debounced
}
