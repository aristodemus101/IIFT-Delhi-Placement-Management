// Tag every outreach company with a sector, using Gemini over the company name.
//
// WHY THIS EXISTS. Outreach contacts carry no sector: Apollo's industry field
// was being discarded until v1.2.19, so the 9,053 existing contacts are blank
// and will stay blank unless re-enriched (which costs Apollo credits). Joining
// sector from Intel by company name covers only 914 of 3,422 companies (26.7%).
// Tagging the NAMES directly covers all of them for roughly 70 Gemini calls,
// because sector is a property of the company, not of each contact.
//
// WHAT THIS IS, HONESTLY. A model inference from a company name — NOT a
// sourced fact. 1,490 of 3,422 companies (44%) have a single contact and are
// often obscure or ambiguous, and the model WILL be confidently wrong on some
// of them. Three things keep that safe:
//
//   1. Every row records sectorSource:'ai', the model, and when it ran. A real
//      value from Apollo (sectorSource:'apollo') must always win over a guess.
//   2. The model is told to answer 'Unknown' when unsure rather than pick the
//      nearest plausible sector. An honest blank beats a confident error.
//   3. Results live in their own collection (companySectors/{canonKey}), never
//      written onto contact documents. One company = one row = one place to
//      correct it by hand.
//
// Sectors come from INTEL_SECTORS so Outreach and Intel speak the same
// language; a value outside that list is rejected and stored as 'Unknown'.
//
// Usage:
//   GOOGLE_APPLICATION_CREDENTIALS="$HOME/.config/firebase/<adc>.json" \
//   VITE_GEMINI_KEY=<key> \
//   node scripts/tagCompanySectors.mjs --project placement-management-6133f
//        [--limit 100]     only the N companies with most contacts (sampling)
//        [--commit]        actually write; DRY-RUN by default
//        [--retag]         also redo companies already tagged by AI
//
// Safe to re-run: skips companies already tagged unless --retag.

import { initializeApp, applicationDefault } from 'firebase-admin/app'
import { getFirestore, FieldValue } from 'firebase-admin/firestore'

const SECTORS = [
  'FMCG', 'BFSI', 'Consulting', 'IT / Tech', 'E-Commerce', 'Manufacturing',
  'Healthcare / Pharma', 'Media & Entertainment', 'Retail', 'Real Estate',
  'Energy / Infrastructure', 'Logistics', 'Education', 'Government / PSU', 'Other',
]
const UNKNOWN = 'Unknown'
const MODEL = 'gemini-2.5-flash'
const BATCH = 40          // names per Gemini call
const COLLECTION = 'companySectors'

const argv = process.argv.slice(2)
const arg = (k, d = null) => { const i = argv.indexOf(k); return i === -1 ? d : argv[i + 1] }
const has = (k) => argv.includes(k)

const PROJECT = arg('--project', 'placement-management-6133f')
const LIMIT = Number(arg('--limit', '0')) || 0
const COMMIT = has('--commit')
const RETAG = has('--retag')
const KEY = process.env.VITE_GEMINI_KEY

if (!KEY) { console.error('VITE_GEMINI_KEY is not set'); process.exit(1) }

// Stable id for a company name. Mirrors the spirit of canonCompany (upper,
// alphanumeric only) without importing the frontend module into a script.
function canonKey(name) {
  return String(name || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 300)
}

async function callGemini(names) {
  const prompt = [
    'You are tagging companies with their primary business sector.',
    '',
    'Answer ONLY with one of these exact sector labels:',
    SECTORS.map(s => `- ${s}`).join('\n'),
    `- ${UNKNOWN}`,
    '',
    'Rules:',
    `- If you do not recognise the company, or the name is too ambiguous to be`,
    `  confident (an abbreviation, a common word, a person's name), answer`,
    `  "${UNKNOWN}". Do NOT guess. An honest "${UNKNOWN}" is more useful than a`,
    '  plausible-looking wrong answer.',
    '- Use the sector the company is PRIMARILY known for.',
    '- Banks, NBFCs, insurers, asset managers, brokerages -> BFSI.',
    '- Commodity traders (oil, metals, agri) -> Energy / Infrastructure.',
    '- Staffing, recruitment and professional-services firms -> Consulting.',
    '',
    'Return STRICT JSON: an array of {"name": <exact input name>, "sector": <label>}.',
    'One entry per input, same order, no prose, no markdown fence.',
    '',
    'Companies:',
    ...names.map((n, i) => `${i + 1}. ${n}`),
  ].join('\n')

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${KEY}`
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 8192, responseMimeType: 'application/json' },
    }),
  })
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`)
  const data = await res.json()
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '[]'
  let parsed
  try { parsed = JSON.parse(text) } catch { throw new Error('Gemini returned non-JSON: ' + text.slice(0, 200)) }
  if (!Array.isArray(parsed)) throw new Error('Gemini did not return an array')
  return parsed
}

async function main() {
  initializeApp({ credential: applicationDefault(), projectId: PROJECT })
  const db = getFirestore()

  console.log(`project : ${PROJECT}`)
  console.log(`mode    : ${COMMIT ? 'COMMIT (writes)' : 'DRY-RUN (no writes)'}`)

  // Distinct companies, by contact count desc so --limit samples the ones that
  // matter most.
  const snap = await db.collection('outreachContacts').get()
  const counts = new Map()
  for (const d of snap.docs) {
    const c = (d.data().company || '').trim()
    if (c) counts.set(c, (counts.get(c) || 0) + 1)
  }
  let companies = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, n }))
  console.log(`companies: ${companies.length} across ${snap.size} contacts`)

  // Skip already-tagged unless --retag.
  const existing = new Map()
  const tagged = await db.collection(COLLECTION).get()
  for (const d of tagged.docs) existing.set(d.id, d.data())
  if (!RETAG) {
    const before = companies.length
    companies = companies.filter(c => !existing.has(canonKey(c.name)))
    if (before !== companies.length) console.log(`skipping ${before - companies.length} already tagged`)
  }
  if (LIMIT) companies = companies.slice(0, LIMIT)
  if (companies.length === 0) { console.log('nothing to do'); return }

  console.log(`to tag  : ${companies.length}  (~${Math.ceil(companies.length / BATCH)} Gemini calls)\n`)

  const results = []
  for (let i = 0; i < companies.length; i += BATCH) {
    const chunk = companies.slice(i, i + BATCH)
    const names = chunk.map(c => c.name)
    let out
    try {
      out = await callGemini(names)
    } catch (e) {
      console.error(`  batch ${i / BATCH + 1} FAILED: ${e.message}`)
      continue
    }
    const byName = new Map(out.map(o => [String(o?.name || ''), String(o?.sector || '')]))
    for (const c of chunk) {
      let sector = byName.get(c.name) || ''
      // Anything off-taxonomy becomes Unknown rather than being stored as-is.
      if (!SECTORS.includes(sector)) sector = UNKNOWN
      results.push({ ...c, sector })
    }
    process.stdout.write(`\r  tagged ${Math.min(i + BATCH, companies.length)}/${companies.length}`)
  }
  console.log('\n')

  const tally = new Map()
  for (const r of results) tally.set(r.sector, (tally.get(r.sector) || 0) + 1)
  console.log('sector distribution:')
  for (const [s, n] of [...tally].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(n).padStart(5)}  ${s}${s === UNKNOWN ? '   <- left untagged on purpose' : ''}`)
  }
  const unknown = tally.get(UNKNOWN) || 0
  console.log(`\nconfident: ${results.length - unknown}/${results.length} (${(100 * (results.length - unknown) / results.length).toFixed(1)}%)`)

  console.log('\nsample:')
  for (const r of results.slice(0, 15)) console.log(`  ${r.sector.padEnd(24)} ${r.name} (${r.n})`)

  if (!COMMIT) { console.log('\nDRY-RUN — nothing written. Re-run with --commit.'); return }

  let written = 0
  for (let i = 0; i < results.length; i += 400) {
    const batch = db.batch()
    for (const r of results.slice(i, i + 400)) {
      batch.set(db.collection(COLLECTION).doc(canonKey(r.name)), {
        company: r.name,
        sector: r.sector,
        // Provenance is the point: an Apollo-sourced value must be able to
        // overwrite a guess, and a human must be able to see which is which.
        sectorSource: 'ai',
        model: MODEL,
        contactCount: r.n,
        taggedAt: FieldValue.serverTimestamp(),
      }, { merge: true })
      written++
    }
    await batch.commit()
  }
  console.log(`\nwrote ${written} docs to ${COLLECTION}`)
}

main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
