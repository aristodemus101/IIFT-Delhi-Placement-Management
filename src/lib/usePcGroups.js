import { useState, useEffect, useCallback, useMemo } from 'react'
import { collection, onSnapshot, query, orderBy } from 'firebase/firestore'
import { db, auth } from './firebase'
import {
  callCreatePcGroup, callDeactivatePcGroup, callUpsertMember, callDeactivateMember,
} from './firebase'
import { needsDeactivation } from './iam'

/**
 * Placement Committee cohorts (docs/IAM.md §2.1).
 *
 * Read live from pcGroups/; every WRITE goes through a Cloud Function, because
 * firestore.rules denies client writes to this collection — that is what makes
 * the lockout guards and audit entries unskippable.
 *
 * Distinct from useBatch(): a PC group says who ADMINISTERS, a batch says
 * which students are administered.
 */
export function usePcGroups() {
  const [groups, setGroups] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let unsubSnap = null
    const unsubAuth = auth.onAuthStateChanged(u => {
      if (unsubSnap) { unsubSnap(); unsubSnap = null }
      if (!u) { setGroups([]); setLoading(false); return }
      unsubSnap = onSnapshot(
        query(collection(db, 'pcGroups'), orderBy('startYear', 'desc')),
        snap => {
          setGroups(snap.docs.map(d => ({ id: d.id, ...d.data() })))
          setLoading(false)
          setError('')
        },
        err => {
          // A role without read access gets a rules error; that is a legitimate
          // "nothing to show", not a failure worth surfacing loudly.
          console.error('pcGroups error:', err)
          setGroups([])
          setLoading(false)
        },
      )
    })
    return () => { unsubAuth(); if (unsubSnap) unsubSnap() }
  }, [])

  const createGroup = useCallback(async (startYear, endYear, label) => {
    const res = await callCreatePcGroup({ startYear, endYear, label })
    return res.data
  }, [])

  const endTenure = useCallback(async (groupId) => {
    const res = await callDeactivatePcGroup({ groupId })
    return res.data
  }, [])

  const upsertMember = useCallback(async (payload) => {
    const res = await callUpsertMember(payload)
    return res.data
  }, [])

  const removeMember = useCallback(async (uid) => {
    const res = await callDeactivateMember({ uid })
    return res.data
  }, [])

  const activeGroups = useMemo(() => groups.filter(g => g.active !== false), [groups])
  const endedGroups = useMemo(() => groups.filter(g => g.active === false), [groups])
  // Tenure is not enforced server-side (docs/IAM.md §5, R3), so a lapsed
  // cohort has to be surfaced or it stays live indefinitely.
  const lapsedGroups = useMemo(() => groups.filter(g => needsDeactivation(g)), [groups])
  // Where a new member should go by default: the newest cohort still within
  // its tenure, not merely the newest.
  const currentGroup = useMemo(
    () => activeGroups.find(g => !needsDeactivation(g)) || activeGroups[0] || null,
    [activeGroups],
  )

  return {
    groups, activeGroups, endedGroups, lapsedGroups, currentGroup,
    loading, error, setError,
    createGroup, endTenure, upsertMember, removeMember,
  }
}

/** Turn a callable rejection into something a person can act on. */
export function iamErrorMessage(err) {
  const code = String(err?.code || '').replace(/^functions\//, '')
  const msg = err?.message || ''
  if (code === 'permission-denied') return msg || 'You are not allowed to do that.'
  if (code === 'unauthenticated') return 'Your session expired. Sign in again.'
  if (code === 'already-exists') return msg || 'That already exists.'
  if (code === 'not-found') return msg || 'Not found.'
  if (code === 'failed-precondition') return msg || 'That change is not allowed right now.'
  if (code === 'invalid-argument') return msg || 'Check the values and try again.'
  if (code === 'internal' || code === 'unavailable') {
    return 'Could not reach the server. Check your connection and try again.'
  }
  return msg || 'Something went wrong. Try again.'
}
