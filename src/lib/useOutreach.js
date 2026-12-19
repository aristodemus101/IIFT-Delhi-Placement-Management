import { useState, useEffect } from 'react'
import { collection, query, orderBy, where, onSnapshot, doc } from 'firebase/firestore'
import { db, auth, callEnrichContacts, callSearchPeople } from './firebase'

// Live feed of enriched outreach contacts. Phone fields update in place when
// the Apollo webhook resolves them (phoneStatus: pending → done/none).
export function useOutreachContacts() {
  const [contacts, setContacts] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let unsub = null
    const unsubAuth = auth.onAuthStateChanged(u => {
      if (unsub) { unsub(); unsub = null }
      if (!u) { setContacts([]); setLoading(false); return }
      const q = query(collection(db, 'outreachContacts'), orderBy('enrichedAt', 'desc'))
      unsub = onSnapshot(q, snap => {
        setContacts(snap.docs.map(d => ({ id: d.id, ...d.data() })))
        setLoading(false)
      }, () => setLoading(false))
    })
    return () => { unsubAuth(); if (unsub) unsub() }
  }, [])

  return { contacts, loading }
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
      const q = query(
        collection(db, 'auditLog'),
        where('type', '==', 'apollo_enrich'),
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
