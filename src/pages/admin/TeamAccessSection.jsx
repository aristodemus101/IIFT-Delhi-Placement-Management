import React, { useState, useMemo, useCallback } from 'react'
import {
  ChevronDown, ChevronRight, Crown, Plus, UserMinus, Users, ShieldCheck,
  Ban, CircleCheck,
} from 'lucide-react'
import { Badge, Btn, Spinner, Modal, Input } from '../../components/UI'
import { Toast, useToast } from '../../components/AlumUI'
import {
  ROLES, ROLE_LABELS, PC_ROLES, PC_OFFICER_ROLES, isOfficer,
  TITLES, ALL_TITLES, TITLE_LABELS, displayRole,
} from '../../lib/iam'
import { initialsOf } from '../../lib/alumni'

/**
 * Team Access — committees as cards, expand one to manage the people in it.
 *
 * This replaces four overlapping ways to grant access (a committees section, a
 * flat table of every member, a page/action grid and a field grid) with one
 * idea: a person belongs to a committee and holds a role there. Everything
 * else is derived.
 *
 * Standing roles — Admin, TPO, Faculty Incharge — sit in their own region,
 * because they are NOT in a committee and showing them inside one would be a
 * lie about how access actually works.
 */

// Roles assignable inside a committee, in seniority order.
// Inside a committee there is ONE role — Committee Member. The three offices
// are a separate field, because that is what they are: a member who also
// holds a title, not a different kind of person.
const COMMITTEE_ROLE_OPTIONS = [ROLES.COMMITTEE]

const STANDING_ROLE_OPTIONS = [ROLES.ADMIN, ROLES.TPO, ROLES.FACULTY_COORDINATOR]

// Sentinel for the standing-roles card, so one expansion state covers both it
// and the committees — only ever one list open at a time.
const STANDING = '__standing__'
// People who are allow-listed but have never signed in. Worth its own card:
// "has access but has not used it" is a real state, and burying them among
// active members is how five PC2527 accounts went unnoticed with no role doc.
const INVITED = '__invited__'

export default function TeamAccessSection({
  groups, members, isMasterAdmin, currentUid,
  onSetRole, onAddMember, onRemoveMember, onCreateGroup, onToggleMaster,
  onSetActive, onSetTitle, busy,
}) {
  const { toast, show, dismiss, runUndo } = useToast()
  const [expanded, setExpanded] = useState(null)
  const masterCount = useMemo(() => members.filter((m) => m.isMasterAdmin).length, [members])
  const [addTo, setAddTo] = useState(null)
  const [newGroupOpen, setNewGroupOpen] = useState(false)

  const byGroup = useMemo(() => {
    const map = {}
    for (const g of groups) map[g.groupId || g.id] = []
    const standing = []
    const invited = []
    for (const m of members) {
      if (m.pendingFirstLogin) { invited.push(m); continue }
      const gid = m.groupId
      // A PC role without a group is a data error, not a standing role: show it
      // in the unassigned bucket rather than silently filing it under Admin.
      if (gid && map[gid]) map[gid].push(m)
      else standing.push(m)
    }
    return { map, standing, invited }
  }, [groups, members])

  const setActive = useCallback(async (m) => {
    const next = m.active === false
    if (!next && !window.confirm(
      `Suspend ${m.displayName || m.email}?\n\nThey keep their place on the committee and all their history, but cannot use the app until you restore them.`,
    )) return
    try {
      await onSetActive(m, next)
      show(
        next ? `${m.displayName || m.email} restored` : `${m.displayName || m.email} suspended`,
        () => onSetActive(m, !next),
      )
    } catch (e) {
      show(e?.message || 'Could not change their access')
    }
  }, [onSetActive, show])

  const setTitle = useCallback(async (m, title) => {
    const prev = m.title || null
    if (title === prev) return
    try {
      await onSetTitle(m, title)
      show(
        title ? `${m.displayName || m.email} is now ${TITLE_LABELS[title]}`
              : `${m.displayName || m.email} no longer holds an office`,
        () => onSetTitle(m, prev),
      )
    } catch (e) {
      show(e?.message || 'Could not change the office')
    }
  }, [onSetTitle, show])

  const setRole = useCallback(async (m, role) => {
    const prev = m.role
    if (role === prev) return
    try {
      await onSetRole(m, role)
      show(
        `${m.displayName || m.email} is now ${ROLE_LABELS[role] || role}`,
        () => onSetRole(m, prev),
      )
    } catch (e) {
      show(e?.message || 'Could not change the role')
    }
  }, [onSetRole, show])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      {/* ── Committees ──────────────────────────────────────────────────── */}
      <section>
        <SectionHead
          icon={Users}
          title="Team"
          sub="Everyone with access, grouped. Adding a person here is what lets them sign in."
          action={isMasterAdmin ? (
            <span style={{ display: 'flex', gap: 6 }}>
              <Btn size="sm" onClick={() => setAddTo('__choose__')}>
                <Plus size={13} /> Add person
              </Btn>
              <Btn size="sm" variant="ghost" onClick={() => setNewGroupOpen(true)}>
                <Plus size={13} /> New committee
              </Btn>
            </span>
          ) : null}
        />

        <div style={{
          display: 'grid', gap: 10,
          gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))',
        }}>
          {groups.map((g) => {
            const gid = g.groupId || g.id
            const list = byGroup.map[gid] || []
            const open = expanded === gid
            const officers = list.filter((m) => isOfficer(m.role) || m.title)
            return (
              <button
                key={gid}
                type="button"
                onClick={() => setExpanded(open ? null : gid)}
                aria-expanded={open}
                style={{
                  textAlign: 'left', padding: '12px 14px', cursor: 'pointer',
                  fontFamily: 'inherit',
                  border: `1px solid ${open ? 'var(--accent)' : 'var(--border)'}`,
                  borderRadius: 'var(--radius)',
                  background: open ? 'var(--accent-bg)' : 'var(--surface)',
                  transition: 'border-color .12s, background .12s',
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 8 }}>
                  {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                  <strong style={{ flex: 1, fontSize: 'var(--text-md)', color: 'var(--text)' }}>
                    {g.label || gid}
                  </strong>
                  {g.active === false ? <Badge color="gray">Ended</Badge> : null}
                </span>

                <span style={{ display: 'flex', alignItems: 'center', gap: -4, marginBottom: 8 }}>
                  {list.slice(0, 8).map((m, i) => (
                    <span
                      key={m.uid}
                      aria-hidden="true"
                      title={m.displayName || m.email}
                      style={{
                        width: 22, height: 22, borderRadius: 999, marginLeft: i ? -5 : 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        background: (isOfficer(m.role) || m.title) ? 'var(--accent)' : 'var(--surface2)',
                        color: (isOfficer(m.role) || m.title) ? '#fff' : 'var(--text-2)',
                        border: '1.5px solid var(--surface)',
                        fontSize: 8.5, fontWeight: 'var(--weight-bold)',
                      }}
                    >
                      {initialsOf(m.displayName || m.email)}
                    </span>
                  ))}
                  {list.length > 8 ? (
                    <span style={{ marginLeft: 4, fontSize: 'var(--text-xs)', color: 'var(--text-3)' }}>
                      +{list.length - 8}
                    </span>
                  ) : null}
                </span>

                <span style={{ display: 'block', fontSize: 'var(--text-xs)', color: 'var(--text-3)' }}>
                  {list.length} member{list.length === 1 ? '' : 's'}
                  {officers.length ? ` · ${officers.length} officer${officers.length === 1 ? '' : 's'}` : ' · no officers yet'}
                </span>
              </button>
            )
          })}
          {/* Standing roles as a peer card: Admins, TPOs and Faculty are not
              in a committee, but they are still a group of people you manage
              the same way, so they read as one more card rather than a
              differently-shaped section. */}
          <button
            type="button"
            onClick={() => setExpanded(expanded === STANDING ? null : STANDING)}
            aria-expanded={expanded === STANDING}
            style={{
              textAlign: 'left', padding: '12px 14px', cursor: 'pointer',
              fontFamily: 'inherit',
              border: `1px solid ${expanded === STANDING ? 'var(--accent)' : 'var(--border)'}`,
              borderRadius: 'var(--radius)',
              background: expanded === STANDING ? 'var(--accent-bg)' : 'var(--surface)',
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 8 }}>
              {expanded === STANDING
                ? <ChevronDown size={14} aria-hidden="true" />
                : <ChevronRight size={14} aria-hidden="true" />}
              <strong style={{ flex: 1, fontSize: 'var(--text-md)', color: 'var(--text)' }}>
                Standing roles
              </strong>
              <ShieldCheck size={13} aria-hidden="true" style={{ color: 'var(--text-3)' }} />
            </span>
            <span style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
              {byGroup.standing.slice(0, 8).map((m, i) => (
                <span
                  key={m.uid}
                  aria-hidden="true"
                  title={m.displayName || m.email}
                  style={{
                    width: 22, height: 22, borderRadius: 999, marginLeft: i ? -5 : 0,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    background: m.isMasterAdmin ? 'var(--amber-bg)' : 'var(--surface2)',
                    color: m.isMasterAdmin ? 'var(--amber-text)' : 'var(--text-2)',
                    border: '1.5px solid var(--surface)',
                    fontSize: 8.5, fontWeight: 'var(--weight-bold)',
                  }}
                >
                  {initialsOf(m.displayName || m.email)}
                </span>
              ))}
              {byGroup.standing.length > 8 ? (
                <span style={{ marginLeft: 4, fontSize: 'var(--text-xs)', color: 'var(--text-3)' }}>
                  +{byGroup.standing.length - 8}
                </span>
              ) : null}
            </span>
            <span style={{ display: 'block', fontSize: 'var(--text-xs)', color: 'var(--text-3)' }}>
              {byGroup.standing.length} outside any committee
              {masterCount ? ` · ${masterCount} master admin${masterCount === 1 ? '' : 's'}` : ''}
            </span>
          </button>

          {byGroup.invited.length ? (
            <button
              type="button"
              onClick={() => setExpanded(expanded === INVITED ? null : INVITED)}
              aria-expanded={expanded === INVITED}
              style={{
                textAlign: 'left', padding: '12px 14px', cursor: 'pointer',
                fontFamily: 'inherit',
                border: `1px solid ${expanded === INVITED ? 'var(--accent)' : 'var(--amber-border)'}`,
                borderRadius: 'var(--radius)',
                background: expanded === INVITED ? 'var(--accent-bg)' : 'var(--amber-bg)',
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 8 }}>
                {expanded === INVITED
                  ? <ChevronDown size={14} aria-hidden="true" />
                  : <ChevronRight size={14} aria-hidden="true" />}
                <strong style={{ flex: 1, fontSize: 'var(--text-md)', color: 'var(--text)' }}>
                  Invited
                </strong>
              </span>
              <span style={{ display: 'block', fontSize: 'var(--text-xs)', color: 'var(--text-3)', marginTop: 20 }}>
                {byGroup.invited.length} allow-listed, not signed in yet
              </span>
            </button>
          ) : null}
        </div>

        {/* Expanded group, in place — no modal, no route change. */}
        {expanded === INVITED ? (
          <MemberList
            title="Invited — not signed in yet"
            members={byGroup.invited}
            roleOptions={[...COMMITTEE_ROLE_OPTIONS, ...STANDING_ROLE_OPTIONS]}
            isMasterAdmin={isMasterAdmin}
            currentUid={currentUid}
            busy={busy}
            onSetRole={setRole}
            onRemove={onRemoveMember}
            onToggleMaster={onToggleMaster}
            onSetActive={setActive}
          />
        ) : null}
        {expanded === STANDING ? (
          <MemberList
            title="Standing roles"
            members={byGroup.standing}
            roleOptions={STANDING_ROLE_OPTIONS}
            isMasterAdmin={isMasterAdmin}
            currentUid={currentUid}
            busy={busy}
            onSetRole={setRole}
            onRemove={onRemoveMember}
            onToggleMaster={onToggleMaster}
            onSetActive={setActive}
          />
        ) : null}
        {expanded && expanded !== STANDING ? (
          <MemberList
            title={(groups.find((g) => (g.groupId || g.id) === expanded)?.label) || expanded}
            members={byGroup.map[expanded] || []}
            roleOptions={COMMITTEE_ROLE_OPTIONS}
            isMasterAdmin={isMasterAdmin}
            currentUid={currentUid}
            busy={busy}
            onSetRole={setRole}
            onRemove={onRemoveMember}
            onToggleMaster={onToggleMaster}
            onSetActive={setActive}
            onSetTitle={setTitle}
            onAdd={() => setAddTo(expanded)}
          />
        ) : null}
      </section>



      {addTo ? (
        <AddPersonModal
          groups={groups.filter((g) => g.active !== false)}
          fixedGroupId={addTo === '__choose__' ? null : addTo}
          onClose={() => setAddTo(null)}
          onAdd={async (payload) => {
            await onAddMember(payload)
            setAddTo(null)
            show(
              payload.groupId
                ? `${payload.email} added to ${payload.groupId}`
                : `${payload.email} added as ${ROLE_LABELS[payload.role] || payload.role}`,
            )
          }}
        />
      ) : null}

      {newGroupOpen ? (
        <NewGroupModal
          onClose={() => setNewGroupOpen(false)}
          onCreate={async (payload) => {
            await onCreateGroup(payload)
            setNewGroupOpen(false)
            show(`${payload.label} created`)
          }}
        />
      ) : null}

      <Toast toast={toast} onUndo={runUndo} onDismiss={dismiss} />
    </div>
  )
}

/** Shorten for the row; the full value stays available on hover (title). */
function truncate(v, max) {
  const str = String(v || '')
  return str.length > max ? `${str.slice(0, max - 1)}\u2026` : str
}

function SectionHead({ icon: Icon, title, sub, action }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9, marginBottom: 12 }}>
      <Icon size={15} aria-hidden="true" style={{ color: 'var(--text-3)', marginTop: 2, flexShrink: 0 }} />
      <div style={{ flex: 1 }}>
        <h2 style={{ margin: 0, fontSize: 'var(--text-lg)', fontWeight: 'var(--weight-semibold)', color: 'var(--text)' }}>
          {title}
        </h2>
        {sub ? (
          <p style={{ margin: '2px 0 0', fontSize: 'var(--text-sm)', color: 'var(--text-3)' }}>{sub}</p>
        ) : null}
      </div>
      {action}
    </div>
  )
}

function MemberList({
  title, members, roleOptions, isMasterAdmin, currentUid, busy,
  onSetRole, onRemove, onToggleMaster, onSetActive, onSetTitle, onAdd, bare,
}) {
  const sorted = useMemo(() => {
    const rank = (r) => {
      const i = [ROLES.ADMIN, ...PC_OFFICER_ROLES, ROLES.COMMITTEE, ROLES.TPO, ROLES.FACULTY_COORDINATOR].indexOf(r)
      return i === -1 ? 99 : i
    }
    return [...members].sort(
      (a, b) => rank(a.role) - rank(b.role)
        || String(a.displayName || a.email).localeCompare(String(b.displayName || b.email)),
    )
  }, [members])

  return (
    <div style={{
      marginTop: bare ? 0 : 12,
      border: '1px solid var(--border)', borderRadius: 'var(--radius)',
      background: 'var(--surface)', overflow: 'hidden',
    }}>
      {title ? (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8,
          padding: '9px 14px', background: 'var(--surface2)',
          borderBottom: '1px solid var(--border)',
        }}>
          <strong style={{ flex: 1, fontSize: 'var(--text-md)', color: 'var(--text)' }}>
            {title} · {members.length} member{members.length === 1 ? '' : 's'}
          </strong>
          {onAdd && isMasterAdmin ? (
            <Btn size="sm" variant="ghost" onClick={onAdd}><Plus size={12} /> Add member</Btn>
          ) : null}
        </div>
      ) : null}

      {sorted.length === 0 ? (
        <p style={{ margin: 0, padding: '22px 14px', textAlign: 'center', fontSize: 'var(--text-sm)', color: 'var(--text-3)' }}>
          Nobody here yet.
        </p>
      ) : sorted.map((m) => (
        <div
          key={m.uid}
          style={{
            display: 'grid',
            // Fixed tracks for the controls. The old '210px auto' held ONE
            // dropdown; it now holds two (office + role) plus the action
            // buttons, so they overflowed and overlapped each other. Each
            // column is sized for what it actually contains, and minmax(0,…)
            // on the text columns lets them shrink instead of pushing.
            gridTemplateColumns: 'minmax(0,1.3fr) minmax(0,1.5fr) 150px 150px 86px',
            alignItems: 'center', gap: 10,
            padding: '9px 14px', borderBottom: '1px solid var(--border)',
            background: m.active === false ? 'var(--surface2)' : 'transparent',
            opacity: m.active === false ? 0.72 : 1,
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
            <span aria-hidden="true" style={{
              flexShrink: 0, width: 26, height: 26, borderRadius: 999,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: (isOfficer(m.role) || m.title) ? 'var(--accent)' : 'var(--accent-bg)',
              color: (isOfficer(m.role) || m.title) ? '#fff' : 'var(--accent-text)',
              fontSize: 9.5, fontWeight: 'var(--weight-bold)',
            }}>
              {initialsOf(m.displayName || m.email)}
            </span>
            <span style={{ minWidth: 0 }}>
              <span
                title={m.displayName || m.email}
                style={{
                  display: 'block', fontSize: 'var(--text-md)', color: 'var(--text)',
                  fontWeight: 'var(--weight-medium)',
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}
              >
                {truncate(m.displayName || m.email?.split('@')[0], 20)}
                {m.uid === currentUid ? <span style={{ color: 'var(--text-3)' }}> (you)</span> : null}
              </span>
              {m.active === false ? (
                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--red-text)' }}>
                  Suspended — cannot sign in
                </span>
              ) : m.pendingFirstLogin ? (
                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--amber-text)' }}>
                  Has not signed in yet
                </span>
              ) : null}
            </span>
          </span>

          <span
            title={m.email}
            style={{
              fontSize: 'var(--text-sm)', color: 'var(--text-2)', minWidth: 0,
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}
          >
            {m.email}
          </span>

          {/* Office, in its own column. Separate from the role because an
              officer IS a committee member — the title adds to it. */}
          <span style={{ display: 'block', minWidth: 0 }}>
            {isMasterAdmin && m.role === ROLES.COMMITTEE && onSetTitle ? (
              <select
                value={m.title || ''}
                disabled={busy}
                onChange={(e) => onSetTitle(m, e.target.value || null)}
                aria-label={`Office for ${m.displayName || m.email}`}
                style={{
                  width: '100%', padding: '5px 7px', fontSize: 'var(--text-sm)',
                  fontFamily: 'inherit',
                  border: `1px solid ${m.title ? 'var(--accent)' : 'var(--border)'}`,
                  borderRadius: 'var(--radius)',
                  background: m.title ? 'var(--accent-bg)' : 'var(--surface)',
                  color: m.title ? 'var(--accent-text)' : 'var(--text-3)',
                  cursor: 'pointer',
                }}
              >
                <option value="">No office</option>
                {ALL_TITLES.map((t) => <option key={t} value={t}>{TITLE_LABELS[t]}</option>)}
              </select>
            ) : null}
          </span>

          {/* Role, in its own column. */}
          <span style={{ display: 'block', minWidth: 0 }}>
            {isMasterAdmin ? (
              <select
                value={m.role}
                disabled={busy}
                onChange={(e) => onSetRole(m, e.target.value)}
                aria-label={`Role for ${m.displayName || m.email}`}
                style={{
                  width: '100%', padding: '5px 7px', fontSize: 'var(--text-sm)',
                  fontFamily: 'inherit',
                  border: '1px solid var(--border)', borderRadius: 'var(--radius)',
                  background: 'var(--surface)', color: 'var(--text)', cursor: 'pointer',
                }}
              >
                {/* Always include the member's CURRENT role, even if it is not
                    in this list, so opening the dropdown can never silently
                    offer to change someone you did not mean to touch. */}
                {[...new Set([m.role, ...roleOptions])].map((r) => (
                  <option key={r} value={r}>{ROLE_LABELS[r] || r}</option>
                ))}
              </select>
            ) : (
              <Badge color={isOfficer(m.role) || m.title ? 'blue' : 'gray'}>{displayRole(m)}</Badge>
            )}
          </span>

          <span style={{
            display: 'flex', alignItems: 'center', gap: 4,
            justifyContent: 'flex-end', flexShrink: 0,
          }}>
            {m.role === ROLES.ADMIN && isMasterAdmin ? (
              <button
                type="button"
                onClick={() => onToggleMaster(m)}
                disabled={busy}
                title={m.isMasterAdmin ? 'Remove master admin' : 'Make master admin'}
                aria-label={m.isMasterAdmin ? `Remove master admin from ${m.email}` : `Make ${m.email} master admin`}
                aria-pressed={!!m.isMasterAdmin}
                style={{
                  display: 'flex', padding: 4, borderRadius: 5, cursor: 'pointer',
                  border: `1px solid ${m.isMasterAdmin ? 'var(--amber-border)' : 'var(--border)'}`,
                  background: m.isMasterAdmin ? 'var(--amber-bg)' : 'var(--surface)',
                  color: m.isMasterAdmin ? 'var(--amber-text)' : 'var(--text-3)',
                }}
              >
                <Crown size={12} aria-hidden="true" />
              </button>
            ) : null}
            {isMasterAdmin && m.uid !== currentUid && onSetActive ? (
              <button
                type="button"
                onClick={() => onSetActive(m)}
                disabled={busy}
                title={m.active === false ? 'Restore access' : 'Suspend access'}
                aria-label={`${m.active === false ? 'Restore' : 'Suspend'} ${m.email}`}
                aria-pressed={m.active === false}
                style={{
                  display: 'flex', padding: 4, borderRadius: 5, cursor: 'pointer',
                  border: `1px solid ${m.active === false ? 'var(--green-border)' : 'var(--border)'}`,
                  background: m.active === false ? 'var(--green-bg)' : 'var(--surface)',
                  color: m.active === false ? 'var(--green-text)' : 'var(--text-3)',
                }}
              >
                {m.active === false
                  ? <CircleCheck size={12} aria-hidden="true" />
                  : <Ban size={12} aria-hidden="true" />}
              </button>
            ) : null}
            {isMasterAdmin && m.uid !== currentUid ? (
              <button
                type="button"
                onClick={() => onRemove(m)}
                disabled={busy}
                title="Remove from the team"
                aria-label={`Remove ${m.email}`}
                style={{
                  display: 'flex', padding: 4, borderRadius: 5, cursor: 'pointer',
                  border: '1px solid var(--border)', background: 'var(--surface)',
                  color: 'var(--text-3)',
                }}
              >
                <UserMinus size={12} aria-hidden="true" />
              </button>
            ) : null}
          </span>
        </div>
      ))}
    </div>
  )
}

/**
 * Add one person, anywhere.
 *
 * Replaces two separate dialogs (committee "Add member" and the standalone
 * "Add User" on the old Authorized Users list). Where someone goes is a field,
 * not a different screen — and because upsertMember maintains
 * config/authorizedUsers itself, adding them here IS what lets them sign in.
 */
function AddPersonModal({ groups, fixedGroupId, onClose, onAdd }) {
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState(ROLES.COMMITTEE)
  const [groupId, setGroupId] = useState(fixedGroupId || groups[0]?.groupId || groups[0]?.id || '')
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)

  const needsGroup = PC_ROLES.includes(role)

  const submit = async () => {
    const e = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) { setErr('Enter a valid email address.'); return }
    if (needsGroup && !groupId) { setErr('Choose a committee for this role.'); return }
    setSaving(true); setErr('')
    try {
      await onAdd({
        email: e,
        displayName: name.trim() || e.split('@')[0],
        role,
        // A standing role must NOT carry a groupId — the callable rejects it.
        ...(needsGroup ? { groupId } : {}),
      })
    } catch (ex) { setErr(ex?.message || 'Could not add them.'); setSaving(false) }
  }

  const field = {
    width: '100%', marginTop: 4, padding: '7px 9px', fontSize: 'var(--text-md)',
    fontFamily: 'inherit', border: '1px solid var(--border)',
    borderRadius: 'var(--radius)', background: 'var(--surface)', color: 'var(--text)',
  }

  return (
    <Modal open onClose={onClose} title="Add a person" width={430}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <label style={{ fontSize: 'var(--text-sm)', color: 'var(--text-2)' }}>
          Email
          <Input value={email} onChange={(e) => setEmail(e.target.value)}
            placeholder="name_d28@iift.edu" style={{ width: '100%', marginTop: 4 }} />
        </label>
        <label style={{ fontSize: 'var(--text-sm)', color: 'var(--text-2)' }}>
          Name
          <Input value={name} onChange={(e) => setName(e.target.value)}
            placeholder="Full name" style={{ width: '100%', marginTop: 4 }} />
        </label>
        <label style={{ fontSize: 'var(--text-sm)', color: 'var(--text-2)' }}>
          Role
          <select value={role} onChange={(e) => setRole(e.target.value)} style={field}>
            <optgroup label="In a committee">
              {COMMITTEE_ROLE_OPTIONS.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </optgroup>
            <optgroup label="Standing role">
              {STANDING_ROLE_OPTIONS.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </optgroup>
          </select>
        </label>
        {needsGroup ? (
          <label style={{ fontSize: 'var(--text-sm)', color: 'var(--text-2)' }}>
            Committee
            <select
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}
              disabled={!!fixedGroupId}
              style={{ ...field, cursor: fixedGroupId ? 'not-allowed' : 'pointer' }}
            >
              {groups.map((g) => (
                <option key={g.groupId || g.id} value={g.groupId || g.id}>{g.label || g.groupId || g.id}</option>
              ))}
            </select>
          </label>
        ) : (
          <p style={{ margin: 0, fontSize: 'var(--text-xs)', color: 'var(--text-3)' }}>
            Admins, TPOs and Faculty Incharges sit outside any committee.
          </p>
        )}
        <p style={{ margin: 0, fontSize: 'var(--text-xs)', color: 'var(--text-3)', lineHeight: 'var(--leading-normal)' }}>
          They are allow-listed straight away and pick up this role the first
          time they sign in with Google.
        </p>
        {err ? <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--red-text)' }}>{err}</p> : null}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn onClick={submit} disabled={saving || !email.trim()}>
            {saving ? 'Adding…' : 'Add to team'}
          </Btn>
        </div>
      </div>
    </Modal>
  )
}

function NewGroupModal({ onClose, onCreate }) {
  const thisYear = new Date().getFullYear()
  const [start, setStart] = useState(String(thisYear))
  // End year is editable. It defaults to start + 2 (the usual tenure) but a
  // committee is not always two years, and the previous version offered no
  // way to say otherwise.
  const [end, setEnd] = useState(String(thisYear + 2))
  const [touchedEnd, setTouchedEnd] = useState(false)
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)

  const setStartYear = (v) => {
    setStart(v)
    const n = Number(v)
    if (!touchedEnd && Number.isInteger(n) && v.length === 4) setEnd(String(n + 2))
  }

  const s = Number(start)
  const e = Number(end)
  const valid = Number.isInteger(s) && Number.isInteger(e)
    && s >= 2000 && s <= 2100 && e > s && e - s <= 5
  const groupId = valid ? `PC${String(s).slice(-2)}${String(e).slice(-2)}` : null

  const submit = async () => {
    if (!Number.isInteger(s) || s < 2000 || s > 2100) { setErr('Enter a valid start year.'); return }
    if (!Number.isInteger(e) || e <= s) { setErr('The end year must be after the start year.'); return }
    if (e - s > 5) { setErr('A committee can run for at most five years.'); return }
    setSaving(true); setErr('')
    try {
      await onCreate({ groupId, label: `PC ${s}-${e}`, startYear: s, endYear: e })
    } catch (ex) { setErr(ex?.message || 'Could not create it.'); setSaving(false) }
  }

  const yearField = { width: '100%', marginTop: 4 }

  return (
    <Modal open onClose={onClose} title="New committee" width={400}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <label style={{ fontSize: 'var(--text-sm)', color: 'var(--text-2)' }}>
            Start year
            <Input value={start} inputMode="numeric" aria-label="Start year"
              onChange={(ev) => setStartYear(ev.target.value.replace(/\D/g, '').slice(0, 4))}
              style={yearField} />
          </label>
          <label style={{ fontSize: 'var(--text-sm)', color: 'var(--text-2)' }}>
            End year
            <Input value={end} inputMode="numeric" aria-label="End year"
              onChange={(ev) => { setTouchedEnd(true); setEnd(ev.target.value.replace(/\D/g, '').slice(0, 4)) }}
              style={yearField} />
          </label>
        </div>
        <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--text-3)' }}>
          {valid
            ? <>Creates <strong>{groupId}</strong> — tenure ends June {e}.</>
            : 'Enter a start year and an end year after it.'}
        </p>
        {err ? <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--red-text)' }}>{err}</p> : null}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn onClick={submit} disabled={saving || !valid}>Create</Btn>
        </div>
      </div>
    </Modal>
  )
}
