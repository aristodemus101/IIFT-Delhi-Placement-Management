import { useState, useEffect } from 'react'
import {
  collection, query, orderBy, where, onSnapshot, doc,
  writeBatch, serverTimestamp, updateDoc, Timestamp,
} from 'firebase/firestore'
import { db, auth, callEnrichContacts, callSearchPeople } from './firebase'
import { useLiveCollection } from './firestoreCache'

// Live feed of enriched outreach contacts. Phone fields update in place when
// the Apollo webhook resolves them (phoneStatus: pending → done/none).
// SHARED live listener (firestoreCache.js). Outreach genuinely is live —
// Apollo delivers phone numbers minutes later via the webhook, so a row
// changes under you. What it must NOT do is rebuild that subscription on
// every tab switch: 9,035 contact documents were being re-read each time.
// One listener, held for the session.
const CONTACTS_SORT = (a, b) =>
  (b.enrichedAt?.toMillis?.() || 0) - (a.enrichedAt?.toMillis?.() || 0)

// `enabled: false` mounts the hook without opening the listener, for callers
// (the Intel drawer) that only need contacts once the user asks for them.
export function useOutreachContacts({ enabled = true } = {}) {
  const { rows, loading } = useLiveCollection('outreachContacts', { sort: CONTACTS_SORT, enabled })
  return { contacts: rows, loading }
}

// Live Apollo usage counters for the tracker UI.
export function useApolloUsage() {
  const [usage, setUsage] = useState(null)

  useEffect(() => {
    let unsub = null
    const unsubAuth = auth.onAuthStateChanged(u => {
      if (unsub) { unsub(); unsub = null }
      if (!u) { setUsage(null); return }
      unsub = onSnapshot(doc(db, 'config', 'apolloUsage'), snap => {
        setUsage(snap.exists() ? snap.data() : {})
      }, () => setUsage({}))
    })
    return () => { unsubAuth(); if (unsub) unsub() }
  }, [])

  return usage
}

// Live feed of Apollo enrichment audit entries (type: 'apollo_enrich',
// status: 'completed'). Each carries by.{uid,email}, at (Timestamp) and a
// detail string like "enriched=3 phoneRequested=2 notFound=0 errors=0 skipped=1".
// Used by the per-user usage breakdown in Analytics. Reads /auditLog, which is
// readable by any signed-in role; the UI gates the view to the outreach.enrich
// scope (whoever can spend the credits).
export function useApolloEnrichLog() {
  const [entries, setEntries] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let unsub = null
    const unsubAuth = auth.onAuthStateChanged(u => {
      if (unsub) { unsub(); unsub = null }
      if (!u) { setEntries([]); setLoading(false); return }
      // Single-field equality only (auto-indexed) — no composite index needed.
      // apollo_enrich entries store their time in `at`, which differs from the
      // existing (type, appliedAt) audit index, so we sort client-side instead.
      // Bounded on purpose. /auditLog is append-only and never pruned, so an
      // unbounded query here reads every apollo_enrich entry ever written and
      // gets more expensive forever. The panel only shows recent spend, so a
      // 90-day window is all it needs.
      const since = Timestamp.fromMillis(Date.now() - 90 * 24 * 60 * 60 * 1000)
      const q = query(
        collection(db, 'auditLog'),
        where('type', '==', 'apollo_enrich'),
        where('at', '>=', since),
      )
      unsub = onSnapshot(q, snap => {
        const rows = snap.docs.map(d => ({ id: d.id, ...d.data() }))
        rows.sort((a, b) => (b.at?.toMillis?.() || 0) - (a.at?.toMillis?.() || 0))
        setEntries(rows)
        setLoading(false)
      }, () => setLoading(false))
    })
    return () => { unsubAuth(); if (unsub) unsub() }
  }, [])

  return { entries, loading }
}

// Pull "enriched=" / "phoneRequested=" out of an audit detail string.
// Returns { enriched, phoneRequested } with zeros when absent.
export function parseEnrichDetail(detail) {
  const s = String(detail || '')
  const num = (re) => { const m = s.match(re); return m ? Number(m[1]) || 0 : 0 }
  return {
    enriched:       num(/enriched=(\d+)/),
    phoneRequested: num(/phoneRequested=(\d+)/),
  }
}

// Asia/Kolkata YYYY-MM-DD — matches the server's day key for the daily budget.
export function todayKeyIST() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())
}

// Thin wrapper around the callable. Pass either urls (paste mode) or apolloIds
// (from people search). Returns the function's result data.
export async function enrichContacts({ urls, apolloIds, wantPhone }) {
  const res = await callEnrichContacts({ urls, apolloIds, wantPhone })
  return res.data
}

// People search (no credits). Returns { results, page, totalPages, totalEntries }.
export async function searchPeople({ titles, company, page }) {
  const res = await callSearchPeople({ titles, company, page })
  return res.data
}

/**
 * Mark (or clear) the primary SPOC for a company.
 *
 * ONE primary per company. Marking a new one clears the previous in the same
 * batch, so the invariant cannot drift into two — which it would, quickly, if
 * clearing were left to the caller.
 *
 * The write touches only the three SPOC fields: firestore.rules refuses a
 * write that mixes them with contact details, so a mark can never launder a
 * phone-number change.
 */
export async function setPrimarySpoc(contact, makePrimary, allContacts = []) {
  const uid = auth.currentUser?.uid || null
  const batch = writeBatch(db)
  const now = serverTimestamp()

  if (makePrimary) {
    const company = String(contact.company || '').trim().toLowerCase()
    // Demote whoever currently holds it for this company.
    for (const c of allContacts) {
      if (c.id === contact.id) continue
      if (!c.isPrimarySpoc) continue
      if (String(c.company || '').trim().toLowerCase() !== company) continue
      batch.update(doc(db, 'outreachContacts', c.id), {
        isPrimarySpoc: false, spocMarkedBy: uid, spocMarkedAt: now,
      })
    }
  }

  batch.update(doc(db, 'outreachContacts', contact.id), {
    isPrimarySpoc: !!makePrimary,
    spocMarkedBy: uid,
    spocMarkedAt: now,
  })
  await batch.commit()
}

/**
 * Mark (or clear) a contact as important.
 *
 * Independent of the primary SPOC: a company has exactly ONE SPOC, but any
 * number of people can be important, and someone can be important without
 * being their company's SPOC — a decision-maker at a firm whose SPOC is
 * someone else, an alum who reliably answers.
 *
 * No clearing of anyone else, because there is nothing to keep unique.
 */
export async function setContactImportant(contact, important) {
  const uid = auth.currentUser?.uid || null
  await updateDoc(doc(db, 'outreachContacts', contact.id), {
    isImportant: !!important,
    importantMarkedBy: uid,
    importantMarkedAt: serverTimestamp(),
  })
}
