import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import {
  collection, doc, query, where, onSnapshot, getDocs, getDoc,
  setDoc, updateDoc, addDoc, deleteDoc, serverTimestamp, writeBatch,
} from 'firebase/firestore'
import { db, auth } from './firebase'
import { overallCallStatus } from './alumni'

/**
 * Alum Base data layer.
 *
 * LOADING STRATEGY — the one architectural decision that defines this screen.
 *
 * ~10,000 alumni is 2 MB of lean row data. Three options:
 *
 *  a) onSnapshot on the whole collection — 10k live reads held open, re-billed
 *     on reconnect, and a heavy socket for data that changes a few times a day.
 *  b) Server-side paging — cheap, but every keystroke becomes a round trip, so
 *     search can never feel instant, and 57 cohort filters each need an index.
 *  c) ONE getDocs into the Firestore IndexedDB cache (already enabled in
 *     firebase.js), then filter, sort and page in memory.
 *
 * (c) wins decisively here: the first load costs 10k reads once, after which
 * the persistent cache serves repeat opens from disk with ~0 reads and no
 * network. Filtering 10k objects in memory is sub-millisecond, so search is
 * genuinely instant rather than "fast for a network app".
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
const COHORTS = 'alumCohorts'
const COHORT_ASSIGNMENTS = 'alumCohortAssignments'
const PCS = 'alumPcs'

// ── Directory ────────────────────────────────────────────────────────────────
export function useAlumniDirectory() {
  const [alumni, setAlumni] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState(0)   // 0..1, for the real first load

  const reload = useCallback(async () => {
    setLoading(true); setError(''); setProgress(0)
    try {
      // Soft-deleted records stay in Firestore (restore must bring back
      // comments and calls), so they are filtered out here rather than
      // deleted. '!=' needs the field present, so the seed always writes it.
      const snap = await getDocs(query(collection(db, ALUMNI), where('deleted', '!=', true)))
      const out = new Array(snap.size)
      let i = 0
      snap.forEach((d) => { out[i++] = { id: d.id, ...d.data() } })
      setAlumni(out)
      setProgress(1)
    } catch (e) {
      setError(e?.message || 'Could not load the alumni directory.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const unsubAuth = auth.onAuthStateChanged((u) => {
      if (!u) { setAlumni([]); setLoading(false); return }
      reload()
    })
    return () => unsubAuth()
  }, [reload])

  return { alumni, loading, error, progress, reload, setAlumni }
}

// ── Cohorts, their PC assignments, and the PC roster ──────────────────────────
// All three are small (≤31, ≤31, 29 docs) and shared, so they stream live:
// one PC assigning a cohort shows up on everyone else's screen.
function useLiveCollection(path, { enabled = true } = {}) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!enabled) { setItems([]); setLoading(false); return }
    let unsub = null
    const unsubAuth = auth.onAuthStateChanged((u) => {
      if (unsub) { unsub(); unsub = null }
      if (!u) { setItems([]); setLoading(false); return }
      unsub = onSnapshot(
        collection(db, path),
        (snap) => {
          setItems(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
          setLoading(false)
        },
        () => setLoading(false),
      )
    })
    return () => { unsubAuth(); if (unsub) unsub() }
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
 * Log a call and recompute the alum's overall status.
 *
 * The status is derived from every call entry by priority (strongest wins), so
 * it is recomputed from the full set rather than overwritten with the newest —
 * logging "Did not pick up" after "Positive" must not downgrade the alum.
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
  const snap = await getDocs(collection(db, ALUMNI, alumniId, 'calls'))
  const statuses = snap.docs.map((d) => d.data()?.status).filter(Boolean)
  await updateDoc(doc(db, ALUMNI, alumniId), {
    callStatus: overallCallStatus(statuses),
    callCount: statuses.length,
    updatedAt: serverTimestamp(),
    updatedBy: uid,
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
