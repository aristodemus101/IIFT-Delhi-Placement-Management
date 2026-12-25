import React, { useState, useId } from 'react'
import { UserCheck, UserPlus, ChevronDown, ChevronRight, Clock } from 'lucide-react'
import {
  useCompanyOwnerHistory, assignCompany, ownerFor,
} from '../lib/useCompanyOwner'

const label = (email, uid) => {
  if (email) return String(email).split('@')[0]
  return uid ? `${uid.slice(0, 6)}…` : 'someone'
}

/**
 * Compact "Assigned to —" control for a company row.
 *
 * Read-only for roles that cannot assign: they still SEE the owner, because
 * the point of recording it is that anyone looking at the company knows who
 * to ask. Only the committee can change it.
 */
export function OwnerChip({ owners, company, canAssign, onOpen }) {
  const owner = ownerFor(owners, company)
  const name = owner ? label(owner.ownerEmail, owner.ownerUid) : null

  const base = {
    display: 'inline-flex', alignItems: 'center', gap: 4,
    height: 22, padding: '0 8px', borderRadius: 999,
    fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap',
    fontFamily: 'inherit', flexShrink: 0,
  }

  // Unowned reads as an invitation rather than an absence — an empty cell
  // gives no clue that assignment is a thing this row supports.
  const style = owner
    ? { ...base, border: '1px solid var(--green-border)', background: 'var(--green-bg)', color: 'var(--green-text)' }
    : { ...base, border: '1px dashed var(--border-strong)', background: 'transparent', color: 'var(--text-3)' }

  if (!canAssign) {
    return (
      <span style={style} title={owner ? `Assigned to ${owner.ownerEmail || name}` : 'Not assigned'}>
        {owner ? <UserCheck size={11} aria-hidden="true" /> : null}
        {owner ? name : 'Unassigned'}
      </span>
    )
  }

  return (
    <button
      type="button"
      onClick={e => { e.stopPropagation(); onOpen() }}
      style={{ ...style, cursor: 'pointer' }}
      title={owner ? `Assigned to ${owner.ownerEmail || name} — click to reassign` : 'Click to assign this company'}
    >
      {owner ? <UserCheck size={11} aria-hidden="true" /> : <UserPlus size={11} aria-hidden="true" />}
      {owner ? name : 'Assign'}
    </button>
  )
}

/**
 * The panel behind the chip: pick an owner, optionally say why, and read the
 * handover trail.
 *
 * History is loaded only when this opens — one company's trail, not every
 * company's.
 */
export function OwnerPanel({ company, owners, people = [], onClose }) {
  const owner = ownerFor(owners, company)
  const { entries, loading } = useCompanyOwnerHistory(company)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [showLog, setShowLog] = useState(false)
  const logId = useId()

  const assign = async (person) => {
    setBusy(true); setErr('')
    try {
      await assignCompany(company, {
        toUid: person?.uid || null,
        toEmail: person?.email || null,
        note,
      })
      setNote('')
    } catch (e) {
      setErr(e?.message || 'Could not save that.')
    }
    setBusy(false)
  }

  return (
    <div style={{
      border: '1px solid var(--border)', borderRadius: 'var(--radius)',
      background: 'var(--surface)', padding: 12,
      display: 'flex', flexDirection: 'column', gap: 10,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 'var(--text-md)', fontWeight: 'var(--weight-semibold)', color: 'var(--text)' }}>
          Who owns {company}?
        </span>
        <button
          type="button"
          onClick={onClose}
          style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: 'var(--text-3)', fontSize: 'var(--text-sm)', fontFamily: 'inherit' }}
        >
          Close
        </button>
      </div>

      {/* The note is attached to the handover, so it is written BEFORE the
          person is picked — picking the person is what commits the change. */}
      <input
        value={note}
        onChange={e => setNote(e.target.value)}
        placeholder="Why is it moving? (optional)"
        style={{
          padding: '6px 10px', borderRadius: 'var(--radius-sm)',
          border: '1px solid var(--border)', background: 'var(--surface2)',
          color: 'var(--text)', fontSize: 'var(--text-sm)',
          fontFamily: 'inherit', boxSizing: 'border-box',
        }}
      />

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {people.map(p => {
          const isOwner = owner?.ownerUid === p.uid
          return (
            <button
              key={p.uid}
              type="button"
              disabled={busy}
              onClick={() => assign(p)}
              aria-pressed={isOwner}
              style={{
                padding: '5px 10px', borderRadius: 999, cursor: busy ? 'default' : 'pointer',
                border: `1px solid ${isOwner ? 'var(--green-border)' : 'var(--border)'}`,
                background: isOwner ? 'var(--green-bg)' : 'var(--surface2)',
                color: isOwner ? 'var(--green-text)' : 'var(--text-2)',
                fontSize: 'var(--text-sm)', fontWeight: isOwner ? 700 : 500,
                fontFamily: 'inherit',
              }}
            >
              {p.displayName || label(p.email, p.uid)}
            </button>
          )
        })}
        {owner ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => assign(null)}
            style={{
              padding: '5px 10px', borderRadius: 999, cursor: busy ? 'default' : 'pointer',
              border: '1px dashed var(--border-strong)', background: 'transparent',
              color: 'var(--text-3)', fontSize: 'var(--text-sm)', fontFamily: 'inherit',
            }}
          >
            Unassign
          </button>
        ) : null}
      </div>

      {err ? (
        <div role="alert" style={{ fontSize: 'var(--text-sm)', color: 'var(--red-text)' }}>{err}</div>
      ) : null}

      {/* The trail. Collapsed, because the common question is "who owns this
          now" and the history only matters when something looks wrong. */}
      <button
        type="button"
        onClick={() => setShowLog(v => !v)}
        aria-expanded={showLog}
        aria-controls={logId}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 4,
          border: 'none', background: 'none', padding: 0, cursor: 'pointer',
          color: 'var(--text-3)', fontSize: 'var(--text-sm)', fontFamily: 'inherit',
          width: 'fit-content',
        }}
      >
        {showLog ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
        <Clock size={11} aria-hidden="true" />
        Handover history{entries.length ? ` (${entries.length})` : ''}
      </button>

      {showLog ? (
        <div id={logId} role="region" aria-label={`Handover history for ${company}`}>
          {loading ? (
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-3)' }}>Loading…</div>
          ) : entries.length === 0 ? (
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-3)' }}>
              No handovers recorded yet.
            </div>
          ) : (
            <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {entries.map(e => (
                <li key={e.id} style={{ fontSize: 'var(--text-sm)', color: 'var(--text-2)', lineHeight: 1.5 }}>
                  <span style={{ color: 'var(--text)' }}>
                    {e.fromEmail || e.fromUid ? label(e.fromEmail, e.fromUid) : 'Unassigned'}
                    {' → '}
                    {e.toEmail || e.toUid ? label(e.toEmail, e.toUid) : 'Unassigned'}
                  </span>
                  <span style={{ color: 'var(--text-3)' }}>
                    {' · by '}{label(e.changedByEmail, e.changedBy)}
                    {e.changedAt?.toDate ? ` · ${e.changedAt.toDate().toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}
                  </span>
                  {e.note ? (
                    <div style={{ color: 'var(--text-3)', fontStyle: 'italic' }}>“{e.note}”</div>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </div>
      ) : null}
    </div>
  )
}
