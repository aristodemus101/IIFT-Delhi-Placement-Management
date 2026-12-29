import { useState, useEffect } from 'react'
import {
  collection, onSnapshot, addDoc, deleteDoc,
  doc, serverTimestamp, setDoc, getDoc
} from 'firebase/firestore'
import { db, auth } from './firebase'
import { schemaDocIdForBatch } from './batch'

// Read-only hook for student data.
// All write operations (place, delete, import, etc.) go through PendingChangesContext.
/**
 * @param enabled  false keeps the hook mounted but opens NO listener. The
 *   provider sits at the router root, so without this every page — About,
 *   Approvals, Alum Base — paid for all 492 student documents. Pages that
 *   genuinely read rows pass true; see StudentsContext.
 */
export function useStudents({ enabled = true } = {}) {
  const [students, setStudents] = useState([])
  const [loading, setLoading] = useState(true)

  const [uid, setUid] = useState(undefined)
  useEffect(() => {
    const unsub = auth.onAuthStateChanged(u => setUid(u ? u.uid : null))
    return unsub
  }, [])

  useEffect(() => {
    if (uid === undefined) return
    if (uid === null) { setStudents([]); setLoading(false); return }
    // Not a route that reads rows: stay mounted, read nothing.
    if (!enabled) { setLoading(false); return }

    // No orderBy — Firestore skips docs missing the ordered field, which drops legacy
    // student records. Sort client-side by _createdAt so all docs are always returned.
    const unsub = onSnapshot(
      collection(db, 'students'),
      snap => {
        const rows = snap.docs.map(d => ({ _id: d.id, ...d.data() }))
        rows.sort((a, b) => {
          const ta = a._createdAt?.toMillis?.() ?? 0
          const tb = b._createdAt?.toMillis?.() ?? 0
          return tb - ta
        })
        setStudents(rows)
        setLoading(false)
      },
      err => { console.error('Firestore error:', err); setLoading(false) }
    )
    return unsub
  }, [uid, enabled])

  return { students, loading }
}

// Templates are non-sensitive configuration — no approval workflow needed.
export function useTemplates() {
  const [templates, setTemplates] = useState([])

  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'templates'),
      snap => setTemplates(snap.docs.map(d => ({ _id: d.id, ...d.data() }))),
      err => console.error('templates error:', err)
    )
    return unsub
  }, [])

  const saveTemplate = async (name, mappings) => {
    await addDoc(collection(db, 'templates'), { name, mappings, createdAt: serverTimestamp() })
  }

  const deleteTemplate = async (id) => {
    await deleteDoc(doc(db, 'templates', id))
  }

  return { templates, saveTemplate, deleteTemplate }
}

export function useColumnSchema(batch = 'final') {
  const [schemaHeaders, setSchemaHeadersState] = useState([])
  const [loading, setLoading] = useState(true)
  const schemaDocId = schemaDocIdForBatch(batch)

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'config', schemaDocId),
      async snap => {
        if (snap.exists()) {
          setSchemaHeadersState(Array.isArray(snap.data().headers) ? snap.data().headers : [])
          setLoading(false)
          return
        }

        setSchemaHeadersState([])
        setLoading(false)
      },
      err => {
        console.error('columnSchema error:', err)
        setLoading(false)
      }
    )
    return unsub
  }, [schemaDocId])

  const setSchemaHeaders = async (headers, updatedBy) => {
    await setDoc(doc(db, 'config', schemaDocId), {
      headers,
      updatedAt: serverTimestamp(),
      updatedBy: updatedBy?.uid || null,
      updatedByName: updatedBy?.displayName || null,
      source: 'manual',
      batch,
    }, { merge: true })
  }

  return { schemaHeaders, loading, setSchemaHeaders }
}
