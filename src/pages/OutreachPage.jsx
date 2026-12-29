import React, { useMemo, useState, useEffect, useRef, useCallback } from 'react'
import { PageHeader, Btn, Badge, Modal, SkeletonRows, LoadingStatus } from '../components/UI'
import { usePermissions } from '../lib/usePermissions'
import { useAuth } from '../lib/AuthContext'
import {
  useOutreachContacts, useApolloUsage, enrichContacts, searchPeople,
  todayKeyIST, setPrimarySpoc, setContactImportant,
} from '../lib/useOutreach'
import { Sparkles, Mail, Phone, MapPin, ExternalLink, Copy, Check, AlertTriangle, Building2, Search as SearchIcon, Link2, UserCheck, Download, ChevronDown, ChevronRight, Users, Star, Bookmark } from 'lucide-react'
import { exportToExcel } from '../lib/csv'
import { groupByCompany, companyInitials, filterByInitial, contactsToExportRows, pageWindow, tallyPhoneRevealsToday, budgetSeverity } from '../lib/outreachStats'
import CollapsibleCard from '../components/CollapsibleCard'
import { useRoles } from '../lib/useRoles'
import { useCompanyOwners } from '../lib/useCompanyOwner'
import { OwnerChip, OwnerPanel } from '../components/CompanyOwner'

// Mirrors of the server-side caps, for display only. The server is
// authoritative (functions/apolloLimits.js) — these just let the UI stop
// someone before they submit something that would be refused.
const DAILY_PHONE_BUDGET = 500      // account-wide, per day
const DAILY_PHONE_PER_USER = 25     // per person, per day

const CONFIDENCE_COLOR = { high: 'green', medium: 'amber', low: 'gray', none: 'red' }

function parseUrls(text) {
  return text.split(/[\n,;\s]+/).map(s => s.trim()).filter(Boolean)
}

export default function OutreachPage() {
  const { canDo } = usePermissions()
  const canEnrich = canDo('enrichContacts')
  const { user } = useAuth()
  const { contacts, loading } = useOutreachContacts()
  const usage = useApolloUsage()

  // Paste URLs is the default: it is how this page is actually used — the
  // committee arrives with LinkedIn profiles already in hand.
  const [mode, setMode] = useState('paste') // 'paste' | 'search'
  const [urlText, setUrlText] = useState('')
  const [wantPhone, setWantPhone] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [copiedId, setCopiedId] = useState(null)
  const [search, setSearch] = useState('')
  const [spocOnly, setSpocOnly] = useState(false)
  const [importantOnly, setImportantOnly] = useState(false)
  const [view, setView] = useState('contacts') // 'contacts' | 'company'
  const [expandedCompany, setExpandedCompany] = useState(null)
  // By-company view: sort order and the A-Z letter filter.
  const [companySort, setCompanySort] = useState('count')
  const [companyInitialFilter, setCompanyInitialFilter] = useState(null)

  // People-search state
  const [searchTitle, setSearchTitle] = useState('')
  const [searchCompany, setSearchCompany] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchResults, setSearchResults] = useState(null) // null = not searched yet
  const [searchPage, setSearchPage] = useState(1)
  const [searchTotalPages, setSearchTotalPages] = useState(1)
  const [searchTotal, setSearchTotal] = useState(0)
  const [searchNote, setSearchNote] = useState('')
  const [selectedIds, setSelectedIds] = useState(() => new Set()) // Apollo person ids

  // What gets enriched: pasted URLs (paste mode) or selected Apollo ids (search mode).
  const parsedUrls = useMemo(() => (mode === 'paste' ? parseUrls(urlText) : []), [mode, urlText])
  const pasteUniqueCount = useMemo(() => new Set(parsedUrls.map(u => u.toLowerCase().replace(/\/+$/, ''))).size, [parsedUrls])
  const uniqueCount = mode === 'paste' ? pasteUniqueCount : selectedIds.size

  const phonesUsedToday = usage?.phoneByDay?.[todayKeyIST()] || 0
  const phonesRequestedToday = usage?.phoneRequestedByDay?.[todayKeyIST()] || 0
  const phonesCommittedToday = Math.max(phonesUsedToday, phonesRequestedToday)
  const phonesRemaining = Math.max(0, DAILY_PHONE_BUDGET - phonesCommittedToday)

  // Your OWN allowance for today. The account pool is shared; this is not.
  // Shown separately so "no reveals left" says whose limit was reached.
  const myUid = user?.uid || ''
  const myPhonesToday = usage?.phoneByUserDay?.[todayKeyIST()]?.[myUid] || 0
  const myPhonesRemaining = Math.max(0, DAILY_PHONE_PER_USER - myPhonesToday)
  // Whichever runs out first is the real limit.
  const effectiveRemaining = Math.min(phonesRemaining, myPhonesRemaining)

  const worstCaseCredits = uniqueCount + (wantPhone ? Math.min(uniqueCount, effectiveRemaining) * 8 : 0)

  // Who has phone reveals outstanding today. /roles is already readable to any
  // signed-in user (firestore.rules), and it is what turns a uid into a name.
  const { roles } = useRoles()
  // Header budget chip: collapsed by default, expands the per-person panel.
  const [revealsOpen, setRevealsOpen] = useState(false)
  // Which company's ownership panel is open. Separate from expandedCompany so
  // assigning does not force the contact list open underneath it.
  const [ownerFor_, setOwnerFor] = useState(null)
  const { owners } = useCompanyOwners()
  // Who a company can be handed to: the committee roles that can actually act
  // on it. TPO and Faculty see ownership but are not assignable owners.
  const assignablePeople = useMemo(() => (roles || [])
    .filter(r => r.active !== false
      && ['admin', 'committee', 'convener', 'treasurer', 'assistant_convener'].includes(r.role))
    .map(r => ({ uid: r.uid, email: r.email, displayName: r.displayName }))
    .sort((a, b) => String(a.displayName || a.email || '').localeCompare(String(b.displayName || b.email || ''))),
    [roles])

  const phoneToday = useMemo(
    () => tallyPhoneRevealsToday(usage?.phoneByUserDay?.[todayKeyIST()], roles, { perUserCap: DAILY_PHONE_PER_USER }),
    [usage, roles],
  )

  // One place for the budget colour, so the header chip and the expanded
  // panel can never disagree about how urgent the number is.
  const budgetTone = useMemo(() => {
    const sev = budgetSeverity(phonesRemaining, DAILY_PHONE_BUDGET)
    if (sev === 'critical') return { bg: 'var(--red-bg)', text: 'var(--red-text)', border: 'var(--red)' }
    if (sev === 'warn') return { bg: 'var(--amber-bg)', text: 'var(--amber-text)', border: 'var(--amber)' }
    return { bg: 'var(--surface2)', text: 'var(--text-2)', border: 'var(--border)' }
  }, [phonesRemaining])

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase()
    // The SPOC tab IS the filter — showing an unfiltered list under a tab
    // called "Primary SPOCs" would be a lie.
    let base = (spocOnly || view === 'spoc')
      ? contacts.filter(c => c.isPrimarySpoc)
      : contacts
    // Independent of the SPOC filter: combining them answers "who are the
    // important people among this company's SPOCs?", which is a real question.
    if (importantOnly) base = base.filter(c => c.isImportant)
    if (!q) return base
    return base.filter(c =>
      (c.name || '').toLowerCase().includes(q) ||
      (c.company || '').toLowerCase().includes(q) ||
      (c.email || '').toLowerCase().includes(q)
    )
  }, [contacts, search, spocOnly, importantOnly, view])

  const spocCount = useMemo(() => contacts.filter(c => c.isPrimarySpoc).length, [contacts])
  const importantCount = useMemo(() => contacts.filter(c => c.isImportant).length, [contacts])

  const markImportant = useCallback(async (contact, important) => {
    try {
      await setContactImportant(contact, important)
    } catch (e) {
      setError(e?.message || 'Could not update this contact.')
    }
  }, [])

  const markSpoc = useCallback(async (contact, makePrimary) => {
    try {
      await setPrimarySpoc(contact, makePrimary, contacts)
    } catch (e) {
      setError(e?.message || 'Could not update the primary SPOC.')
    }
  }, [contacts])

  // Company grouping + per-extractor tally (respect the active search filter).
  const companyGroups = useMemo(
    () => groupByCompany(filteredContacts, { sort: companySort }),
    [filteredContacts, companySort],
  )
  // Letters are derived from ALL groups, not the filtered ones, so the strip
  // does not rearrange itself as you click through it.
  const initials = useMemo(() => companyInitials(companyGroups), [companyGroups])
  const visibleCompanyGroups = useMemo(
    () => filterByInitial(companyGroups, companyInitialFilter),
    [companyGroups, companyInitialFilter],
  )
  // A letter that no longer exists after a search would strand the list on an
  // empty page with no way back, so clear it.
  useEffect(() => {
    if (companyInitialFilter && !initials.some(i => i.initial === companyInitialFilter)) {
      setCompanyInitialFilter(null)
    }
  }, [initials, companyInitialFilter])

  const exportContacts = () => {
    const rows = contactsToExportRows(filteredContacts)
    const stamp = new Date().toISOString().slice(0, 10)
    exportToExcel(rows, `outreach_contacts_${stamp}.xlsx`)
  }

  // Pagination — render only one page of cards at a time so 500+ contacts
  // don't all mount at once (slow + janky, especially on mobile).
  const CONTACTS_PER_PAGE = 30
  const [contactPage, setContactPage] = useState(1)
  const contactTotalPages = Math.max(1, Math.ceil(filteredContacts.length / CONTACTS_PER_PAGE))
  // Reset to page 1 whenever the filtered set changes (e.g. a new search).
  useEffect(() => { setContactPage(1) }, [search])
  // Clamp if the list shrank (e.g. a contact was removed) below the current page.
  useEffect(() => { if (contactPage > contactTotalPages) setContactPage(contactTotalPages) }, [contactPage, contactTotalPages])
  const pagedContacts = useMemo(() => {
    const start = (contactPage - 1) * CONTACTS_PER_PAGE
    return filteredContacts.slice(start, start + CONTACTS_PER_PAGE)
  }, [filteredContacts, contactPage])

  // Scroll the list back to the top on page change so the new page starts at the
  // top instead of appearing mid-scroll (which reads as a jump/flicker).
  const listRef = useRef(null)
  const goToPage = (pg) => {
    const next = Math.max(1, Math.min(contactTotalPages, pg))
    setContactPage(next)
    if (listRef.current) listRef.current.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const runEnrichment = async () => {
    setConfirmOpen(false)
    setBusy(true); setError(''); setResult(null)
    try {
      const payload = mode === 'paste'
        ? { urls: parsedUrls, wantPhone }
        : { apolloIds: [...selectedIds], wantPhone }
      const data = await enrichContacts(payload)
      setResult(data)
      if (mode === 'paste') setUrlText('')
      else setSelectedIds(new Set()) // clear selection after fetching
    } catch (e) {
      setError(e?.message || 'Enrichment failed.')
    } finally {
      setBusy(false)
    }
  }

  const runSearch = async (page = 1) => {
    setSearching(true); setError(''); setResult(null)
    try {
      const data = await searchPeople({ titles: searchTitle, company: searchCompany, page })
      setSearchResults(data.results || [])
      setSearchPage(data.page || 1)
      setSearchTotalPages(data.totalPages || 1)
      setSearchTotal(data.totalEntries || (data.results?.length ?? 0))
      setSearchNote(data.note || '')
    } catch (e) {
      setError(e?.message || 'Search failed.')
      setSearchResults([])
    } finally {
      setSearching(false)
    }
  }

  const toggleSelectId = (id) => {
    if (!id) return
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  // key is a unique string per copy target (e.g. `email:<id>` or `all:<id>`)
  // so the email-copy and copy-all buttons show independent confirmations.
  const copyText = (key, text) => {
    if (!text) return
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedId(key)
      setTimeout(() => setCopiedId(null), 1500)
    }).catch(() => {})
  }

  // No early return on `loading`. Returning a bare <Spinner/> here replaced the
  // entire page — header, budget chip, export, the lot — so a slow fetch looked
  // like a blank screen rather than Outreach still loading. The shell renders
  // immediately; only the contact list waits.

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <style>{`
        @keyframes outreachPageFade { from { opacity: 0 } to { opacity: 1 } }
        .outreach-page-fade { animation: outreachPageFade 0.18s ease-out }
        @media (prefers-reduced-motion: reduce) { .outreach-page-fade { animation: none } }
      `}</style>
      <PageHeader
        title="Outreach"
        subtitle="Enrich LinkedIn profiles into contact details via Apollo"
        actions={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {/* Account budget lives in the header rather than its own band.
                It is one number people glance at, and as a full-width sticky
                card it cost ~72px above every contact on the page. Clicking
                opens the per-person breakdown. */}
            <button
              type="button"
              onClick={() => setRevealsOpen(o => !o)}
              aria-expanded={revealsOpen}
              title="Who has requested phone reveals today"
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 5,
                height: 24, padding: '0 9px', borderRadius: 999,
                border: `1px solid ${budgetTone.border}`, background: budgetTone.bg,
                color: budgetTone.text, cursor: 'pointer',
                fontFamily: 'inherit', fontSize: 11, fontWeight: 600,
              }}
            >
              <Phone size={11} aria-hidden="true" />
              <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                {phonesCommittedToday}/{DAILY_PHONE_BUDGET}
              </span>
              reveals today
            </button>
            <Badge color={loading ? 'gray' : 'blue'}>{loading ? 'Loading…' : `${contacts.length} contacts`}</Badge>
            <Btn size="sm" variant="ghost" onClick={exportContacts} disabled={loading || !contacts.length} title={loading ? 'Still loading contacts' : contacts.length ? 'Export all contacts to Excel' : 'No contacts to export'}>
              <Download size={13} /> Export Excel
            </Btn>
          </div>
        }
      />

      {!canEnrich && (
        <div style={{ margin: '12px 24px 0', padding: '9px 14px', background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 10, fontSize: 13, color: 'var(--text-2)' }}>
          You have read-only access to outreach contacts. Enrichment is restricted to admins and committee members.
        </div>
      )}

      {/* Expanded only on demand from the header chip. The band this used to
          occupy was ~72px on every page view, for a number most people only
          check when something is wrong. */}
      {revealsOpen && (
        <div style={{ padding: '10px 24px 0', flexShrink: 0 }}>
          <PhoneRevealsToday
            tally={phoneToday}
            committed={phonesCommittedToday}
            remaining={phonesRemaining}
            defaultOpen
          />
        </div>
      )}

      <div ref={listRef} style={{ flex: 1, overflow: 'auto', padding: 24, display: 'flex', flexDirection: 'column', gap: 20 }}>
        {/* Input panel */}
        {canEnrich && (
          <div style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius)', background: 'var(--surface)', padding: 16 }}>
            {/* Mode toggle */}
            <div style={{ display: 'flex', gap: 6, marginBottom: 14 }}>
              {/* Paste URLs first: it is the default and the common path, so
                  the selected pill reads first rather than sitting to the
                  right of an unselected one. */}
              <button onClick={() => setMode('paste')} style={{ ...modePill, ...(mode === 'paste' ? modePillActive : {}) }}>
                <Link2 size={13} /> Paste URLs
              </button>
              <button onClick={() => setMode('search')} style={{ ...modePill, ...(mode === 'search' ? modePillActive : {}) }}>
                <SearchIcon size={13} /> Search people
              </button>
            </div>

            {mode === 'search' ? (
              <>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                  <div style={{ flex: '1 1 200px' }}>
                    <label style={fieldLabel}>Job title</label>
                    <input
                      value={searchTitle}
                      onChange={e => setSearchTitle(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') runSearch(1) }}
                      placeholder="e.g. CHRO, Head of HR"
                      style={fieldInput}
                    />
                  </div>
                  <div style={{ flex: '1 1 200px' }}>
                    <label style={fieldLabel}>Company</label>
                    <input
                      value={searchCompany}
                      onChange={e => setSearchCompany(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') runSearch(1) }}
                      placeholder="e.g. IndiGo"
                      style={fieldInput}
                    />
                  </div>
                  <Btn variant="primary" disabled={searching || (!searchTitle.trim() && !searchCompany.trim())} onClick={() => runSearch(1)}>
                    <SearchIcon size={13} /> {searching ? 'Searching…' : 'Search'}
                  </Btn>
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 8 }}>
                  Search is free — it returns matching people. You then select who to fetch contact details for (that's what uses credits).
                </div>
              </>
            ) : (
              <>
                {/* No heading: the placeholder already says what goes here,
                    and the mode pill above is labelled "Paste URLs". The label
                    cost 27px of the ~557px that sat above the first contact
                    card. aria-label keeps it announced. */}
                <textarea
                  value={urlText}
                  onChange={e => setUrlText(e.target.value)}
                  aria-label="Paste LinkedIn profile URLs"
                  rows={3}
                  placeholder={'https://www.linkedin.com/in/jane-doe\nhttps://www.linkedin.com/in/john-smith\n… (one per line, or comma/space separated)'}
                  style={{
                    width: '100%', padding: '10px 12px', borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border)', background: 'var(--surface2)',
                    color: 'var(--text)', fontSize: 13, resize: 'vertical',
                    fontFamily: 'var(--font-sans)', boxSizing: 'border-box',
                  }}
                />
              </>
            )}

            {/* Fetch controls — shared by both modes */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 12, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
                {mode === 'search'
                  ? `${uniqueCount} selected`
                  : `${uniqueCount} unique URL${uniqueCount === 1 ? '' : 's'} detected`}
              </span>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer', color: 'var(--text-2)' }}>
                <input
                  type="checkbox"
                  checked={wantPhone}
                  onChange={e => setWantPhone(e.target.checked)}
                  disabled={effectiveRemaining === 0}
                  title={
                    myPhonesRemaining === 0
                      ? `You have used all ${DAILY_PHONE_PER_USER} of your phone reveals for today.`
                      : phonesRemaining === 0
                        ? 'The account-wide phone budget for today is used up.'
                        : undefined
                  }
                />
                Also reveal phone numbers (8 credits each, arrives async)
                {phonesRemaining === 0 && <span style={{ color: 'var(--red-text)', fontSize: 11 }}>— daily budget reached</span>}
              </label>
              {/* The one control this allowance governs, so it lives here. */}
              <Badge color={myPhonesRemaining > 5 ? 'green' : myPhonesRemaining > 0 ? 'amber' : 'red'}>
                <span style={{ fontVariantNumeric: 'tabular-nums' }}>{myPhonesRemaining}/{DAILY_PHONE_PER_USER}</span>{' '}reveals left
              </Badge>
              <div style={{ marginLeft: 'auto' }}>
                <Btn variant="primary" disabled={uniqueCount === 0 || busy} onClick={() => setConfirmOpen(true)}>
                  <Sparkles size={13} /> {busy ? 'Fetching…' : mode === 'search' ? 'Fetch details for selected' : 'Enrich'}
                </Btn>
              </div>
            </div>

            {/* Search results */}
            {mode === 'search' && searchResults !== null && (
              <div style={{ marginTop: 14, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                {searchResults.length === 0 ? (
                  <div style={{ fontSize: 13, color: 'var(--text-3)', textAlign: 'center', padding: 16 }}>
                    {searchNote || 'No people matched. Try a broader title or a different company spelling.'}
                  </div>
                ) : (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
                        {searchTotal.toLocaleString()} match{searchTotal === 1 ? '' : 'es'} · showing page {searchPage} of {searchTotalPages}
                      </span>
                      <button
                        onClick={() => {
                          const ids = searchResults.map(r => r.apolloId).filter(Boolean)
                          const allSelected = ids.length > 0 && ids.every(id => selectedIds.has(id))
                          setSelectedIds(prev => {
                            const next = new Set(prev)
                            ids.forEach(id => allSelected ? next.delete(id) : next.add(id))
                            return next
                          })
                        }}
                        style={{ ...modePill, fontSize: 11, padding: '3px 9px' }}
                      >
                        {searchResults.length > 0 && searchResults.every(r => selectedIds.has(r.apolloId)) ? 'Deselect page' : 'Select all on page'}
                      </button>
                      <span style={{ fontSize: 11, color: 'var(--text-3)', marginLeft: 'auto' }}>
                        Full name &amp; contact details are revealed when you fetch (uses credits).
                      </span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {searchResults.map((r, i) => {
                        const sel = selectedIds.has(r.apolloId)
                        return (
                          <label key={r.apolloId || i} style={{
                            display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 'var(--radius-sm)',
                            border: `1px solid ${sel ? 'var(--accent)' : 'var(--border)'}`,
                            background: sel ? 'var(--accent-bg)' : 'var(--surface2)', cursor: 'pointer',
                          }}>
                            <input type="checkbox" checked={sel} onChange={() => toggleSelectId(r.apolloId)} style={{ cursor: 'pointer' }} />
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.name || 'Unknown'}</div>
                              <div style={{ fontSize: 12, color: 'var(--text-3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {r.title}{r.title && r.company ? ' · ' : ''}<strong style={{ color: 'var(--text-2)' }}>{r.company}</strong>
                              </div>
                            </div>
                            <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                              {r.hasEmail && <Badge color="gray">email</Badge>}
                              {r.hasPhone && <Badge color="gray">phone</Badge>}
                            </div>
                          </label>
                        )
                      })}
                    </div>
                    {/* Pagination */}
                    {searchTotalPages > 1 && (
                      <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 10, alignItems: 'center' }}>
                        <Btn size="sm" variant="ghost" disabled={searchPage <= 1 || searching} onClick={() => runSearch(searchPage - 1)}>Prev</Btn>
                        <span style={{ fontSize: 12, color: 'var(--text-3)' }}>{searchPage} / {searchTotalPages}</span>
                        <Btn size="sm" variant="ghost" disabled={searchPage >= searchTotalPages || searching} onClick={() => runSearch(searchPage + 1)}>Next</Btn>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* Result / error banners */}
        {error && (
          <div style={{ padding: '10px 14px', background: 'var(--red-bg)', color: 'var(--red-text)', border: '1px solid var(--red-border)', borderRadius: 10, fontSize: 13, display: 'flex', gap: 8, alignItems: 'center' }}>
            <AlertTriangle size={14} /> {error}
          </div>
        )}
        {result && (
          <div style={{ padding: '10px 14px', background: 'var(--green-bg)', color: 'var(--green-text)', border: '1px solid var(--green-border)', borderRadius: 10, fontSize: 13 }}>
            Enriched {result.enriched}
            {result.phoneRequested > 0 && `, ${result.phoneRequested} phone lookup(s) in progress (arriving shortly)`}
            {result.notFound > 0 && `, ${result.notFound} not found`}
            {result.skipped > 0 && `, ${result.skipped} already enriched (skipped — no credits spent)`}
            {result.errors > 0 && `, ${result.errors} error(s)`}
            {result.invalid?.length > 0 && ` · ${result.invalid.length} invalid URL(s) ignored`}
            {result.duplicates?.length > 0 && ` · ${result.duplicates.length} duplicate(s) collapsed`}
          </div>
        )}

        {/* View toggle + search */}
        {contacts.length > 0 && (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: 6 }}>
              <button onClick={() => setView('contacts')} style={{ ...modePill, ...(view === 'contacts' ? modePillActive : {}) }}>
                <Users size={13} /> All contacts
              </button>
              <button onClick={() => setView('company')} style={{ ...modePill, ...(view === 'company' ? modePillActive : {}) }}>
                <Building2 size={13} /> By company
              </button>
              <button onClick={() => setView('spoc')} style={{ ...modePill, ...(view === 'spoc' ? modePillActive : {}) }}>
                <Star size={13} /> Primary SPOCs{spocCount ? ` · ${spocCount}` : ''}
              </button>
            </div>
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search by name, company, or email…"
              style={{ flex: '1 1 220px', maxWidth: 360, padding: '8px 12px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, boxSizing: 'border-box' }}
            />
            {spocCount > 0 && view !== 'spoc' ? (
              <button
                type="button"
                onClick={() => setSpocOnly(v => !v)}
                aria-pressed={spocOnly}
                title="Show only the primary contact for each company"
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                  padding: '6px 11px', fontSize: 12.5, fontFamily: 'var(--font-sans)',
                  fontWeight: spocOnly ? 700 : 500, whiteSpace: 'nowrap',
                  border: `1px solid ${spocOnly ? 'var(--accent)' : 'var(--border)'}`,
                  borderRadius: 999, cursor: 'pointer',
                  background: spocOnly ? 'var(--accent-bg)' : 'var(--surface)',
                  color: spocOnly ? 'var(--accent-text)' : 'var(--text-2)',
                }}
              >
                <Star size={12} fill={spocOnly ? 'currentColor' : 'none'} aria-hidden="true" />
                Primary SPOCs only
              </button>
            ) : null}
            {importantCount > 0 ? (
              <button
                type="button"
                onClick={() => setImportantOnly(v => !v)}
                aria-pressed={importantOnly}
                title="Show only contacts marked important"
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                  padding: '6px 11px', fontSize: 12.5, fontFamily: 'var(--font-sans)',
                  fontWeight: importantOnly ? 700 : 500, whiteSpace: 'nowrap',
                  border: `1px solid ${importantOnly ? 'var(--accent)' : 'var(--border)'}`,
                  borderRadius: 999, cursor: 'pointer',
                  background: importantOnly ? 'var(--accent-bg)' : 'var(--surface)',
                  color: importantOnly ? 'var(--accent-text)' : 'var(--text-2)',
                }}
              >
                <Bookmark size={12} fill={importantOnly ? 'currentColor' : 'none'} aria-hidden="true" />
                Important · {importantCount}
              </button>
            ) : null}
          </div>
        )}

        {/* Contacts / company views.
            `loading` is checked FIRST: without it an in-flight fetch falls
            through to "No enriched contacts yet", which asserts something we do
            not yet know. */}
        {loading ? (
          <div>
            <LoadingStatus>Loading contacts…</LoadingStatus>
            <SkeletonRows rows={8} cols={4} />
          </div>
        ) : filteredContacts.length === 0 ? (
          <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-3)', fontSize: 14 }}>
            {contacts.length === 0 ? 'No enriched contacts yet.' : 'No contacts match your search.'}
          </div>
        ) : view === 'spoc' && spocCount === 0 ? (
          <div style={{
            display: 'flex', flexDirection: 'column', alignItems: 'center',
            justifyContent: 'center', gap: 10, padding: '56px 24px', textAlign: 'center',
          }}>
            <Star size={24} aria-hidden="true" style={{ color: 'var(--text-3)' }} />
            <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text)' }}>
              No primary contacts yet
            </div>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-2)', maxWidth: 380, lineHeight: 1.6 }}>
              Star a contact on the All contacts tab to mark them as the person
              the committee deals with at that company. One per company.
            </p>
          </div>
        ) : view === 'contacts' || view === 'spoc' ? (
          <>
            <div style={{ fontSize: 12, color: 'var(--text-3)' }}>
              Showing {(contactPage - 1) * CONTACTS_PER_PAGE + 1}–{Math.min(contactPage * CONTACTS_PER_PAGE, filteredContacts.length)} of {filteredContacts.length}
            </div>
            <div key={contactPage} className="outreach-page-fade" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 260px), 1fr))', gap: 14 }}>
              {pagedContacts.map(c => (
                <ContactCard
                  key={c.id}
                  c={c}
                  copiedKey={copiedId}
                  onCopy={copyText}
                  onMarkSpoc={markSpoc}
                  onMarkImportant={markImportant}
                  canMark={canEnrich}
                />
              ))}
            </div>
            {contactTotalPages > 1 && (
              <div style={{ display: 'flex', gap: 6, justifyContent: 'center', alignItems: 'center', marginTop: 4, flexWrap: 'wrap' }}>
                <Btn size="sm" variant="ghost" disabled={contactPage <= 1} onClick={() => goToPage(contactPage - 1)}>Prev</Btn>
                {pageWindow(contactPage, contactTotalPages, 10).map((pg, i) => (
                  pg === '…' ? (
                    <span key={`e${i}`} style={{ fontSize: 12, color: 'var(--text-3)', padding: '0 2px', minWidth: 20, textAlign: 'center' }}>…</span>
                  ) : (
                    <button
                      key={pg}
                      onClick={() => goToPage(pg)}
                      style={{
                        minWidth: 32, height: 32, padding: '0 8px', borderRadius: 8, cursor: 'pointer',
                        fontSize: 12.5, fontVariantNumeric: 'tabular-nums', fontFamily: 'var(--font-sans)',
                        border: `1px solid ${pg === contactPage ? 'var(--accent)' : 'var(--border)'}`,
                        background: pg === contactPage ? 'var(--accent)' : 'var(--surface)',
                        color: pg === contactPage ? '#fff' : 'var(--text-2)',
                        fontWeight: pg === contactPage ? 700 : 500,
                        transition: 'background 0.12s ease, border-color 0.12s ease',
                      }}
                    >{pg}</button>
                  )
                ))}
                <Btn size="sm" variant="ghost" disabled={contactPage >= contactTotalPages} onClick={() => goToPage(contactPage + 1)}>Next</Btn>
              </div>
            )}
          </>
        ) : (
          /* By-company view: company rows with counts; click to expand contacts */
          <>
            {/* Sort + A-Z strip. 3,422 companies sorted by contact count can
                only be searched, never browsed — there was no way to answer
                "do we know anyone at Tata" short of scrolling the whole list. */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  onClick={() => setCompanySort('count')}
                  aria-pressed={companySort === 'count'}
                  style={sortPill(companySort === 'count')}
                >Most contacts</button>
                <button
                  type="button"
                  onClick={() => setCompanySort('name')}
                  aria-pressed={companySort === 'name'}
                  style={sortPill(companySort === 'name')}
                >A–Z</button>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-3)' }}>
                {companyInitialFilter
                  ? <>{visibleCompanyGroups.length} of {companyGroups.length} companies</>
                  : <>{companyGroups.length} compan{companyGroups.length === 1 ? 'y' : 'ies'} · {filteredContacts.length} contacts</>}
              </div>
            </div>

            {initials.length > 1 && (
              <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  onClick={() => setCompanyInitialFilter(null)}
                  aria-pressed={companyInitialFilter === null}
                  style={letterPill(companyInitialFilter === null)}
                >All</button>
                {initials.map(({ initial, count }) => (
                  <button
                    key={initial}
                    type="button"
                    onClick={() => setCompanyInitialFilter(companyInitialFilter === initial ? null : initial)}
                    aria-pressed={companyInitialFilter === initial}
                    title={`${count} compan${count === 1 ? 'y' : 'ies'}`}
                    style={letterPill(companyInitialFilter === initial)}
                  >{initial}</button>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {visibleCompanyGroups.map(g => {
                const open = expandedCompany === g.company
                return (
                  <div key={g.company} style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', background: 'var(--surface)', overflow: 'hidden' }}>
                    <button
                      onClick={() => setExpandedCompany(open ? null : g.company)}
                      style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'var(--font-sans)', textAlign: 'left' }}
                    >
                      {open ? <ChevronDown size={15} style={{ flexShrink: 0, color: 'var(--text-3)' }} /> : <ChevronRight size={15} style={{ flexShrink: 0, color: 'var(--text-3)' }} />}
                      <Building2 size={14} style={{ flexShrink: 0, color: 'var(--text-3)' }} />
                      <span style={{ flex: 1, fontSize: 13.5, fontWeight: 600, color: 'var(--text)' }}>{g.company}</span>
                      {/* Who owns the relationship. Visible to every role;
                          only the committee can change it. */}
                      <OwnerChip
                        owners={owners}
                        company={g.company}
                        canAssign={canEnrich}
                        onOpen={() => setOwnerFor(ownerFor_ === g.company ? null : g.company)}
                      />
                      <Badge color="blue">{g.count}</Badge>
                    </button>
                    {ownerFor_ === g.company && (
                      <div style={{ borderTop: '1px solid var(--border)', padding: 12, background: 'var(--surface2)' }}>
                        <OwnerPanel
                          company={g.company}
                          owners={owners}
                          people={assignablePeople}
                          onClose={() => setOwnerFor(null)}
                        />
                      </div>
                    )}
                    {open && (
                      <div style={{ borderTop: '1px solid var(--border)', padding: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 260px), 1fr))', gap: 14, background: 'var(--surface2)' }}>
                        {g.contacts.map(c => (
                          <ContactCard
                  key={c.id}
                  c={c}
                  copiedKey={copiedId}
                  onCopy={copyText}
                  onMarkSpoc={markSpoc}
                  onMarkImportant={markImportant}
                  canMark={canEnrich}
                />
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>

      {/* Typed confirmation before spending credits */}
      <Modal open={confirmOpen} onClose={() => setConfirmOpen(false)} title="Confirm enrichment" width={460}>
        <div style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.7 }}>
          <p style={{ margin: '0 0 12px' }}>You're about to enrich <strong style={{ color: 'var(--text)' }}>{uniqueCount}</strong> LinkedIn profile{uniqueCount === 1 ? '' : 's'}.</p>
          <div style={{ background: 'var(--surface2)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', padding: 12, marginBottom: 12 }}>
            <div>Email lookups: <strong>{uniqueCount}</strong> (≈{uniqueCount} credit{uniqueCount === 1 ? '' : 's'})</div>
            {wantPhone && (
              <div style={{ marginTop: 4 }}>
                Phone reveals: up to <strong>{Math.min(uniqueCount, phonesRemaining)}</strong> (8 credits each → up to <strong>{Math.min(uniqueCount, phonesRemaining) * 8}</strong> credits)
              </div>
            )}
            <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--border)', fontWeight: 700, color: 'var(--text)' }}>
              Worst-case total: ~{worstCaseCredits} credits
            </div>
          </div>
          <p style={{ margin: '0 0 4px', fontSize: 12, color: 'var(--text-3)' }}>
            Already-enriched contacts are skipped automatically (no credits). Credits are only charged when Apollo finds a match.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
          <Btn onClick={() => setConfirmOpen(false)}>Cancel</Btn>
          <Btn variant="primary" onClick={runEnrichment}><Sparkles size={13} /> Confirm &amp; Enrich</Btn>
        </div>
      </Modal>
    </div>
  )
}

/**
 * Phone reveals requested today, per person.
 *
 * phoneByUserDay holds reveals RESERVED and still outstanding — the server
 * adds granted slots up front and decrements the unused ones once Apollo
 * answers. So this is "requested", never "used"; delivered phones are counted
 * separately as lifetime credits. Same wording as Analytics → Apollo usage.
 *
 * Phones only in this version: email spend would need a listener over the
 * whole apollo_enrich audit log, and this page already carries a very large
 * contacts listener.
 */
function PhoneRevealsToday({ tally, committed, remaining, defaultOpen = false }) {
  const { rows, peopleCount, atCapCount } = tally
  const severity = budgetSeverity(remaining, DAILY_PHONE_BUDGET)
  const budgetColor = severity === 'critical' ? 'var(--red-text)'
    : severity === 'warn' ? 'var(--amber-text)' : 'var(--text-2)'
  const peak = Math.max(DAILY_PHONE_PER_USER, ...rows.map(r => r.count))

  return (
    <CollapsibleCard
      icon={Phone}
      title="Phone reveals today"
      defaultOpen={defaultOpen}
      changedCount={atCapCount}
      badgeLabel="at cap"
      badgeColor="red"
      subtitle={
        <span style={{ color: 'var(--text-2)' }}>
          <strong style={{ color: 'var(--text)', fontWeight: 'var(--weight-semibold)', fontVariantNumeric: 'tabular-nums' }}>
            {committed} / {DAILY_PHONE_BUDGET}
          </strong>
          {' '}phone reveals requested today{' · '}
          <strong style={{ color: 'var(--text)', fontWeight: 'var(--weight-semibold)', fontVariantNumeric: 'tabular-nums' }}>
            {peopleCount}
          </strong>
          {' '}{peopleCount === 1 ? 'person' : 'people'}
        </span>
      }
    >
      {rows.length === 0 ? (
        <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-2)' }}>
          No phone reveals requested today.
        </div>
      ) : (
        <div>
          {rows.map(r => (
            <div
              key={r.uid}
              className="reveal-row"
              style={{
                display: 'grid', gridTemplateColumns: 'minmax(0,1.6fr) 70px minmax(60px,1fr) 80px',
                alignItems: 'center', gap: 10,
                padding: '7px 0', borderBottom: '1px solid var(--border)',
                // The bar column is dropped under 560px — see index.css. It is
                // decorative (the count sits beside it), and on a phone the
                // name needs that width far more than a progress bar does.
              }}
            >
              <span
                title={r.name}
                style={{
                  fontSize: 'var(--text-sm)', color: 'var(--text)',
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}
              >
                {r.name}
              </span>
              <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-2)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                {r.count}<span style={{ color: 'var(--text-3)' }}>/{DAILY_PHONE_PER_USER}</span>
              </span>
              {/* Decorative: the same numbers are in the cell to its left. */}
              <span aria-hidden="true" className="reveal-bar" style={{ display: 'flex', height: 6, borderRadius: 3, overflow: 'hidden', background: 'var(--surface2)' }}>
                <span style={{
                  width: `${Math.min(100, (r.count / peak) * 100)}%`,
                  background: r.atCap ? 'var(--red-text)' : r.nearCap ? 'var(--amber)' : 'var(--accent)',
                }} />
              </span>
              <span style={{ fontSize: 'var(--text-xs)', textAlign: 'right', whiteSpace: 'nowrap' }}>
                {r.atCap
                  ? <span style={{ color: 'var(--red-text)' }} title={`Reached the ${DAILY_PHONE_PER_USER}/day personal cap`}>at cap</span>
                  : r.nearCap
                    ? <span style={{ color: 'var(--amber-text)' }}>near cap</span>
                    : <span style={{ color: 'var(--text-3)' }}>—</span>}
              </span>
            </div>
          ))}

          <div style={{ marginTop: 10, fontSize: 'var(--text-sm)', color: budgetColor, fontVariantNumeric: 'tabular-nums' }}>
            {remaining} of {DAILY_PHONE_BUDGET} reveals left account-wide today
            {severity === 'critical' ? ' — almost gone' : severity === 'warn' ? ' — running low' : ''}
          </div>

          <p style={{ margin: '8px 0 0', fontSize: 'var(--text-xs)', color: 'var(--text-3)', lineHeight: 1.5, maxWidth: 620 }}>
            Phone reveals only — these are reveals requested today and not yet resolved, which is
            what the daily cap counts. For per-person email and phone spend over time, see
            Analytics → Apollo usage.
          </p>
        </div>
      )}
    </CollapsibleCard>
  )
}

// Clean, labelled, copy-ready block of a contact's details — only fields that
// are actually present are included.
function buildContactText(c) {
  const lines = []
  if (c.name)    lines.push(`Name: ${c.name}`)
  if (c.title)   lines.push(`Title: ${c.title}`)
  if (c.company) lines.push(`Company: ${c.company}`)
  if (c.email)   lines.push(`Email: ${c.email}`)
  if (c.phone)   lines.push(`Phone: ${c.phone}`)
  if (c.location) lines.push(`Location: ${c.location}`)
  if (c.linkedinUrl) lines.push(`LinkedIn: ${c.linkedinUrl}`)
  if (c.enrichedBy?.email) lines.push(`Extracted by: ${c.enrichedBy.email}`)
  return lines.join('\n')
}

function ContactCard({ c, copiedKey, onCopy, onMarkSpoc, onMarkImportant, canMark }) {
  const initials = (c.name || '?').split(/\s+/).map(w => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase()
  const confColor = CONFIDENCE_COLOR[c.matchConfidence] || 'gray'
  const allKey = `all:${c.id}`
  const emailKey = `email:${c.id}`

  return (
    <div style={{
      // A primary SPOC gets an accent rule and a tinted edge, NOT a full-row
      // wash: a filled background reads as a warning, which is how
      // do-not-contact is shown elsewhere.
      border: '1px solid var(--border)',
      borderLeft: c.isPrimarySpoc ? '3px solid var(--accent)' : '1px solid var(--border)',
      borderRadius: 'var(--radius)',
      background: c.isPrimarySpoc ? 'var(--accent-bg)' : 'var(--surface)',
      padding: 14, display: 'flex', flexDirection: 'column', gap: 10,
    }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
        <div style={{ width: 38, height: 38, borderRadius: '50%', background: 'var(--accent-bg)', color: 'var(--accent-dark)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 700, flexShrink: 0 }}>
          {initials}
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 4, minWidth: 0 }}>
            <span
              title={c.name || 'Unnamed'}
              style={{
                // flex:1 + minWidth:0 so the name CLAIMS the row instead of
                // being the only thing that shrinks. It was collapsing to
                // "Pra…" because the stars, Copy and badge all held width
                // while the name had none of its own.
                flex: '1 1 auto', minWidth: 0,
                fontSize: 14, fontWeight: 700, color: 'var(--text)',
                lineHeight: 1.25,
                // Wrap to a second line rather than truncate: a contact card
                // whose contact cannot be read is not a contact card.
                display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
                overflow: 'hidden', wordBreak: 'break-word',
              }}
            >
              {c.name || 'Unnamed'}
            </span>
            {canMark ? (
              <button
                type="button"
                onClick={() => onMarkSpoc(c, !c.isPrimarySpoc)}
                aria-pressed={!!c.isPrimarySpoc}
                title={c.isPrimarySpoc
                  ? `Remove as primary contact for ${c.company || 'this company'}`
                  : `Make primary contact for ${c.company || 'this company'}`}
                aria-label={c.isPrimarySpoc ? 'Remove as primary SPOC' : 'Mark as primary SPOC'}
                style={{
                  display: 'flex', padding: 2, border: 'none', background: 'transparent',
                  cursor: 'pointer', flexShrink: 0,
                  color: c.isPrimarySpoc ? 'var(--amber-text)' : 'var(--text-3)',
                }}
              >
                <Star size={14} fill={c.isPrimarySpoc ? 'currentColor' : 'none'} aria-hidden="true" />
              </button>
            ) : c.isPrimarySpoc ? (
              <Star size={13} fill="currentColor" aria-hidden="true"
                style={{ color: 'var(--amber-text)', flexShrink: 0 }} />
            ) : null}

            {canMark ? (
              <button
                type="button"
                onClick={() => onMarkImportant(c, !c.isImportant)}
                aria-pressed={!!c.isImportant}
                title={c.isImportant ? 'Remove from important contacts' : 'Mark as an important contact'}
                aria-label={c.isImportant ? 'Remove from important' : 'Mark as important'}
                style={{
                  display: 'flex', padding: 2, border: 'none', background: 'transparent',
                  cursor: 'pointer', flexShrink: 0,
                  color: c.isImportant ? 'var(--accent)' : 'var(--text-3)',
                }}
              >
                <Bookmark size={13} fill={c.isImportant ? 'currentColor' : 'none'} aria-hidden="true" />
              </button>
            ) : c.isImportant ? (
              <Bookmark size={12} fill="currentColor" aria-hidden="true"
                style={{ color: 'var(--accent)', flexShrink: 0 }} />
            ) : null}
          </div>
          {c.title && (
            <div
              title={c.title}
              style={{
                fontSize: 12, color: 'var(--text-3)', lineHeight: 1.3,
                // "Chief Executi…" tells a reader nothing. Two lines, then
                // clamp — the seniority is usually in the first few words.
                display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
                overflow: 'hidden', wordBreak: 'break-word',
              }}
            >
              {c.title}
            </div>
          )}
        </div>
      </div>

      {/* Copy and the match badge used to share the NAME's line, where they
          held fixed width and squeezed it to "Pra…". They are secondary to
          knowing who the person is, so they get their own row. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <button
          onClick={() => onCopy(allKey, buildContactText(c))}
          title="Copy all details"
          style={{
            display: 'flex', alignItems: 'center', gap: 4, background: 'none', cursor: 'pointer',
            border: '1px solid var(--border)', borderRadius: 6, padding: '3px 7px',
            fontSize: 11, fontWeight: 600, color: copiedKey === allKey ? 'var(--green-text)' : 'var(--text-2)',
            fontFamily: 'var(--font-sans)',
          }}
        >
          {copiedKey === allKey ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy</>}
        </button>
        <Badge color={confColor}>{c.matchConfidence || 'n/a'}</Badge>
      </div>

      {/* Company — the key outreach field: its own line, always fully shown (wraps, never clipped) */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
        <Building2 size={14} style={{ flexShrink: 0, marginTop: 1, color: 'var(--text-3)' }} />
        <span>{c.company || <span style={{ fontWeight: 400, color: 'var(--text-3)' }}>Company not found</span>}</span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 }}>
        {c.email ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-2)' }}>
            <Mail size={13} style={{ flexShrink: 0 }} />
            <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.email}</span>
            <button onClick={() => onCopy(emailKey, c.email)} title="Copy email" style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)', display: 'flex', padding: 2 }}>
              {copiedKey === emailKey ? <Check size={13} color="var(--green-text)" /> : <Copy size={13} />}
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-3)' }}><Mail size={13} /> No email found</div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-2)' }}>
          <Phone size={13} style={{ flexShrink: 0 }} />
          {c.phone ? <span>{c.phone}</span>
            : c.phoneStatus === 'pending' ? <span style={{ color: 'var(--amber-text)' }}>Phone arriving…</span>
            : c.phoneStatus === 'none' ? <span style={{ color: 'var(--text-3)' }}>No mobile on file</span>
            : <span style={{ color: 'var(--text-3)' }}>Phone not requested</span>}
          {c.phone && (
            <button onClick={() => onCopy(`phone:${c.id}`, c.phone)} title="Copy phone" style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)', display: 'flex', padding: 2 }}>
              {copiedKey === `phone:${c.id}` ? <Check size={13} color="var(--green-text)" /> : <Copy size={13} />}
            </button>
          )}
        </div>

        {c.location && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-3)' }}>
            <MapPin size={13} style={{ flexShrink: 0 }} /> {c.location}
          </div>
        )}
      </div>

      <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
        {c.linkedinUrl && (
          <a href={c.linkedinUrl} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: 4, textDecoration: 'none' }}>
            <ExternalLink size={12} /> LinkedIn profile
          </a>
        )}
        {c.enrichedBy?.email && (
          <div style={{ fontSize: 10.5, color: 'var(--text-3)', borderTop: '1px solid var(--border)', paddingTop: 6, display: 'flex', alignItems: 'center', gap: 4 }}>
            <UserCheck size={11} style={{ flexShrink: 0 }} />
            Extracted by {c.enrichedBy.email.split('@')[0]}
          </div>
        )}
      </div>
    </div>
  )
}

const modePill = {
  display: 'flex', alignItems: 'center', gap: 5, padding: '5px 12px', borderRadius: 8,
  fontSize: 12.5, fontWeight: 600, cursor: 'pointer', border: '1px solid var(--border)',
  background: 'var(--surface)', color: 'var(--text-2)', fontFamily: 'var(--font-sans)',
}
const modePillActive = { background: 'var(--accent-bg)', color: 'var(--accent-dark)', border: '1px solid color-mix(in srgb, var(--accent) 50%, transparent)' }

// Sort toggle in the by-company view. Reuses the modePill shape so it reads as
// the same family of control as the All contacts / By company / SPOC tabs.
const sortPill = (active) => ({
  ...modePill,
  padding: '4px 10px',
  fontSize: 12,
  ...(active ? modePillActive : {}),
})

// One letter of the A-Z strip. Deliberately small and square: there can be 27
// of these, and they are a navigation aid rather than primary controls.
const letterPill = (active) => ({
  minWidth: 24, height: 24, padding: '0 5px',
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  borderRadius: 6, cursor: 'pointer', fontFamily: 'var(--font-sans)',
  fontSize: 11.5, fontWeight: active ? 700 : 500,
  border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
  background: active ? 'var(--accent-bg)' : 'var(--surface)',
  color: active ? 'var(--accent-dark)' : 'var(--text-2)',
})

const fieldLabel = { display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 4 }
const fieldInput = {
  width: '100%', padding: '8px 10px', borderRadius: 'var(--radius-sm)',
  border: '1px solid var(--border)', background: 'var(--surface2)', color: 'var(--text)',
  fontSize: 13, fontFamily: 'var(--font-sans)', boxSizing: 'border-box',
}
