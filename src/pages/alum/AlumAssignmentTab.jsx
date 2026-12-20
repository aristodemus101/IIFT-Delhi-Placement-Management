import React, { useState, useMemo, useCallback } from 'react'
import { Users, Wand2, Check, AlertTriangle, ChevronDown as CaretDown } from 'lucide-react'
import { Badge, Btn, Spinner } from '../../components/UI'
import { Toast, useToast } from '../../components/AlumUI'
import { useAuth } from '../../lib/AuthContext'
import {
  useAlumniDirectory, useAlumCohorts, useAlumPcs, useCohortAssignments,
  setCohortAssignment, setCohortAssignmentsBulk,
} from '../../lib/useAlumni'
import { alumInCohort, initialsOf } from '../../lib/alumni'

/**
 * Assignment tab — split the alumni base between PC members by cohort.
 *
 * The committee's actual unit of work is "2008 is yours", not "these 213
 * people are yours", so assignment happens cohort-to-PC. Membership stays
 * DERIVED from the passing year, which means adding an alum to a year someone
 * already owns assigns them automatically, with no backfill and nothing to
 * keep in sync.
 *
 * Per-alum overrides still exist, in the profile panel, and beat the rule.
 */
export default function AlumAssignmentTab() {
  const { user } = useAuth()
  const { alumni, loading: alumniLoading } = useAlumniDirectory()
  const { cohorts, loading: cohortsLoading } = useAlumCohorts()
  const { pcs, loading: pcsLoading } = useAlumPcs()
  const { assignments } = useCohortAssignments()
  const { toast, show, dismiss, runUndo } = useToast()

  const [busy, setBusy] = useState(false)
  const [group, setGroup] = useState('all')

  const loading = alumniLoading || cohortsLoading || pcsLoading

  // Size of every cohort, and each PC's resulting load. Derived, not stored.
  const sizes = useMemo(() => {
    const map = {}
    for (const c of cohorts) map[c.id] = 0
    for (const a of alumni) {
      for (const c of cohorts) {
        if (alumInCohort(a, c)) { map[c.id]++; break }
      }
    }
    return map
  }, [alumni, cohorts])

  // How many alumni each PC is actually responsible for.
  //
  // There are TWO ways an alum reaches a PC and this used to count only one.
  // The master workbook arrived with 5,969 alumni already assigned to a named
  // PC (stored as manualPcIds), and because the tab summed cohort rules
  // alone, every PC showed zero and the screen looked empty.
  const directPerPc = useMemo(() => {
    const map = {}
    for (const a of alumni) {
      const ids = Array.isArray(a.manualPcIds) ? a.manualPcIds : []
      for (const id of ids) map[id] = (map[id] || 0) + 1
    }
    return map
  }, [alumni])

  const cohortPerPc = useMemo(() => {
    const map = {}
    for (const [cohortId, pcIds] of Object.entries(assignments)) {
      const n = sizes[cohortId] || 0
      if (!pcIds?.length) continue
      // Several PCs on one cohort share it, so the load is split, not doubled.
      const each = n / pcIds.length
      for (const id of pcIds) map[id] = (map[id] || 0) + each
    }
    return map
  }, [assignments, sizes])

  const loadPerPc = useMemo(() => {
    const map = {}
    for (const p of pcs) {
      map[p.id] = (directPerPc[p.id] || 0) + (cohortPerPc[p.id] || 0)
    }
    return map
  }, [pcs, directPerPc, cohortPerPc])

  const visiblePcs = useMemo(
    () => (group === 'all' ? pcs : pcs.filter((p) => p.groupId === group)),
    [pcs, group],
  )

  const groups = useMemo(
    () => [...new Set(pcs.map((p) => p.groupId).filter(Boolean))].sort(),
    [pcs],
  )

  const myPcId = useMemo(() => {
    const email = (user?.email || '').toLowerCase()
    return pcs.find((p) => String(p.email || '').toLowerCase() === email)?.id || null
  }, [pcs, user])

  const assignedCount = useMemo(
    () => Object.values(assignments).filter((v) => v?.length).length,
    [assignments],
  )

  const toggle = useCallback(async (cohortId, pcId) => {
    const current = assignments[cohortId] || []
    const next = current.includes(pcId) ? current.filter((p) => p !== pcId) : [...current, pcId]
    setBusy(true)
    try {
      await setCohortAssignment(cohortId, next)
      show(
        next.length === 0
          ? 'Cohort unassigned'
          : `Assigned to ${next.length} PC${next.length === 1 ? '' : 's'}`,
        () => setCohortAssignment(cohortId, current),
      )
    } catch (e) {
      show(e?.message || 'Could not assign')
    } finally { setBusy(false) }
  }, [assignments, show])

  /**
   * Spread every unassigned cohort across the visible PCs, heaviest cohort to
   * the lightest-loaded PC. A greedy pass, which for 31 cohorts lands within a
   * few percent of an even split and is predictable enough to explain.
   */
  const autoBalance = useCallback(async () => {
    const targets = visiblePcs.map((p) => p.id)
    if (!targets.length) return
    const unassigned = cohorts
      .filter((c) => !(assignments[c.id]?.length))
      .sort((a, b) => (sizes[b.id] || 0) - (sizes[a.id] || 0))
    if (!unassigned.length) { show('Every cohort is already assigned'); return }

    const load = Object.fromEntries(targets.map((id) => [id, loadPerPc[id] || 0]))
    const plan = {}
    for (const c of unassigned) {
      const lightest = targets.reduce((best, id) => (load[id] < load[best] ? id : best), targets[0])
      plan[c.id] = [lightest]
      load[lightest] += sizes[c.id] || 0
    }

    setBusy(true)
    try {
      await setCohortAssignmentsBulk(plan)
      show(
        `Spread ${unassigned.length} cohorts across ${targets.length} PCs`,
        () => setCohortAssignmentsBulk(
          Object.fromEntries(unassigned.map((c) => [c.id, []])),
        ),
      )
    } catch (e) {
      show(e?.message || 'Could not balance')
    } finally { setBusy(false) }
  }, [visiblePcs, cohorts, assignments, sizes, loadPerPc, show])

  if (loading) return <Spinner />

  const maxLoad = Math.max(1, ...Object.values(loadPerPc))

  return (
    <div style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>
      {/* Summary + tools */}
      <div style={{
        display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center',
        padding: '10px 24px', borderBottom: '1px solid var(--border)',
        background: 'var(--surface2)',
      }}>
        <Badge color="blue">{cohorts.length} cohorts</Badge>
        <Badge color={assignedCount === cohorts.length ? 'green' : 'amber'}>
          {assignedCount} assigned
        </Badge>
        <Badge color="gray">{pcs.length} PC members</Badge>
        <select
          value={group}
          onChange={(e) => setGroup(e.target.value)}
          aria-label="Committee"
          style={{
            width: 'auto', marginLeft: 'auto', padding: '6px 8px',
            fontSize: 'var(--text-sm)', fontFamily: 'inherit',
            border: '1px solid var(--border)', borderRadius: 'var(--radius)',
            background: 'var(--surface)', color: 'var(--text)', cursor: 'pointer',
          }}
        >
          <option value="all">All committees</option>
          {groups.map((g) => <option key={g} value={g}>{g}</option>)}
        </select>
        <Btn size="sm" variant="ghost" onClick={autoBalance} disabled={busy}>
          <Wand2 size={13} /> Spread unassigned
        </Btn>
      </div>

      {/* PC load */}
      <section style={{ padding: '14px 24px', borderBottom: '1px solid var(--border)' }}>
        <h3 style={{
          margin: '0 0 10px', fontSize: 10.5, fontWeight: 'var(--weight-bold)',
          letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--text-3)',
        }}>
          Calling load per PC member
        </h3>
        <div style={{
          display: 'grid', gap: 8,
          gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
        }}>
          {visiblePcs.map((p) => {
            const n = Math.round(loadPerPc[p.id] || 0)
            return (
              <div key={p.id} style={{
                padding: '9px 11px', border: '1px solid var(--border)',
                borderRadius: 'var(--radius)', background: 'var(--surface)',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 6 }}>
                  <span aria-hidden="true" style={{
                    width: 22, height: 22, borderRadius: 999, flexShrink: 0,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    background: 'var(--accent-bg)', color: 'var(--accent-text)',
                    fontSize: 9, fontWeight: 'var(--weight-bold)',
                  }}>
                    {initialsOf(p.name)}
                  </span>
                  <span style={{
                    flex: 1, minWidth: 0, fontSize: 'var(--text-sm)',
                    fontWeight: 'var(--weight-semibold)', color: 'var(--text)',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }} title={`${p.name} · ${p.groupId || ''}`}>
                    {p.name}{p.id === myPcId ? ' (me)' : ''}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 5 }}>
                  <strong style={{
                    fontSize: 'var(--text-lg)', color: 'var(--text)',
                    fontVariantNumeric: 'tabular-nums', lineHeight: 1,
                  }}>
                    {n.toLocaleString('en-IN')}
                  </strong>
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-3)' }}>alumni</span>
                </div>
                {/* Where the number comes from. A PC who holds 343 alumni
                    directly and none by cohort is in a different position
                    from one who holds them all through a year rule. */}
                {(directPerPc[p.id] || 0) > 0 && (cohortPerPc[p.id] || 0) > 0 ? (
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-3)', marginTop: 2 }}>
                    {directPerPc[p.id]} direct · {Math.round(cohortPerPc[p.id])} by cohort
                  </div>
                ) : (directPerPc[p.id] || 0) > 0 ? (
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-3)', marginTop: 2 }}>
                    assigned directly
                  </div>
                ) : null}
                <div
                  role="presentation"
                  style={{ marginTop: 6, height: 3, borderRadius: 2, background: 'var(--surface2)', overflow: 'hidden' }}
                >
                  <div style={{
                    width: `${Math.round((n / maxLoad) * 100)}%`, height: '100%',
                    background: n === 0 ? 'var(--border-strong)' : 'var(--accent)',
                  }} />
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {/* Cohort → PC */}
      <section style={{ padding: '14px 24px' }}>
        <h3 style={{
          margin: '0 0 4px', fontSize: 10.5, fontWeight: 'var(--weight-bold)',
          letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--text-3)',
        }}>
          Cohorts
        </h3>
        <p style={{ margin: '0 0 12px', fontSize: 'var(--text-sm)', color: 'var(--text-3)', maxWidth: 560, lineHeight: 'var(--leading-normal)' }}>
          Click a PC to give them a cohort. Membership follows the passing year, so
          alumni you add later join the right cohort — and whoever owns it — on their own.
          A direct assignment on one alum always overrides their cohort.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {cohorts.map((c) => {
            const owners = assignments[c.id] || []
            const n = sizes[c.id] || 0
            return (
              <div
                key={c.id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(130px, 170px) 1fr',
                  gap: 12, alignItems: 'start',
                  padding: '10px 12px',
                  border: `1px solid ${owners.length ? 'var(--border)' : 'var(--amber-border)'}`,
                  borderRadius: 'var(--radius)',
                  background: owners.length ? 'var(--surface)' : 'var(--amber-bg)',
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                    <strong style={{ fontSize: 'var(--text-md)', color: 'var(--text)' }}>
                      {c.label}
                    </strong>
                    {c.kind === 'unknown' ? (
                      <span title="Records with no passing year in the source data">
                        <AlertTriangle size={11} aria-hidden="true" style={{ color: 'var(--amber-text)' }} />
                      </span>
                    ) : null}
                  </div>
                  <span style={{
                    fontSize: 'var(--text-xs)', color: 'var(--text-3)',
                    fontVariantNumeric: 'tabular-nums',
                  }}>
                    {n.toLocaleString('en-IN')} alumni
                    {owners.length > 1 ? ` · split ${owners.length} ways` : ''}
                  </span>
                </div>
                {/* A menu, not 29 chips. Rendering every PC on every one of
                    31 rows produced ~900 controls and a wall of names that
                    buried the one fact each row carries: who owns it. */}
                <PcPicker
                  pcs={visiblePcs}
                  selected={owners}
                  onToggle={(pcId) => toggle(c.id, pcId)}
                  myPcId={myPcId}
                />
              </div>
            )
          })}
        </div>
      </section>

      <Toast toast={toast} onUndo={runUndo} onDismiss={dismiss} />
    </div>
  )
}


/**
 * Assign a cohort to one or more PC members.
 *
 * Collapsed it states who owns the cohort; opened it is a searchable list of
 * everyone. This keeps each row one line high, so the 31 cohorts can be
 * scanned down the page instead of scrolled through.
 */
function PcPicker({ pcs, selected, onToggle, myPcId }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const ref = React.useRef(null)

  React.useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const shown = React.useMemo(() => {
    const needle = q.trim().toLowerCase()
    return needle ? pcs.filter((p) => p.name.toLowerCase().includes(needle)) : pcs
  }, [pcs, q])

  const label = selected.length === 0
    ? 'Unassigned'
    : selected.length <= 2
      ? selected.map((id) => pcs.find((p) => p.id === id)?.name.split(' ')[0] || id).join(', ')
      : `${selected.length} PC members`

  return (
    <div ref={ref} style={{ position: 'relative', justifySelf: 'start', minWidth: 210 }}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 7, width: '100%',
          padding: '6px 10px', fontSize: 'var(--text-sm)', fontFamily: 'inherit',
          fontWeight: selected.length ? 'var(--weight-semibold)' : 'var(--weight-medium)',
          border: `1px solid ${selected.length ? 'var(--accent)' : 'var(--border)'}`,
          borderRadius: 'var(--radius)', cursor: 'pointer', textAlign: 'left',
          background: selected.length ? 'var(--accent-bg)' : 'var(--surface)',
          color: selected.length ? 'var(--accent-text)' : 'var(--text-3)',
        }}
      >
        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {label}
        </span>
        <CaretDown size={13} aria-hidden="true" style={{ flexShrink: 0 }} />
      </button>

      {open ? (
        <div style={{
          position: 'absolute', top: 'calc(100% + 4px)', left: 0, zIndex: 60, width: 250,
          background: 'var(--surface)', border: '1px solid var(--border-strong)',
          borderRadius: 'var(--radius)', boxShadow: '0 8px 24px rgba(0,0,0,.14)', overflow: 'hidden',
        }}>
          <div style={{ padding: 6, borderBottom: '1px solid var(--border)' }}>
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Find a PC member…"
              aria-label="Find a PC member"
              style={{
                width: '100%', padding: '6px 8px', fontSize: 'var(--text-sm)',
                fontFamily: 'inherit', border: '1px solid var(--border)', borderRadius: 4,
                background: 'var(--bg)', color: 'var(--text)', outline: 'none',
              }}
            />
          </div>
          <div role="listbox" style={{ maxHeight: 260, overflowY: 'auto' }}>
            {shown.map((p) => {
              const on = selected.includes(p.id)
              return (
                <button
                  key={p.id}
                  type="button"
                  role="option"
                  aria-selected={on}
                  onClick={() => onToggle(p.id)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 8, width: '100%',
                    padding: '7px 10px', border: 'none', cursor: 'pointer', textAlign: 'left',
                    fontSize: 'var(--text-sm)', fontFamily: 'inherit',
                    background: on ? 'var(--accent-bg)' : 'transparent',
                    color: 'var(--text)',
                  }}
                >
                  <span style={{ width: 13, flexShrink: 0, color: 'var(--accent)' }}>
                    {on ? <Check size={13} aria-hidden="true" /> : null}
                  </span>
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {p.name}{p.id === myPcId ? ' (me)' : ''}
                  </span>
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-3)' }}>{p.groupId}</span>
                </button>
              )
            })}
            {shown.length === 0 ? (
              <p style={{ margin: 0, padding: '14px 10px', textAlign: 'center', fontSize: 'var(--text-sm)', color: 'var(--text-3)' }}>
                No match
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
