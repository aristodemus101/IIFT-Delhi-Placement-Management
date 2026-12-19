import React, { useState, useMemo, useCallback } from 'react'
import {
  ChevronDown, ChevronRight, Crown, Plus, UserMinus, Users, ShieldCheck,
  GraduationCap, Eye,
} from 'lucide-react'
import { Badge, Btn, Spinner, Modal, Input } from '../../components/UI'
import { Toast, useToast } from '../../components/AlumUI'
import { ROLES, ROLE_LABELS, PC_ROLES, PC_OFFICER_ROLES, isOfficer } from '../../lib/iam'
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
const COMMITTEE_ROLE_OPTIONS = [
  ROLES.CONVENER,
  ROLES.TREASURER,
  ROLES.ASSISTANT_CONVENER,
  ROLES.COMMITTEE,
]

const STANDING_ROLE_OPTIONS = [ROLES.ADMIN, ROLES.TPO, ROLES.FACULTY_COORDINATOR]

export default function TeamAccessSection({
  groups, members, isMasterAdmin, currentUid,
  onSetRole, onAddMember, onRemoveMember, onCreateGroup, onToggleMaster,
  busy,
}) {
  const { toast, show, dismiss, runUndo } = useToast()
  const [expanded, setExpanded] = useState(null)
  const [addTo, setAddTo] = useState(null)
  const [newGroupOpen, setNewGroupOpen] = useState(false)

  const byGroup = useMemo(() => {
    const map = {}
    for (const g of groups) map[g.groupId || g.id] = []
    const standing = []
    for (const m of members) {
      const gid = m.groupId
      // A PC role without a group is a data error, not a standing role: show it
      // in the unassigned bucket rather than silently filing it under Admin.
      if (gid && map[gid]) map[gid].push(m)
      else standing.push(m)
    }
    return { map, standing }
  }, [groups, members])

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
          title="Committees"
          sub="A person belongs to one committee and holds a role there."
          action={isMasterAdmin ? (
            <Btn size="sm" variant="ghost" onClick={() => setNewGroupOpen(true)}>
              <Plus size={13} /> New committee
            </Btn>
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
            const officers = list.filter((m) => isOfficer(m.role))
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
                        background: isOfficer(m.role) ? 'var(--accent)' : 'var(--surface2)',
                        color: isOfficer(m.role) ? '#fff' : 'var(--text-2)',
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
        </div>

        {/* Expanded committee, in place — no modal, no route change. */}
        {expanded ? (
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
            onAdd={() => setAddTo(expanded)}
          />
        ) : null}
      </section>

      {/* ── Standing roles ──────────────────────────────────────────────── */}
      <section>
        <SectionHead
          icon={ShieldCheck}
          title="Standing roles"
          sub="Admins, TPOs and Faculty Incharges sit outside any committee."
        />
        <MemberList
          members={byGroup.standing}
          roleOptions={STANDING_ROLE_OPTIONS}
          isMasterAdmin={isMasterAdmin}
          currentUid={currentUid}
          busy={busy}
          onSetRole={setRole}
          onRemove={onRemoveMember}
          onToggleMaster={onToggleMaster}
          bare
        />
      </section>

      {addTo ? (
        <AddMemberModal
          groupId={addTo}
          onClose={() => setAddTo(null)}
          onAdd={async (payload) => {
            await onAddMember({ ...payload, groupId: addTo })
            setAddTo(null)
            show(`${payload.email} added`)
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
  onSetRole, onRemove, onToggleMaster, onAdd, bare,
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
            display: 'grid', gridTemplateColumns: 'minmax(160px,1.4fr) minmax(170px,1.6fr) 210px auto',
            alignItems: 'center', gap: 12,
            padding: '9px 14px', borderBottom: '1px solid var(--border)',
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
            <span aria-hidden="true" style={{
              flexShrink: 0, width: 26, height: 26, borderRadius: 999,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: isOfficer(m.role) ? 'var(--accent)' : 'var(--accent-bg)',
              color: isOfficer(m.role) ? '#fff' : 'var(--accent-text)',
              fontSize: 9.5, fontWeight: 'var(--weight-bold)',
            }}>
              {initialsOf(m.displayName || m.email)}
            </span>
            <span style={{ minWidth: 0 }}>
              <span style={{
                display: 'block', fontSize: 'var(--text-md)', color: 'var(--text)',
                fontWeight: 'var(--weight-medium)',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>
                {m.displayName || m.email?.split('@')[0]}
                {m.uid === currentUid ? <span style={{ color: 'var(--text-3)' }}> (you)</span> : null}
              </span>
              {m.pendingFirstLogin ? (
                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--amber-text)' }}>
                  Has not signed in yet
                </span>
              ) : null}
            </span>
          </span>

          <span style={{
            fontSize: 'var(--text-sm)', color: 'var(--text-2)',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          }} title={m.email}>
            {m.email}
          </span>

          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {isMasterAdmin ? (
              <select
                value={m.role}
                disabled={busy}
                onChange={(e) => onSetRole(m, e.target.value)}
                aria-label={`Role for ${m.displayName || m.email}`}
                style={{
                  flex: 1, padding: '5px 7px', fontSize: 'var(--text-sm)', fontFamily: 'inherit',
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
              <Badge color={isOfficer(m.role) ? 'blue' : 'gray'}>{ROLE_LABELS[m.role] || m.role}</Badge>
            )}
          </span>

          <span style={{ display: 'flex', alignItems: 'center', gap: 4, justifyContent: 'flex-end' }}>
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

function AddMemberModal({ groupId, onClose, onAdd }) {
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState(ROLES.COMMITTEE)
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)

  const submit = async () => {
    const e = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) { setErr('Enter a valid email address.'); return }
    setSaving(true); setErr('')
    try { await onAdd({ email: e, displayName: name.trim() || e.split('@')[0], role }) }
    catch (ex) { setErr(ex?.message || 'Could not add them.'); setSaving(false) }
  }

  return (
    <Modal open onClose={onClose} title={`Add a member to ${groupId}`} width={420}>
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
          <select value={role} onChange={(e) => setRole(e.target.value)}
            style={{
              width: '100%', marginTop: 4, padding: '7px 9px', fontSize: 'var(--text-md)',
              fontFamily: 'inherit', border: '1px solid var(--border)',
              borderRadius: 'var(--radius)', background: 'var(--surface)', color: 'var(--text)',
            }}>
            {COMMITTEE_ROLE_OPTIONS.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </select>
        </label>
        <p style={{ margin: 0, fontSize: 'var(--text-xs)', color: 'var(--text-3)', lineHeight: 'var(--leading-normal)' }}>
          They are added to the allowlist straight away and pick up this role the
          first time they sign in with Google.
        </p>
        {err ? <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--red-text)' }}>{err}</p> : null}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn onClick={submit} disabled={saving || !email.trim()}>
            {saving ? 'Adding…' : 'Add to committee'}
          </Btn>
        </div>
      </div>
    </Modal>
  )
}

function NewGroupModal({ onClose, onCreate }) {
  const thisYear = new Date().getFullYear()
  const [start, setStart] = useState(String(thisYear))
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)
  const end = Number(start) + 2

  const submit = async () => {
    const s = Number(start)
    if (!Number.isInteger(s) || s < 2000 || s > 2100) { setErr('Enter a valid start year.'); return }
    setSaving(true); setErr('')
    try {
      await onCreate({
        groupId: `PC${String(s).slice(-2)}${String(end).slice(-2)}`,
        label: `PC ${s}-${end}`, startYear: s, endYear: end,
      })
    } catch (ex) { setErr(ex?.message || 'Could not create it.'); setSaving(false) }
  }

  return (
    <Modal open onClose={onClose} title="New committee" width={380}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <label style={{ fontSize: 'var(--text-sm)', color: 'var(--text-2)' }}>
          Start year
          <Input value={start} inputMode="numeric"
            onChange={(e) => setStart(e.target.value.replace(/\D/g, '').slice(0, 4))}
            style={{ width: '100%', marginTop: 4 }} />
        </label>
        <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--text-3)' }}>
          Creates <strong>PC{String(Number(start) || 0).slice(-2)}{String(end).slice(-2)}</strong> —
          a two-year committee ending June {end}.
        </p>
        {err ? <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--red-text)' }}>{err}</p> : null}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn onClick={submit} disabled={saving}>Create</Btn>
        </div>
      </div>
    </Modal>
  )
}
