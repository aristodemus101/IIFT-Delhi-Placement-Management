import React, { useMemo, useState, useRef, useEffect, useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../lib/AuthContext'
import { usePermissions } from '../lib/usePermissions'
import { useStudentsContext } from '../lib/StudentsContext'
import { freshnessLabel } from '../lib/firestoreCache'
import { useIntel, filterIntelRecords, aggregateByCompany } from '../lib/useIntel'
import { pageList } from '../lib/alumni'
import { Pager } from '../components/AlumUI'
import { softDeleteIntel } from '../lib/intel'
import { lookupCompany } from '../lib/companyMatch'
import { useCompanyLinks } from '../lib/useCompanyLinks'
import { useCompanyOwners, ownerFor } from '../lib/useCompanyOwner'
import { PageHeader, Btn, Badge, Spinner, Input, Select, SkeletonRows, LoadingStatus } from '../components/UI'
import {
  Upload, Plus, List, LayoutGrid, Columns, Search,
  AlertTriangle, CheckCircle, TrendingUp, Building2, ChevronDown, X, RotateCw, Users, Star,
  SlidersHorizontal,
} from 'lucide-react'
import IntelTable, { groupByCompany, sectorColor } from './intel/IntelTable'
import CompanyLogo from './intel/CompanyLogo'
import CompanyDrawer from './intel/CompanyDrawer'
import IntelEditModal from './intel/IntelEditModal'
import UploadModal from './intel/UploadModal'

const VIEW = { TABLE: 'table', CARDS: 'cards', BENCHMARK: 'benchmark' }
const INTEL_PAGE_SIZES = [25, 50, 100, 200]

function pageItems(items, page, pageSize) {
  return items.slice((page - 1) * pageSize, page * pageSize)
}

// The shared Spinner carries 48px of padding for full-page use, so it cannot
// sit inside a 30px control. Same animation at button scale.
//
// The keyframes ride along: `spin` is declared only inside Spinner's own
// <style>, which is not mounted when this renders, so without this the
// element would sit still.
function InlineSpinner() {
  return (
    <>
      <span
        aria-hidden="true"
        style={{
          width: 12, height: 12, borderRadius: '50%', display: 'inline-block',
          border: '2px solid var(--border)', borderTopColor: 'var(--accent)',
          animation: 'spin 0.65s linear infinite', flexShrink: 0,
        }}
      />
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </>
  )
}

/**
 * The six narrowing filters, so they can live in the bar on desktop and in the
 * collapsible panel on a phone WITHOUT being rendered twice. Page-private, like
 * SectorMultiSelect and CardsView below — it is one page's layout concern, not
 * a design-system component, and two call sites is not yet a pattern.
 *
 * `phone` only changes widths: in the panel each control fills its grid cell,
 * so Select's own `width: 100%` default is finally the right answer and the
 * `width: auto` override is dropped. No behaviour differs between the two.
 */
export function IntelFilterControls({
  phone,
  college, setCollege, colleges,
  year, setYear, years,
  cycle, setCycle, cycles,
  sectors, sectors_selected, toggleSector, clearSectors,
  program, setProgram, programs,
  ownerParam, setOwnerFilter, ownerPeople,
  linksOn, knownOnly, spocOnly, linkLoading, setLinksMode,
}) {
  // In the grid the cell sets the width; in the bar the content does.
  const w = phone ? undefined : { width: 'auto' }
  const span = phone ? { gridColumn: '1 / -1' } : undefined
  return (
    <>
      <Select value={college} onChange={e => setCollege(e.target.value)} style={w}>
        <option value="">All colleges</option>
        {colleges.map(c => <option key={c} value={c}>{c}</option>)}
      </Select>

      <Select value={year} onChange={e => setYear(e.target.value)} style={w}>
        <option value="">All years</option>
        {years.map(y => <option key={y} value={y}>{y}</option>)}
      </Select>

      <Select value={cycle} onChange={e => setCycle(e.target.value)} style={w}>
        <option value="">All cycles</option>
        {cycles.map(c => <option key={c} value={c}>{c}</option>)}
      </Select>

      <div style={span}>
        <SectorMultiSelect
          options={sectors}
          selected={sectors_selected}
          onToggle={toggleSector}
          onClear={clearSectors}
        />
      </div>

      <Select value={program} onChange={e => setProgram(e.target.value)} style={w}>
        <option value="">All programs</option>
        {programs.map(p => <option key={p} value={p}>{p}</option>)}
      </Select>

      {/* ── Show who we know ──────────────────────────────────────────────
          Three states on one control, because they are one decision:
          off → annotate → only-known. Off is the default and costs nothing.
          The title says plainly what switching it on downloads. */}
      {/* Who owns it. A select, not pills: the committee is ~20 people and
          pills would eat the filter bar. Always available — owner records
          are one small doc per assigned company, so unlike "Show who we
          know" this needs no 31k-document load. */}
      <Select
        value={ownerParam}
        onChange={e => setOwnerFilter(e.target.value)}
        aria-label="Filter by who owns the company"
        style={phone ? undefined : { width: 'auto', flexShrink: 0 }}
      >
        <option value="">All owners</option>
        <option value="me">Assigned to me</option>
        <option value="none">Unassigned</option>
        {ownerPeople.length ? <option disabled>──────</option> : null}
        {ownerPeople.map(p => (
          <option key={p.uid} value={p.uid}>{p.label}{p.count ? ` (${p.count})` : ''}</option>
        ))}
      </Select>

      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0, flexWrap: 'wrap', ...(span || {}) }}>
        <button
          type="button"
          onClick={() => setLinksMode(linksOn ? '' : '1')}
          aria-pressed={linksOn}
          title={linksOn
            ? 'Hide contact and alumni counts'
            : 'Loads the alumni and outreach contact directories (~31,000 records) to show how many we have at each company'}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 5,
            height: 30, padding: '0 10px', fontSize: 13,
            border: `1px solid ${linksOn ? 'var(--accent)' : 'var(--border)'}`,
            borderRadius: 8,
            background: linksOn ? 'var(--accent-bg)' : 'var(--surface2)',
            color: linksOn ? 'var(--accent-dark)' : 'var(--text)',
            cursor: 'pointer', fontFamily: 'var(--font-sans)', whiteSpace: 'nowrap',
          }}
        >
          {linkLoading && linksOn ? <InlineSpinner /> : <Users size={13} />}
          Show who we know
        </button>
        {/* This toggle fetches the outreach contacts and the full alumni
            directory — ~31,000 documents — so it can take seconds on a cold
            load. The spinner in the button alone did not say that anything
            large was underway. */}
        {linksOn && linkLoading && (
          <LoadingStatus style={{ marginBottom: 0, fontSize: 12 }}>
            Matching against contacts and alumni…
          </LoadingStatus>
        )}
        {/* Only offered once the counts exist — narrowing by data that has
            not loaded would silently show an empty page. */}
        {linksOn && !linkLoading && (
          <button
            type="button"
            onClick={() => setLinksMode(knownOnly ? '1' : 'known')}
            aria-pressed={knownOnly}
            title="Show only companies where we have a contact or an alum"
            style={{
              display: 'inline-flex', alignItems: 'center',
              height: 30, padding: '0 10px', fontSize: 13,
              border: `1px solid ${knownOnly ? 'var(--accent)' : 'var(--border)'}`,
              borderRadius: 8,
              background: knownOnly ? 'var(--accent-bg)' : 'var(--surface2)',
              color: knownOnly ? 'var(--accent-dark)' : 'var(--text-2)',
              cursor: 'pointer', fontFamily: 'var(--font-sans)', whiteSpace: 'nowrap',
            }}
          >
            We know someone here
          </button>
        )}
        {linksOn && !linkLoading && (
          <button
            type="button"
            onClick={() => setLinksMode(spocOnly ? '1' : 'spoc')}
            aria-pressed={spocOnly}
            title="Show only companies with a primary SPOC marked on the Outreach page"
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 5,
              height: 30, padding: '0 10px', fontSize: 13,
              border: `1px solid ${spocOnly ? 'var(--amber)' : 'var(--border)'}`,
              borderRadius: 8,
              background: spocOnly ? 'var(--amber-bg)' : 'var(--surface2)',
              color: spocOnly ? 'var(--amber-text)' : 'var(--text-2)',
              cursor: 'pointer', fontFamily: 'var(--font-sans)', whiteSpace: 'nowrap',
            }}
          >
            <Star size={12} aria-hidden="true" fill={spocOnly ? 'currentColor' : 'none'} />
            Has a primary SPOC
          </button>
        )}
      </div>
    </>
  )
}

function SectorMultiSelect({ options, selected, onToggle, onClear }) {
  const [open, setOpen] = useState(false)
  const ref = useRef()

  useEffect(() => {
    if (!open) return
    const handler = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  const label = selected.length === 0
    ? 'All sectors'
    : selected.length === 1
      ? selected[0]
      : `${selected.length} sectors`

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button
        onClick={() => setOpen(v => !v)}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 5,
          height: 30, padding: '0 10px', fontSize: 13,
          border: `1px solid ${selected.length > 0 ? 'var(--accent)' : 'var(--border)'}`,
          borderRadius: 8, background: selected.length > 0 ? 'var(--accent-bg)' : 'var(--surface2)',
          color: selected.length > 0 ? 'var(--accent-dark)' : 'var(--text)',
          cursor: 'pointer', fontFamily: 'var(--font-sans)', whiteSpace: 'nowrap',
        }}
      >
        {label}
        {selected.length > 0
          ? <X size={11} onClick={e => { e.stopPropagation(); onClear() }} style={{ cursor: 'pointer', opacity: 0.7 }} />
          : <ChevronDown size={11} style={{ opacity: 0.5 }} />
        }
      </button>

      {open && (
        <div style={{
          position: 'absolute', top: '100%', left: 0, marginTop: 4, zIndex: 200,
          background: 'var(--surface)', border: '1px solid var(--border)',
          borderRadius: 10, boxShadow: 'var(--shadow)', minWidth: 200, maxHeight: 300,
          overflowY: 'auto', padding: 4,
        }}>
          {options.map(opt => {
            const checked = selected.includes(opt)
            return (
              <button
                key={opt}
                onClick={() => onToggle(opt)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  width: '100%', padding: '7px 10px', fontSize: 13,
                  border: 'none', background: checked ? 'var(--accent-bg)' : 'transparent',
                  color: checked ? 'var(--accent-dark)' : 'var(--text)',
                  borderRadius: 7, cursor: 'pointer', textAlign: 'left',
                  fontFamily: 'var(--font-sans)',
                }}
                onMouseEnter={e => { if (!checked) e.currentTarget.style.background = 'var(--surface2)' }}
                onMouseLeave={e => { if (!checked) e.currentTarget.style.background = 'transparent' }}
              >
                <span style={{
                  width: 14, height: 14, borderRadius: 3, flexShrink: 0,
                  border: `1.5px solid ${checked ? 'var(--accent)' : 'var(--border)'}`,
                  background: checked ? 'var(--accent)' : 'transparent',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  {checked && <svg width="9" height="7" viewBox="0 0 9 7" fill="none"><path d="M1 3.5L3.5 6L8 1" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
                </span>
                {opt}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

// Param names in the URL
const P = { search: 'q', college: 'college', year: 'year', cycle: 'cycle', sector: 'sector', program: 'program', iift: 'iift', view: 'view', links: 'links', owner: 'owner' }

export default function IntelPage() {
  const { user, role } = useAuth()
  const { canDo } = usePermissions()
  const canWrite  = canDo('writeIntel')
  const canUpload = canDo('uploadIntel')
  const canDelete = canDo('deleteIntel')

  const { students } = useStudentsContext()
  const {
    records, loading, error, colleges, years, sectors, programs, cycles,
    refresh, fetchedAt, stale,
  } = useIntel({ students })

  // ── URL-synced filter state ──────────────────────────────────────────────────
  const [searchParams, setSearchParams] = useSearchParams()

  const college    = searchParams.get(P.college) || ''
  const year       = searchParams.get(P.year)    || ''
  const cycle      = searchParams.get(P.cycle)   || ''
  // sector is multi-select: stored as comma-separated in URL, parsed to array
  const sectorRaw  = searchParams.get(P.sector)  || ''
  const sectors_selected = sectorRaw ? sectorRaw.split(',').filter(Boolean) : []
  const program    = searchParams.get(P.program) || ''
  const iiftFilter = searchParams.get(P.iift)    || ''
  const viewMode   = searchParams.get(P.view)    || VIEW.TABLE
  // "Show who we know" — OFF unless the URL says otherwise. This gates a
  // ~31,000-document load (3.4k contacts + 22k alumni), so the default must
  // stay off: a TPO who merely opens Intel pays nothing for it.
  const showLinks  = searchParams.get(P.links) === '1'
  // Narrows to companies where we have at least one contact or alum. Only
  // meaningful once the index is loaded, so it implies showLinks.
  const knownOnly  = searchParams.get(P.links) === 'known'
  // Narrows further: companies where a primary SPOC has been marked on the
  // Outreach page. That is the strongest signal on this page — not just
  // "someone is in the directory" but "this is the person we deal with".
  const spocOnly   = searchParams.get(P.links) === 'spoc'
  const linksOn    = showLinks || knownOnly || spocOnly

  // Ownership is a SEPARATE axis from the links filter, not a fourth value of
  // it: "companies I own where we also know someone" is a question worth
  // asking, and folding it into `links` would make the two mutually
  // exclusive. '' = all, 'me' = mine, 'none' = unassigned, or a uid.
  const ownerParam = searchParams.get(P.owner) || ''
  const { owners } = useCompanyOwners()
  const setOwnerFilter = v => setParam(P.owner, v)

  // The owner list comes from who ACTUALLY owns companies, not from the whole
  // committee roster: a dropdown of twenty names where fifteen own nothing is
  // mostly dead options. Counts come free from the same pass.
  const ownerPeople = useMemo(() => {
    const byUid = new Map()
    owners.forEach(o => {
      if (!o.ownerUid) return
      const cur = byUid.get(o.ownerUid) || {
        uid: o.ownerUid,
        label: String(o.ownerEmail || o.ownerUid).split('@')[0],
        count: 0,
      }
      cur.count += 1
      byUid.set(o.ownerUid, cur)
    })
    return [...byUid.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
  }, [owners])

  // How many companies the current filter is hiding, for the summary line.
  const ownedCount = useMemo(
    () => [...owners.values()].filter(o => o.ownerUid).length,
    [owners],
  )

  // Search input: local state (instant visual feedback) + URL (debounced, shareable)
  const [search, setSearch] = useState(searchParams.get(P.search) || '')
  const debouncedSearch = searchParams.get(P.search) || ''
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 900)
  // Separate from `narrow` on purpose. `narrow` is < 900 — a TABLET threshold
  // used for grid columns and the Pager. The filter collapse is < 640, to match
  // the `.filter-bar` media query, so tablets keep the full inline bar.
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.innerWidth < 640)
  // Collapsed on phones, open everywhere else — so >= 640px renders exactly as
  // it did before this existed.
  const [showFilters, setShowFilters] = useState(() => typeof window === 'undefined' || window.innerWidth >= 640)
  const pageContentRef = useRef(null)

  useEffect(() => {
    const onResize = () => {
      setNarrow(window.innerWidth < 900)
      setPhone(window.innerWidth < 640)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Helper: update one param, preserve the rest, remove param when empty
  const setParam = useCallback((key, val) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      if (val) next.set(key, val)
      else next.delete(key)
      return next
    }, { replace: true })
  }, [setSearchParams])

  const setCollege    = v => setParam(P.college, v)
  const setYear       = v => setParam(P.year, v)
  const setCycle      = v => setParam(P.cycle, v)
  const toggleSector  = v => {
    const next = sectors_selected.includes(v)
      ? sectors_selected.filter(s => s !== v)
      : [...sectors_selected, v]
    setParam(P.sector, next.join(','))
  }
  const clearSectors  = () => setParam(P.sector, '')
  const setProgram    = v => setParam(P.program, v)
  const setIiftFilter = v => setParam(P.iift, v)
  const setViewMode   = v => setParam(P.view, v === VIEW.TABLE ? '' : v)
  const setLinksMode  = v => setParam(P.links, v)

  // UI state — ephemeral, not in URL (drawer/modal/context-menu don't belong in URL)
  const [selectedRecord, setSelectedRecord] = useState(null)
  const [editRecord,     setEditRecord]     = useState(null)
  const [uploadOpen,     setUploadOpen]     = useState(false)
  const [ctxMenu,        setCtxMenu]        = useState(null)

  // Close context menu on outside click
  const ctxRef = useRef()
  useEffect(() => {
    if (!ctxMenu) return
    const handler = () => setCtxMenu(null)
    document.addEventListener('click', handler)
    return () => document.removeEventListener('click', handler)
  }, [ctxMenu])

  // Debounce search to URL: push after 250ms idle, keeping local state instant
  useEffect(() => {
    const t = setTimeout(() => setParam(P.search, search), 250)
    return () => clearTimeout(t)
  }, [search])

  const filtered = useMemo(() => filterIntelRecords(records, {
    search: debouncedSearch, college, year, cycle, sector: sectors_selected, program, iiftFilter,
  }), [records, debouncedSearch, college, year, cycle, sectorRaw, program, iiftFilter])

  // ── Cross-source rescue for an empty result ──────────────────────────────
  // "No records match" is a dead end for the question this page exists to
  // answer: a company we have never had intel on, but where we do have
  // contacts or alumni, was previously unreachable from here — and that is
  // exactly the case of asking "do we know anyone at X" about somewhere new.
  //
  // Gated on a COMMITTED query of 3+ characters that found nothing, so the
  // 31k-document load only ever happens when the user has typed a real query
  // and the cheap path has already failed. debouncedSearch (the URL value) is
  // used rather than `search` so this does not fire mid-keystroke.
  //
  // Declared AFTER `filtered` on purpose: it reads filtered.length, and a
  // const is not hoisted, so referencing it earlier is a TDZ throw.
  const rescueEnabled = debouncedSearch.trim().length >= 3 && filtered.length === 0

  // ONE index serves two callers: the empty-result rescue above, and the
  // "Show who we know" annotations below. Same data, same build cost — so the
  // gate is the union, and turning the toggle on while a rescue is already
  // loaded costs nothing extra.
  const { index: linkIndex, loading: linkLoading } = useCompanyLinks({
    enabled: rescueEnabled || linksOn,
    intelRecords: records,
  })
  const rescueIndex = rescueEnabled ? linkIndex : null
  const rescueLoading = rescueEnabled && linkLoading
  const rescue = useMemo(
    () => (rescueIndex ? lookupCompany(rescueIndex, debouncedSearch.trim()) : null),
    [rescueIndex, debouncedSearch],
  )

  // Per-company counts, resolved lazily by the rows that are actually mounted.
  // Only `pageSize` rows exist at a time and lookupCompany is sub-millisecond,
  // so this is cheaper than precomputing all 1,100 companies up front.
  const linkCounts = useMemo(() => {
    if (!linksOn || !linkIndex) return null
    return name => {
      const { counts, groups } = lookupCompany(linkIndex, name)
      // Whether a primary SPOC has been marked at this company. The groups
      // already carry the contact records, so this costs one pass over the
      // handful of contacts matched for this row — no extra read, no new
      // field. It answers "is there a named person we deal with here" from
      // the list, which previously meant opening every company in turn.
      const hasSpoc = groups.some(g => g.contacts.some(c => c.isPrimarySpoc))
      return { contacts: counts.contacts, alumni: counts.alumni, hasSpoc }
    }
  }, [linksOn, linkIndex])

  // "We know someone here" narrows the COMPANY lists, not the record list —
  // the question is about companies, and a company qualifies if we hold any
  // contact or alum for it. Applied after grouping so a company is judged once.
  const knowsSomeone = useCallback(name => {
    if (!linkCounts) return true
    const { contacts, alumni } = linkCounts(name)
    return contacts > 0 || alumni > 0
  }, [linkCounts])

  const hasPrimarySpoc = useCallback(name => {
    if (!linkCounts) return true
    return linkCounts(name).hasSpoc
  }, [linkCounts])

  // One predicate for both narrowing modes, so the two list builders below
  // cannot drift apart.
  // Owner lookup is always on: it is one small doc per assigned company, not
  // the 31k-document links index, so it does not need the "Show who we know"
  // gate. A row can show its owner without loading alumni or contacts.
  const ownerMatches = useCallback(name => {
    if (!ownerParam) return true
    const o = ownerFor(owners, name)
    if (ownerParam === 'none') return !o
    if (ownerParam === 'me') return !!o && o.ownerUid === user?.uid
    return !!o && o.ownerUid === ownerParam
  }, [ownerParam, owners, user])

  const linkFilter = useCallback(name => {
    if (spocOnly) return hasPrimarySpoc(name)
    if (knownOnly) return knowsSomeone(name)
    return true
  }, [spocOnly, knownOnly, hasPrimarySpoc, knowsSomeone])

  const companies = useMemo(() => {
    const all = aggregateByCompany(filtered)
    const byLinks = (knownOnly || spocOnly) ? all.filter(c => linkFilter(c.recruiterName)) : all
    return ownerParam ? byLinks.filter(c => ownerMatches(c.recruiterName)) : byLinks
  }, [filtered, knownOnly, spocOnly, linkFilter, ownerParam, ownerMatches])
  const tableGroups = useMemo(() => {
    const all = groupByCompany(filtered)
    const byLinks = (knownOnly || spocOnly) ? all.filter(g => linkFilter(g.recruiterName)) : all
    return ownerParam ? byLinks.filter(g => ownerMatches(g.recruiterName)) : byLinks
  }, [filtered, knownOnly, spocOnly, linkFilter, ownerParam, ownerMatches])
  // How many companies each sector holds across the WHOLE filtered set, not
  // just the current page. Cards view groups by sector but only ever receives
  // the 50 companies on this page, so "BFSI (6 shown)" used to mean "6 of the
  // first 50 alphabetically" — which read as "BFSI has 6 companies" and is
  // wildly wrong (there are 1,112 companies over 23 pages).
  const sectorTotals = useMemo(() => {
    const map = {}
    companies.forEach(c => { const k = c.sector || 'Other'; map[k] = (map[k] || 0) + 1 })
    return map
  }, [companies])

  const totalAtIift = useMemo(() => companies.filter(c => c._iiftStatus === 'at_iift').length, [companies])
  const totalGap = companies.length - totalAtIift
  const totalItems = viewMode === VIEW.TABLE ? tableGroups.length : companies.length
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize))
  const visibleItems = useMemo(
    () => pageItems(viewMode === VIEW.TABLE ? tableGroups : companies, page, pageSize),
    [viewMode, tableGroups, companies, page, pageSize],
  )

  useEffect(() => { setPage(1) }, [filtered, viewMode])
  useEffect(() => {
    setPage(current => current > totalPages ? totalPages : current)
  }, [totalPages])

  const goToPage = (nextPage) => {
    setPage(Math.max(1, Math.min(totalPages, nextPage)))
    pageContentRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const changePageSize = (nextPageSize) => {
    setPageSize(nextPageSize)
    setPage(1)
    pageContentRef.current?.scrollTo({ top: 0, behavior: 'auto' })
  }

  // Summary counts, in COMPANIES — the same unit the pager and the table rows
  // use. Counting raw records here read as a contradiction: 1,182 "At IIFT"
  // records are only 193 distinct companies, and the pager said so directly
  // underneath. aggregateByCompany already rolls a company up to at_iift if
  // any one of its appearances is.
  const allCompanies = useMemo(() => aggregateByCompany(records), [records])
  const allCompaniesCount = allCompanies.length
  const gapCount    = useMemo(() => allCompanies.filter(c => c._iiftStatus === 'gap').length, [allCompanies])
  const atIiftCount = useMemo(() => allCompanies.filter(c => c._iiftStatus === 'at_iift').length, [allCompanies])

  const handleContextMenu = (e, record) => {
    e.preventDefault(); e.stopPropagation()
    setCtxMenu({ x: e.clientX, y: e.clientY, record })
  }

  const handleDelete = async (record) => {
    if (!window.confirm(`Soft-delete "${record.recruiterName}"? This can be undone by an admin.`)) return
    await softDeleteIntel(record._id, user)
    if (selectedRecord?._id === record._id) setSelectedRecord(null)
  }

  const handleEdit = (record) => {
    setCtxMenu(null)
    setSelectedRecord(null)
    setEditRecord(record)
  }

  const clearFilters = () => {
    setSearch('')
    // Keep `view`. It is a display mode, not a filter: wiping every param sent
    // anyone in Cards or Benchmark view back to the table without asking. That
    // was barely noticeable on desktop and a trap on a phone, where Cards is
    // the readable view.
    setSearchParams(prev => {
      const keep = new URLSearchParams()
      const view = prev.get(P.view)
      if (view) keep.set(P.view, view)
      return keep
    }, { replace: true })
  }

  const hasFilters = search || college || year || cycle || sectorRaw || program || iiftFilter || linksOn

  // How many filters are hidden behind the collapsed panel, for its button.
  // Only what is INSIDE the panel counts: `search` keeps its own visible input
  // in the bar, and the IIFT filter is set by the summary chips above, which
  // stay on screen. A multi-select counts once — it is one decision, not n.
  // Mirrors activeFilterCount() in src/lib/alumni.js, which skips `query`.
  const panelFilterCount =
    (college ? 1 : 0) + (year ? 1 : 0) + (cycle ? 1 : 0) +
    (sectors_selected.length ? 1 : 0) + (program ? 1 : 0) +
    (ownerParam ? 1 : 0) + (linksOn ? 1 : 0)

  if (error) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <PageHeader title="Intel" subtitle="Recruiter intelligence across B-schools" />
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ textAlign: 'center', color: 'var(--red-text)', padding: 32 }}>
            <AlertTriangle size={32} style={{ marginBottom: 10 }} />
            <p style={{ fontWeight: 600 }}>Could not load Intel data</p>
            <p style={{ fontSize: 13, marginTop: 4, color: 'var(--text-3)' }}>{error}</p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <PageHeader
        title="Intel"
        subtitle={loading ? 'Loading…' : `${records.length.toLocaleString()} records across ${colleges.length} colleges`}
        actions={
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {/* Cached, not live — so say when it loaded and offer a pull. */}
            {fetchedAt ? (
              <span style={{
                fontSize: 'var(--text-xs)',
                color: stale ? 'var(--amber-text)' : 'var(--text-3)',
              }}>
                Updated {freshnessLabel(fetchedAt)}
              </span>
            ) : null}
            <Btn size="sm" variant="ghost" onClick={refresh} disabled={loading} title="Reload intel records">
              <RotateCw size={13} /> Refresh
            </Btn>
            {canWrite && (
              <Btn size="sm" variant="ghost" onClick={() => setEditRecord({})}>
                <Plus size={13} /> Add Record
              </Btn>
            )}
            {canUpload && (
              <Btn size="sm" variant="primary" onClick={() => setUploadOpen(true)}>
                <Upload size={13} /> Upload Report
              </Btn>
            )}
          </div>
        }
      />

      {/* Summary bar */}
      {!loading && records.length > 0 && (
        <div style={{ display: 'flex', gap: 10, padding: '10px 24px', borderBottom: '1px solid var(--border)', background: 'var(--surface)', flexShrink: 0, overflowX: 'auto' }}>
          <SummaryChip
            icon={Building2} color="gray"
            label="Companies" value={allCompaniesCount.toLocaleString()}
            hint={`${records.length.toLocaleString()} appearance records across ${colleges.length} colleges`}
          />
          <SummaryChip
            icon={CheckCircle} color="green"
            label="Companies at IIFT" value={atIiftCount.toLocaleString()} edge
            active={iiftFilter === 'at_iift'} onClick={() => setIiftFilter(iiftFilter === 'at_iift' ? '' : 'at_iift')}
          />
          <SummaryChip
            icon={TrendingUp} color="amber"
            label="Companies in the gap" value={gapCount.toLocaleString()} edge
            active={iiftFilter === 'gap'} onClick={() => setIiftFilter(iiftFilter === 'gap' ? '' : 'gap')}
          />
          <SummaryChip
            icon={Building2} color="blue"
            label="Appearance records" value={records.length.toLocaleString()}
            hint="One row per company per college per year — the same company can appear many times"
          />
        </div>
      )}

      {/* Filter bar */}
      {/* Two groups, not one wrapping row. With everything in a single
          flexWrap list, adding the owner filter pushed the record count and
          the view toggle onto a second line where they floated detached from
          anything — `marginLeft: auto` on a wrapped item aligns it to the end
          of ITS line, not the bar. The filters wrap among themselves; the
          count and view toggle stay together on the right. */}
      <div className="filter-bar" style={{ padding: '10px 24px', borderBottom: '1px solid var(--border)', background: 'var(--surface)', display: 'flex', gap: 10, alignItems: 'flex-start', flexShrink: 0 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', flex: 1, minWidth: 0 }}>
        {/* Search */}
        <div style={{ position: 'relative', minWidth: 180 }}>
          <Search size={13} style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-3)', pointerEvents: 'none' }} />
          <Input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search company, sector, role…"
            style={{ width: '100%', paddingLeft: 28 }}
          />
        </div>

        {/* On a phone the six narrowing controls move into the panel below.
            Rendered in exactly ONE place at any width — never both, or every
            aria-label and bound param would exist twice in the DOM. */}
        {phone && (
          <Btn
            size="sm"
            variant={showFilters || panelFilterCount ? 'primary' : 'ghost'}
            onClick={() => setShowFilters(s => !s)}
            aria-expanded={showFilters}
            aria-controls="intel-filter-panel"
          >
            <SlidersHorizontal size={13} />
            Filters{panelFilterCount ? ` · ${panelFilterCount}` : ''}
          </Btn>
        )}

        {!phone && (
          <IntelFilterControls
            phone={false}
            college={college} setCollege={setCollege} colleges={colleges}
            year={year} setYear={setYear} years={years}
            cycle={cycle} setCycle={setCycle} cycles={cycles}
            sectors={sectors} sectors_selected={sectors_selected}
            toggleSector={toggleSector} clearSectors={clearSectors}
            program={program} setProgram={setProgram} programs={programs}
            ownerParam={ownerParam} setOwnerFilter={setOwnerFilter} ownerPeople={ownerPeople}
            linksOn={linksOn} knownOnly={knownOnly} spocOnly={spocOnly}
            linkLoading={linkLoading} setLinksMode={setLinksMode}
          />
        )}


        {hasFilters && (
          <Btn size="sm" variant="ghost" onClick={clearFilters}>Clear filters</Btn>
        )}

        </div>

        {/* Count + view toggle: one unit, never wrapped apart from each other. */}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0, height: 32 }}>
        {/* Both units: the pager below counts companies, so a bare record
            count here read as a contradiction. */}
        <span
          style={{ fontSize: 12, color: 'var(--text-3)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}
          title={`${companies.length.toLocaleString()} distinct companies, from ${filtered.length.toLocaleString()} appearance records`}
        >
          {companies.length.toLocaleString()} compan{companies.length !== 1 ? 'ies' : 'y'}
          <span style={{ color: 'var(--text-3)', opacity: 0.7 }}>
            {' · '}{filtered.length.toLocaleString()} record{filtered.length !== 1 ? 's' : ''}
          </span>
        </span>

        <div style={{ display: 'flex', border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden', flexShrink: 0 }}>
          {[
            [VIEW.TABLE,     List,       'Table view'],
            [VIEW.CARDS,     LayoutGrid, 'Card view'],
            [VIEW.BENCHMARK, Columns,    'Benchmark view'],
          ].map(([mode, Icon, title]) => (
            <button key={mode} onClick={() => setViewMode(mode)} title={title} style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              width: 32, height: 32, border: 'none', cursor: 'pointer',
              background: viewMode === mode ? 'var(--accent-bg)' : 'var(--surface)',
              color: viewMode === mode ? 'var(--accent-dark)' : 'var(--text-3)',
              transition: 'background 0.12s ease, color 0.12s ease',
            }}>
              <Icon size={14} />
            </button>
          ))}
        </div>
        </div>
      </div>

      {/* Collapsible filter panel — phones only.
          A plain block in the normal flow: no position, no overflow, no new
          containing block. That matters — a positioned or scrolling ancestor
          here is what caused the `.sr-only` whole-page-scroll bug. */}
      {phone && showFilters && (
        <div
          id="intel-filter-panel"
          className="intel-filter-panel"
          style={{
            display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8,
            padding: '10px 16px', borderBottom: '1px solid var(--border)',
            background: 'var(--surface2)', flexShrink: 0,
          }}
        >
          <IntelFilterControls
            phone
            college={college} setCollege={setCollege} colleges={colleges}
            year={year} setYear={setYear} years={years}
            cycle={cycle} setCycle={setCycle} cycles={cycles}
            sectors={sectors} sectors_selected={sectors_selected}
            toggleSector={toggleSector} clearSectors={clearSectors}
            program={program} setProgram={setProgram} programs={programs}
            ownerParam={ownerParam} setOwnerFilter={setOwnerFilter} ownerPeople={ownerPeople}
            linksOn={linksOn} knownOnly={knownOnly} spocOnly={spocOnly}
            linkLoading={linkLoading} setLinksMode={setLinksMode}
          />
        </div>
      )}

      {/* Main content */}
      <div ref={pageContentRef} className="page-content" style={{ flex: 1, overflow: 'auto', padding: viewMode === VIEW.TABLE ? 0 : '20px 24px' }}>
        {loading ? (
          <div style={{ padding: viewMode === VIEW.TABLE ? '14px 20px' : 0 }}>
            <LoadingStatus>Loading recruiter intel…</LoadingStatus>
            <SkeletonRows rows={12} cols={6} />
          </div>
        ) : records.length === 0 ? (
          <EmptyState canUpload={canUpload} onUpload={() => setUploadOpen(true)} onAdd={() => setEditRecord({})} canWrite={canWrite} />
        ) : filtered.length === 0 ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', minHeight: 240, padding: '20px 24px' }}>
            <div style={{ textAlign: 'center', color: 'var(--text-3)', fontSize: 13, maxWidth: 440 }}>
              No records match the current filters.
              <br />
              <button onClick={clearFilters} style={{ marginTop: 8, border: 'none', background: 'none', cursor: 'pointer', color: 'var(--accent)', fontSize: 13, fontWeight: 600 }}>
                Clear all filters
              </button>
              {rescueEnabled && (
                <CrossSourceRescue
                  loading={rescueLoading}
                  rescue={rescue}
                  query={debouncedSearch.trim()}
                  onOpen={(name, openTab) => setSelectedRecord({
                    _id: null, _synthetic: true, _openTab: openTab,
                    recruiterName: name, sector: '', poc: {},
                  })}
                />
              )}
            </div>
          </div>
        ) : viewMode === VIEW.TABLE ? (
          <IntelTable
            records={visibleItems.flatMap(group => group.records)}
            onRowClick={setSelectedRecord}
            contextMenu={handleContextMenu}
            linkCounts={linkLoading ? null : linkCounts}
            ownerLabel={name => {
              const o = ownerFor(owners, name)
              return o ? String(o.ownerEmail || o.ownerUid).split('@')[0] : null
            }}
          />
        ) : viewMode === VIEW.CARDS ? (
          <CardsView
            companies={visibleItems}
            sectorTotals={sectorTotals}
            onSector={sec => setParam(P.sector, sec)}
            onCardClick={r => setSelectedRecord(r.appearances[0])}
          />
        ) : (
          <BenchmarkView
            companies={visibleItems}
            totalAtIift={totalAtIift}
            totalGap={totalGap}
            onCardClick={r => setSelectedRecord(r.appearances[0])}
            narrow={narrow}
          />
        )}

        {!loading && filtered.length > 0 && (
          <div style={{
            position: 'sticky', bottom: 0, zIndex: 3, flexShrink: 0,
            margin: viewMode === VIEW.TABLE ? '0' : '0 -24px -20px',
          }}>
            <Pager
              page={page}
              totalPages={totalPages}
              totalRows={totalItems}
              pageSize={pageSize}
              pageList={pageList(page, totalPages)}
              onPage={goToPage}
              onPageSize={changePageSize}
              pageSizes={INTEL_PAGE_SIZES}
              narrow={narrow}
              itemLabel="companies"
              pageSizeLabel="Companies"
            />
          </div>
        )}
      </div>

      {/* Context menu */}
      {ctxMenu && (
        <div
          ref={ctxRef}
          style={{
            position: 'fixed', left: ctxMenu.x, top: ctxMenu.y, zIndex: 300,
            background: 'var(--surface)', border: '1px solid var(--border)',
            borderRadius: 10, boxShadow: 'var(--shadow)', padding: 4, minWidth: 150,
          }}
        >
          <CtxItem onClick={() => { setSelectedRecord(ctxMenu.record); setCtxMenu(null) }}>View Details</CtxItem>
          {canWrite && <CtxItem onClick={() => handleEdit(ctxMenu.record)}>Edit Record</CtxItem>}
          {canDelete && (
            <CtxItem danger onClick={() => { handleDelete(ctxMenu.record); setCtxMenu(null) }}>
              Delete (soft)
            </CtxItem>
          )}
        </div>
      )}

      {/* Drawers & Modals */}
      {selectedRecord && (
        <CompanyDrawer
          /* Remount per company: the drawer picks its initial tab from the
             record (synthetic ones open on Alumni/Contacts) and holds an
             unsaved POC draft, neither of which should carry over. */
          key={selectedRecord._id || `synthetic-${selectedRecord.recruiterName}`}
          record={selectedRecord}
          allRecords={records}
          iiftStudents={students}
          onClose={() => setSelectedRecord(null)}
          onEdit={handleEdit}
        />
      )}

      <IntelEditModal
        open={editRecord !== null}
        onClose={() => setEditRecord(null)}
        record={editRecord && Object.keys(editRecord).length > 0 ? editRecord : null}
      />

      <UploadModal open={uploadOpen} onClose={() => setUploadOpen(false)} />
    </div>
  )
}

// ── Sub-views ─────────────────────────────────────────────────────────────────

function CardsView({ companies, sectorTotals = null, onSector = null, onCardClick }) {
  const grouped = useMemo(() => {
    const map = {}
    companies.forEach(c => {
      const s = c.sector || 'Other'
      if (!map[s]) map[s] = []
      map[s].push(c)
    })
    return Object.entries(map).sort(([a], [b]) => a.localeCompare(b))
  }, [companies])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      {grouped.map(([sector, comps]) => (
        <div key={sector}>
          {/* The heading is the way OUT of a truncated sector: this view is
              grouped by sector but paginated alphabetically across all 1,112
              companies, so a sector is almost always cut off mid-list.
              Clicking it filters to that sector, which is what someone who
              reads "6 of 212 on this page" actually wants next. */}
          <button
            type="button"
            onClick={() => onSector && onSector(sector)}
            disabled={!onSector}
            title={onSector ? `Show only ${sector}` : undefined}
            style={{
              display: 'block', width: '100%', textAlign: 'left',
              border: 'none', background: 'none', padding: 0,
              cursor: onSector ? 'pointer' : 'default', fontFamily: 'inherit',
              fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
              letterSpacing: '0.07em', color: 'var(--text-3)', marginBottom: 10,
            }}
          >
            {sector}{' '}
            <span style={{ fontWeight: 400, color: 'var(--text-3)', fontVariantNumeric: 'tabular-nums' }}>
              {/* Say what is actually true: how many of this sector's companies
                  are on this page, out of how many there are. A bare
                  "(6 shown)" reads as "this sector has 6". */}
              {sectorTotals && sectorTotals[sector] > comps.length
                ? `${comps.length} of ${sectorTotals[sector]} on this page`
                : `${comps.length}`}
            </span>
          </button>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10 }}>
            {comps.map(c => (
              <CompanyCard key={c._key} company={c} onClick={() => onCardClick(c)} />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function CompanyCard({ company, onClick }) {
  const [hovered, setHovered] = useState(false)
  const colleges = [...new Set(company.appearances.map(a => a.collegeName).filter(Boolean))].slice(0, 3)
  const years    = [...new Set(company.appearances.map(a => a.placementYear).filter(Boolean))].sort((a, b) => b - a)

  return (
    <div
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        border: '1px solid var(--border)', borderRadius: 10, padding: '12px 14px',
        background: 'var(--surface)', cursor: 'pointer',
        boxShadow: hovered ? 'var(--shadow)' : 'var(--shadow-sm)',
        transform: hovered ? 'translateY(-1px)' : 'none',
        transition: 'box-shadow 0.15s ease, transform 0.15s ease',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
        <CompanyLogo name={company.recruiterName} size={32} sector={company.sector} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {company.recruiterName}
          </div>
          {company.sector && (
            <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{company.sector}</div>
          )}
        </div>
        <Badge color={company._iiftStatus === 'at_iift' ? 'green' : 'amber'} style={{ flexShrink: 0 }}>
          {company._iiftStatus === 'at_iift' ? '✓ IIFT' : 'Gap'}
        </Badge>
      </div>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
        {colleges.map(c => (
          <span key={c} style={{ fontSize: 10.5, color: 'var(--text-3)', background: 'var(--surface2)', borderRadius: 4, padding: '2px 6px' }}>{c}</span>
        ))}
        {years.length > 0 && (
          <span style={{ fontSize: 10.5, color: 'var(--text-3)', background: 'var(--surface2)', borderRadius: 4, padding: '2px 6px', fontVariantNumeric: 'tabular-nums' }}>
            {years[0]}{years.length > 1 ? `–${years[years.length - 1]}` : ''}
          </span>
        )}
        <span style={{ fontSize: 10.5, color: 'var(--text-3)', background: 'var(--surface2)', borderRadius: 4, padding: '2px 6px' }}>
          {company.appearances.length} record{company.appearances.length !== 1 ? 's' : ''}
        </span>
      </div>
    </div>
  )
}

function BenchmarkView({ companies, totalAtIift, totalGap, onCardClick, narrow = false }) {
  const atIift = companies.filter(c => c._iiftStatus === 'at_iift')
  const gap    = companies.filter(c => c._iiftStatus === 'gap')

  return (
    // Two 1fr columns of company cards are unusable at phone width. `narrow`
    // already exists on the page for the Pager; it was simply never passed
    // down here, so the view that matters most was the one that broke.
    <div style={{ display: 'grid', gridTemplateColumns: narrow ? '1fr' : '1fr 1fr', gap: 20 }}>
      <BenchmarkColumn
        title="At IIFT"
        count={totalAtIift}
        shown={atIift.length}
        color="green"
        description="Placed at IIFT in the last 2 years"
        companies={atIift}
        onCardClick={onCardClick}
      />
      <BenchmarkColumn
        title="IIFT Gap"
        count={totalGap}
        shown={gap.length}
        color="amber"
        description="At peer colleges but not IIFT recently"
        companies={gap}
        onCardClick={onCardClick}
      />
    </div>
  )
}

function BenchmarkColumn({ title, count, shown, color, description, companies, onCardClick }) {
  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 10, overflow: 'hidden' }}>
      <div style={{
        padding: '12px 16px', borderBottom: '1px solid var(--border)',
        background: `var(--${color}-bg)`,
        display: 'flex', alignItems: 'center', gap: 8,
      }}>
        <span style={{ fontWeight: 700, fontSize: 14, color: `var(--${color}-text)` }}>{title}</span>
        <Badge color={color}>{count}</Badge>
        <span style={{ fontSize: 11, color: 'var(--text-3)' }}>{shown} shown</span>
        <span style={{ fontSize: 11, color: 'var(--text-3)', marginLeft: 2 }}>{description}</span>
      </div>
      <div style={{ maxHeight: 600, overflowY: 'auto' }}>
        {companies.map(c => (
          <div
            key={c._key}
            onClick={() => onCardClick(c)}
            style={{
              display: 'flex', alignItems: 'center', gap: 10,
              padding: '9px 14px', borderBottom: '1px solid var(--border)',
              cursor: 'pointer',
            }}
            onMouseEnter={e => e.currentTarget.style.background = 'var(--surface2)'}
            onMouseLeave={e => e.currentTarget.style.background = ''}
          >
            <CompanyLogo name={c.recruiterName} size={26} sector={c.sector} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {c.recruiterName}
              </div>
              {c.sector && <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{c.sector}</div>}
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-3)', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
              {c.appearances.length} record{c.appearances.length !== 1 ? 's' : ''}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * Shown under "no records match" when the user typed a real company name.
 * Answers the question the empty result could not: we hold no intel, but here
 * is who we already know there.
 */
function CrossSourceRescue({ loading, rescue, query, onOpen }) {
  if (loading) {
    // This waits on the outreach contacts AND the whole alumni directory
    // (~31,000 documents). A bare spinner gave no clue why it was slow.
    return (
      <div style={{ marginTop: 18, textAlign: 'center' }}>
        <Spinner />
        <LoadingStatus style={{ marginBottom: 0 }}>
          Checking contacts and the alumni directory…
        </LoadingStatus>
      </div>
    )
  }

  const contacts = rescue?.counts?.contacts || 0
  const alumni = rescue?.counts?.alumni || 0
  if (!rescue || (contacts === 0 && alumni === 0)) return null

  // Only groups that actually carry a contact or an alum — an intel-only group
  // cannot be here anyway (intel returned nothing), but this keeps the list
  // honest if that ever changes.
  const groups = rescue.groups.filter(g => g.contacts.length > 0 || g.alumni.length > 0)
  const parts = [
    contacts ? `${contacts} contact${contacts === 1 ? '' : 's'}` : null,
    alumni ? `${alumni} alum${alumni === 1 ? '' : 'ni'}` : null,
  ].filter(Boolean)

  return (
    <div style={{
      marginTop: 22, paddingTop: 18, borderTop: '1px solid var(--border)', textAlign: 'left',
    }}>
      <div style={{ fontSize: 13, color: 'var(--text-2)', fontVariantNumeric: 'tabular-nums' }}>
        No intel records, but we have {parts.join(' and ')} at companies matching “{query}”.
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 10 }}>
        {groups.map(g => (
          <button
            key={`${g.tier}-${g.name}`}
            onClick={() => onOpen(g.name, g.alumni.length >= g.contacts.length ? 'alumni' : 'contacts')}
            style={{
              display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
              border: '1px solid var(--border)', borderRadius: 8, background: 'var(--surface)',
              padding: '8px 10px', cursor: 'pointer', textAlign: 'left',
              fontFamily: 'var(--font-sans)', fontSize: 13, color: 'var(--text)',
            }}
          >
            <span style={{ fontWeight: 600 }}>{g.name}</span>
            <span style={{ fontSize: 11, color: 'var(--text-3)', fontVariantNumeric: 'tabular-nums' }}>
              {[
                g.contacts.length ? `${g.contacts.length} contact${g.contacts.length === 1 ? '' : 's'}` : null,
                g.alumni.length ? `${g.alumni.length} alum${g.alumni.length === 1 ? '' : 'ni'}` : null,
              ].filter(Boolean).join(' · ')}
            </span>
          </button>
        ))}
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 10, lineHeight: 1.5 }}>
        Matched by company name, not a verified company ID. Names come from
        different reports and may refer to different entities.
      </div>
    </div>
  )
}

function EmptyState({ canUpload, canWrite, onUpload, onAdd }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', minHeight: 300 }}>
      <div style={{
        textAlign: 'center', padding: 40,
        background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 'var(--radius)', boxShadow: 'var(--shadow-sm)',
      }}>
        <Building2 size={36} color="var(--text-3)" style={{ marginBottom: 14 }} />
        <p style={{ fontSize: 16, fontWeight: 700, color: 'var(--text)', marginBottom: 6 }}>
          No Intel data yet
        </p>
        <p style={{ fontSize: 13, color: 'var(--text-3)', marginBottom: 20, maxWidth: 320, lineHeight: 1.5 }}>
          Upload an annual placement report or add individual recruiter records to start building your competitive intelligence database.
        </p>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
          {canWrite && (
            <Btn size="sm" variant="ghost" onClick={onAdd}><Plus size={13} /> Add Record</Btn>
          )}
          {canUpload && (
            <Btn size="sm" variant="primary" onClick={onUpload}><Upload size={13} /> Upload Report</Btn>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * `edge` marks this chip as the legend for the table's left edge marker: the
 * same colour bar appears on every matching row. The table dropped its "IIFT"
 * column — an identical green pill on every row above the fold, since rows
 * sort at_iift first — in favour of that edge, so something has to say what
 * the colour means. These chips were already the IIFT filter, so they are
 * where a reader is most likely to connect the two.
 */
export function SummaryChip({ icon: Icon, color, label, value, active, onClick, edge, hint }) {
  return (
    <div
      onClick={onClick}
      style={{
        display: 'flex', alignItems: 'center', gap: 8,
        // All four paddings as longhands, never the `padding` shorthand.
        // React renders an `undefined` longhand as an empty declaration, which
        // still OVERRIDES the shorthand and resets that side to 0 — the
        // non-edge chips were rendering padding-left:0 while their right side
        // kept 12px. Longhands only, so every chip gets the same box.
        paddingTop: 6, paddingBottom: 6, paddingRight: 12,
        // The 3px inset stripe paints over the left padding, so edge chips add
        // it back on top of the base 12px to keep the icon optically level
        // with the icons on the plain chips.
        paddingLeft: edge ? 15 : 12,
        borderRadius: 8, border: `1px solid ${active ? `var(--${color}-border)` : 'var(--border)'}`,
        background: active ? `var(--${color}-bg)` : 'var(--surface2)',
        cursor: onClick ? 'pointer' : 'default',
        flexShrink: 0,
        transition: 'border-color 0.12s ease, background 0.12s ease',
        // Mirrors the row marker exactly, so the chip reads as its key.
        boxShadow: edge ? `inset 3px 0 0 0 var(--${color})` : undefined,
      }}
      title={hint || (edge ? `Companies with a ${color === 'green' ? 'green' : 'amber'} left edge in the table` : undefined)}
    >
      <Icon size={13} color={`var(--${color}-text, var(--text-3))`} style={{ flexShrink: 0, display: 'block' }} />
      <span style={{ fontSize: 11, color: 'var(--text-3)', whiteSpace: 'nowrap' }}>{label}</span>
      <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>{value}</span>
    </div>
  )
}

function CtxItem({ onClick, danger, children }) {
  const [hovered, setHovered] = useState(false)
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'block', width: '100%', textAlign: 'left',
        padding: '8px 12px', fontSize: 13, border: 'none', fontFamily: 'var(--font-sans)',
        background: hovered ? 'var(--surface2)' : 'transparent',
        color: danger ? 'var(--red-text)' : 'var(--text)',
        cursor: 'pointer', borderRadius: 7,
        transition: 'background 0.1s ease',
      }}
    >
      {children}
    </button>
  )
}
