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
