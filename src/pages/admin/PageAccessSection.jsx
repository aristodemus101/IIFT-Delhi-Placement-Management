import React, { useState, useMemo, useCallback } from 'react'
import { Lock, Check, RotateCcw } from 'lucide-react'
import { Badge, Btn } from '../../components/UI'
import { Combobox } from '../../components/AlumUI'
import {
  CONFIGURABLE_PAGES, CONFIGURABLE_ACTIONS, CONFIGURABLE_ROLES,
  PAGE_ACCESS, ACTION_ACCESS, PAGE_LABELS, ACTION_LABELS,
} from '../../lib/permissions'
import { ROLE_LABELS } from '../../lib/iam'

/**
 * Who can open which page, and run which action.
 *
 * Replaces a checkbox matrix of pages x roles. The matrix forced a reader to
 * scan a grid to answer "can the TPO open Alum Base?"; here each page is one
 * row that STATES its answer in words, and the control is a single menu of
 * roles. Admin is never listed: it always has access, and a checkbox that
 * cannot be unticked is noise.
 *
 * Only the three configurable roles can be granted or revoked. Officers
 * inherit from `committee` by design (docs/IAM.md §2.2), so they are not
 * separate rows here.
 */
export default function PageAccessSection({
  pagePerms, actionPerms, onChangePages, onChangeActions,
  onSave, dirty, busy, message,
}) {
  const [tab, setTab] = useState('pages')

  return (
    <section>
      {/* Save sits with the tabs: the CollapsibleCard supplies the heading. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>

        {[['pages', 'Pages'], ['actions', 'Actions']].map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            aria-pressed={tab === k}
            style={{
              padding: '5px 11px', fontSize: 'var(--text-sm)', fontFamily: 'inherit',
              fontWeight: tab === k ? 'var(--weight-semibold)' : 'var(--weight-medium)',
              border: `1px solid ${tab === k ? 'var(--accent)' : 'var(--border)'}`,
              borderRadius: 999, cursor: 'pointer',
              background: tab === k ? 'var(--accent-bg)' : 'var(--surface)',
              color: tab === k ? 'var(--accent-text)' : 'var(--text-2)',
            }}
          >
            {label}
          </button>
        ))}
        <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
          {message ? (
            <span style={{
              fontSize: 'var(--text-sm)',
              color: message.startsWith('Error') ? 'var(--red-text)' : 'var(--green-text)',
            }}>
              {message}
            </span>
          ) : null}
          <Btn size="sm" onClick={onSave} disabled={busy || !dirty}>
            {busy ? 'Saving…' : dirty ? 'Save changes' : 'Saved'}
          </Btn>
        </span>
      </div>

      <div style={{
        border: '1px solid var(--border)', borderRadius: 'var(--radius)',
        background: 'var(--surface)', overflow: 'hidden',
      }}>
        {(tab === 'pages' ? CONFIGURABLE_PAGES : CONFIGURABLE_ACTIONS).map((key) => (
          <AccessRow
            key={key}
            itemKey={key}
            label={(tab === 'pages' ? PAGE_LABELS : ACTION_LABELS)[key] || key}
            granted={(tab === 'pages' ? pagePerms : actionPerms)[key]}
            defaults={(tab === 'pages' ? PAGE_ACCESS : ACTION_ACCESS)[key] || []}
            onChange={tab === 'pages' ? onChangePages : onChangeActions}
          />
        ))}
      </div>
    </section>
  )
}

function AccessRow({ itemKey, label, granted, defaults, onChange }) {
  // `granted` is undefined until someone overrides this row, in which case the
  // hardcoded default applies.
  const current = Array.isArray(granted) ? granted : defaults
  const overridden = Array.isArray(granted)

  const configurable = useMemo(
    () => CONFIGURABLE_ROLES.filter((r) => r !== 'admin'),
    [],
  )
  const selected = configurable.filter((r) => current.includes(r))

  const toggle = useCallback((role) => {
    const next = selected.includes(role)
      ? current.filter((r) => r !== role)
      : [...new Set([...current, role])]
    // Admin is implicit everywhere and must never be removable here.
    onChange(itemKey, [...new Set(['admin', ...next])])
  }, [current, selected, itemKey, onChange])

  const summary = selected.length === 0
    ? 'Admins only'
    : selected.map((r) => ROLE_LABELS[r] || r).join(', ')

  return (
    <div style={{
      display: 'grid',
      // FIXED tracks, not `auto`. With auto, each row sized its chip column
      // to its own content, so a row with three chips and a row with one did
      // not line up and the eye lost the column. The chip track is wide
      // enough for all three plus the reset button, every row.
      gridTemplateColumns: 'minmax(230px,1.3fr) minmax(0,1.2fr) 266px',
      alignItems: 'center', gap: 12,
      padding: '9px 14px', borderBottom: '1px solid var(--border)',
    }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
        <strong style={{
          fontSize: 'var(--text-md)', color: 'var(--text)', fontWeight: 'var(--weight-medium)',
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>
          {label}
        </strong>
        {overridden ? <Badge color="amber">Changed</Badge> : null}
      </span>

      {/* The answer, in words, before any control. */}
      <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-2)' }}>
        Admins{selected.length ? ` + ${summary}` : ' only'}
      </span>

      <span style={{
        // A sub-grid of FIXED tracks, not a flex row. Right-aligning chips of
        // differing widths left every row starting at a different x, so the
        // column never read as a column.
        display: 'grid', gridTemplateColumns: '92px 72px 56px 26px',
        alignItems: 'center', gap: 5, justifyItems: 'stretch',
      }}>
        {configurable.map((r) => {
          const on = selected.includes(r)
          return (
            <button
              key={r}
              type="button"
              onClick={() => toggle(r)}
              aria-pressed={on}
              title={`${on ? 'Remove' : 'Grant'} ${ROLE_LABELS[r] || r}`}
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
            onClick={() => onChange(itemKey, undefined)}
            title="Back to the default"
            aria-label={`Reset ${label} to default`}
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

const SHORT = {
  committee: 'Committee',
  tpo: 'TPO',
  faculty_coordinator: 'Faculty',
}
