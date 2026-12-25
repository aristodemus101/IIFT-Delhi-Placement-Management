// ── Cross-source company matching ─────────────────────────────────────────────
//
// A SAFE company-name matcher for the cross-source company view
// (intel × outreach contacts × alumni). Pure module: no React, no Firebase.
//
// This deliberately does NOT reuse `fuzzyMatch` (src/lib/intel.js) or
// `strictMatch` (src/pages/intel/CompanyDrawer.jsx). Both are unsafe for this
// purpose — `fuzzyMatch` matches on any shared ≥4-char token (so "Bandhan Bank"
// matches "ICICI Bank"), and `strictMatch` matches on bare substring (so "EY"
// matches "Bulls Eye Nashik Center"). `fuzzyMatch` additionally drives the IIFT
// benchmark and is pinned by tests, so it must not change. New matching work
// belongs here.
//
// The constants and the ORDER OF RULES below are load-bearing: this algorithm
// was validated against live production data (10,786 distinct alumni employers,
// 3,414 outreach contacts, 1,112 intel records). Changing an order comment
// without re-validating reintroduces a measured false positive.

// Two SEPARATE suffix lists, deliberately NOT merged.
//
// LEGAL_SUFFIXES are incorporation boilerplate: they carry no identity, so they
// can be stripped repeatedly and unconditionally ("Accenture Pvt Ltd").
//
// DESCRIPTIVE_SUFFIXES are part of the brand often enough that stripping them
// freely destroys identity. They get stripped at most ONCE, and only when ≥2
// tokens remain. Merging the lists would apply the legal loop to these and
// collapse real names.
const LEGAL_SUFFIXES = new Set([
  'LIMITED', 'LTD', 'PVT', 'PRIVATE', 'INC', 'LLP', 'LLC', 'PLC',
  'CORP', 'CORPORATION', 'COMPANY', 'CO', 'HOLDINGS',
])

const DESCRIPTIVE_SUFFIXES = new Set([
  'GROUP', 'INDIA', 'GLOBAL', 'INTERNATIONAL', 'TECHNOLOGIES', 'TECHNOLOGY',
  'SERVICES', 'SOLUTIONS', 'CONSULTING',
])

// Tokens that identify an industry, not a company. A bare generic token can
// never be a match basis — "Bank" is not a company.
const GENERIC_TOKENS = new Set([
  'BANK', 'CAPITAL', 'FINANCE', 'FINANCIAL', 'MOTORS', 'STEEL', 'PAINTS',
  'HEALTH', 'HEALTHCARE', 'MEDIA', 'RETAIL', 'ENERGY', 'POWER', 'PHARMA',
  'LABS', 'INDUSTRIES', 'ENTERPRISES', 'VENTURES', 'PARTNERS', 'ASSOCIATES',
  'SYSTEMS', 'INFOTECH', 'DIGITAL',
])

// ── Canonicalisation ──────────────────────────────────────────────────────────
// Uppercase, expand &, strip punctuation, then strip trailing noise.
// Idempotent by construction: canonCompany(canonCompany(x)) === canonCompany(x).
export function canonCompany(name) {
  if (name == null) return ''
  let tokens = String(name)
    .toUpperCase()
    .replace(/&/g, ' AND ')
    // Drop a period only where it sits BETWEEN two alphanumerics with no space:
    // that is an abbreviation mark inside one token ("J.P." -> "JP"), not a word
    // separator. A period followed by a space still splits normally, so
    // "Reliance Ltd. India" is unaffected.
    .replace(/(?<=[A-Z0-9])\.(?=[A-Z0-9])/g, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)

  if (tokens.length === 0) return ''

  // 1. Legal suffixes: strip repeatedly ("Pvt Ltd" is two of them).
  //    Guarded at length > 1 so "Limited" alone survives as "LIMITED".
  while (tokens.length > 1 && LEGAL_SUFFIXES.has(tokens[tokens.length - 1])) {
    tokens.pop()
  }

  // 2. Descriptive suffix: strip exactly ONE, and only if >2 tokens (so ≥2
  //    remain afterwards).
  //
  //    WHY capped at one token and gated on >2: a loop here collapsed
  //    "Boston Consulting Group" -> "BOSTON", and made
  //    canonCompany('Tata Technologies') === canonCompany('Tata Group') — an
  //    EXACT-tier false positive. Exact renders unhedged in the UI, so a false
  //    exact is worse than a false weak match. Verified on real data.
  if (tokens.length > 2 && DESCRIPTIVE_SUFFIXES.has(tokens[tokens.length - 1])) {
    tokens.pop()
  }

  // 3. Orphan trailing conjunction, e.g. "Bain & Company" -> "BAIN AND" -> "BAIN".
  while (tokens.length > 1 && tokens[tokens.length - 1] === 'AND') {
    tokens.pop()
  }

  return tokens.join(' ')
}

// Canon with spaces removed — catches "JP Morgan Chase" vs "JPMorganChase".
export function squashCompany(name) {
  return canonCompany(name).replace(/ /g, '')
}

// ── Curated aliases ───────────────────────────────────────────────────────────
// PRE-CANONICALISED pairs: every entry must equal its own canonCompany (pinned
// by test). An alias hit is a curated human claim, not name agreement, so it
// resolves to 'high' and NEVER to 'exact'.
export const COMPANY_ALIASES = [
  ['EY', 'ERNST AND YOUNG'],
  ['PWC', 'PRICEWATERHOUSECOOPERS'],
  ['KPMG', 'KLYNVELD PEAT MARWICK GOERDELER'],
  ['TCS', 'TATA CONSULTANCY'],
  ['BCG', 'BOSTON CONSULTING'],
  ['HUL', 'HINDUSTAN UNILEVER'],
  ['JPMC', 'JP MORGAN CHASE'],
  ['JPM', 'JP MORGAN'],
  ['L AND T', 'LARSEN AND TOUBRO'],
  ['P AND G', 'PROCTER AND GAMBLE'],
  ['RIL', 'RELIANCE INDUSTRIES'],
  ['M AND M', 'MAHINDRA AND MAHINDRA'],
  ['ITC', 'INDIAN TOBACCO'],
  ['SBI', 'STATE BANK'],
  ['HDFC', 'HOUSING DEVELOPMENT FINANCE'],
  ['ICICI', 'INDUSTRIAL CREDIT AND INVESTMENT'],
  ['RBS', 'ROYAL BANK OF SCOTLAND'],
  ['BOA', 'BANK OF AMERICA'],
  // 'MS' and 'DB' were REMOVED after auditing this table against the real
  // corpus: 'MS' matched 6 wrong employers of 7 (MS Lighting Technologies,
  // M.S. Ramaiah University, MS Steel International, MS Overseas...) and 'DB'
  // matched 4 of 6 (DB Schenker, DB Power Electronics, DB-Financial Advisors).
  // Two-letter aliases are too ambiguous to curate safely, and an alias hit is
  // the ONE false positive the tier system cannot flag — it is asserted, not
  // inferred. Anyone searching Morgan Stanley or Deutsche Bank can type the
  // name; rule 8 then matches every real variant. Do not re-add these.
  ['GS', 'GOLDMAN SACHS'],
  ['IBM', 'INTERNATIONAL BUSINESS MACHINES'],
  ['HP', 'HEWLETT PACKARD'],
  ['HPE', 'HEWLETT PACKARD ENTERPRISE'],
  ['GE', 'GENERAL ELECTRIC'],
  ['AMEX', 'AMERICAN EXPRESS'],
  ['TATA MOTORS', 'TELCO'],
  ['BAJAJ FINSERV', 'BAJAJ FINANCIAL'],
  ['DELL', 'DELL EMC'],
  ['ADITYA BIRLA', 'ABG'],
  ['MARUTI', 'MARUTI SUZUKI'],
  ['AMAZON', 'AWS'],
  ['META', 'FACEBOOK'],
  ['ALPHABET', 'GOOGLE'],
  ['AB INBEV', 'ANHEUSER BUSCH INBEV'],
  ['ZS', 'ZS ASSOCIATES'],
  ['EXL', 'EXLSERVICE'],
  ['WNS', 'WORLDWIDE NETWORK'],
  ['TAS', 'TATA ADMINISTRATIVE'],
  ['NTPC', 'NATIONAL THERMAL POWER'],
]

// Bidirectional lookup, built once at module load.
const ALIAS_MAP = new Map()
for (const [a, b] of COMPANY_ALIASES) {
  if (!ALIAS_MAP.has(a)) ALIAS_MAP.set(a, new Set())
  if (!ALIAS_MAP.has(b)) ALIAS_MAP.set(b, new Set())
  ALIAS_MAP.get(a).add(b)
  ALIAS_MAP.get(b).add(a)
}

function isAliasPair(ca, cb) {
  const set = ALIAS_MAP.get(ca)
  return !!set && set.has(cb)
}

function isSingleGeneric(canon) {
  return !canon.includes(' ') && GENERIC_TOKENS.has(canon)
}

// ── Tier classification ───────────────────────────────────────────────────────
// 'weak' is part of the union but is currently UNREACHABLE from matchTier: the
// tier here describes name evidence only, and demotion to 'weak' is an
// index-level decision made in lookupCompany (which knows how ambiguous a
// single-token basis is across the whole corpus). The dead branch is
// intentional — keep 'weak' in the union so callers type against the full set.
export function matchTier(query, candidate) {
  const cq = canonCompany(query)
  const cc = canonCompany(candidate)

  // 1. Nothing to compare.
  if (!cq || !cc) return null

  const sq = squashCompany(query)
  const sc = squashCompany(candidate)

  // 2. Name agreement.
  if (cq === cc || sq === sc) return 'exact'

  // 3. A bare industry token is never a match basis.
  //    MUST come before rule 5 (prefix) — otherwise matchTier('Bank','HDFC Bank')
  //    … is caught by the single-token rule, and matchTier('Capital',
  //    'Capital First') would prefix-match to 'high'. Verified on real data.
  if (isSingleGeneric(cq) || isSingleGeneric(cc)) return null

  // 4. Curated alias — a claim, never name agreement.
  if (isAliasPair(cq, cc)) return 'high'

  // 5. Sub-brand by prefix, both sides long enough for the prefix to mean
  //    something ("Accenture" / "Accenture Strategy").
  if (sq.length >= 6 && sc.length >= 6 && (sq.startsWith(sc) || sc.startsWith(sq))) {
    return 'high'
  }

  const tq = cq.split(' ')
  const tc = cc.split(' ')

  // 6. Short single-token query (acronym territory): it must appear as a WHOLE
  //    token in the candidate. Never falls through to the looser rules below —
  //    substring hits here are what produced ('EY','Bulls Eye Nashik Center').
  if (cq.length <= 4 && tq.length === 1) {
    return tc.includes(cq) ? 'high' : null
  }

  const [shortT, longT] = tq.length <= tc.length ? [tq, tc] : [tc, tq]

  // 7. Shorter side is a bare generic token.
  if (shortT.length === 1 && GENERIC_TOKENS.has(shortT[0])) return null

  // 8. Full whole-token containment of the shorter name in the longer.
  const longSet = new Set(longT)
  if (shortT.every(t => longSet.has(t))) return 'high'

  // 9. No basis.
  return null
}

const TIER_RANK = { exact: 0, high: 1, weak: 2 }
export function tierRank(tier) {
  return TIER_RANK[tier] ?? 3
}

const TIER_LABEL = {
  exact: 'Exact name match',
  high: 'Likely the same company',
  weak: 'Possible match',
}
export function tierLabel(tier) {
  return TIER_LABEL[tier] || ''
}

// ── Index ─────────────────────────────────────────────────────────────────────
// Entries are { name, ref }. The index groups by canon, but `names` is keyed by
// the RAW name on purpose: "Infosys Technologies" and "Infosys Consulting" both
// canon to "INFOSYS", and the UI must still be able to show WHICH name matched.
// Collapsing them into one row loses that.
export function buildCompanyIndex({ intel = [], contacts = [], alumni = [] } = {}) {
  const byCanon = new Map()

  const add = (entries, bucket) => {
    for (const entry of entries || []) {
      if (!entry) continue
      const raw = entry.name == null ? '' : String(entry.name)
      const canon = canonCompany(raw)
      if (!canon) continue

      let group = byCanon.get(canon)
      if (!group) {
        group = { names: new Map(), squash: squashCompany(raw), tokens: canon.split(' ') }
        byCanon.set(canon, group)
      }

      let row = group.names.get(raw)
      if (!row) {
        row = { intel: [], contacts: [], alumni: [] }
        group.names.set(raw, row)
      }
      row[bucket].push(entry.ref)
    }
  }

  add(intel, 'intel')
  add(contacts, 'contacts')
  add(alumni, 'alumni')

  return { byCanon, canons: [...byCanon.keys()] }
}

// Demote to 'weak' when the only basis is rule 8 with a shorter side of exactly
// ONE non-generic token: "Apollo" legitimately prefixes Apollo Tyres and Apollo
// Hospitals, which are unrelated companies. The name evidence is real but thin,
// so the UI hedges rather than claiming a match.
function shouldDemote(queryCanon, candidateCanon) {
  const tq = queryCanon.split(' ')
  const tc = candidateCanon.split(' ')
  if (queryCanon === candidateCanon) return false
  if (squashCompany(queryCanon) === squashCompany(candidateCanon)) return false
  if (isAliasPair(queryCanon, candidateCanon)) return false

  const shortT = tq.length <= tc.length ? tq : tc
  if (shortT.length !== 1) return false
  if (GENERIC_TOKENS.has(shortT[0])) return false
  // A short acronym matched as a whole token (rule 6) stays 'high' — that is a
  // curated-shape signal, not an ambiguous common word.
  if (shortT[0].length <= 4) return false
  return true
}

export function lookupCompany(index, query, { limit = 50 } = {}) {
  const canon = canonCompany(query)
  const empty = {
    query: query == null ? '' : String(query),
    canon,
    groups: [],
    counts: { intel: 0, contacts: 0, alumni: 0, exact: 0, high: 0, weak: 0 },
    truncated: false,
  }
  if (!canon || !index || !index.byCanon) return empty

  const groups = []
  for (const [candidateCanon, group] of index.byCanon) {
    let tier = matchTier(canon, candidateCanon)
    if (!tier) continue
    if (tier === 'high' && shouldDemote(canon, candidateCanon)) tier = 'weak'

    for (const [rawName, row] of group.names) {
      groups.push({
        tier,
        canon: candidateCanon,
        name: rawName,
        intel: row.intel,
        contacts: row.contacts,
        alumni: row.alumni,
      })
    }
  }

  groups.sort((a, b) => {
    const r = tierRank(a.tier) - tierRank(b.tier)
    if (r !== 0) return r
    return a.name.localeCompare(b.name)
  })

  const truncated = groups.length > limit
  const kept = truncated ? groups.slice(0, limit) : groups

  const counts = { intel: 0, contacts: 0, alumni: 0, exact: 0, high: 0, weak: 0 }
  for (const g of kept) {
    counts.intel += g.intel.length
    counts.contacts += g.contacts.length
    counts.alumni += g.alumni.length
    counts[g.tier] += 1
  }

  return { query: empty.query, canon, groups: kept, counts, truncated }
}
