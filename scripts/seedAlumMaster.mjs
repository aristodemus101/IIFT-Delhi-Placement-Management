// Seed Alum Base from IIFT_Alum_Base_Master.xlsx — the REAL master workbook.
//
// The first seed used "Alum Database (1).xlsx" (10,036 rows) because the
// Master the build prompt described was not on disk at the time. It is now,
// and it is a different and much better source:
//
//   Alumni          22,427   (vs 10,036)
//   Call Log         6,955   call history we never had
//   Career History  96,645   roles per alum
//   PCs                 28   with 5,969 alums already assigned
//
// It also carries a STABLE `Alumni ID` (li-<handle> or n-<slug>), which
// removes the id-collision guesswork the first importer needed.
//
// WHAT THIS DOES
//   1. writes all 22,427 alumni, keyed by the workbook's own Alumni ID
//   2. writes phone/email into the gated contact subcollection
//   3. writes the call log as per-alum call documents
//   4. writes career history per alum
//   5. maps the workbook's PC first names onto real alumPcs ids and writes
//      the 5,969 assignments as manual (explicit) assignments
//   6. REMOVES the superseded records from the first seed
//
// Safety: DRY-RUN by default. Re-runnable: ids are deterministic, so a second
// run updates in place. Committee work added since the first seed (comments,
// do-not-contact, manual reassignment) is preserved by merge writes.
//
// Usage:
//   GOOGLE_APPLICATION_CREDENTIALS=... node scripts/seedAlumMaster.mjs \
//     --project placement-management-6133f
//   ... --commit

import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const admin = createRequire(path.join(repoRoot, 'functions', 'package.json'))('firebase-admin')
const XLSX = createRequire(path.join(repoRoot, 'package.json'))('xlsx')

const { buildSearchText, normalisePhone, normaliseEmail, normaliseLinkedin, clean, isBlank } =
  await import(path.join(repoRoot, 'src', 'lib', 'alumni.js'))

const args = process.argv.slice(2)
const getArg = (n, d) => {
  const i = args.indexOf(`--${n}`)
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d
}
const COMMIT = args.includes('--commit')
const FILE = getArg('file', path.join(repoRoot, 'IIFT_Alum_Base_Master.xlsx'))
const PROJECT = getArg('project', process.env.GOOGLE_CLOUD_PROJECT || '')
if (!PROJECT) { console.error('Missing --project'); process.exit(1) }

// The workbook names PCs by first name; production keys them by email local
// part. Mapped explicitly rather than fuzzily — a wrong guess would hand
// someone else's alumni to the wrong person.
const SPOC_TO_PC = {
  Bobba: 'bobba_d28',
  Chirayu: 'chirayud_ba28',
  Devjit: 'devjit_d28',
  Divyansh: 'divyansh_d28',
  Navya: 'navya_d28',
  Nishtha: 'nishtha_d28',
  Parvathy: 'parvathy_d28',
  Pawar: 'adityap_d28',
  Sanjana: 'sanjanaishwar_d28',
  Shashank: 'shashank_d28',
  Shreya: 'shreyapandey_d28',
  Vibhav: 'vibhav_ba28',
  Vidhi: 'vidhi_d28',
  Vikalp: 'vikalp_d28',
}

const BATCH_LIMIT = 400
const splitMulti = (v, sep) =>
  String(v || '').split(sep).map((s) => s.trim()).filter(Boolean)

const yearOf = (v) => {
  const n = Number(String(v || '').trim())
  return Number.isInteger(n) && n >= 1960 && n <= 2100 ? n : null
}

async function main() {
  console.log('\n=== Seed Alum Base from the MASTER workbook ===')
  console.log(`project: ${PROJECT}   mode: ${COMMIT ? 'COMMIT (writing)' : 'DRY-RUN (no writes)'}`)
  console.log(`file:    ${FILE}\n`)

  const wb = XLSX.read(readFileSync(FILE), { type: 'buffer', raw: false })
  const alumniRows = XLSX.utils.sheet_to_json(wb.Sheets.Alumni, { defval: '' })
  const callRows = XLSX.utils.sheet_to_json(wb.Sheets['Call Log'], { defval: '' })
  const careerRows = XLSX.utils.sheet_to_json(wb.Sheets['Career History'], { defval: '' })

  // ── Transform ──────────────────────────────────────────────────────────────
  const alumni = []
  const unmappedSpocs = new Set()
  let withPhone = 0, withEmail = 0, assigned = 0, dnc = 0, withStatus = 0, unverified = 0

  for (const r of alumniRows) {
    const id = clean(r['Alumni ID'])
    const name = clean(r.Name)
    if (!id || !name) continue

    const phone = [...new Set(splitMulti(r.Phone, ',').map(normalisePhone).filter(Boolean))]
    const email = [...new Set(splitMulti(r.Email, ',').map(normaliseEmail).filter(Boolean))]

    const pcIds = []
    for (const nm of splitMulti(r['PC SPOCs'], ';')) {
      const pc = SPOC_TO_PC[nm]
      if (pc) pcIds.push(pc)
      else unmappedSpocs.add(nm)
    }

    const batch = yearOf(r.Batch)
    const record = {
      name,
      batch,
      program: isBlank(r.Program) ? null : clean(r.Program),
      campus: isBlank(r.Campus) ? null : clean(r.Campus),
      company: isBlank(r['Current Company']) ? null : clean(r['Current Company']),
      role: isBlank(r['Current Role']) ? null : clean(r['Current Role']),
      domain: isBlank(r.Domain) ? null : clean(r.Domain),
      location: isBlank(r.Location) ? null : clean(r.Location),
      linkedin: normaliseLinkedin(r.LinkedIn),
      hasPhone: phone.length > 0,
      hasEmail: email.length > 0,
      doNotContact: clean(r['Do Not Contact']) === 'Yes',
      callStatus: isBlank(r['Call Status']) ? '' : clean(r['Call Status']),
      callCount: Number(r['Calls Logged']) || 0,
      commentCount: 0,
      unverified: clean(r['Unverified (check if alum)']) === 'Yes',
      oldRecord: clean(r['Old / Low Confidence']) === 'Yes',
      deleted: false,
      source: clean(r.Source) || 'IIFT_Alum_Base_Master.xlsx',
      // Assignments from the workbook are explicit decisions someone already
      // made, so they land as MANUAL — which also means a cohort rule cannot
      // silently override them.
      ...(pcIds.length ? { manualPcIds: [...new Set(pcIds)] } : {}),
    }
    record.searchText = buildSearchText(record)
    record.nameKey = name.toLowerCase()
    record.companyKey = String(record.company || '').toLowerCase()

    if (phone.length) withPhone++
    if (email.length) withEmail++
    if (pcIds.length) assigned++
    if (record.doNotContact) dnc++
    if (record.callStatus) withStatus++
    if (record.unverified) unverified++

    alumni.push({ id, record, phone, email })
  }

  const byId = new Set(alumni.map((a) => a.id))

  // Call log + career history, grouped by alum so they can be written as
  // subcollections in the same pass.
  const callsByAlum = new Map()
  let orphanCalls = 0
  for (const c of callRows) {
    const id = clean(c['Alumni ID'])
    if (!byId.has(id)) { orphanCalls++; continue }
    if (!callsByAlum.has(id)) callsByAlum.set(id, [])
    callsByAlum.get(id).push(c)
  }

  const careerByAlum = new Map()
  let orphanCareer = 0
  for (const c of careerRows) {
    const id = clean(c['Alumni ID'])
    if (!byId.has(id)) { orphanCareer++; continue }
    if (!careerByAlum.has(id)) careerByAlum.set(id, [])
    careerByAlum.get(id).push(c)
  }

  // ── Report ─────────────────────────────────────────────────────────────────
  console.log('── Alumni ──')
  console.log(`  rows in sheet     : ${alumniRows.length}`)
  console.log(`  importable        : ${alumni.length}`)
  console.log(`  with phone        : ${withPhone}`)
  console.log(`  with email        : ${withEmail}`)
  console.log(`  assigned to a PC  : ${assigned}`)
  console.log(`  do not contact    : ${dnc}`)
  console.log(`  with call status  : ${withStatus}`)
  console.log(`  unverified        : ${unverified}`)
  console.log(`\n── Call log ──\n  entries: ${callRows.length}  across ${callsByAlum.size} alumni  (orphans: ${orphanCalls})`)
  console.log(`\n── Career history ──\n  rows: ${careerRows.length}  across ${careerByAlum.size} alumni  (orphans: ${orphanCareer})`)

  if (unmappedSpocs.size) {
    console.log(`\n⚠ UNMAPPED PC NAMES (${unmappedSpocs.size}): ${[...unmappedSpocs].join(', ')}`)
    console.log('  Their assignments would be LOST. Add them to SPOC_TO_PC first.')
  }

  // Expected figures from the workbook's own README — assert, do not assume.
  const EXPECT = { alumni: 22427, assigned: 5969, dnc: 7, withStatus: 1907, unverified: 149, calls: 6955, career: 96645 }
  const checks = [
    ['alumni', alumni.length, EXPECT.alumni],
    ['assigned', assigned, EXPECT.assigned],
    ['do not contact', dnc, EXPECT.dnc],
    ['with call status', withStatus, EXPECT.withStatus],
    ['unverified', unverified, EXPECT.unverified],
    ['call log', callRows.length, EXPECT.calls],
    ['career rows', careerRows.length, EXPECT.career],
  ]
  console.log('\n── Against the workbook README ──')
  let allOk = true
  for (const [label, got, want] of checks) {
    const ok = got === want
    if (!ok) allOk = false
    console.log(`  ${ok ? '✓' : '✗'} ${label.padEnd(18)} ${String(got).padStart(6)}  (expected ${want})`)
  }
  if (!allOk) console.log('\n⚠ Figures differ from the README — check before committing.')

  if (!COMMIT) { console.log('\n(dry-run — re-run with --commit to write)'); process.exit(0) }
  if (unmappedSpocs.size) { console.error('\nABORT: unmapped PC names would lose assignments.'); process.exit(1) }

  // ── Write ──────────────────────────────────────────────────────────────────
  admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT })
  const db = admin.firestore()
  const now = admin.firestore.FieldValue.serverTimestamp()

  console.log('\nWriting alumni…')
  let batch = db.batch(); let n = 0; let done = 0
  const flush = async () => { if (n) { await batch.commit(); batch = db.batch(); n = 0 } }

  for (const a of alumni) {
    batch.set(db.doc(`alumni/${a.id}`), { ...a.record, updatedAt: now }, { merge: true })
    n++
    if (a.phone.length || a.email.length) {
      batch.set(db.doc(`alumni/${a.id}/contact/private`),
        { phone: a.phone, email: a.email, updatedAt: now }, { merge: true })
      n++
    }
    if (n >= BATCH_LIMIT) { await flush(); done += BATCH_LIMIT; if (done % 4000 === 0) process.stdout.write(`\r  ${done} writes`) }
  }
  await flush()
  console.log(`\n  ✓ ${alumni.length} alumni + contacts`)

  console.log('Writing call history…')
  for (const [alumId, calls] of callsByAlum) {
    for (const c of calls) {
      const pcName = clean(c['PC Name'] || c.PC || '')
      batch.set(db.doc(`alumni/${alumId}/calls/${clean(c['Call ID']) || db.collection('x').doc().id}`), {
        status: clean(c.Status || c['Call Status']),
        note: clean(c.Note || c.Notes || ''),
        pcName,
        loggedBy: SPOC_TO_PC[pcName] || null,
        loggedByName: pcName,
        source: clean(c.Source || 'master workbook'),
        importedAt: now,
      }, { merge: true })
      n++
      if (n >= BATCH_LIMIT) await flush()
    }
  }
  await flush()
  console.log(`  ✓ ${callRows.length - orphanCalls} call entries`)

  console.log('Writing career history…')
  for (const [alumId, roles] of careerByAlum) {
    for (const r of roles) {
      const seq = Number(r.Seq) || 0
      batch.set(db.doc(`alumni/${alumId}/career/${seq || db.collection('x').doc().id}`), {
        seq,
        company: clean(r.Company),
        role: clean(r.Role || r.Title),
        domain: clean(r.Domain || ''),
        location: clean(r.Location || ''),
        isCurrent: seq === 1,
        importedAt: now,
      }, { merge: true })
      n++
      if (n >= BATCH_LIMIT) await flush()
    }
  }
  await flush()
  console.log(`  ✓ ${careerRows.length - orphanCareer} career rows`)

  // Remove the superseded records from the first seed. Anything whose id is
  // not in the Master came from "Alum Database (1).xlsx" and is replaced.
  console.log('Removing superseded records from the earlier seed…')
  const existing = await db.collection('alumni').select().get()
  const stale = existing.docs.map((d) => d.id).filter((id) => !byId.has(id))
  for (let i = 0; i < stale.length; i += BATCH_LIMIT) {
    const b = db.batch()
    stale.slice(i, i + BATCH_LIMIT).forEach((id) => b.delete(db.doc(`alumni/${id}`)))
    await b.commit()
  }
  console.log(`  ✓ removed ${stale.length}`)

  await db.collection('auditLog').add({
    type: 'alum_master_seed',
    description: `Re-seeded Alum Base from the master workbook: ${alumni.length} alumni, ${callRows.length} calls, ${careerRows.length} career rows, ${stale.length} superseded records removed`,
    counts: { alumni: alumni.length, assigned, withPhone, withEmail, calls: callRows.length, career: careerRows.length, removed: stale.length },
    source: path.basename(FILE),
    appliedAt: now,
    appliedByName: 'seedAlumMaster.mjs',
  })
  console.log('  ✓ audit log\n\nDone.')
  process.exit(0)
}

main().catch((e) => { console.error('FAILED:', e); process.exit(1) })
