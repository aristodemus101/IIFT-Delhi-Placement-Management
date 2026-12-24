// READ-ONLY. Shows what importSip2028 --commit WOULD change, field by field,
// so an overwrite of existing placement data is a decision rather than a
// side effect. Writes nothing.
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const admin = createRequire(path.join(repoRoot, 'functions', 'package.json'))('firebase-admin')

const args = process.argv.slice(2)
const getArg = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i+1] && !args[i+1].startsWith('--') ? args[i+1] : d }
const PROJECT = getArg('project', '')
const JSON_FILE = getArg('json', 'sip-combined-2028.json')
if (!PROJECT) { console.error('Missing --project'); process.exit(1) }

const clean = v => (v == null ? '' : String(v).trim())
const SHEET_COHORT = { IB: '28-Delhi-IB', BA: '28-Delhi-BA' }

// Mirrors excelDateToIsoDate in importSip2028.mjs: pure string parsing, never
// a Date, so the result cannot shift with the machine timezone.
const MONTH_NAMES = { jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12 }
function isoDate(v) {
  const s = clean(v); if (!s) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const m = /^(\d{1,2})[-/ ]+([A-Za-z]+)[-/ ]+(\d{2,4})$/.exec(s)
  if (m) {
    const day = Number(m[1]); const mon = MONTH_NAMES[m[2].slice(0,3).toLowerCase()]
    let year = Number(m[3]); if (year < 100) year += 2000
    if (mon && day >= 1 && day <= 31) return `${year}-${String(mon).padStart(2,'0')}-${String(day).padStart(2,'0')}`
  }
  const n = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s)
  if (n) {
    const day = Number(n[1]), mon = Number(n[2]), year = Number(n[3])
    if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31) return `${year}-${String(mon).padStart(2,'0')}-${String(day).padStart(2,'0')}`
  }
  return ''
}
function build(row) {
  const g = (...k) => { for (const x of k) { const v = clean(row[x]); if (v) return v } return '' }
  return {
    date: isoDate(row['DOP']) || new Date().toISOString().slice(0,10),
    company: g('SIP Company'), role: g('SIP Role'),
    sector: g('Sector','SIP Company Sector','SIP Company Domain'),
    location: g('Location'),
    package: g('SIP Stipend','SIP Stipend In Lakhs'),
    ctcNotes: g('SIP Roles and Responsibilities','Remarks'),
    via: g('Placed Via'),
  }
}

const values = JSON.parse(readFileSync(path.resolve(repoRoot, JSON_FILE), 'utf8'))
const header = values[0].map(h => clean(h).replace(/\s+/g,' '))
const byCohort = {}
for (let i=1;i<values.length;i++){
  const arr=values[i]; if(!arr) continue
  const roll=clean(arr[0]), name=clean(arr[1]); if(!roll&&!name) continue
  const obj={}; header.forEach((h,ix)=>{ if(h) obj[h]=arr[ix] })
  const cohort=SHEET_COHORT[clean(obj['Program']).toUpperCase()]; if(!cohort) continue
  if (clean(obj['SIP Status']).toLowerCase()!=='placed') continue
  ;(byCohort[cohort] ||= []).push({ roll, name, email: clean(obj['Official Mail ID']).toLowerCase(), p: build(obj) })
}

admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT })
const fs = admin.firestore()
const EMAIL_FIELDS = ['official_email','Official Email ID (d28/ba28)','Official Institute Email ID','Official Mail ID','Official Email ID','Official Email']
const docEmail = d => { for (const f of EMAIL_FIELDS){ const v=clean(d[f]).toLowerCase(); if(v.includes('@')) return v }
  for (const k of Object.keys(d)){ const v=clean(d[k]).toLowerCase(); if(/@iift\.edu$/.test(v)) return v } return '' }

const FIELDS = ['company','role','sector','location','package','via','date']
let newly = 0, identical = 0, changed = 0
const changes = []

for (const [cohort, rows] of Object.entries(byCohort)) {
  const snap = await fs.collection('students').where('cohort','==',cohort).get()
  const byEmail = new Map()
  snap.forEach(d => { const e = docEmail(d.data()||{}); if (e) byEmail.set(e, d) })
  for (const r of rows) {
    const doc = byEmail.get(r.email); if (!doc) continue
    const cur = (doc.data()||{})._placement_summer || null
    const wasPlaced = (doc.data()||{})._placed_summer === true
    if (!wasPlaced || !cur) { newly++; continue }
    const diffs = FIELDS.filter(f => clean(cur[f]) !== clean(r.p[f]))
    if (!diffs.length) { identical++; continue }
    changed++
    changes.push({ cohort, roll: r.roll, name: r.name, diffs: diffs.map(f => `${f}: "${clean(cur[f])}" -> "${clean(r.p[f])}"`) })
  }
}

console.log(`\n=== what --commit would do (${PROJECT}) ===\n`)
console.log(`  newly placed (no existing summer record): ${newly}`)
console.log(`  identical to what is already stored     : ${identical}`)
console.log(`  EXISTING record would CHANGE            : ${changed}`)
if (changes.length) {
  console.log(`\n  changes in detail:`)
  changes.forEach(c => { console.log(`\n   ${c.cohort}  ${c.roll}  ${c.name}`); c.diffs.forEach(d => console.log(`      ${d}`)) })
}
process.exit(0)
