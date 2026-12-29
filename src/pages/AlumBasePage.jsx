import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Users, Linkedin, Phone, Mail, MessageSquare, PhoneOff, ChevronRight,
  SlidersHorizontal, AlertCircle, RotateCw, Link2, Check,
} from 'lucide-react'
import { PageHeader, Badge, Btn, TabBar, Spinner } from '../components/UI'
import { SearchBox, Combobox, Chip, SkeletonRows, Toast, useToast, Pager } from '../components/AlumUI'
import { useAuth } from '../lib/AuthContext'
import { usePermissions } from '../lib/usePermissions'
import {
  useAlumniDirectory, useAlumCohorts, useAlumPcs, useCohortAssignments, useDebounced,
} from '../lib/useAlumni'
import {
  filterAlumni, sortAlumni, facetCounts, pageList, initialsOf,
  activeFilterCount, EMPTY_FILTERS, SORTS, SORT_LABELS,
  CALL_STATUSES, CALL_STATUS_COLOR, resolveAssignment,
  filtersToParams, paramsToFilters,
} from '../lib/alumni'
import AlumProfilePanel from './alum/AlumProfilePanel'
import AlumAssignmentTab from './alum/AlumAssignmentTab'

const PREFS_KEY = 'alumbase_prefs_v1'

const loadPrefs = () => {
  try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') } catch { return {} }
}
const savePrefs = (p) => {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)) } catch { /* private mode */ }
}

export default function AlumBasePage() {
  const { user } = useAuth()
  const { canDo } = usePermissions()
  const canSeeContacts = canDo('alumContacts')
  const canAssign = canDo('alumAssign')

  const [tab, setTab] = useState('directory')
  const prefs = useRef(loadPrefs()).current

  return (
    <div style={{
      display: 'flex', flexDirection: 'column',
      // flex:1 only fills the screen if EVERY ancestor is a full-height flex
      // column. height:100% is the belt to that braces: if the outlet is ever
      // rendered as a plain block (an older cached bundle, a new wrapper, a
      // different route shell), the page still takes the full height instead
      // of collapsing to content and leaving half the screen blank.
      flex: 1, height: '100%', minHeight: 0, overflow: 'hidden',
    }}>
      <PageHeader
        title="Alum Base"
        subtitle={tab === 'assign' ? 'Assign cohorts to PC members' : 'IIFT alumni directory'}
      />
      <TabBar
        tabs={[
          { key: 'directory', label: 'Directory' },
          canAssign && { key: 'assign', label: 'Assignment' },
        ].filter(Boolean)}
        active={tab}
        onChange={setTab}
      />
      {tab === 'directory'
        ? <Directory user={user} canSeeContacts={canSeeContacts} canAssign={canAssign} prefs={prefs} />
        : <AlumAssignmentTab />}
    </div>
  )
}

function Directory({ user, canSeeContacts, canAssign, prefs }) {
  const { alumni, loading, error, reload } = useAlumniDirectory()
  const { cohorts } = useAlumCohorts()
  const { pcs } = useAlumPcs()
  const { assignments } = useCohortAssignments()
  const { toast, show, dismiss, runUndo } = useToast()

  // The URL is the source of truth for the view, so a filtered search can be
  // copied and shared. Initial state is read from it; changes write back.
  const [searchParams, setSearchParams] = useSearchParams()
  const initial = useRef(paramsToFilters(searchParams.toString())).current

  const [rawQuery, setRawQuery] = useState(initial.filters.query || '')
  const query = useDebounced(rawQuery, 250)
  const [filters, setFilters] = useState(initial.filters)
  const [sort, setSort] = useState(initial.sort || prefs.sort || SORTS.BATCH_DESC)
  const [pageSize, setPageSize] = useState(initial.pageSize || prefs.pageSize || 50)
  const [page, setPage] = useState(initial.page || 1)
  const [copied, setCopied] = useState(false)
  const [openId, setOpenId] = useState(null)
  const [showFilters, setShowFilters] = useState(false)
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 900)

  const listRef = useRef(null)

  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < 900)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => { savePrefs({ ...prefs, sort, pageSize }) }, [sort, pageSize, prefs])

  // Mirror the view into the address bar. replace:true so filtering does not
  // fill the back button with every keystroke.
  useEffect(() => {
    const next = filtersToParams({ ...filters, query }, { sort, page, pageSize })
    if (next !== searchParams.toString()) {
      setSearchParams(next, { replace: true })
    }
  }, [filters, query, sort, page, pageSize, searchParams, setSearchParams])

  const copyLink = useCallback(() => {
    navigator.clipboard?.writeText(window.location.href).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    }).catch(() => {})
  }, [])

  // Who owns each alum: manual override beats the cohort rule.
  const ownerOf = useCallback(
    (a) => resolveAssignment(a, {
      manualPcIds: a.manualPcIds,
      cohorts,
      cohortAssignments: assignments,
    }).pcIds,
    [cohorts, assignments],
  )

  const effectiveFilters = useMemo(() => ({ ...filters, query }), [filters, query])

  // Filter -> sort -> page, over the WHOLE set, so counts are always the true
  // total. Each stage is memoised separately: typing re-runs the filter (~1 ms)
  // without re-deriving facets, and paging re-runs neither.
  const filtered = useMemo(
    () => filterAlumni(alumni, effectiveFilters, { pcOwner: ownerOf }),
    [alumni, effectiveFilters, ownerOf],
  )
  const sorted = useMemo(() => sortAlumni(filtered, sort), [filtered, sort])

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize))
  useEffect(() => { setPage(1) }, [effectiveFilters, sort])
  useEffect(() => { if (page > totalPages) setPage(totalPages) }, [page, totalPages])

  const rows = useMemo(
    () => sorted.slice((page - 1) * pageSize, page * pageSize),
    [sorted, page, pageSize],
  )

  // Facets are derived from the full directory, not the filtered set, so a
  // dropdown never hides the option that would widen your search.
  const domains = useMemo(() => facetCounts(alumni, 'domain'), [alumni])
  const companies = useMemo(() => facetCounts(alumni, 'company'), [alumni])
  const programs = useMemo(() => facetCounts(alumni, 'program'), [alumni])
  const campuses = useMemo(() => facetCounts(alumni, 'campus'), [alumni])

  const stats = useMemo(() => {
    let linkedin = 0, contactable = 0, assigned = 0, dnc = 0, comments = 0
    for (const a of alumni) {
      if (a.linkedin) linkedin++
      if (a.hasPhone || a.hasEmail) contactable++
      if (ownerOf(a).length) assigned++
      if (a.doNotContact) dnc++
      if (a.commentCount > 0) comments++
    }
    return { total: alumni.length, linkedin, contactable, assigned, dnc, comments }
  }, [alumni, ownerOf])

  const set = useCallback((patch) => setFilters((f) => {
    const next = { ...f, ...patch }
    // The do-not-contact pair are opposites: turning one on clears the other.
    if (patch.onlyDnc) next.hideDnc = false
    if (patch.hideDnc) next.onlyDnc = false
    return next
  }), [])

  const clearAll = useCallback(() => { setFilters({ ...EMPTY_FILTERS }); setRawQuery('') }, [])
  const nFilters = activeFilterCount(filters)
  const searching = rawQuery !== query

  const goPage = useCallback((p) => {
    setPage(Math.max(1, Math.min(totalPages, p)))
    listRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }, [totalPages])

  const pcById = useMemo(() => Object.fromEntries(pcs.map((p) => [p.id, p])), [pcs])
  const myPcId = useMemo(() => {
    const email = (user?.email || '').toLowerCase()
    return pcs.find((p) => String(p.email || '').toLowerCase() === email)?.id || null
  }, [pcs, user])

  // The directory is still arriving. This used to early-return a skeleton in
  // place of the WHOLE page, so the stats, search box, sort and filters all
  // vanished and then appeared — the same flaw as Outreach's bare spinner. The
  // shell now renders immediately and only the row list waits.
  const firstLoad = loading && alumni.length === 0

  if (error) {
    return (
      <div style={{
        flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center',
        justifyContent: 'center', gap: 14, padding: 40, textAlign: 'center',
      }}>
        <AlertCircle size={26} style={{ color: 'var(--red-text)' }} aria-hidden="true" />
        <div style={{ fontSize: 'var(--text-lg)', fontWeight: 'var(--weight-semibold)' }}>
          Could not load the directory
        </div>
        <p style={{ fontSize: 'var(--text-md)', color: 'var(--text-2)', maxWidth: 420 }}>{error}</p>
        <Btn onClick={reload}><RotateCw size={13} /> Try again</Btn>
      </div>
    )
  }

  return (
    <div style={{
      display: 'flex', flexDirection: 'column',
      flex: 1, minHeight: 0, height: '100%', overflow: 'hidden',
    }}>
      {/* Stats: click to filter, click again to clear. */}
      <div style={{
        display: 'flex', gap: 8, flexWrap: 'wrap', padding: '10px 24px',
        borderBottom: '1px solid var(--border)', background: 'var(--surface2)',
      }}>
        <StatChip loading={firstLoad} label="Total alumni" value={stats.total} active={nFilters === 0 && !query}
          onClick={clearAll} />
        <StatChip loading={firstLoad} label="With LinkedIn" value={stats.linkedin} active={filters.hasLinkedin}
          onClick={() => set({ hasLinkedin: !filters.hasLinkedin })} icon={Linkedin} />
        {canSeeContacts ? (
          <StatChip loading={firstLoad} label="Phone or email" value={stats.contactable} active={filters.hasPhone || filters.hasEmail}
            onClick={() => {
              const on = filters.hasPhone || filters.hasEmail
              set({ hasPhone: !on, hasEmail: false })
            }} icon={Phone} />
        ) : null}
        <StatChip loading={firstLoad} label="Assigned" value={stats.assigned} active={filters.pcId === '__any'}
          onClick={() => set({ pcId: filters.pcId === '__any' ? '' : '__any' })} icon={Users} />
        <StatChip loading={firstLoad} label="Do not contact" value={stats.dnc} active={filters.onlyDnc}
          onClick={() => set({ onlyDnc: !filters.onlyDnc })} icon={PhoneOff} tone="red" />
        <StatChip loading={firstLoad} label="Commented" value={stats.comments} active={filters.hasComments}
          onClick={() => set({ hasComments: !filters.hasComments })} icon={MessageSquare} />
      </div>

      {/* Search + sort + filter toggle */}
      <div style={{
        display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center',
        padding: '10px 24px', borderBottom: '1px solid var(--border)',
      }}>
        <SearchBox
          value={rawQuery}
          onChange={setRawQuery}
          placeholder="Search name, company, role, location…  ( / to focus )"
          resultCount={firstLoad ? null : sorted.length}
          busy={searching}
        />
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          aria-label="Sort by"
          style={{
            width: 'auto', padding: '7px 9px', fontSize: 'var(--text-md)', fontFamily: 'inherit',
            border: '1px solid var(--border)', borderRadius: 'var(--radius)',
            background: 'var(--surface)', color: 'var(--text)', cursor: 'pointer',
          }}
        >
          {Object.entries(SORT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <Btn
          size="sm"
          variant={showFilters || nFilters ? 'primary' : 'ghost'}
          onClick={() => setShowFilters((s) => !s)}
          aria-expanded={showFilters}
        >
          <SlidersHorizontal size={13} /> Filters{nFilters ? ` · ${nFilters}` : ''}
        </Btn>
        {nFilters || query ? (
          <Btn size="sm" variant="ghost" onClick={clearAll}>Clear all</Btn>
        ) : null}
        <Btn
          size="sm"
          variant="ghost"
          onClick={copyLink}
          title="Copy a link to this exact search and set of filters"
        >
          {copied ? <><Check size={13} /> Copied</> : <><Link2 size={13} /> Copy link</>}
        </Btn>
      </div>

      {showFilters ? (
        <div style={{
          display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center',
          padding: '10px 24px', borderBottom: '1px solid var(--border)',
          background: 'var(--surface2)',
        }}>
          <Combobox label="Domain" placeholder="Any domain" value={filters.domain}
            options={domains} onChange={(v) => set({ domain: v })} />
          <Combobox label="Company" placeholder="Any company" value={filters.company}
            options={companies} onChange={(v) => set({ company: v })} width={210} />
          <Combobox label="Programme" placeholder="Any programme" value={filters.program}
            options={programs} onChange={(v) => set({ program: v })} />
          <Combobox label="Campus" placeholder="Any campus" value={filters.campus}
            options={campuses} onChange={(v) => set({ campus: v })} width={150} />
          <Combobox label="Cohort" placeholder="Any cohort" value={filters.cohortId}
            options={cohorts.map((c) => ({ value: c.id, label: c.label }))}
            onChange={(v) => {
              const c = cohorts.find((x) => x.id === v)
              set({
                cohortId: v,
                batchFrom: c && c.from != null ? c.from : '',
                batchTo: c && c.to != null ? c.to : '',
              })
            }}
            formatCount={false} width={150} />
          <Combobox label="PC member" placeholder="Any PC" value={filters.pcId}
            options={[
              { value: '__any', count: stats.assigned },
              { value: '__none', count: stats.total - stats.assigned },
              ...(myPcId ? [{ value: myPcId }] : []),
              ...pcs.map((p) => ({ value: p.id })),
            ].map((o) => ({
              ...o,
              value: o.value,
            }))}
            onChange={(v) => set({ pcId: v })}
            formatCount={false} width={180} />
          <select
            value={filters.callStatus}
            onChange={(e) => set({ callStatus: e.target.value })}
            aria-label="Call status"
            style={{
              width: 'auto', padding: '7px 9px', fontSize: 'var(--text-md)', fontFamily: 'inherit',
              border: '1px solid var(--border)', borderRadius: 'var(--radius)',
              background: 'var(--surface)', color: 'var(--text)', cursor: 'pointer',
            }}
          >
            <option value="">Any call status</option>
            <option value="__any">Has call info</option>
            <option value="__none">No call info</option>
            {CALL_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>

          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <label htmlFor="bf" style={{ fontSize: 'var(--text-sm)', color: 'var(--text-3)' }}>Batch</label>
            <input id="bf" value={filters.batchFrom} placeholder="from" inputMode="numeric"
              onChange={(e) => set({ batchFrom: e.target.value.replace(/\D/g, '').slice(0, 4) })}
              style={yearInput} />
            <span style={{ color: 'var(--text-3)' }}>–</span>
            <input value={filters.batchTo} placeholder="to" inputMode="numeric"
              aria-label="Batch to"
              onChange={(e) => set({ batchTo: e.target.value.replace(/\D/g, '').slice(0, 4) })}
              style={yearInput} />
          </span>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {canSeeContacts ? <Chip active={filters.hasPhone} onClick={() => set({ hasPhone: !filters.hasPhone })}>Has phone</Chip> : null}
            {canSeeContacts ? <Chip active={filters.hasEmail} onClick={() => set({ hasEmail: !filters.hasEmail })}>Has email</Chip> : null}
            <Chip active={filters.hasLinkedin} onClick={() => set({ hasLinkedin: !filters.hasLinkedin })}>Has LinkedIn</Chip>
            <Chip active={filters.hasComments} onClick={() => set({ hasComments: !filters.hasComments })}>Has notes</Chip>
            <Chip active={filters.hideOld} onClick={() => set({ hideOld: !filters.hideOld })} title="Hide records with no batch year or older than 25 years">Hide old data</Chip>
            <Chip active={filters.hideDnc} onClick={() => set({ hideDnc: !filters.hideDnc })}>Hide do-not-contact</Chip>
            <Chip active={filters.onlyDnc} onClick={() => set({ onlyDnc: !filters.onlyDnc })}>Only do-not-contact</Chip>
          </div>
        </div>
      ) : null}

      {/* Result line */}
      {/* NOT a live region. The count here changes on every keystroke, and a
          role="status" wrapper would make a screen reader announce "1,204 of
          22,427", "87 of 22,427"... on each one — the ticking-counter problem.
          SearchBox already reports the result count politely and debounced.
          Only the one-off loading message below is announced. */}
      <div
        style={{
          display: 'flex', alignItems: 'center', gap: 8,
          padding: '7px 24px', borderBottom: '1px solid var(--border)',
          fontSize: 'var(--text-sm)', color: 'var(--text-2)',
        }}
      >
        {firstLoad ? (
          <span role="status">Loading the alumni directory…</span>
        ) : (
          <>
            <strong style={{ color: 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>
              {sorted.length.toLocaleString('en-IN')}
            </strong>
            <span>of {stats.total.toLocaleString('en-IN')} alumni</span>
            {searching ? <span style={{ color: 'var(--text-3)' }}>· searching…</span> : null}
          </>
        )}
      </div>

      {/* List */}
      <div ref={listRef} style={{ flex: 1, overflow: 'auto', minHeight: 0, overscrollBehavior: 'contain' }}>
        {firstLoad ? (
          <SkeletonRows rows={14} cols={5} />
        ) : sorted.length === 0 ? (
          <EmptyState query={query} nFilters={nFilters} onClear={clearAll} />
        ) : (
          <AlumTable
            rows={rows}
            narrow={narrow}
            canSeeContacts={canSeeContacts}
            pcById={pcById}
            ownerOf={ownerOf}
            myPcId={myPcId}
            onOpen={setOpenId}
          />
        )}
        {sorted.length > 0 && page >= totalPages ? (
          <p style={{
            margin: 0, padding: '18px 24px', textAlign: 'center',
            fontSize: 'var(--text-sm)', color: 'var(--text-3)',
          }}>
            End of results · {sorted.length.toLocaleString('en-IN')} alumni
          </p>
        ) : null}
      </div>

      {sorted.length > 0 ? (
        <Pager
          page={page}
          totalPages={totalPages}
          totalRows={sorted.length}
          pageSize={pageSize}
          pageList={pageList(page, totalPages)}
          onPage={goPage}
          onPageSize={(n) => {
            setPageSize(n)
            setPage(1)
            // Without this, switching 50 -> 200 leaves the reader scrolled
            // deep inside a page that no longer has those rows.
            listRef.current?.scrollTo({ top: 0, behavior: 'auto' })
          }}
          narrow={narrow}
        />
      ) : null}

      {openId ? (
        <AlumProfilePanel
          alumniId={openId}
          alum={alumni.find((a) => a.id === openId) || null}
          onClose={() => setOpenId(null)}
          canSeeContacts={canSeeContacts}
          pcById={pcById}
          ownerOf={ownerOf}
          cohorts={cohorts}
          pcs={pcs}
          onToast={show}
        />
      ) : null}

      <Toast toast={toast} onUndo={runUndo} onDismiss={dismiss} />
    </div>
  )
}

const yearInput = {
  width: 58, padding: '6px 7px', fontSize: 'var(--text-sm)', fontFamily: 'inherit',
  border: '1px solid var(--border)', borderRadius: 'var(--radius)',
  background: 'var(--surface)', color: 'var(--text)', outline: 'none',
  fontVariantNumeric: 'tabular-nums',
}

function StatChip({ label, value, active, onClick, icon: Icon, tone, loading }) {
  // While the directory is loading these counts are all 0, which is a number,
  // not a blank — rendering it would state "0 alumni" as fact and offer a
  // filter that matches nothing. Show a dash and disable the control instead.
  return (
    <button
      type="button"
      onClick={loading ? undefined : onClick}
      disabled={loading}
      aria-pressed={!!active}
      style={{
        display: 'inline-flex', alignItems: 'baseline', gap: 7,
        padding: '7px 11px', fontFamily: 'inherit',
        cursor: loading ? 'default' : 'pointer',
        border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
        borderRadius: 'var(--radius)',
        background: active ? 'var(--accent-bg)' : 'var(--surface)',
        transition: 'background .12s, border-color .12s',
      }}
    >
      {Icon ? (
        <Icon size={12} aria-hidden="true"
          style={{ color: tone === 'red' ? 'var(--red-text)' : active ? 'var(--accent-text)' : 'var(--text-3)', alignSelf: 'center' }} />
      ) : null}
      <span style={{
        fontSize: 'var(--text-lg)', fontWeight: 'var(--weight-bold)',
        color: active ? 'var(--accent-text)' : 'var(--text)',
        fontVariantNumeric: 'tabular-nums', lineHeight: 1,
      }}>
        {loading ? '—' : value.toLocaleString('en-IN')}
      </span>
      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-3)', whiteSpace: 'nowrap' }}>
        {label}
      </span>
    </button>
  )
}

function EmptyState({ query, nFilters, onClear }) {
  return (
    <div style={{
      display: 'flex', flexDirection: 'column', alignItems: 'center',
      justifyContent: 'center', gap: 12, padding: '64px 40px', textAlign: 'center',
    }}>
      <Users size={26} style={{ color: 'var(--text-3)' }} aria-hidden="true" />
      <div style={{ fontSize: 'var(--text-lg)', fontWeight: 'var(--weight-semibold)' }}>
        No alumni match {query ? <>“{query}”</> : 'these filters'}
      </div>
      <p style={{ fontSize: 'var(--text-md)', color: 'var(--text-2)', maxWidth: 360, lineHeight: 'var(--leading-normal)' }}>
        {nFilters > 0
          ? `${nFilters} filter${nFilters === 1 ? '' : 's'} are narrowing the list. Try removing one.`
          : 'Try a shorter search, or part of a name.'}
      </p>
      <Btn onClick={onClear}>Clear all filters</Btn>
    </div>
  )
}

/**
 * The row list. A plain table, because one page is at most 200 rows — paging
 * keeps the DOM small, so virtualisation would add machinery for no gain while
 * breaking Cmd+F and the browser's own scroll restoration.
 */
function AlumTable({ rows, narrow, canSeeContacts, pcById, ownerOf, myPcId, onOpen }) {
  const onKeyDown = (e, id) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(id) }
    else if (e.key === 'ArrowDown' || e.key === 'j') {
      e.preventDefault(); e.currentTarget.nextElementSibling?.focus()
    } else if (e.key === 'ArrowUp' || e.key === 'k') {
      e.preventDefault(); e.currentTarget.previousElementSibling?.focus()
    }
  }

  return (
    <div role="list">
      {rows.map((a) => {
        const owners = ownerOf(a)
        return (
          <div
            key={a.id}
            role="listitem"
            tabIndex={0}
            onClick={() => onOpen(a.id)}
            onKeyDown={(e) => onKeyDown(e, a.id)}
            style={{
              display: 'grid',
              gridTemplateColumns: narrow
                ? '1fr auto'
                // Fixed proportions, not minmax(): minmax lets each column size to
                // its own content, so company and location drift row to row and
                // the eye loses the column. A scanned list must align.
                : '2.2fr 2fr 1.3fr 64px 190px 20px',
              alignItems: 'center', gap: 14,
              padding: '10px 24px', cursor: 'pointer',
              borderBottom: '1px solid var(--border)',
              background: a.doNotContact ? 'var(--red-bg)' : 'transparent',
              outlineOffset: -2,
            }}
            onMouseEnter={(e) => { if (!a.doNotContact) e.currentTarget.style.background = 'var(--surface2)' }}
            onMouseLeave={(e) => { if (!a.doNotContact) e.currentTarget.style.background = 'transparent' }}
          >
            {/* Alum */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <span aria-hidden="true" style={{
                flexShrink: 0, width: 28, height: 28, borderRadius: 999,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                background: 'var(--accent-bg)', color: 'var(--accent-text)',
                fontSize: 10.5, fontWeight: 'var(--weight-bold)', letterSpacing: '.02em',
              }}>
                {initialsOf(a.name)}
              </span>
              <span style={{ minWidth: 0 }}>
                <span style={{
                  display: 'block', fontSize: 'var(--text-md)', fontWeight: 'var(--weight-semibold)',
                  color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }} title={a.name}>
                  {a.name}
                  {a.doNotContact ? <Badge color="red">Do not contact</Badge> : null}
                </span>
                <span style={{ display: 'block', fontSize: 'var(--text-xs)', color: 'var(--text-3)', whiteSpace: 'nowrap' }}>
                  {[a.batch || '—', a.program, a.campus].filter(Boolean).join(' · ')}
                </span>
                {/* On a phone the company column is gone, but it is what makes a
                    row identifiable — so it moves here rather than disappearing. */}
                {narrow && (a.company || a.location) ? (
                  <span style={{
                    display: 'block', fontSize: 'var(--text-xs)', color: 'var(--text-2)',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>
                    {[a.company, a.location].filter(Boolean).join(' · ')}
                  </span>
                ) : null}
              </span>
            </div>

            {!narrow ? (
              <>
                {/* Company and role */}
                <div style={{ minWidth: 0 }}>
                  <span style={{
                    display: 'block', fontSize: 'var(--text-md)', color: 'var(--text)',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }} title={a.company || ''}>
                    {a.company || <span style={{ color: 'var(--text-3)' }}>—</span>}
                  </span>
                  <span style={{
                    display: 'block', fontSize: 'var(--text-xs)', color: 'var(--text-3)',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }} title={a.role || ''}>
                    {a.role || ''}
                  </span>
                </div>

                {/* Location */}
                <span style={{
                  fontSize: 'var(--text-sm)', color: 'var(--text-2)',
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }} title={a.location || ''}>
                  {a.location || <span style={{ color: 'var(--text-3)' }}>—</span>}
                </span>

                {/* Contact presence — icons only, never the values. Reading one
                    number is normal; rendering 10,000 into the DOM is an export. */}
                <span style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                  <PresenceIcon on={!!a.linkedin} Icon={Linkedin} label="LinkedIn" />
                  {canSeeContacts ? <PresenceIcon on={!!a.hasPhone} Icon={Phone} label="Phone" /> : null}
                  {canSeeContacts ? <PresenceIcon on={!!a.hasEmail} Icon={Mail} label="Email" /> : null}
                </span>

                {/* PC + status */}
                <span style={{ display: 'flex', gap: 5, alignItems: 'center', justifyContent: 'flex-end' }}>
                  {a.callStatus ? <Badge color={CALL_STATUS_COLOR[a.callStatus] || 'gray'}>{a.callStatus}</Badge> : null}
                  {a.commentCount > 0 ? (
                    <Badge color="blue">{a.commentCount}</Badge>
                  ) : null}
                  {owners.length ? (
                    <Badge color={owners.includes(myPcId) ? 'green' : 'gray'}>
                      {owners.length === 1
                        ? (pcById[owners[0]]?.name || owners[0]).split(' ')[0]
                        : `${owners.length} PCs`}
                    </Badge>
                  ) : null}
                </span>

                <ChevronRight size={14} aria-hidden="true" style={{ color: 'var(--text-3)' }} />
              </>
            ) : (
              <span style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                {a.callStatus ? <Badge color={CALL_STATUS_COLOR[a.callStatus] || 'gray'}>{a.callStatus}</Badge> : null}
                <ChevronRight size={14} aria-hidden="true" style={{ color: 'var(--text-3)' }} />
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
}

function PresenceIcon({ on, Icon, label }) {
  return (
    <span title={on ? `Has ${label.toLowerCase()}` : `No ${label.toLowerCase()}`}>
      <Icon
        size={13}
        aria-hidden="true"
        style={{ color: on ? 'var(--accent)' : 'var(--border-strong)' }}
      />
      <span className="sr-only">{on ? `Has ${label}` : `No ${label}`}</span>
    </span>
  )
}
