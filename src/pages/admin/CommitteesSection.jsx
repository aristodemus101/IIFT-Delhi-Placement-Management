import { useState, useMemo } from 'react'
import { Users, Crown, Calendar, AlertTriangle, Plus, UserMinus } from 'lucide-react'
import { Btn, Badge, Input, Select, Modal } from '../../components/UI'
import {
  ROLES, ROLE_LABELS, PC_OFFICER_ROLES, PC_ROLES, requiresGroup,
  groupIdFor, groupLabelFor, needsDeactivation,
} from '../../lib/iam'
import { iamErrorMessage } from '../../lib/usePcGroups'

/**
 * Placement Committee management, inside the Team Access page.
 *
 * Covers what the role grid could not express: which cohort someone belongs
 * to, which office they hold, and ending a whole committee's access at
 * handover. Styling follows DESIGN.md — Btn/Badge/Input/Select/Modal from
 * components/UI, no new tokens, no decorative motion.
 *
 * Everything here is master-admin only and re-checked server-side.
 */

// Role → badge colour, reusing the semantic set DESIGN.md defines.
const ROLE_COLOR = {
  [ROLES.ADMIN]: 'blue',
  [ROLES.CONVENER]: 'purple',
  [ROLES.TREASURER]: 'purple',
  [ROLES.ASSISTANT_CONVENER]: 'purple',
  [ROLES.COMMITTEE]: 'amber',
  [ROLES.TPO]: 'green',
  [ROLES.FACULTY_COORDINATOR]: 'blue',
}

// What each role may do, in the words of the job rather than scope strings —
// shown as the role is chosen, so the consequence is visible before the grant.
const ROLE_BLURB = {
  [ROLES.CONVENER]: 'Everything a committee member can do, plus approve placement changes, edit student records and manage intel.',
  [ROLES.TREASURER]: 'Same access as the Convener.',
  [ROLES.ASSISTANT_CONVENER]: 'Same access as the Convener.',
  [ROLES.COMMITTEE]: 'Dashboard, Roster, Placed, Activity, Analytics and Outreach. Can propose placement changes but not approve them. No financial figures.',
  [ROLES.ADMIN]: 'Full access, including student deletion and financial figures.',
  [ROLES.TPO]: 'TPO Outreach only, their own entries.',
  [ROLES.FACULTY_COORDINATOR]: 'Read-only oversight: Analytics and all TPO outreach. No financial figures.',
}

const fmtDate = (ts) => {
  if (!ts) return '—'
  const d = ts.toDate ? ts.toDate() : new Date(ts)
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

const labelStyle = {
  fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.04em',
  color: 'var(--text-3)', fontWeight: 600, display: 'block', marginBottom: 5,
}

export default function CommitteesSection({
  groups, activeGroups, lapsedGroups, currentGroup, members, isMasterAdmin,
  createGroup, endTenure, upsertMember, removeMember,
}) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [newOpen, setNewOpen] = useState(false)
  const [confirm, setConfirm] = useState(null)

  // Members grouped by cohort, so each committee card lists its own people.
  const byGroup = useMemo(() => {
    const m = new Map()
    for (const person of members) {
      if (!person.groupId) continue
      if (person.active === false) continue
      if (!m.has(person.groupId)) m.set(person.groupId, [])
      m.get(person.groupId).push(person)
    }
    return m
  }, [members])

  const activeMasterCount = useMemo(
    () => members.filter(m => m.isMasterAdmin === true && m.active !== false).length,
    [members],
  )

  const run = async (key, fn, okMsg) => {
    setBusy(key); setError(''); setNotice('')
    try {
      const res = await fn()
      setNotice(typeof okMsg === 'function' ? okMsg(res) : okMsg)
      return res
    } catch (e) {
      setError(iamErrorMessage(e))
      return null
    } finally {
      setBusy(''); setConfirm(null)
    }
  }

  return (
    <div style={{ marginBottom: 28 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4, flexWrap: 'wrap' }}>
        <h2 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>Placement Committees</h2>
        {isMasterAdmin && (
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
            <Btn size="sm" onClick={() => setNewOpen(true)}>
              <Plus size={13} /> New committee
            </Btn>
            <Btn
              size="sm"
              variant="primary"
              disabled={activeGroups.length === 0}
              onClick={() => setAddOpen(true)}
            >
              <Users size={13} /> Add member
            </Btn>
          </div>
        )}
      </div>
      <p style={{ fontSize: 12, color: 'var(--text-3)', margin: '0 0 14px', maxWidth: '65ch' }}>
        Each committee runs from its starting year to the end of June in its ending year.
        Ending a committee removes access for everyone in it.
      </p>

      {error && (
        <div role="alert" style={{
          display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 12,
          background: 'var(--red-bg)', border: '1px solid var(--red-border)',
          borderRadius: 10, padding: '10px 14px', fontSize: 13, color: 'var(--red-text)',
        }}>
          <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
          <span style={{ flex: 1 }}>{error}</span>
          <button onClick={() => setError('')} aria-label="Dismiss" style={{
            background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', fontSize: 15, padding: 0,
          }}>×</button>
        </div>
      )}
      {notice && (
        <div role="status" style={{
          display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 12,
          background: 'var(--green-bg)', border: '1px solid var(--green-border)',
          borderRadius: 10, padding: '10px 14px', fontSize: 13, color: 'var(--green-text)',
        }}>
          <span style={{ flex: 1 }}>{notice}</span>
          <button onClick={() => setNotice('')} aria-label="Dismiss" style={{
            background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', fontSize: 15, padding: 0,
          }}>×</button>
        </div>
      )}

      {/* Tenure is not enforced server-side, so a lapsed cohort must be
          visible or it keeps full access indefinitely. */}
      {lapsedGroups.length > 0 && (
        <div style={{
          display: 'flex', gap: 10, alignItems: 'flex-start', marginBottom: 14,
          background: 'var(--amber-bg)', border: '1px solid var(--amber-border)',
          borderRadius: 10, padding: '12px 16px',
        }}>
          <Calendar size={15} color="var(--amber-text)" style={{ flexShrink: 0, marginTop: 2 }} />
          <div style={{ fontSize: 13, color: 'var(--amber-text)', lineHeight: 1.6 }}>
            <strong>{lapsedGroups.map(g => g.label || g.id).join(', ')}</strong>
            {lapsedGroups.length === 1 ? ' is' : ' are'} past the end of tenure but still active.
            Members keep full access until the committee is ended.
          </div>
        </div>
      )}

      {groups.length === 0 ? (
        <div style={{
          padding: 40, textAlign: 'center', color: 'var(--text-3)', fontSize: 13,
          background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16,
        }}>
          No committees yet.{isMasterAdmin ? ' Create one, then add its members.' : ''}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {groups.map(g => {
            const roster = byGroup.get(g.id) || []
            const officers = roster.filter(m => PC_OFFICER_ROLES.includes(m.role))
            const ended = g.active === false
            const lapsed = needsDeactivation(g)
            return (
              <div key={g.id} style={{
                background: 'var(--surface)', border: '1px solid var(--border)',
                borderRadius: 16, padding: '16px 20px', opacity: ended ? 0.6 : 1,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
                  <span style={{ fontSize: 14, fontWeight: 600 }}>{g.label || g.id}</span>
                  {ended
                    ? <Badge color="gray">Ended</Badge>
                    : lapsed
                      ? <Badge color="amber">Tenure ended</Badge>
                      : <Badge color="green">Active</Badge>}
                  <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
                    Tenure to {fmtDate(g.tenureEnd)}
                  </span>
                  <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
                    · {roster.length} {roster.length === 1 ? 'member' : 'members'}
                  </span>
                  {isMasterAdmin && !ended && (
                    <Btn
                      size="sm"
                      variant="danger"
                      style={{ marginLeft: 'auto' }}
                      disabled={!!busy}
                      onClick={() => setConfirm({
                        title: `End ${g.label || g.id}?`,
                        body: roster.length === 0
                          ? 'No one is in this committee, so nobody loses access. It stays on record and its data is untouched.'
                          : `${roster.length === 1 ? '1 person' : `${roster.length} people`} ${roster.length === 1 ? 'loses' : 'lose'} access immediately and ${roster.length === 1 ? 'is' : 'are'} signed out. The committee stays on record and its data is untouched.`,
                        word: 'END',
                        cta: 'End tenure',
                        onConfirm: () => run('endTenure', () => endTenure(g.id),
                          r => `${g.label || g.id} ended. ${r?.deactivatedMembers || 0} ${r?.deactivatedMembers === 1 ? 'person' : 'people'} removed.`),
                      })}
                    >
                      End tenure
                    </Btn>
                  )}
                </div>

                {roster.length > 0 ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {[...roster]
                      .sort((a, b) => {
                        const rank = r => (PC_OFFICER_ROLES.includes(r) ? 0 : 1)
                        return rank(a.role) - rank(b.role)
                          || String(a.displayName || a.email).localeCompare(String(b.displayName || b.email))
                      })
                      .map(m => {
                        const lastMaster = m.isMasterAdmin && activeMasterCount <= 1
                        return (
                          <span key={m.uid} style={{
                            display: 'inline-flex', alignItems: 'center', gap: 6,
                            padding: '3px 10px', borderRadius: 20, fontSize: 12,
                            background: 'var(--surface2)', border: '1px solid var(--border)',
                            color: 'var(--text-2)',
                          }}>
                            {m.displayName || m.email}
                            {PC_OFFICER_ROLES.includes(m.role) && (
                              <strong style={{ fontSize: 11, color: 'var(--accent-text)' }}>
                                {ROLE_LABELS[m.role]}
                              </strong>
                            )}
                            {m.isMasterAdmin && <Crown size={11} color="var(--amber-text)" />}
                            {isMasterAdmin && !ended && (
                              <button
                                aria-label={`Remove ${m.email}`}
                                title={lastMaster
                                  ? 'The last master admin cannot be removed.'
                                  : `Remove ${m.email}`}
                                disabled={!!busy || lastMaster}
                                onClick={() => setConfirm({
                                  title: `Remove ${m.displayName || m.email}?`,
                                  body: 'They lose access immediately, are signed out, and come off the authorized-users list. Their past entries and uploads are not affected. You can add them again later.',
                                  word: 'REMOVE',
                                  cta: 'Remove access',
                                  onConfirm: () => run('removeMember', () => removeMember(m.uid),
                                    `${m.email} no longer has access.`),
                                })}
                                style={{
                                  background: 'none', border: 'none', padding: 0, lineHeight: 0,
                                  cursor: lastMaster ? 'not-allowed' : 'pointer',
                                  color: 'var(--text-3)',
                                  opacity: lastMaster ? 0.4 : 1,
                                }}
                              >
                                <UserMinus size={12} />
                              </button>
                            )}
                          </span>
                        )
                      })}
                  </div>
                ) : (
                  !ended && (
                    <div style={{ fontSize: 12, color: 'var(--text-3)' }}>
                      No members yet.
                    </div>
                  )
                )}

                {officers.length === 0 && roster.length > 0 && !ended && (
                  <div style={{ fontSize: 12, color: 'var(--amber-text)', marginTop: 8 }}>
                    No Convener, Treasurer or Assistant assigned.
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      <NewCommitteeModal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        groups={groups}
        busy={busy === 'createGroup'}
        onCreate={async (startYear, endYear) => {
          const r = await run('createGroup',
            () => createGroup(startYear, endYear, groupLabelFor(startYear, endYear)),
            res => `${res?.label || res?.groupId} created.`)
          if (r) setNewOpen(false)
        }}
      />

      <AddMemberModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        groups={activeGroups}
        defaultGroupId={currentGroup?.id || ''}
        busy={busy === 'addMember'}
        onAdd={async (payload) => {
          const r = await run('addMember', () => upsertMember(payload),
            res => res?.status === 'invited'
              ? `${res.email} invited. They get access the first time they sign in.`
              : `${res?.email} is now ${ROLE_LABELS[res?.role] || res?.role}.`)
          if (r) setAddOpen(false)
        }}
      />

      <ConfirmModal
        confirm={confirm}
        busy={!!busy}
        onCancel={() => setConfirm(null)}
      />
    </div>
  )
}

// ── New committee ────────────────────────────────────────────────────────────
function NewCommitteeModal({ open, onClose, groups, busy, onCreate }) {
  const thisYear = new Date().getFullYear()
  const [startYear, setStartYear] = useState(thisYear)
  const endYear = Number(startYear) + 2
  const id = groupIdFor(startYear, endYear)
  const exists = groups.some(g => g.id === id)

  return (
    <Modal open={open} onClose={onClose} title="New committee" width={440}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div>
          <label style={labelStyle} htmlFor="pc-start-year">Starting year</label>
          <Select
            id="pc-start-year"
            value={startYear}
            onChange={e => setStartYear(Number(e.target.value))}
          >
            {Array.from({ length: 7 }, (_, i) => thisYear - 2 + i).map(y => (
              <option key={y} value={y}>{y}</option>
            ))}
          </Select>
        </div>

        <div style={{
          background: 'var(--surface2)', border: '1px solid var(--border)',
          borderRadius: 12, padding: '11px 14px', fontSize: 13, lineHeight: 1.6,
          color: 'var(--text-2)',
        }}>
          Creates <strong style={{ color: 'var(--text)' }}>{groupLabelFor(startYear, endYear)}</strong> ({id}).
          Tenure runs to the end of June {endYear}.
          {exists && (
            <div style={{ color: 'var(--amber-text)', marginTop: 4 }}>
              This committee already exists.
            </div>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Btn onClick={onClose} disabled={busy}>Cancel</Btn>
          <Btn
            variant="primary"
            disabled={exists || busy}
            onClick={() => onCreate(Number(startYear), endYear)}
          >
            {busy ? 'Creating…' : 'Create committee'}
          </Btn>
        </div>
      </div>
    </Modal>
  )
}

// ── Add member ───────────────────────────────────────────────────────────────
function AddMemberModal({ open, onClose, groups, defaultGroupId, busy, onAdd }) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState(ROLES.COMMITTEE)
  const [groupId, setGroupId] = useState(defaultGroupId)
  const [displayName, setDisplayName] = useState('')

  const needsCommittee = requiresGroup(role)
  const ready = email.trim() && (!needsCommittee || groupId) && !busy

  return (
    <Modal open={open} onClose={onClose} title="Add a team member" width={520}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div>
          <label style={labelStyle} htmlFor="pc-email">Email address</label>
          <Input
            id="pc-email"
            type="email"
            value={email}
            placeholder="name_d28@iift.edu"
            onChange={e => setEmail(e.target.value)}
          />
          <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 5 }}>
            They do not need to have signed in yet — the role is applied on their first login.
          </div>
        </div>

        <div>
          <label style={labelStyle} htmlFor="pc-name">Name (optional)</label>
          <Input
            id="pc-name"
            value={displayName}
            placeholder="Aditi Sharma"
            onChange={e => setDisplayName(e.target.value)}
          />
        </div>

        <div>
          <label style={labelStyle} htmlFor="pc-role">Role</label>
          <Select id="pc-role" value={role} onChange={e => setRole(e.target.value)}>
            {[...PC_ROLES, ROLES.ADMIN, ROLES.TPO, ROLES.FACULTY_COORDINATOR].map(r => (
              <option key={r} value={r}>{ROLE_LABELS[r]}</option>
            ))}
          </Select>
          <div style={{
            marginTop: 8, background: 'var(--surface2)', border: '1px solid var(--border)',
            borderRadius: 12, padding: '10px 13px', fontSize: 12, lineHeight: 1.6,
            color: 'var(--text-2)',
          }}>
            <Badge color={ROLE_COLOR[role]}>{ROLE_LABELS[role]}</Badge>
            <div style={{ marginTop: 6 }}>{ROLE_BLURB[role]}</div>
          </div>
        </div>

        {needsCommittee && (
          <div>
            <label style={labelStyle} htmlFor="pc-group">Committee</label>
            <Select
              id="pc-group"
              value={groupId}
              onChange={e => setGroupId(e.target.value)}
              disabled={groups.length === 0}
            >
              {groups.length === 0 && <option value="">No active committee</option>}
              {/* A cohort past its June tenure is still selectable, but sorted
                  last and marked, so new members land in the current one. */}
              {[...groups]
                .sort((a, b) => Number(needsDeactivation(a)) - Number(needsDeactivation(b))
                  || (b.startYear || 0) - (a.startYear || 0))
                .map(g => (
                  <option key={g.id} value={g.id}>
                    {(g.label || g.id) + (needsDeactivation(g) ? ' — tenure ended' : '')}
                  </option>
                ))}
            </Select>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Btn onClick={onClose} disabled={busy}>Cancel</Btn>
          <Btn
            variant="primary"
            disabled={!ready}
            onClick={() => onAdd({
              email: email.trim(),
              role,
              groupId: needsCommittee ? groupId : undefined,
              displayName: displayName.trim() || undefined,
            })}
          >
            {busy ? 'Adding…' : 'Add member'}
          </Btn>
        </div>
      </div>
    </Modal>
  )
}

// ── Typed confirmation for destructive actions ───────────────────────────────
function ConfirmModal({ confirm, busy, onCancel }) {
  const [typed, setTyped] = useState('')
  const open = !!confirm
  const ready = open && typed.trim().toUpperCase() === confirm.word

  return (
    <Modal
      open={open}
      onClose={() => { setTyped(''); onCancel() }}
      title={confirm?.title || ''}
      width={440}
      closeOnBackdropClick={!busy}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.6 }}>
          {confirm?.body}
        </div>
        <div>
          <label style={labelStyle} htmlFor="pc-confirm">
            Type {confirm?.word} to confirm
          </label>
          <Input
            id="pc-confirm"
            value={typed}
            placeholder={confirm?.word}
            onChange={e => setTyped(e.target.value)}
          />
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Btn onClick={() => { setTyped(''); onCancel() }} disabled={busy}>Cancel</Btn>
          <Btn
            variant="danger"
            disabled={!ready || busy}
            onClick={async () => { await confirm.onConfirm(); setTyped('') }}
          >
            {busy ? 'Working…' : confirm?.cta}
          </Btn>
        </div>
      </div>
    </Modal>
  )
}
