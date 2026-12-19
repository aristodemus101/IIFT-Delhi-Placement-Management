import { useState, useEffect, useMemo } from 'react'
import { doc, onSnapshot } from 'firebase/firestore'
import { db, auth } from './firebase'
import { useAuth } from './AuthContext'
import { PAGE_ACCESS, ACTION_ACCESS, FIELD_DEFAULTS } from './permissions'
import { scopesFor, SCOPES } from './iam'
import { ACTION_SCOPE, PAGE_SCOPE, FIELD_SCOPE } from './iamMap'

// Resolves what the signed-in user may see and do.
//
// As of the IAM rebuild (docs/IAM.md) the ENGINE is scope-based: a role maps
// to a set of scopes, and every question is answered by "does this principal
// hold the scope this thing needs". The four functions returned here keep
// their original signatures — canAccessPage('roster'), canDo('proposePlace'),
// fieldVisible('ctc'), canSeeFinancials — so no call site changed when the
// engine was swapped. src/__tests__/iamParity.test.js asserts the new engine
// agrees with the old tables for every pre-existing role, across every action,
// page and field.
//
// Three config docs still apply ON TOP, unchanged, so the master admin's Team
// Access grid keeps working exactly as before:
//   /config/rolePermissions  — field-level visibility overrides
//   /config/pageAccess       — page-level access overrides
//   /config/actionAccess     — action-level access overrides
//
// Security model (unchanged):
//   - This is UI gating. firestore.rules is the enforcement point, and the
//     Cloud Functions re-check server-side for anything that spends money.
//   - Config can only grant access the Firestore rules already permit for that
//     role; it cannot exceed them.
//   - 'admin' retains full operational access, as before.
export function usePermissions() {
  const { role, isMasterAdmin } = useAuth()
  const [fieldConfig, setFieldConfig]   = useState(null)
  const [pageConfig, setPageConfig]     = useState(null)
  const [actionConfig, setActionConfig] = useState(null)

  useEffect(() => {
    const subs = []
    const unsubAuth = auth.onAuthStateChanged(u => {
      subs.forEach(fn => fn())
      subs.length = 0
      if (!u) { setFieldConfig(null); setPageConfig(null); setActionConfig(null); return }

      subs.push(onSnapshot(
        doc(db, 'config', 'rolePermissions'),
        snap => setFieldConfig(snap.exists() ? snap.data() : {}),
        () => setFieldConfig({})
      ))
      subs.push(onSnapshot(
        doc(db, 'config', 'pageAccess'),
        snap => setPageConfig(snap.exists() ? snap.data() : {}),
        () => setPageConfig({})
      ))
      subs.push(onSnapshot(
        doc(db, 'config', 'actionAccess'),
        snap => setActionConfig(snap.exists() ? snap.data() : {}),
        () => setActionConfig({})
      ))
    })
    return () => { unsubAuth(); subs.forEach(fn => fn()) }
  }, [])

  return useMemo(() => {
    // The caller's capability set. isMasterAdmin is a FLAG layered on top of
    // the role, not a role of its own — it is what grants iam.write.
    const scopes = role ? scopesFor({ role, isMasterAdmin }) : []
    const holds  = (scope) => !!scope && scopes.includes(scope)

    // ── Page access ──────────────────────────────────────────────────────────
    // Scope decides first. A Firestore override can then widen access for a
    // non-admin role, but never past what the rules allow — which is why the
    // floor below is still enforced: 'dashboard' and 'approvals' need
    // pendingChanges access, restricted to admin|committee in firestore.rules,
    // so granting them to tpo/faculty from the grid would only produce a
    // permissions error.
    const ROLE_FLOOR_PAGES = { dashboard: ['admin', 'committee'], approvals: ['admin'] }
    const canAccessPage = (page) => {
      if (!role) return false
      if (role === 'admin') return true

      const floor = ROLE_FLOOR_PAGES[page]
      if (floor && !floor.includes(role)) return false

      // An explicit grid override wins for pages the master admin controls.
      const override = pageConfig?.[page]
      if (Array.isArray(override)) return override.includes(role)

      // Otherwise the scope gate, falling back to the legacy table for pages
      // that have no scope of their own (about / tpo / outreach).
      const scope = PAGE_SCOPE[page]
      if (scope) return holds(scope)
      return (PAGE_ACCESS[page] || []).includes(role)
    }

    // ── Action access ────────────────────────────────────────────────────────
    const canDo = (action) => {
      if (!role) return false
      if (role === 'admin') return true

      const override = actionConfig?.[action]
      if (Array.isArray(override)) return override.includes(role)

      const scope = ACTION_SCOPE[action]
      if (scope) return holds(scope)
      return (ACTION_ACCESS[action] || []).includes(role)
    }

    // ── Field visibility ─────────────────────────────────────────────────────
    // Unlisted fields default to visible, as before — only fields that are
    // explicitly restricted are hidden.
    const fieldVisible = (fieldKey) => {
      if (!role) return false
      if (role === 'admin') return true

      const override = fieldConfig?.[fieldKey]
      if (override !== undefined) return Array.isArray(override) ? override.includes(role) : false

      const scope = FIELD_SCOPE[fieldKey]
      if (scope) return holds(scope)

      const defaults = FIELD_DEFAULTS[fieldKey]
      return defaults === undefined ? true : defaults.includes(role)
    }

    return {
      canAccessPage,
      canDo,
      fieldVisible,
      // Financial figures (CTC / stipend). Scope-backed, with the existing
      // config override still honoured so a master admin can widen it.
      canSeeFinancials:
        role === 'admin'
        || holds(SCOPES.FINANCIALS_READ)
        || (fieldConfig?.ctc || []).includes(role),

      // New in the rebuild: the raw capability set, for call sites that want
      // to ask about a scope directly rather than through a legacy key.
      scopes,
      hasScope: holds,

      // Raw config exposed so AdminPage can read current state
      pageConfig:   pageConfig   || {},
      actionConfig: actionConfig || {},
      fieldConfig:  fieldConfig  || {},
    }
  }, [role, isMasterAdmin, fieldConfig, pageConfig, actionConfig])
}
