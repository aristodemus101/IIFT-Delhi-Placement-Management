// Pure aggregation helpers for the Outreach tallies and Excel export.
// No React/Firestore — takes the plain contacts array, returns plain data.

// Windowed page list for a numbered pager: up to `maxButtons` entries centred
// on `current`, always including page 1 and the last page, with '…' marking
// gaps. e.g. pageWindow(7, 20, 10) → [1,'…',4,5,6,7,8,9,10,'…',20].
export function pageWindow(current, total, maxButtons = 10) {
  if (total <= maxButtons) return Array.from({ length: total }, (_, i) => i + 1)

  const pages = new Set([1, total, current])
  // Fill around the current page until we reach maxButtons (reserving 2 for
  // first/last and up to 2 for ellipses).
  const slots = Math.max(1, maxButtons - 2)
  let left = current - Math.floor((slots - 1) / 2)
  let right = current + Math.ceil((slots - 1) / 2)
  if (left < 1) { right += 1 - left; left = 1 }
  if (right > total) { left -= right - total; right = total }
  left = Math.max(1, left)
  for (let p = left; p <= right; p++) pages.add(p)

  const sorted = [...pages].filter(p => p >= 1 && p <= total).sort((a, b) => a - b)
  // Insert ellipses where there are gaps.
  const out = []
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0 && sorted[i] - sorted[i - 1] > 1) out.push('…')
    out.push(sorted[i])
  }
  return out
}

// Group contacts by company → [{ company, count, contacts }], sorted by count desc.
export function groupByCompany(contacts, { sort = 'count' } = {}) {
  const map = new Map()
  for (const c of contacts) {
    const key = (c.company || '').trim() || 'Unknown company'
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(c)
  }
  const groups = [...map.entries()]
    .map(([company, list]) => ({ company, count: list.length, contacts: list }))

  // 'count' is the original order and stays the default: the page's main
  // question is "who do we know most people at". 'name' is for the other
  // question — "do we know anyone at Tata" — which a 3,422-row list sorted by
  // count cannot answer without scrolling all of it.
  if (sort === 'name') {
    return groups.sort((a, b) => a.company.localeCompare(b.company, 'en', { sensitivity: 'base' }))
  }
  return groups.sort((a, b) => b.count - a.count || a.company.localeCompare(b.company))
}

// The bucket a company name falls into for the A-Z strip.
//
// Leading punctuation and quotes are skipped so "(Tata)" files under T, and
// anything that does not start with a Latin letter lands in '#' — digits
// ("3M", "24/7"), CJK, Cyrillic and the "Unknown company" placeholder. Without
// the '#' bucket those rows would be unreachable from the strip.
export function companyInitial(company) {
  const s = String(company == null ? '' : company)
  for (const ch of s) {
    if (/[A-Za-z]/.test(ch)) return ch.toUpperCase()
    if (/[0-9]/.test(ch)) return '#'
    // keep scanning past brackets, quotes, dots and whitespace
    if (/[\s(){}\[\]'"“”‘’.\-–—&/\\*+#@!?,:;_]/.test(ch)) continue
    return '#'
  }
  return '#'
}

// Which initials actually have companies, in display order, with counts.
// Only letters that exist are offered — a strip of 27 buttons where 9 lead to
// an empty list is a worse affordance than no strip.
export function companyInitials(groups) {
  const counts = new Map()
  for (const g of groups || []) {
    const k = companyInitial(g.company)
    counts.set(k, (counts.get(k) || 0) + 1)
  }
  const letters = [...counts.keys()].filter(k => k !== '#').sort()
  const out = letters.map(k => ({ initial: k, count: counts.get(k) }))
  if (counts.has('#')) out.push({ initial: '#', count: counts.get('#') })
  return out
}

// Narrow groups to one initial. A null/empty initial means "all".
export function filterByInitial(groups, initial) {
  if (!initial) return groups || []
  return (groups || []).filter(g => companyInitial(g.company) === initial)
}

// Per-extractor tally → [{ email, label, count }], sorted by count desc.
// label is the local part of the email (before @) for compact display.
export function tallyByExtractor(contacts) {
  const map = new Map()
  for (const c of contacts) {
    const email = c.enrichedBy?.email || 'unknown'
    map.set(email, (map.get(email) || 0) + 1)
  }
  return [...map.entries()]
    .map(([email, count]) => ({ email, label: email.split('@')[0], count }))
    .sort((a, b) => b.count - a.count || a.email.localeCompare(b.email))
}

// Firestore Timestamp | string | Date → 'YYYY-MM-DD HH:mm' (IST), or ''.
function fmtDate(v) {
  if (!v) return ''
  let d
  if (typeof v.toDate === 'function') d = v.toDate()
  else if (v.seconds) d = new Date(v.seconds * 1000)
  else d = new Date(v)
  if (isNaN(d.getTime())) return ''
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  })
}

// Flatten contacts into export rows (one object per contact, labelled columns).
export function contactsToExportRows(contacts) {
  return contacts.map(c => ({
    'Name': c.name || '',
    'Title': c.title || '',
    'Company': c.company || '',
    'Email': c.email || '',
    'Phone': c.phone || '',
    'Phone Status': c.phoneStatus || '',
    'Location': c.location || '',
    'LinkedIn': c.linkedinUrl || '',
    'Match Confidence': c.matchConfidence || '',
    'Extracted By': c.enrichedBy?.email || '',
    'Extracted At': fmtDate(c.enrichedAt),
  }))
}

// Per-person phone reveals RESERVED for today, from
// config/apolloUsage.phoneByUserDay[<IST day>].
//
// These are reveals *requested* and still outstanding — not reveals used. The
// reservation transaction in functions/index.js adds the granted slots up
// front, then decrements the ones that went unused once Apollo answers. So:
//   - label this "requested", never "used";
//   - a uid can legitimately sit at 0 (every slot it reserved came back),
//     and production really does carry `{"<uid>": 0}` entries. Dropping
//     count <= 0 is what keeps those people out of a list titled "who has
//     reveals pending today". Do not "simplify" this filter away.
//
// perUserCap / nearCapAt are parameters so the page owns the numbers
// (DAILY_PHONE_PER_USER) and this file owns none of them.
export function tallyPhoneRevealsToday(byUid, roles, { perUserCap = 25, nearCapAt = 20 } = {}) {
  const empty = { rows: [], totalReveals: 0, peopleCount: 0, atCapCount: 0, nearCapCount: 0 }
  if (!byUid || typeof byUid !== 'object') return empty

  const roleList = Array.isArray(roles) ? roles : []
  const byId = new Map(roleList.map(r => [r?.uid, r]))

  const rows = []
  for (const [uid, raw] of Object.entries(byUid)) {
    const count = Number(raw) || 0
    if (count <= 0) continue
    const role = byId.get(uid)
    const name = role?.displayName || role?.email || uid
    const atCap = count >= perUserCap
    const nearCap = !atCap && count >= nearCapAt
    rows.push({ uid, name, count, atCap, nearCap })
  }
  rows.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))

  return {
    rows,
    totalReveals: rows.reduce((s, r) => s + r.count, 0),
    peopleCount: rows.length,
    atCapCount: rows.filter(r => r.atCap).length,
    nearCapCount: rows.filter(r => r.nearCap).length,
  }
}

// How worried to look about the account-wide daily budget.
// Boundary values land in the safer band: exactly 20% is 'ok', exactly 5% is
// 'warn' — a threshold should not flip the moment it is touched.
export function budgetSeverity(remaining, budget) {
  if (!budget || budget <= 0) return 'ok'
  const ratio = remaining / budget
  if (ratio < 0.05) return 'critical'
  if (ratio < 0.20) return 'warn'
  return 'ok'
}
