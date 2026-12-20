import React, { useMemo, useCallback } from 'react'
import { EyeOff, RotateCcw, Check } from 'lucide-react'
import { Badge, Btn } from '../../components/UI'
import { CONFIGURABLE_FIELDS } from '../../lib/permissions'
import { ROLE_LABELS, ALL_ROLES, ROLES } from '../../lib/iam'

/**
 * Which roles can see a sensitive field.
 *
 * Rebuilt from a checkbox matrix for three reasons found in review:
 *  - Save was enabled with nothing changed, so it was impossible to tell
 *    whether there was anything to save.
 *  - A row that had been overridden looked identical to one on its default,
 *    which is how production ended up hiding placed company/role from all 25
 *    committee members without anyone noticing.
 *  - The grid listed a disabled Admin column on every row: a checkbox that
 *    cannot be unticked is noise.
 *
 * Each row now states who can see the field in words, marks itself when it
 * differs from the default, and can be reset.
 */

// Officers inherit from committee by design, so showing three identical
// columns for them would imply they can diverge. One row per decision.
const TOGGLEABLE = [ROLES.COMMITTEE, ROLES.TPO, ROLES.FACULTY_COORDINATOR]

const SHORT = {
  [ROLES.COMMITTEE]: 'Committee',
  [ROLES.TPO]: 'TPO',
  [ROLES.FACULTY_COORDINATOR]: 'Faculty',
}

const sameRoles = (a, b) => {
  const x = [...(a || [])].sort()
  const y = [...(b || [])].sort()
  return x.length === y.length && x.every((v, i) => v === y[i])
}

/** True when anything differs from what was last saved. */
export function fieldPermsDirty(current, saved) {
  const keys = new Set([...Object.keys(current || {}), ...Object.keys(saved || {})])
  for (const k of keys) {
    if (!sameRoles(current?.[k], saved?.[k])) return true
  }
  return false
}

export default function FieldVisibilitySection({
  fieldPerms, savedFieldPerms, onChange, onSave, busy, message,
}) {
  const dirty = useMemo(
    () => fieldPermsDirty(fieldPerms, savedFieldPerms),
    [fieldPerms, savedFieldPerms],
  )

  return (
    <section>
      {/* The CollapsibleCard supplies the heading; Save sits above the rows. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        {message ? (
          <span style={{
            fontSize: 'var(--text-sm)',
            color: message.startsWith('Error') ? 'var(--red-text)' : 'var(--green-text)',
          }}>
            {message}
          </span>
        ) : null}
        <span style={{ marginLeft: 'auto' }}>
          <Btn size="sm" onClick={onSave} disabled={busy || !dirty}>
            {busy ? 'Saving…' : dirty ? 'Save changes' : 'Saved'}
          </Btn>
        </span>
      </div>

      <div style={{
        border: '1px solid var(--border)', borderRadius: 'var(--radius)',
        background: 'var(--surface)', overflow: 'hidden',
      }}>
        {CONFIGURABLE_FIELDS.map((field) => (
          <FieldRow
            key={field.key}
            field={field}
            granted={fieldPerms[field.key]}
            onChange={onChange}
          />
        ))}
      </div>
    </section>
  )
}

function FieldRow({ field, granted, onChange }) {
  const current = Array.isArray(granted) ? granted : field.defaultRoles
  const overridden = Array.isArray(granted) && !sameRoles(granted, field.defaultRoles)
  const selected = TOGGLEABLE.filter((r) => current.includes(r))

  const toggle = useCallback((role) => {
    const next = current.includes(role)
      ? current.filter((r) => r !== role)
      : [...new Set([...current, role])]
    // Admin is implicit and must never be removable.
    onChange(field.key, [...new Set(['admin', ...next.filter((r) => r !== 'admin')])])
  }, [current, field.key, onChange])

  const summary = selected.length
    ? `Admins + ${selected.map((r) => ROLE_LABELS[r] || r).join(', ')}`
    : 'Admins only'

  return (
    <div style={{
      display: 'grid',
      // FIXED tracks, not `auto`. With auto, each row sized its chip column
      // to its own content, so a row with three chips and a row with one did
      // not line up and the eye lost the column. The chip track is wide
      // enough for all three plus the reset button, every row.
      gridTemplateColumns: 'minmax(230px,1.3fr) minmax(0,1.2fr) 266px',
      alignItems: 'center', gap: 12,
      padding: '10px 14px', borderBottom: '1px solid var(--border)',
    }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
        <strong style={{
          fontSize: 'var(--text-md)', color: 'var(--text)', fontWeight: 'var(--weight-medium)',
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>
          {field.label}
        </strong>
        {overridden ? <Badge color="amber">Changed</Badge> : null}
      </span>

      <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-2)' }}>
        {summary}
      </span>

      <span style={{
        // A sub-grid of FIXED tracks, not a flex row. Right-aligning chips of
        // differing widths left every row starting at a different x, so the
        // column never read as a column.
        display: 'grid', gridTemplateColumns: '92px 72px 56px 26px',
        alignItems: 'center', gap: 5, justifyItems: 'stretch',
      }}>
        {TOGGLEABLE.map((r) => {
          const on = selected.includes(r)
          return (
            <button
              key={r}
              type="button"
              onClick={() => toggle(r)}
              aria-pressed={on}
              title={`${on ? 'Hide from' : 'Show to'} ${ROLE_LABELS[r] || r}`}
              style={{
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                gap: 4, width: '100%',
                padding: '4px 6px', fontSize: 'var(--text-xs)', fontFamily: 'inherit',
                fontWeight: on ? 'var(--weight-semibold)' : 'var(--weight-medium)',
                border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`,
                borderRadius: 999, cursor: 'pointer', whiteSpace: 'nowrap',
                background: on ? 'var(--accent-bg)' : 'var(--surface)',
                color: on ? 'var(--accent-text)' : 'var(--text-3)',
              }}
            >
              {on ? <Check size={10} aria-hidden="true" /> : null}
              {SHORT[r] || r}
            </button>
          )
        })}
        {overridden ? (
          <button
            type="button"
            onClick={() => onChange(field.key, [...field.defaultRoles])}
            title={`Back to the default (${field.defaultRoles.map((r) => ROLE_LABELS[r] || r).join(', ')})`}
            aria-label={`Reset ${field.label} to default`}
            style={{
              display: 'flex', padding: 4, borderRadius: 5, cursor: 'pointer',
              border: '1px solid var(--border)', background: 'var(--surface)',
              color: 'var(--text-3)',
            }}
          >
            <RotateCcw size={11} aria-hidden="true" />
          </button>
        ) : null}
      </span>
    </div>
  )
}
