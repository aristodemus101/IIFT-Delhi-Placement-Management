// Alum Base — pure helpers.
//
// No Firebase imports: everything here is a pure function over plain data, so
// it unit-tests without mocking the SDK and can be reused by the seed script
// (node) and the UI (browser) alike. Firestore access lives in useAlumni.js.

// ── Call statuses ────────────────────────────────────────────────────────────
// Ten statuses. An alum's overall status is the STRONGEST across all their
// call-log entries, strongest first (build prompt §"Call statuses").
export const CALL_STATUSES = [
  'Do not contact',
  'Not interested',
  'Positive',
  'Spoke',
  'Asked for mail',
  'Call back',
  'Messaged',
  'Wrong / no number',
  'Did not pick up',
  'Not called yet',
]

// Badge colour per status, using the palette Badge already supports.
export const CALL_STATUS_COLOR = {
  'Do not contact': 'red',
  'Not interested': 'red',
  'Positive': 'green',
  'Spoke': 'green',
  'Asked for mail': 'blue',
  'Call back': 'amber',
  'Messaged': 'blue',
  'Wrong / no number': 'gray',
  'Did not pick up': 'amber',
  'Not called yet': 'gray',
}

const STATUS_RANK = new Map(CALL_STATUSES.map((s, i) => [s, i]))

/**
 * The strongest status across a set of call-log entries.
 * Returns '' when there is no call information at all — distinct from
 * 'Not called yet', which is a status somebody actually recorded.
 */
export function overallCallStatus(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return ''
  let best = null
  let bestRank = Infinity
  for (const e of entries) {
    const status = typeof e === 'string' ? e : e?.status
    const rank = STATUS_RANK.get(status)
    if (rank === undefined) continue
    if (rank < bestRank) { bestRank = rank; best = status }
  }
  return best || ''
}

// ── Normalisation ────────────────────────────────────────────────────────────
export const clean = (v) =>
  String(v ?? '').replace(/\s+/g, ' ').replace(/^["'\s]+|["'\s]+$/g, '').trim()

const PLACEHOLDERS = new Set([
  'na', 'n/a', 'nil', 'none', '-', '--', 'null', 'undefined', 'not available',
  'not applicable', '.', 'xx', 'xxx', '0',
])

/** Treat sheet placeholders as empty so they never reach the UI as data. */
export const isBlank = (v) => {
  const s = clean(v).toLowerCase()
  return s === '' || PLACEHOLDERS.has(s)
}

export const orNull = (v) => (isBlank(v) ? null : clean(v))

/**
 * Indian mobile numbers as 10 digits (strip +91 / leading 0), so a number
 * written five different ways still matches itself.
 * Returns '' when the value cannot be a mobile number.
 */
export function normalisePhone(v) {
  const digits = String(v ?? '').replace(/\D/g, '')
  if (!digits) return ''
  let d = digits
  if (d.length > 10 && d.startsWith('91')) d = d.slice(2)
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1)
  if (d.length > 10) d = d.slice(-10)
  return d.length === 10 ? d : ''
}

/** Split a multi-value cell ("a, b") into normalised, unique phone numbers. */
export function parsePhones(v) {
  if (isBlank(v)) return []
  return [...new Set(
    String(v).split(/[,;/|]+/).map(normalisePhone).filter(Boolean)
  )]
}

export const normaliseEmail = (v) => {
  const s = clean(v).toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : ''
}

export function parseEmails(v) {
  if (isBlank(v)) return []
  return [...new Set(
    String(v).split(/[,;/|\s]+/).map(normaliseEmail).filter(Boolean)
  )]
}

/** The handle after linkedin.com/in/ — the most reliable identity key. */
export function linkedinHandle(url) {
  const s = clean(url).toLowerCase()
  if (!s) return ''
  const m = s.match(/linkedin\.com\/in\/([^/?#\s]+)/)
  return m ? decodeURIComponent(m[1]).replace(/\/+$/, '') : ''
}

export function normaliseLinkedin(url) {
  const s = clean(url)
  if (!s) return null
  const handle = linkedinHandle(s)
  if (handle) return `https://www.linkedin.com/in/${handle}`
  if (/^https?:\/\//i.test(s)) return s
  return /linkedin\.com/i.test(s) ? `https://${s.replace(/^\/+/, '')}` : null
}

// ── Program / batch ──────────────────────────────────────────────────────────
// The source workbook encodes both in one `Label` cell, e.g.
// "MBA (IB) 2016", "EPGDIB 1989;  MP(IB) 1989", "EPGD - International Marketing 2012".
const PROGRAM_PATTERNS = [
  [/MBA\s*\(\s*IB\s*\)/i, 'MBA (IB)'],
  [/MBA\s*\(\s*BA\s*\)/i, 'MBA (BA)'],
  [/EPGDIB/i, 'EPGDIB'],
  [/EPGDIS/i, 'EPGDIS'],
  [/EPGDF/i, 'EPGDF'],
  [/MP\s*\(\s*IB\s*\)/i, 'MP (IB)'],
  [/EPGD[^0-9;]*/i, 'EPGD'],
  [/PGDBM/i, 'PGDBM'],
  [/\bMA\b/i, 'MA'],
]

/**
 * Pull { program, batch } out of a Label cell.
 * A Label can list several programmes; we take the FIRST, which is the one the
 * workbook orders as primary. Year must be a plausible 4-digit passing year.
 */
export function parseLabel(label) {
  const s = clean(label)
  if (!s) return { program: null, batch: null }
  const first = s.split(';')[0]
  let program = null
  for (const [re, name] of PROGRAM_PATTERNS) {
    if (re.test(first)) { program = name; break }
  }
  const years = (first.match(/\b(19|20)\d{2}\b/g) || []).map(Number)
  const batch = years.length ? Math.max(...years) : null
  return {
    program,
    batch: batch && batch >= 1960 && batch <= 2100 ? batch : null,
  }
}

/** Fall back to the Course End Year column when Label has no year. */
export function parseBatchYear(v) {
  const n = Number(clean(v))
  return Number.isInteger(n) && n >= 1960 && n <= 2100 ? n : null
}

// ── Identity ─────────────────────────────────────────────────────────────────
export const nameSlug = (name) =>
  clean(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)

/**
 * A short, stable hash — used to disambiguate people who share a name and
 * batch. djb2: tiny, dependency-free, and deterministic across runs, which is
 * all that is required (this is an identity key, not a security digest).
 */
export function shortHash(input) {
  let h = 5381
  const s = String(input || '')
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0
  return h.toString(36).slice(0, 7)
}

/**
 * Permanent document id. IDs never change once assigned (build prompt rule),
 * so this must be deterministic: re-running the seed maps a row to the same id.
 *
 * Priority:
 *  1. LinkedIn handle — the strongest identity signal.
 *  2. name + batch + a hash of the primary email.
 *  3. name + batch alone.
 *
 * Why email is in the key: in the source workbook 521 name+batch pairs are
 * shared, and 421 of those are DIFFERENT PEOPLE (many records hold only a
 * first name, so "Abhijeet 1997" legitimately describes several alumni).
 * Keying on name+batch alone would collapse them and silently lose ~421
 * records. Email is the only field that separates them, so it participates in
 * the id — hashed, so no address is ever exposed in a document path.
 */
export function alumniId({ linkedin, name, batch, email }) {
  const handle = linkedinHandle(linkedin)
  if (handle) return `li-${handle.replace(/[^a-z0-9_-]/g, '')}`.slice(0, 120)

  const base = `n-${nameSlug(name) || 'unknown'}-${batch || 'na'}`
  const primary = Array.isArray(email) ? email[0] : normaliseEmail(email)
  if (primary) return `${base}-${shortHash(primary)}`.slice(0, 120)
  return base.slice(0, 120)
}

// ── Search ───────────────────────────────────────────────────────────────────
/**
 * The precomputed, lower-cased haystack for the list search.
 *
 * SECURITY: phone and email are deliberately EXCLUDED. A user without
 * alum.contacts must not be able to find someone by number even by brute
 * force, so contact details never enter this string (docs/ALUM_BASE_PLAN.md §2).
 */
export function buildSearchText(a) {
  return [a.name, a.company, a.role, a.location, a.domain, a.batch, a.program, a.campus]
    .map((v) => clean(v).toLowerCase())
    .filter(Boolean)
    .join(' ')
}

/**
 * Every word must match (AND), in any order, anywhere. Partial words match, so
 * "shar" finds "Sharma". An empty query matches everything.
 */
export function matchesQuery(searchText, query) {
  const words = clean(query).toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const hay = String(searchText || '')
  return words.every((w) => hay.includes(w))
}

// ── Row → record ─────────────────────────────────────────────────────────────
/**
 * Map one `Alumdata` row to the alum record plus its contact details.
 * Contacts come back SEPARATELY because they are stored in a subcollection
 * that rules gate independently — the caller must not merge them.
 */
export function rowToAlumni(row) {
  const name = clean(row['Name'])
  if (!name) return null

  const fromLabel = parseLabel(row['Label'])
  const batch = fromLabel.batch ?? parseBatchYear(row['Course End Year'])
  const linkedin = normaliseLinkedin(row['LinkedIn Link'])

  const phone = parsePhones(row['Mobile Phone No.'])
  const email = [
    ...parseEmails(row['email_id']),
    ...parseEmails(row['Secondary Email']),
  ]
  const uniqueEmail = [...new Set(email)]

  const record = {
    name,
    batch,
    program: fromLabel.program,
    campus: orNull(row['chapter']),
    company: orNull(row['Company']),
    role: orNull(row['Position']),
    domain: orNull(row['Industries Worked In']),
    location: orNull(row['Current Location']),
    linkedin,
    rollNo: orNull(row['Roll No']),
    course: orNull(row['Course']),
    hasPhone: phone.length > 0,
    hasEmail: uniqueEmail.length > 0,
    doNotContact: false,
    callStatus: '',
    commentCount: 0,
    callCount: 0,
    // Old / low confidence: no passing year at all, or older than 25 years.
    oldRecord: !batch || batch < new Date().getFullYear() - 25,
    unverified: false,
    deleted: false,
    source: 'Alum Database (1).xlsx',
  }
  record.searchText = buildSearchText(record)
  // Precomputed sort keys — see cmpKey above.
  record.nameKey = String(record.name || '').toLowerCase()
  record.companyKey = String(record.company || '').toLowerCase()

  return {
    id: alumniId({ linkedin, name, batch, email: uniqueEmail }),
    record,
    phone,
    email: uniqueEmail,
  }
}

// ── Alum cohorts ─────────────────────────────────────────────────────────────
// A cohort is a NAMED RULE over passing year, not a stored group membership.
// Assignment then happens cohort → PC, which is how the committee actually
// divides calling work ("2008 goes to Bobba"), rather than one alum at a time.
//
// Membership is derived, never stored on the alum. That matters: adding an
// alum to a year someone already owns assigns them automatically, with no
// backfill job and nothing to keep in sync.
//
// Shape: { id, label, kind: 'year'|'range'|'unknown', from, to }
//   year    — a single passing year (from === to)
//   range   — inclusive span, for sparse early decades
//   unknown — the 3,561 records with no parseable year. Deliberately
//             assignable: 36% of the base must not be invisible.

export const COHORT_UNKNOWN_ID = 'unknown'

export const cohortIdFor = ({ kind, from, to }) => {
  if (kind === 'unknown') return COHORT_UNKNOWN_ID
  if (kind === 'year' || from === to) return `y${from}`
  return `r${from}-${to}`
}

export const cohortLabelFor = ({ kind, from, to }) => {
  if (kind === 'unknown') return 'Unknown year'
  if (kind === 'year' || from === to) return String(from)
  // A whole decade reads better as "1990s" than "1990–1999".
  if (from % 10 === 0 && to === from + 9) return `${from}s`
  return `${from}–${to}`
}

/** Normalise a cohort definition into its canonical stored form. */
export function makeCohort({ kind, from, to }) {
  if (kind === 'unknown') {
    return { id: COHORT_UNKNOWN_ID, label: 'Unknown year', kind: 'unknown', from: null, to: null }
  }
  const a = Number(from)
  const b = Number(to ?? from)
  const lo = Math.min(a, b)
  const hi = Math.max(a, b)
  const k = lo === hi ? 'year' : 'range'
  const base = { kind: k, from: lo, to: hi }
  return { id: cohortIdFor(base), label: cohortLabelFor(base), ...base }
}

/** Does an alum fall in this cohort? Derived from batch alone. */
export function alumInCohort(alum, cohort) {
  if (!alum || !cohort) return false
  const batch = alum.batch ?? null
  if (cohort.kind === 'unknown') return batch == null
  if (batch == null) return false
  return batch >= cohort.from && batch <= cohort.to
}

/** The cohort an alum belongs to, from a list. First match wins. */
export function cohortForAlum(alum, cohorts) {
  if (!Array.isArray(cohorts)) return null
  return cohorts.find((c) => alumInCohort(alum, c)) || null
}

/**
 * Two cohorts overlap if any year belongs to both — which would make
 * "who owns this alum" ambiguous, so the admin UI must reject it.
 */
export function cohortsOverlap(a, b) {
  if (!a || !b) return false
  if (a.kind === 'unknown' || b.kind === 'unknown') {
    return a.kind === 'unknown' && b.kind === 'unknown'
  }
  return a.from <= b.to && b.from <= a.to
}

/** The first overlapping pair in a set, or null when the set is disjoint. */
export function findCohortOverlap(cohorts) {
  const list = Array.isArray(cohorts) ? cohorts : []
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      if (cohortsOverlap(list[i], list[j])) return [list[i], list[j]]
    }
  }
  return null
}

/**
 * A sensible starting set for this dataset: every year from `recentFrom` on
 * its own (those carry a real calling load), sparse earlier years grouped by
 * decade, plus Unknown.
 */
export function suggestCohorts({ minYear, maxYear, recentFrom = 2000 } = {}) {
  const lo = Number(minYear)
  const hi = Number(maxYear)
  if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo > hi) return []
  const out = []
  const firstDecade = Math.floor(lo / 10) * 10
  for (let d = firstDecade; d < Math.min(recentFrom, hi + 1); d += 10) {
    out.push(makeCohort({ kind: 'range', from: Math.max(d, lo), to: Math.min(d + 9, hi) }))
  }
  for (let y = Math.max(recentFrom, lo); y <= hi; y++) {
    out.push(makeCohort({ kind: 'year', from: y, to: y }))
  }
  out.push(makeCohort({ kind: 'unknown' }))
  return out
}

/**
 * Who owns an alum. MANUAL BEATS COHORT: a per-alum assignment is an explicit
 * human decision, so it overrides the year rule for that alum. The reason is
 * returned too, because the UI must never leave "why is this mine?" ambiguous.
 */
export function resolveAssignment(alum, { manualPcIds = [], cohorts = [], cohortAssignments = {} } = {}) {
  if (Array.isArray(manualPcIds) && manualPcIds.length > 0) {
    return { pcIds: [...manualPcIds], via: 'manual', cohortId: null }
  }
  const cohort = cohortForAlum(alum, cohorts)
  if (cohort) {
    const pcIds = cohortAssignments[cohort.id] || []
    if (pcIds.length > 0) return { pcIds: [...pcIds], via: 'cohort', cohortId: cohort.id }
  }
  return { pcIds: [], via: 'none', cohortId: cohort ? cohort.id : null }
}

// ── List engine: filter → sort → page ────────────────────────────────────────
// Pure, so the expensive work is testable and memoizable outside React. The
// whole dataset is filtered and sorted FIRST; pages are cut afterwards, so a
// result count always reflects the true total, never just the visible page.

export const SORTS = {
  BATCH_DESC: 'batch_desc',
  BATCH_ASC: 'batch_asc',
  NAME_ASC: 'name_asc',
  COMPANY_ASC: 'company_asc',
}

export const SORT_LABELS = {
  [SORTS.BATCH_DESC]: 'Newest batch',
  [SORTS.BATCH_ASC]: 'Oldest batch',
  [SORTS.NAME_ASC]: 'Name A–Z',
  [SORTS.COMPANY_ASC]: 'Company A–Z',
}

export const EMPTY_FILTERS = {
  query: '',
  domain: '',
  company: '',
  program: '',
  campus: '',
  cohortId: '',
  pcId: '',
  callStatus: '',
  batchFrom: '',
  batchTo: '',
  hasPhone: false,
  hasEmail: false,
  hasLinkedin: false,
  hasComments: false,
  hideOld: false,
  hideDnc: false,
  onlyDnc: false,
}

/** How many filters are active — drives the "N filters · Clear all" affordance. */
export function activeFilterCount(f = {}) {
  let n = 0
  for (const [k, v] of Object.entries(f)) {
    if (k === 'query') continue
    const empty = EMPTY_FILTERS[k]
    if (typeof empty === 'boolean') { if (v === true) n++ }
    else if (v !== '' && v != null) n++
  }
  return n
}

// Sorting 10,000 rows with localeCompare costs ~52 ms — enough to drop frames
// on every keystroke. Plain < on a precomputed lower-case key is ~0.9 ms, a
// 56x difference, so rows carry `nameKey`/`companyKey` from the seed and we
// compare those. localeCompare is kept only as the fallback for rows that
// predate the keys, so an un-reseeded document still sorts sensibly.
const cmpKey = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

const cmpText = (a, b) =>
  String(a || '').localeCompare(String(b || ''), undefined, { sensitivity: 'base' })

const nameKeyOf = (a) => a.nameKey ?? String(a.name || '').toLowerCase()
const companyKeyOf = (a) => a.companyKey ?? String(a.company || '').toLowerCase()

const cmpName = (a, b) =>
  (a.nameKey !== undefined && b.nameKey !== undefined)
    ? cmpKey(a.nameKey, b.nameKey)
    : cmpText(a.name, b.name)

/** Blanks always sort last, whichever direction — an empty cell is never "first". */
const cmpBlankLast = (a, b, dir = 1) => {
  const ae = a == null || a === ''
  const be = b == null || b === ''
  if (ae && be) return 0
  if (ae) return 1
  if (be) return -1
  return dir * (a < b ? -1 : a > b ? 1 : 0)
}

/**
 * Filter the whole directory. Every condition is AND, including the search.
 *
 * `pcOwner` maps alumniId → pcIds[] (resolved manual-or-cohort), so the PC
 * filter does not need another pass over assignments.
 */
export function filterAlumni(alumni, filters = {}, { pcOwner = null } = {}) {
  const f = { ...EMPTY_FILTERS, ...filters }
  const words = clean(f.query).toLowerCase().split(/\s+/).filter(Boolean)
  const from = f.batchFrom === '' ? null : Number(f.batchFrom)
  const to = f.batchTo === '' ? null : Number(f.batchTo)

  const out = []
  for (const a of alumni) {
    if (f.onlyDnc && !a.doNotContact) continue
    if (f.hideDnc && a.doNotContact) continue
    if (f.hideOld && a.oldRecord) continue
    if (f.hasPhone && !a.hasPhone) continue
    if (f.hasEmail && !a.hasEmail) continue
    if (f.hasLinkedin && !a.linkedin) continue
    if (f.hasComments && !(a.commentCount > 0)) continue
    if (f.domain && a.domain !== f.domain) continue
    if (f.company && a.company !== f.company) continue
    if (f.program && a.program !== f.program) continue
    if (f.campus && a.campus !== f.campus) continue
    if (f.callStatus === '__any') { if (!a.callStatus) continue }
    else if (f.callStatus === '__none') { if (a.callStatus) continue }
    else if (f.callStatus && a.callStatus !== f.callStatus) continue
    if (from != null && !(a.batch != null && a.batch >= from)) continue
    if (to != null && !(a.batch != null && a.batch <= to)) continue
    if (f.pcId) {
      const owners = pcOwner ? pcOwner(a) : []
      if (f.pcId === '__none') { if (owners.length) continue }
      else if (f.pcId === '__any') { if (!owners.length) continue }
      else if (!owners.includes(f.pcId)) continue
    }
    if (words.length) {
      const hay = a.searchText || ''
      let ok = true
      for (const w of words) { if (!hay.includes(w)) { ok = false; break } }
      if (!ok) continue
    }
    out.push(a)
  }
  return out
}

export function sortAlumni(list, sort = SORTS.BATCH_DESC) {
  const rows = [...list]
  switch (sort) {
    case SORTS.BATCH_ASC:
      return rows.sort((a, b) => cmpBlankLast(a.batch, b.batch, 1) || cmpName(a, b))
    case SORTS.NAME_ASC:
      return rows.sort((a, b) => cmpName(a, b))
    case SORTS.COMPANY_ASC:
      return rows.sort((a, b) =>
        cmpBlankLast(companyKeyOf(a) || null, companyKeyOf(b) || null, 1) || cmpName(a, b))
    case SORTS.BATCH_DESC:
    default:
      // Newest first, blanks last, then name — a stable, predictable default.
      // dir = -1 inverts the VALUE comparison while cmpBlankLast still pushes
      // blanks to the end; swapping the arguments instead would sort blanks
      // first, which is never what a reader wants.
      return rows.sort((a, b) => cmpBlankLast(a.batch, b.batch, -1) || cmpName(a, b))
  }
}

/** Options for a dropdown, with counts, most common first. */
export function facetCounts(alumni, key) {
  const counts = new Map()
  for (const a of alumni) {
    const v = a[key]
    if (v == null || v === '') continue
    counts.set(v, (counts.get(v) || 0) + 1)
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((x, y) => y.count - x.count || cmpKey(String(x.value).toLowerCase(), String(y.value).toLowerCase()))
}

/**
 * Page numbers with ellipsis gaps: always first, last, current and neighbours.
 * Returns numbers and '…' markers.
 */
export function pageList(current, total, span = 1) {
  if (total <= 1) return [1]
  // Up to 7 pages always fit without gaps — an ellipsis that hides one page
  // is pure noise and costs the reader a click.
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const pages = new Set([1, total])
  for (let i = current - span; i <= current + span; i++) {
    if (i >= 1 && i <= total) pages.add(i)
  }
  const sorted = [...pages].sort((a, b) => a - b)
  const out = []
  let prev = 0
  for (const p of sorted) {
    if (prev && p - prev > 1) out.push('…')
    out.push(p)
    prev = p
  }
  return out
}

/** Initials for the avatar — at most two letters, always upper case. */
export function initialsOf(name) {
  const parts = clean(name).split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

// ── URL state ────────────────────────────────────────────────────────────────
// Filters live in the query string so a search is a LINK: a PC can send
// "2016 alumni at Deloitte with a phone number" to a colleague and they open
// the same view. Only non-default values are written, so a plain directory
// URL stays clean.

const URL_KEYS = {
  q: 'query', d: 'domain', co: 'company', pr: 'program', ca: 'campus',
  ch: 'cohortId', pc: 'pcId', cs: 'callStatus', bf: 'batchFrom', bt: 'batchTo',
}
const URL_FLAGS = {
  hp: 'hasPhone', he: 'hasEmail', hl: 'hasLinkedin', hc: 'hasComments',
  ho: 'hideOld', hd: 'hideDnc', od: 'onlyDnc',
}

/** Filters + sort + page -> a query string (no leading '?'). */
export function filtersToParams(filters = {}, { sort, page, pageSize } = {}) {
  const p = new URLSearchParams()
  for (const [short, key] of Object.entries(URL_KEYS)) {
    const v = filters[key]
    if (v !== undefined && v !== null && v !== '') p.set(short, String(v))
  }
  for (const [short, key] of Object.entries(URL_FLAGS)) {
    if (filters[key] === true) p.set(short, '1')
  }
  if (sort && sort !== SORTS.BATCH_DESC) p.set('s', sort)
  if (page && page > 1) p.set('p', String(page))
  if (pageSize && pageSize !== 50) p.set('n', String(pageSize))
  return p.toString()
}

/** The inverse. Unknown params are ignored rather than throwing. */
export function paramsToFilters(search) {
  const p = new URLSearchParams(search || '')
  const filters = { ...EMPTY_FILTERS }
  for (const [short, key] of Object.entries(URL_KEYS)) {
    if (p.has(short)) filters[key] = p.get(short)
  }
  for (const [short, key] of Object.entries(URL_FLAGS)) {
    if (p.get(short) === '1') filters[key] = true
  }
  // The do-not-contact pair are opposites; a hand-edited URL could set both.
  if (filters.onlyDnc) filters.hideDnc = false

  const sort = Object.values(SORTS).includes(p.get('s')) ? p.get('s') : SORTS.BATCH_DESC
  const page = Math.max(1, Number(p.get('p')) || 1)
  const sizes = [25, 50, 100, 200]
  const n = Number(p.get('n'))
  const pageSize = sizes.includes(n) ? n : 50
  return { filters, sort, page, pageSize }
}

// ── Usage bucketing (Apollo Usage analytics) ─────────────────────────────────
// Pure date bucketing, kept here beside the other pure helpers so the
// analytics tab stays declarative and this logic is unit-testable.
//
// All bucketing is in Asia/Kolkata, matching the server-side day key the
// Apollo daily budget resets on — a "day" must mean the same thing in the
// chart as it does in the limit.

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000

/** YYYY-MM-DD in IST for a millisecond timestamp. */
export function istDayKey(ms) {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10)
}

/**
 * The Monday of the IST week containing `ms`, as YYYY-MM-DD.
 * Weeks start Monday: a placement week runs Mon-Sun, and a Sunday-start week
 * would split every working week across two buckets.
 */
export function istWeekKey(ms) {
  const d = new Date(ms + IST_OFFSET_MS)
  const dow = (d.getUTCDay() + 6) % 7   // 0 = Monday
  d.setUTCDate(d.getUTCDate() - dow)
  return d.toISOString().slice(0, 10)
}

/** YYYY-MM in IST. */
export function istMonthKey(ms) {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 7)
}

export const BUCKETERS = { day: istDayKey, week: istWeekKey, month: istMonthKey }

/** How a bucket key reads in the UI. */
export function formatBucket(key, grain) {
  if (!key) return ''
  if (grain === 'month') {
    const [y, m] = key.split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, 1))
      .toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })
  }
  const [y, m, d] = key.split('-').map(Number)
  const label = new Date(Date.UTC(y, m - 1, d))
    .toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  return grain === 'week' ? `w/c ${label}` : label
}

/**
 * Group enrichment entries into { bucket -> { email -> {email, phone, calls} } }.
 *
 * `entries` are audit rows: { at (Timestamp), by: { email }, detail }.
 * `parse` pulls the counts out of the detail string.
 */
export function bucketUsage(entries, grain, parse) {
  const keyOf = BUCKETERS[grain] || istDayKey
  const buckets = new Map()
  for (const e of entries || []) {
    const ms = e.at?.toMillis?.() || 0
    if (!ms) continue
    const { enriched, phoneRequested } = parse(e.detail)
    if (!enriched && !phoneRequested) continue
    const bk = keyOf(ms)
    const who = e.by?.email || e.by?.uid || '(unknown)'
    if (!buckets.has(bk)) buckets.set(bk, new Map())
    const row = buckets.get(bk)
    const cur = row.get(who) || { emails: 0, phones: 0, calls: 0 }
    cur.emails += enriched
    cur.phones += phoneRequested
    cur.calls += 1
    row.set(who, cur)
  }
  return buckets
}

/** Buckets newest first, each with its per-user rows and a bucket total. */
export function bucketRows(buckets) {
  return [...buckets.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([key, row]) => {
      const users = [...row.entries()]
        .map(([email, v]) => ({ email, ...v }))
        .sort((a, b) => (b.emails + b.phones) - (a.emails + a.phones) || b.phones - a.phones)
      const total = users.reduce(
        (acc, u) => ({ emails: acc.emails + u.emails, phones: acc.phones + u.phones, calls: acc.calls + u.calls }),
        { emails: 0, phones: 0, calls: 0 },
      )
      return { key, users, total }
    })
}

// ── Directory shards ─────────────────────────────────────────────────────────
/**
 * WHY SHARDS EXIST. Reading the directory meant 22,427 document reads, because
 * Firestore bills per DOCUMENT and the page needs every row in memory (search
 * is substring + multi-word + order-independent across six fields, which no
 * Firestore query can express — see matchesQuery). Packing the same rows into
 * ~57 documents costs 57 reads for identical data: a 393x cut with search,
 * sort and filters completely untouched.
 *
 * WHY THE SPLIT. A naive snapshot would also freeze the fields the committee
 * changes WHILE WORKING — logging a call, marking do-not-contact, reassigning
 * an alum. Those drive `filterAlumni`, so a PC member would log a call and the
 * "uncalled" filter would keep showing that person until the next
 * regeneration, and two people on one cohort would hand each other stale
 * lists. So:
 *
 *   STATIC  (sharded, regenerated)  name, company, role, batch, program,
 *                                   campus, domain, location, searchText,
 *                                   nameKey, companyKey, hasPhone, hasEmail,
 *                                   linkedin, oldRecord — biographical facts
 *                                   that do not change for a graduated alum.
 *
 *   LIVE    (read per-alum, normal) callStatus, callCount, doNotContact,
 *                                   commentCount, manualPcIds — written during
 *                                   routine calling work. These stay on the
 *                                   alum doc and are read live.
 *
 * NEVER IN A SHARD: phone and email. They live in the `contact` subcollection
 * that rules gate separately (invariants 13/14). buildSearchText already omits
 * them, and SHARD_FIELDS below is an allow-list, so a new PII field cannot
 * reach a shard by being added to the alum record.
 */

/** Allow-list. Anything not named here never enters a shard. */
export const SHARD_FIELDS = [
  'id', 'name', 'company', 'role', 'batch', 'program', 'campus',
  'domain', 'location', 'linkedin', 'rollNo', 'course',
  'hasPhone', 'hasEmail', 'oldRecord', 'unverified',
  'searchText', 'nameKey', 'companyKey',
  // Everything mutable is sharded too, INCLUDING call state. The overlay
  // then only covers alumni edited since the last rebuild (bounded by
  // updatedAt), instead of everyone ever called — which would grow with the
  // campaign until the saving vanished.
  'manualPcIds', 'commentCount', 'callStatus', 'callCount', 'doNotContact',
]

/**
 * Fields the live overlay may OVERRIDE on a shard row. They are also sharded
 * (see SHARD_FIELDS) — the overlay exists only to correct alumni edited since
 * the last rebuild, so its size is bounded by edit rate, not corpus size.
 */
export const LIVE_FIELDS = [
  'callStatus', 'callCount', 'doNotContact', 'commentCount',
]

/** Default rows per shard. 463-byte rows x 400 = ~181 KiB, well under 1 MiB. */
export const SHARD_SIZE = 400

/** Strip an alum record down to the static fields a shard may carry. */
export function toShardRow(record) {
  const out = {}
  for (const k of SHARD_FIELDS) {
    const v = record?.[k]
    if (v !== undefined) out[k] = v
  }
  return out
}

/**
 * Split records into shard payloads. Sorted by id first so the sharding is
 * DETERMINISTIC: the same corpus always produces the same shards, so a
 * regeneration that changes nothing writes nothing.
 */
export function buildShards(records, { size = SHARD_SIZE } = {}) {
  const rows = [...(records || [])]
    .filter(r => r && r.id)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(toShardRow)

  const shards = []
  for (let i = 0; i < rows.length; i += size) {
    shards.push({
      index: shards.length,
      rows: rows.slice(i, i + size),
    })
  }
  return shards
}

/**
 * Rebuild the directory from shards plus the live overlay.
 *
 * `liveById` maps alum id -> the LIVE_FIELDS for that alum. A row with no
 * overlay entry gets the documented defaults rather than `undefined`, so
 * filterAlumni never sees a missing field and silently drop rows.
 */
export function mergeShards(shards, liveById = new Map()) {
  const out = []
  for (const shard of shards || []) {
    for (const row of shard?.rows || []) {
      const live = liveById.get?.(row.id) || liveById[row.id] || null
      out.push({
        ...row,
        // The shard value is the base; the overlay overrides it only for
        // alumni edited since the rebuild. Defaults keep filterAlumni from
        // ever seeing undefined.
        callStatus:   live?.callStatus   ?? row.callStatus   ?? '',
        callCount:    live?.callCount    ?? row.callCount    ?? 0,
        doNotContact: live?.doNotContact ?? row.doNotContact ?? false,
        commentCount: live?.commentCount ?? row.commentCount ?? 0,
        manualPcIds:  row.manualPcIds  ?? [],
      })
    }
  }
  return out
}

/** True if any shard row carries a field it must never hold. */
export function shardLeaksContact(shards) {
  const banned = ['phone', 'phones', 'email', 'emails', 'contact']
  for (const shard of shards || []) {
    for (const row of shard?.rows || []) {
      for (const k of Object.keys(row)) {
        if (banned.includes(k)) return true
      }
    }
  }
  return false
}
