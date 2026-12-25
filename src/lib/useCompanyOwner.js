// Who owns the relationship with a company, and the trail of handovers.
//
// Keyed by CANONICAL company name (companyMatch.js), not the raw string, so
// "Accenture" and "Accenture S&C" are one assignment. Measured on live data:
// 41 companies would otherwise split across spellings and each spelling would
// carry its own, conflicting owner.
//
// Shape:
//   companyOwners/{companyKey}
//     { companyKey, displayName, ownerUid|null, ownerEmail|null,
//       assignedBy, assignedAt }
//   companyOwners/{companyKey}/history/{autoId}        append-only
//     { fromUid|null, fromEmail|null, toUid|null, toEmail|null,
//       changedBy, changedByEmail, changedAt, note }
//
// The owner doc is the fast read (one doc per company, loaded in bulk for the
// list); history is loaded only when someone opens a company.

import { useState, useEffect, useCallback } from 'react'
import {
  collection, doc, getDoc, setDoc, addDoc, onSnapshot,
  query, orderBy, serverTimestamp,
} from 'firebase/firestore'
import { db, auth } from './firebase'
import { canonCompany } from './companyMatch'

const OWNERS = 'companyOwners'

/** Firestore document ids cannot contain '/', and must not be empty. */
export function companyKey(name) {
  const canon = canonCompany(name)
  return canon ? canon.replace(/\//g, ' ') : ''
}

/**
 * All company owners, as a Map keyed by companyKey.
 *
 * One listener for the whole collection rather than a read per row: the list
 * renders 30-50 companies a page and a per-row fetch would be that many round
 * trips on every page change. The collection is one small doc per assigned
 * company, so it stays cheap.
 */
export function useCompanyOwners({ enabled = true } = {}) {
  const [owners, setOwners] = useState(() => new Map())
  const [loading, setLoading] = useState(enabled)

  useEffect(() => {
    if (!enabled) { setLoading(false); return undefined }
    let unsub = null
    const unsubAuth = auth.onAuthStateChanged(u => {
      if (unsub) { unsub(); unsub = null }
      if (!u) { setOwners(new Map()); setLoading(false); return }
      unsub = onSnapshot(
        collection(db, OWNERS),
        snap => {
          const m = new Map()
          snap.forEach(d => m.set(d.id, { id: d.id, ...d.data() }))
          setOwners(m)
          setLoading(false)
        },
        // A role without read access is "nothing to show", not a crash.
        () => { setOwners(new Map()); setLoading(false) },
      )
    })
    return () => { unsubAuth(); if (unsub) unsub() }
  }, [enabled])

  return { owners, loading }
}

/** The handover trail for one company, newest first. Loaded on demand. */
export function useCompanyOwnerHistory(companyName, { enabled = true } = {}) {
  const key = companyKey(companyName)
  const [entries, setEntries] = useState([])
  const [loading, setLoading] = useState(enabled && !!key)

  useEffect(() => {
    if (!enabled || !key) { setEntries([]); setLoading(false); return undefined }
    setLoading(true)
    const unsub = onSnapshot(
      query(collection(db, OWNERS, key, 'history'), orderBy('changedAt', 'desc')),
      snap => { setEntries(snap.docs.map(d => ({ id: d.id, ...d.data() }))); setLoading(false) },
      () => { setEntries([]); setLoading(false) },
    )
    return unsub
  }, [key, enabled])

  return { entries, loading }
}

/**
 * Reassign a company, writing the owner and appending to the trail.
 *
 * Two writes, deliberately not a transaction: the history entry is the record
 * that matters and must never be lost, so it is written FIRST. If the second
 * write fails the trail shows a handover the owner doc does not yet reflect —
 * recoverable and visible. The reverse order could silently change ownership
 * with no record, which is the failure this feature exists to prevent.
 *
 * Passing `toUid: null` unassigns. The doc is never deleted, so the trail
 * keeps its subject.
 */
export async function assignCompany(displayName, { toUid, toEmail, note = '' } = {}) {
  const key = companyKey(displayName)
  if (!key) throw new Error('Company name is empty')

  const me = auth.currentUser
  const ref = doc(db, OWNERS, key)
  const existing = await getDoc(ref)
  const prev = existing.exists() ? existing.data() : null

  // Nothing to record if the owner is unchanged.
  if ((prev?.ownerUid || null) === (toUid || null)) return

  await addDoc(collection(db, OWNERS, key, 'history'), {
    fromUid: prev?.ownerUid || null,
    fromEmail: prev?.ownerEmail || null,
    toUid: toUid || null,
    toEmail: toEmail || null,
    changedBy: me?.uid || null,
    changedByEmail: me?.email || null,
    changedAt: serverTimestamp(),
    note: String(note || '').slice(0, 500),
  })

  await setDoc(ref, {
    companyKey: key,
    // Keep the spelling the assigner saw, so the UI can show a real name
    // rather than the normalised key.
    displayName,
    ownerUid: toUid || null,
    ownerEmail: toEmail || null,
    assignedBy: me?.uid || null,
    assignedAt: serverTimestamp(),
  }, { merge: true })
}

/** Look an owner up by company name, through the canonical key. */
export function ownerFor(owners, companyName) {
  if (!owners) return null
  const o = owners.get(companyKey(companyName))
  return o && o.ownerUid ? o : null
}

/** Stable hook wrapper so components do not re-create the callback. */
export function useAssignCompany() {
  return useCallback(assignCompany, [])
}
