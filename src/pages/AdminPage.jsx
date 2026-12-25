import React, { useState, useEffect, useRef, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useRoles } from '../lib/useRoles'
import { useAuth } from '../lib/AuthContext'
import { useStudentsContext } from '../lib/StudentsContext'
import { useSheetsSync } from '../lib/SheetsSyncContext'
import { useBatch } from '../lib/BatchContext'
import { usePendingChanges } from '../lib/PendingChangesContext'
import { cohortLabel, cohortYear } from '../lib/batch'
import { MASTER_ADMIN_EMAILS } from '../lib/roleConfig'
import { PageHeader, Btn, Badge, Spinner, Modal, Input } from '../components/UI'
import { CONFIGURABLE_FIELDS, CONFIGURABLE_PAGES, CONFIGURABLE_ACTIONS, CONFIGURABLE_ROLES, PAGE_ACCESS, ACTION_ACCESS, PAGE_LABELS, ACTION_LABELS } from '../lib/permissions'
// Roles now come from the IAM model, which adds the three PC offices beside
// 'committee' (docs/IAM.md §2.2). permissions.js keeps the legacy labels for
// the config grid, which still works on the four original roles.
import { ALL_ROLES as ROLES, ROLE_LABELS, PC_OFFICER_ROLES } from '../lib/iam'
import { usePcGroups } from '../lib/usePcGroups'
import { mergeInvitedMembers, shallowEqual, isInvitedRow } from '../lib/teamRoster'
import TeamAccessSection from './admin/TeamAccessSection'
import PageAccessSection from './admin/PageAccessSection'
import FieldVisibilitySection from './admin/FieldVisibilitySection'
import CollapsibleCard from '../components/CollapsibleCard'
import { usePermissions } from '../lib/usePermissions'
import {
  ShieldCheck, User, AlertTriangle, Sheet, RefreshCw, ExternalLink, CheckCircle,
  Database, Plus, Archive, RotateCcw, Crown, Trash2, Briefcase, GraduationCap,
  UserPlus, UserMinus, Mail, Lock, EyeOff
} from 'lucide-react'
import {
  collection, doc, setDoc, updateDoc, getDoc, getDocs, onSnapshot, query, where,
  serverTimestamp, writeBatch as writeBatchFn, deleteDoc, arrayUnion,
} from 'firebase/firestore'
import { db } from '../lib/firebase'

// Helper to derive cohort from a student doc
function studentCohort(s) {
  return s.cohort || 'unknown'
}

export default function AdminPage() {
  const navigate = useNavigate()
  const { roles, loading, setRole, adminCount, adminUsers } = useRoles()
  const { user, isMasterAdmin, isAdmin, toggleMasterAdmin } = useAuth()
  const { pageConfig, actionConfig } = usePermissions()
  const { students } = useStudentsContext()
  const { selectedCohort, batches, activeBatches, archivedBatches, getCohortCycle, setCohortCycle } = useBatch()
  const { connected, sheetUrl, lastSync, syncing, authorize, syncNow } = useSheetsSync()
  const { propose } = usePendingChanges()
  const {
    groups: pcGroups, activeGroups: pcActive, lapsedGroups: pcLapsed,
    currentGroup: pcCurrent, createGroup, endTenure, upsertMember, removeMember,
  } = usePcGroups()
  const [busy, setBusy] = useState(null)
  const [pendingRoles, setPendingRoles] = useState({})
  const [masterAdminBusy, setMasterAdminBusy] = useState(null)
  const [syncMsg, setSyncMsg] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [authErr, setAuthErr] = useState('')

  // Cohort management state (no creation — use Roster → Import File)
  const [cohortBusy, setCohortBusy] = useState(false)
  const [cohortMsg, setCohortMsg] = useState('')

  // Field visibility permissions state
  const [fieldPerms, setFieldPerms] = useState({})   // fieldKey → roles[]
  // What is actually in Firestore, so Save can be disabled when nothing
  // differs. Without this the button was always enabled and a reader could
  // not tell whether they had changed anything.
  const [savedFieldPerms, setSavedFieldPerms] = useState({})
  const [fieldPermsBusy, setFieldPermsBusy] = useState(false)
  const [fieldPermsMsg, setFieldPermsMsg] = useState('')

  // Page & action access state (local draft, saved explicitly)
  const [pagePerms, setPagePerms]     = useState({})  // page → roles[]
  const [actionPerms, setActionPerms] = useState({})  // action → roles[]
  const [accessBusy, setAccessBusy]   = useState(false)
  const [accessMsg, setAccessMsg]     = useState('')

  // Authorized users state (master admin only)
  const [authUserEmails, setAuthUserEmails] = useState([])
  const [authUsersLoading, setAuthUsersLoading] = useState(false)
  const [newAuthEmail, setNewAuthEmail] = useState('')
  const [newAuthRole, setNewAuthRole] = useState('committee')
  const [authUsersBusy, setAuthUsersBusy] = useState(false)
  const [authUsersMsg, setAuthUsersMsg] = useState('')
  const [savedRoles, setSavedRoles] = useState({})        // email → committed role (from Firestore)
  const [draftRoles, setDraftRoles] = useState({})        // email → unsaved local draft
  // Mirrors savedRoles so the live listener can compare against the committed
  // values without re-subscribing every time they change.
  const savedRolesRef = useRef({})
  useEffect(() => { savedRolesRef.current = savedRoles }, [savedRoles])

  // See mergeInvitedMembers in src/lib/teamRoster.js for why this merge exists.
  const membersWithInvited = useMemo(
    () => mergeInvitedMembers(roles, authUserEmails, savedRoles),
    [roles, authUserEmails, savedRoles],
  )
  const [roleSavingFor, setRoleSavingFor] = useState(null) // email currently being saved
  const [roleSavedFor, setRoleSavedFor] = useState(null)  // email that just showed success

  // Load field permissions config on mount
  useEffect(() => {
    getDoc(doc(db, 'config', 'rolePermissions')).then(snap => {
      if (snap.exists()) { setFieldPerms(snap.data()); setSavedFieldPerms(snap.data()) }
    })
  }, [])

  // Seed local draft from Firestore config on first load only (not on every live update,
  // which would silently overwrite in-progress edits)
  const pageConfigSeeded   = React.useRef(false)
  const actionConfigSeeded = React.useRef(false)
  // Snapshots of what is actually saved in Firestore — used to detect unsaved changes
  const [savedPagePerms, setSavedPagePerms]     = useState({})
  const [savedActionPerms, setSavedActionPerms] = useState({})
  useEffect(() => {
    if (!pageConfigSeeded.current && pageConfig && Object.keys(pageConfig).length > 0) {
      pageConfigSeeded.current = true
      setPagePerms(pageConfig)
      setSavedPagePerms(pageConfig)
    }
  }, [pageConfig])
  useEffect(() => {
    if (!actionConfigSeeded.current && actionConfig && Object.keys(actionConfig).length > 0) {
      actionConfigSeeded.current = true
      setActionPerms(actionConfig)
      setSavedActionPerms(actionConfig)
    }
  }, [actionConfig])

  // Authorized users — LIVE, not a one-shot read.
  //
  // This is the "Invited" list: people added to the allowlist who have never
  // signed in, so they have no uid and therefore no roles/{uid} doc. Adding
  // someone who has never signed in returns status:'invited' and writes ONLY
  // config/authorizedUsers, so the roles listener has nothing to deliver — with
  // a getDoc here they stayed invisible until a manual page refresh.
  //
  // onSnapshot matches how roles (useRoles) and pcGroups (usePcGroups) already
  // load, so all three sections of this page now update from the same push.
  useEffect(() => {
    if (!isMasterAdmin) return
    setAuthUsersLoading(true)
    const unsub = onSnapshot(
      doc(db, 'config', 'authorizedUsers'),
      snap => {
        if (snap.exists()) {
          const data = snap.data()
          const emails = data?.emails || []
          const raw = data?.roleMap || {}
          const rolesByEmail = Object.fromEntries(
            emails.map(e => [e, raw[e.replace(/\./g, '_')] || 'committee']),
          )
          setAuthUserEmails(emails)
          setSavedRoles(rolesByEmail)
          // Only adopt server values as the draft when the user has no unsaved
          // edits, so a push does not discard what they are part-way through.
          setDraftRoles(prev => (
            Object.keys(prev).length === 0 || shallowEqual(prev, savedRolesRef.current)
              ? rolesByEmail
              : prev
          ))
        }
        setAuthUsersLoading(false)
      },
      () => setAuthUsersLoading(false),
    )
    return unsub
  }, [isMasterAdmin])

  const saveAccessPerms = async () => {
    setAccessBusy(true); setAccessMsg('')
    try {
      await setDoc(doc(db, 'config', 'pageAccess'),   pagePerms)
      await setDoc(doc(db, 'config', 'actionAccess'), actionPerms)
      setSavedPagePerms(pagePerms)
      setSavedActionPerms(actionPerms)
      setAccessMsg('Saved.')
      setTimeout(() => setAccessMsg(''), 3000)
    } catch (e) { setAccessMsg('Error: ' + e.message) }
    setAccessBusy(false)
  }

  const accessPermsDirty = (
    JSON.stringify(pagePerms)   !== JSON.stringify(savedPagePerms) ||
    JSON.stringify(actionPerms) !== JSON.stringify(savedActionPerms)
  )

  const toggleAccessRole = (map, setMap, key, role, hardcodedDefaults) => {
    // Admin is always locked; cannot remove admin from any permission
    if (role === 'admin') return
    const current = map[key] ?? hardcodedDefaults[key] ?? []
    const next = current.includes(role)
      ? current.filter(r => r !== role)
      : [...current, role]
    // Always keep admin in the list
    const withAdmin = next.includes('admin') ? next : ['admin', ...next]
    setMap(prev => ({ ...prev, [key]: withAdmin }))
  }

  const saveFieldPerms = async () => {
    setFieldPermsBusy(true); setFieldPermsMsg('')
    try {
      await setDoc(doc(db, 'config', 'rolePermissions'), fieldPerms)
      setSavedFieldPerms(fieldPerms)
      setFieldPermsMsg('Saved.')
      setTimeout(() => setFieldPermsMsg(''), 3000)
    } catch (e) { setFieldPermsMsg('Error: ' + e.message) }
    setFieldPermsBusy(false)
  }

  const saveUserRole = async (email) => {
    const newRole = draftRoles[email]
    if (!newRole || newRole === savedRoles[email]) return
    const safeKey = email.replace(/\./g, '_')
    setRoleSavingFor(email)
    try {
      // Keep authorizedUsers.emails[] in sync — the allowlist gate checks this on every login.
      // arrayUnion is a no-op if the email is already present.
      await setDoc(doc(db, 'config', 'authorizedUsers'), {
        emails: arrayUnion(email),
        roleMap: { [safeKey]: newRole },
      }, { merge: true })
      setSavedRoles(prev => ({ ...prev, [email]: newRole }))
      if (!authUserEmails.includes(email)) setAuthUserEmails(prev => [...prev, email])
      // If they already have a roles doc, update it live so they don't need to sign out
      const existingRoles = await getDocs(query(collection(db, 'roles'), where('email', '==', email)))
      if (!existingRoles.empty) await updateDoc(existingRoles.docs[0].ref, { role: newRole })
      setRoleSavedFor(email)
      setTimeout(() => setRoleSavedFor(null), 2500)
    } catch (e) { setAuthUsersMsg('Error saving role: ' + e.message) }
    setRoleSavingFor(null)
  }

  const addAuthorizedUser = async () => {
    const email = newAuthEmail.trim().toLowerCase()
    if (!email) { setAuthUsersMsg('Email is required.'); return }
    if (authUserEmails.includes(email)) { setAuthUsersMsg('Email already in the list.'); return }
    setAuthUsersBusy(true); setAuthUsersMsg('')
    try {
      // Add to authorizedUsers list with email → role mapping for first-login seeding
      await setDoc(doc(db, 'config', 'authorizedUsers'), {
        emails: arrayUnion(email),
        roleMap: { [email.replace(/\./g, '_')]: newAuthRole },
      }, { merge: true })
      setAuthUserEmails(prev => [...prev, email])
      setSavedRoles(prev => ({ ...prev, [email]: newAuthRole }))
      setDraftRoles(prev => ({ ...prev, [email]: newAuthRole }))

      // If they already have a roles doc (signed in before), update their role
      const existingRoles = await getDocs(query(collection(db, 'roles'), where('email', '==', email)))
      if (!existingRoles.empty) {
        const roleDoc = existingRoles.docs[0]
        await updateDoc(roleDoc.ref, { role: newAuthRole })
      }

      setNewAuthEmail('')
      setAuthUsersMsg(`${email} added as ${ROLE_LABELS[newAuthRole]}. They will get this role on first sign-in.`)
      setTimeout(() => setAuthUsersMsg(''), 5000)
    } catch (e) {
      setAuthUsersMsg('Error: ' + e.message)
    }
    setAuthUsersBusy(false)
  }

  const removeAuthorizedUser = async (email) => {
    if (!window.confirm(`Remove ${email} from the authorized list? They will no longer be able to sign in.`)) return
    setAuthUsersBusy(true); setAuthUsersMsg('')
    try {
      const safeKey = `roleMap.${email.replace(/\./g, '_')}`
      // Use updateDoc to remove the roleMap key and the email from the array
      const ref = doc(db, 'config', 'authorizedUsers')
      const snap = await getDoc(ref)
      if (snap.exists()) {
        const data = snap.data()
        const newEmails = (data.emails || []).filter(e => e !== email)
        const newRoleMap = { ...(data.roleMap || {}) }
        delete newRoleMap[email.replace(/\./g, '_')]
        // merge:true — this doc is the allowlist, but a future key added
        // alongside emails/roleMap must not be destroyed by a removal. The
        // roleMap key is deleted explicitly above, so merge cannot resurrect it.
        await setDoc(ref, { emails: newEmails, roleMap: newRoleMap }, { merge: true })
      }
      setAuthUserEmails(prev => prev.filter(e => e !== email))
      setAuthUsersMsg(`${email} removed.`)
      setTimeout(() => setAuthUsersMsg(''), 3000)
    } catch (e) {
      setAuthUsersMsg('Error: ' + e.message)
    }
    setAuthUsersBusy(false)
  }

  const toggleFieldRole = (fieldKey, role, defaultRoles) => {
    const current = fieldPerms[fieldKey] ?? defaultRoles
    const next = current.includes(role) ? current.filter(r => r !== role) : [...current, role]
    // Admin always has access — enforce it
    const enforced = next.includes('admin') ? next : ['admin', ...next]
    setFieldPerms(prev => ({ ...prev, [fieldKey]: enforced }))
  }

  const sorted = [...roles].sort((a, b) => {
    if (a.role === b.role) return (a.displayName || '').localeCompare(b.displayName || '')
    return a.role === 'admin' ? -1 : 1
  })

  const handleAuthorize = async () => {
    setAuthBusy(true); setAuthErr('')
    try { await authorize() }
    catch (e) { setAuthErr(e.message) }
    setAuthBusy(false)
  }

  const handleSyncNow = async () => {
    setSyncMsg('')
    try {
      const { active, placed } = await syncNow(students)
      setSyncMsg(`Synced ${active} active + ${placed} placed students.`)
      setTimeout(() => setSyncMsg(''), 5000)
    } catch (e) { setSyncMsg('Error: ' + e.message) }
  }

  const changeRole = async (member, newRole) => {
    if (newRole === member.role) return
    if (member.role === 'admin' && newRole !== 'admin' && adminCount <= 1) {
      alert('At least one admin must remain.')
      return
    }
    setBusy(member.uid)
    try { await setRole(member.uid, newRole) } catch (e) { alert(e.message) }
    setBusy(null)
  }

  const handleToggleMasterAdmin = async (member) => {
    const newVal = !member.isMasterAdmin
    setMasterAdminBusy(member.uid)
    try { await toggleMasterAdmin(member.uid, newVal) } catch (e) { alert(e.message) }
    setMasterAdminBusy(null)
  }

  const handleToggleArchiveCohort = async (cohortId, currentlyActive) => {
    const label = cohortLabel(cohortId)
    if (currentlyActive) {
      if (!window.confirm(`Archive cohort "${label}"? It will be hidden from the cohort switcher but data is kept.`)) return
    }
    setCohortBusy(true)
    try {
      await updateDoc(doc(db, 'batches', cohortId), {
        status: currentlyActive ? 'archived' : 'active',
        ...(currentlyActive ? { archivedAt: serverTimestamp() } : { restoredAt: serverTimestamp() }),
      })
      setCohortMsg(`Cohort "${label}" ${currentlyActive ? 'archived' : 'restored'}.`)
      setTimeout(() => setCohortMsg(''), 4000)
    } catch (e) {
      setCohortMsg('Error: ' + e.message)
    }
    setCohortBusy(false)
  }

  const handleClearStudents = async (cohortId) => {
    const label = cohortLabel(cohortId)
    const count = students.filter(s => s.cohort === cohortId).length
    if (!count) { setCohortMsg('No students to clear.'); return }
    if (!window.confirm(`Clear all ${count} students from "${label}"?\n\nThe cohort itself is kept. A second admin must approve before records are deleted.`)) return
    setCohortBusy(true); setCohortMsg('')
    try {
      const ids = students.filter(s => s.cohort === cohortId).map(s => s._id)
      await propose({ type: 'clearAll', cohort: cohortId, studentIds: ids, studentCount: ids.length })
      setCohortMsg(`Clear proposal for "${label}" submitted — awaiting approval.`)
      setTimeout(() => setCohortMsg(''), 5000)
    } catch (e) {
      setCohortMsg('Error: ' + e.message)
    }
    setCohortBusy(false)
  }

  const handleDeleteCohort = async (cohortId) => {
    const label = cohortLabel(cohortId)
    if (!window.confirm(`DELETE cohort "${label}"?\n\nThis will permanently delete the cohort and ALL student records in it. This cannot be undone.`)) return
    setCohortBusy(true); setCohortMsg('')
    try {
      // Delete all student docs in this cohort in batches of 500
      const snap = await getDocs(query(collection(db, 'students'), where('cohort', '==', cohortId)))
      const chunks = []
      let current = writeBatchFn(db)
      let count = 0
      snap.docs.forEach(d => {
        current.delete(d.ref)
        count++
        if (count % 500 === 0) { chunks.push(current); current = writeBatchFn(db) }
      })
      if (count % 500 !== 0) chunks.push(current)
      await Promise.all(chunks.map(b => b.commit()))
      await deleteDoc(doc(db, 'batches', cohortId))
      setCohortMsg(`Cohort "${label}" and ${snap.size} student${snap.size !== 1 ? 's' : ''} deleted.`)
      setTimeout(() => setCohortMsg(''), 5000)
    } catch (e) {
      setCohortMsg('Error: ' + e.message)
    }
    setCohortBusy(false)
  }

  const studentCountForCohort = (cohortId) => students.filter(s => studentCohort(s) === cohortId).length

  if (loading) return <Spinner />

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <PageHeader
        title="Team Access"
        subtitle="Committees, roles and access: Admin · Convener · Treasurer · Assistant · Committee · TPO · Faculty Incharge"
      />

      <div style={{ padding: '20px 24px', overflow: 'auto', flex: 1, minHeight: 0 }}>
        <TeamAccessSection
          groups={pcGroups}
          members={membersWithInvited}
          isMasterAdmin={isMasterAdmin}
          currentUid={user?.uid}
          busy={!!masterAdminBusy}
          // An invited row has no roles/{uid} doc yet, so it must go through
          // upsertMember (which keys by EMAIL and rewrites the allowlist's
          // roleMap). setRole/removeMember both address roles/{uid} directly
          // and would fail on the synthetic `invited:<email>` id.
          onSetRole={async (m, role) => {
            if (isInvitedRow(m)) await upsertMember({ ...m, uid: undefined, role })
            else await setRole(m.uid, role)
          }}
          onAddMember={async (payload) => { await upsertMember(payload) }}
          onRemoveMember={async (m) => {
            if (!window.confirm(`Remove ${m.email} from the team?`)) return
            if (isInvitedRow(m)) await removeAuthorizedUser(m.email)
            else await removeMember(m)
          }}
          onCreateGroup={async ({ startYear, endYear, label }) => {
            // createGroup takes POSITIONAL args; passing the object sent the
            // whole payload as startYear and left endYear undefined, which the
            // callable rejected with "must be whole years".
            await createGroup(startYear, endYear, label)
          }}
          onSetActive={async (m, active) => { await upsertMember({ ...m, active }) }}
          onSetTitle={async (m, title) => { await upsertMember({ ...m, title }) }}
          onToggleMaster={handleToggleMasterAdmin}
        />

        {/* ── Access settings ─────────────────────────────────────────────
            Both are consulted occasionally and change rarely, but each draws
            a long table — left open they pushed the everyday committee list
            off the screen. Collapsed, each still states what is inside and
            flags any override, so nothing hides silently. */}
        <div style={{ marginTop: 28, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <CollapsibleCard
            icon={Lock}
            title="Page & action access"
            subtitle="Grant or remove a tab for Committee Members, TPOs and Faculty Incharges. Admins always have access."
            summary={`${CONFIGURABLE_PAGES.length} pages · ${CONFIGURABLE_ACTIONS.length} actions`}
            changedCount={
              Object.keys(pagePerms || {}).length + Object.keys(actionPerms || {}).length
            }
          >
            <PageAccessSection
              pagePerms={pagePerms}
              actionPerms={actionPerms}
              onChangePages={(key, roles) => setPagePerms((prev) => {
                const next = { ...prev }
                if (roles === undefined) delete next[key]; else next[key] = roles
                return next
              })}
              onChangeActions={(key, roles) => setActionPerms((prev) => {
                const next = { ...prev }
                if (roles === undefined) delete next[key]; else next[key] = roles
                return next
              })}
              onSave={saveAccessPerms}
              dirty={accessPermsDirty}
              busy={accessBusy}
              message={accessMsg}
            />
          </CollapsibleCard>

          {isMasterAdmin && (
            <CollapsibleCard
              icon={EyeOff}
              title="Field visibility"
              subtitle="Hide a sensitive field from a role. Admins always see everything, and the three offices follow Committee Member."
              summary={`${CONFIGURABLE_FIELDS.length} fields`}
              changedCount={Object.keys(fieldPerms || {}).length}
            >
              <FieldVisibilitySection
                fieldPerms={fieldPerms}
                savedFieldPerms={savedFieldPerms}
                onChange={(key, roles) => setFieldPerms((prev) => ({ ...prev, [key]: roles }))}
                onSave={saveFieldPerms}
                busy={fieldPermsBusy}
                message={fieldPermsMsg}
              />
            </CollapsibleCard>
          )}
        </div>

        {/* ── Cohort Management ─────────────────────────────────────────── */}
        <div style={{ marginTop: 32 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 4 }}>
            <h2 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>Cohort Management</h2>
            {isAdmin && (
              <Btn size="sm" variant="primary" onClick={() => navigate('/roster')}>
                <Plus size={13} /> Import File
              </Btn>
            )}
          </div>
          <p style={{ fontSize: 13, color: 'var(--text-2)', marginBottom: 12 }}>
            Manage placement cohorts. Use programme suffixes to separate IB and BA (e.g. D27-IB, D27-BA). Each cohort tracks Summer and Final placements independently.
          </p>

          {cohortMsg && (
            <div style={{ fontSize: 13, color: cohortMsg.startsWith('Error') ? 'var(--red-text)' : 'var(--green-text)', marginBottom: 10, display: 'flex', gap: 6, alignItems: 'center' }}>
              {!cohortMsg.startsWith('Error') && <CheckCircle size={13} />} {cohortMsg}
            </div>
          )}

          {batches.length === 0 ? (
            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: '20px 22px', fontSize: 13, color: 'var(--text-3)', textAlign: 'center' }}>
              No cohorts yet. Go to Roster → Import File to add your first cohort.
            </div>
          ) : (
            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', overflow: 'hidden' }}>
              <div style={{
                padding: '10px 16px', background: 'var(--surface2)', borderBottom: '1px solid var(--border)',
                display: 'grid', gridTemplateColumns: '1fr 140px 80px 60px 100px',
                fontSize: 10.5, fontWeight: 700, color: 'var(--text-3)',
                textTransform: 'uppercase', letterSpacing: '0.06em',
              }}>
                <span>Cohort</span>
                <span>Active Cycle</span>
                <span>Status</span>
                <span>Students</span>
                <span></span>
              </div>

              {[...activeBatches, ...archivedBatches].map((b, i) => {
                const count = studentCountForCohort(b.id)
                const isActive = b.status === 'active'
                const cycle = getCohortCycle(b.id)
                const allBatches = [...activeBatches, ...archivedBatches]
                return (
                  <div key={b.id} style={{
                    display: 'grid', gridTemplateColumns: '1fr 140px 80px 60px 100px',
                    padding: '12px 16px', alignItems: 'center',
                    borderBottom: i < allBatches.length - 1 ? '1px solid var(--border)' : 'none',
                    opacity: isActive ? 1 : 0.6,
                  }}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>{b.label || cohortLabel(b.id)}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{b.id} · Year {b.year || cohortYear(b.id)}</div>
                    </div>
                    <div>
                      {isAdmin && isActive ? (
                        <div style={{ display: 'flex', gap: 4 }}>
                          {[{ v: 'summer', label: 'SIP' }, { v: 'final', label: 'Final' }].map(opt => (
                            <button key={opt.v} onClick={() => setCohortCycle(b.id, opt.v)} style={{
                              padding: '3px 10px', borderRadius: 20, fontSize: 11, fontWeight: 700, cursor: 'pointer',
                              border: `1px solid ${cycle === opt.v ? (opt.v === 'summer' ? 'var(--amber)' : 'var(--accent)') : 'var(--border)'}`,
                              background: cycle === opt.v ? (opt.v === 'summer' ? 'var(--amber-bg)' : 'var(--accent-bg)') : 'var(--surface)',
                              color: cycle === opt.v ? (opt.v === 'summer' ? 'var(--amber-text)' : 'var(--accent-dark)') : 'var(--text-2)',
                              fontFamily: 'var(--font-sans)',
                            }}>{opt.label}</button>
                          ))}
                        </div>
                      ) : (
                        <Badge color={cycle === 'summer' ? 'amber' : 'blue'}>
                          {cycle === 'summer' ? 'SIP' : 'Final'}
                        </Badge>
                      )}
                    </div>
                    <div>
                      <Badge color={isActive ? 'blue' : 'gray'}>
                        {isActive ? 'Active' : 'Archived'}
                      </Badge>
                    </div>
                    <div style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>{count}</div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {isAdmin && (
                        <Btn size="sm" variant="ghost" onClick={() => handleToggleArchiveCohort(b.id, isActive)} disabled={cohortBusy} title={isActive ? 'Archive cohort' : 'Restore cohort'}>
                          {isActive ? <Archive size={12} /> : <RotateCcw size={12} />}
                        </Btn>
                      )}
                      {isAdmin && (
                        <Btn size="sm" variant="ghost" onClick={() => handleClearStudents(b.id)} disabled={cohortBusy} title="Propose clearing all students from this cohort (requires second admin approval)">
                          <Database size={12} /> Clear
                        </Btn>
                      )}
                      {(isMasterAdmin || count === 0) && isAdmin && (
                        <Btn size="sm" variant="danger" onClick={() => handleDeleteCohort(b.id)} disabled={cohortBusy} title={count === 0 ? 'Delete empty cohort' : 'Permanently delete cohort and all students'}>
                          <Trash2 size={12} />
                        </Btn>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* ── Google Sheets Backup ─────────────────────────────────────── */}
        {isMasterAdmin && (
          <div style={{ marginTop: 32 }}>
            <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>Google Sheets Backup</h2>
            <p style={{ fontSize: 13, color: 'var(--text-2)', marginBottom: 16 }}>
              Every approved change is automatically logged to your Google Sheet.
              Use "Sync Now" to refresh the full roster and placed-student snapshots.
            </p>

            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: 14 }}>
              {/* Status row */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{
                  width: 10, height: 10, borderRadius: '50%',
                  background: connected ? 'var(--green)' : 'var(--text-3)',
                  flexShrink: 0,
                }} />
                <span style={{ fontSize: 13, fontWeight: 500 }}>
                  {connected ? 'Connected to Google Sheets' : 'Not connected'}
                </span>
                {lastSync && (
                  <span style={{ fontSize: 12, color: 'var(--text-3)', marginLeft: 'auto' }}>
                    Last synced: {lastSync.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}
                  </span>
                )}
              </div>

              {syncMsg && (
                <div style={{ fontSize: 13, color: syncMsg.startsWith('Error') ? 'var(--red-text)' : 'var(--green-text)', display: 'flex', gap: 6, alignItems: 'center' }}>
                  {!syncMsg.startsWith('Error') && <CheckCircle size={13} />} {syncMsg}
                </div>
              )}

              {authErr && (
                <p style={{ fontSize: 13, color: 'var(--red-text)' }}>{authErr}</p>
              )}

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Btn onClick={handleAuthorize} disabled={authBusy}>
                  <Sheet size={13} /> {connected ? 'Reconnect Sheets' : 'Connect Google Sheets'}
                </Btn>
                {connected && (
                  <Btn variant="primary" onClick={handleSyncNow} disabled={syncing}>
                    <RefreshCw size={13} /> {syncing ? 'Syncing…' : 'Sync Full Snapshot Now'}
                  </Btn>
                )}
                {sheetUrl && (
                  <Btn variant="ghost" onClick={() => window.open(sheetUrl, '_blank')}>
                    <ExternalLink size={13} /> Open Sheet
                  </Btn>
                )}
              </div>

              <div style={{ fontSize: 12, color: 'var(--text-3)', lineHeight: 1.7, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                <strong style={{ color: 'var(--text-2)' }}>Sheet structure:</strong>
                &nbsp;"Change Log" (auto-appended on every approval) ·
                "Roster Snapshot" + "Placed Snapshot" (overwritten on Sync Now).<br />
                The access token lasts ~1 hour — reconnect if auto-logging stops working.
              </div>
            </div>
          </div>
        )}

        {/* ── Firestore Scheduled Backup instructions ──────────────────── */}
        {isMasterAdmin && (
          <div style={{ marginTop: 28 }}>
            <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>Firestore Database Backup</h2>
            <p style={{ fontSize: 13, color: 'var(--text-2)', marginBottom: 16 }}>
              Enable daily automatic Firestore exports to Google Cloud Storage — your true disaster-recovery layer.
            </p>
            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: '20px 22px' }}>
              <div style={{ display: 'flex', gap: 10, marginBottom: 14 }}>
                <Database size={16} color="var(--accent)" style={{ flexShrink: 0, marginTop: 1 }} />
                <p style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.7 }}>
                  One-time setup — takes 5 minutes. After this, Firestore is fully backed up daily
                  and can be restored in minutes even if the entire project has an outage.
                </p>
              </div>
              <ol style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 2, paddingLeft: 20, margin: 0 }}>
                <li>Open <strong>Firebase Console → Firestore → Managed Backups</strong> (left sidebar)</li>
                <li>Click <strong>"Create backup schedule"</strong></li>
                <li>Set recurrence to <strong>Daily</strong>, retention to <strong>7 days</strong></li>
                <li>Click <strong>Save</strong> — Firebase handles everything from here</li>
              </ol>
              <div style={{ marginTop: 14, display: 'flex', gap: 8 }}>
                <Btn variant="ghost" size="sm" onClick={() => window.open('https://console.firebase.google.com/project/placement-management-6133f/firestore/databases/-default-/backups', '_blank')}>
                  <ExternalLink size={12} /> Open Firebase Backups Page
                </Btn>
              </div>
            </div>
          </div>
        )}

        {/* ── Master Admin note ────────────────────────────────────────── */}
        {isMasterAdmin && (
          <div style={{ marginTop: 32, marginBottom: 20 }}>
            <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>Master Admin</h2>
            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: '16px 18px', fontSize: 13, color: 'var(--text-2)', lineHeight: 1.7 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, color: 'var(--amber-text)' }}>
                <Crown size={14} />
                <strong>You are a Master Admin.</strong>
              </div>
              Master admin status can be toggled per admin using the <Crown size={12} style={{ display: 'inline', verticalAlign: 'middle', color: 'var(--amber-text)' }} /> crown icon next to each admin's name in the table above.
              Multiple master admins are supported. Master admins can manage all roles and toggle master admin status for other admins.
            </div>
          </div>
        )}
      </div>



    </div>
  )
}
