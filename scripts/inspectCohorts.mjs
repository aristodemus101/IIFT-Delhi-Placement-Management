// READ-ONLY. Lists cohorts present in Firestore and how each one stores the
// official email, so an import that matches nothing can be diagnosed without
// guessing. Writes nothing, ever.
//
// Usage:
//   export GOOGLE_APPLICATION_CREDENTIALS=$(ls ~/.config/firebase/*application_default_credentials.json | head -1)
//   node --experimental-vm-modules scripts/inspectCohorts.mjs --project placement-mgmt-staging

import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const reqFunctions = createRequire(path.join(repoRoot, 'functions', 'package.json'))
const admin = reqFunctions('firebase-admin')

const args = process.argv.slice(2)
const getArg = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i+1] && !args[i+1].startsWith('--') ? args[i+1] : d }
const PROJECT = getArg('project', '')
if (!PROJECT) { console.error('Missing --project'); process.exit(1) }

admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT })
const fs = admin.firestore()

const clean = v => (v == null ? '' : String(v).trim())

console.log(`\n=== cohorts in ${PROJECT} (read-only) ===\n`)

// batches/ is the source of truth for which cohorts exist.
const batches = await fs.collection('batches').get()
console.log(`batches/ docs: ${batches.size}`)
batches.forEach(d => {
  const x = d.data() || {}
  console.log(`   ${d.id}${x.activeCycle ? `   activeCycle=${x.activeCycle}` : ''}`)
})

// students/ — count by the cohort field actually stored on the docs.
const students = await fs.collection('students').select('cohort').get()
const byCohort = {}
students.forEach(d => { const c = clean((d.data() || {}).cohort) || '(no cohort field)'; byCohort[c] = (byCohort[c] || 0) + 1 })
console.log(`\nstudents/ docs: ${students.size}`)
Object.entries(byCohort).sort((a, b) => b[1] - a[1])
  .forEach(([c, n]) => console.log(`   ${String(n).padStart(5)}  ${c}`))

// For any cohort that looks like batch 2028, show how email is stored.
const targets = Object.keys(byCohort).filter(c => /(^|[^0-9])28([^0-9]|$)/.test(c))
console.log(`\ncohorts that look like batch 2028: ${targets.length ? targets.join(', ') : '(none)'}`)

for (const cohort of targets) {
  const snap = await fs.collection('students').where('cohort', '==', cohort).limit(3).get()
  console.log(`\n── ${cohort}: ${snap.size} sample doc(s)`)
  snap.forEach(d => {
    const x = d.data() || {}
    const emailish = Object.entries(x)
      .filter(([, v]) => typeof v === 'string' && v.includes('@'))
      .map(([k, v]) => `${k}="${v}"`)
    const rollish = Object.entries(x)
      .filter(([k]) => /roll/i.test(k))
      .map(([k, v]) => `${k}="${clean(v)}"`)
    console.log(`   doc ${d.id}`)
    console.log(`     email fields: ${emailish.length ? emailish.join(', ') : '(NONE — this is why matching fails)'}`)
    console.log(`     roll fields : ${rollish.length ? rollish.join(', ') : '(none)'}`)
    console.log(`     _placed_summer=${x._placed_summer}  _placed_final=${x._placed_final}`)
  })
}
process.exit(0)
