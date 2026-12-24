// READ-ONLY. Snapshots the current _placed_summer / _placement_summer of every
// batch-2028 student, so an import that overwrites 191 records can be undone.
// Writes nothing to Firestore.
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const admin = createRequire(path.join(repoRoot, 'functions', 'package.json'))('firebase-admin')

const args = process.argv.slice(2)
const getArg = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i+1] && !args[i+1].startsWith('--') ? args[i+1] : d }
const PROJECT = getArg('project', '')
const OUT = getArg('out', '')
if (!PROJECT || !OUT) { console.error('Usage: --project <id> --out <file.json>'); process.exit(1) }

admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT })
const fs = admin.firestore()

const snapshot = { project: PROJECT, takenAt: new Date().toISOString(), docs: [] }
for (const cohort of ['28-Delhi-IB', '28-Delhi-BA']) {
  const snap = await fs.collection('students').where('cohort', '==', cohort).get()
  snap.forEach(d => {
    const x = d.data() || {}
    snapshot.docs.push({
      id: d.id,
      cohort,
      _placed_summer: x._placed_summer ?? null,
      _placement_summer: x._placement_summer ?? null,
    })
  })
  console.log(`  ${cohort}: ${snap.size} docs captured`)
}
writeFileSync(path.resolve(repoRoot, OUT), JSON.stringify(snapshot, null, 2))
console.log(`\nsnapshot written: ${OUT}  (${snapshot.docs.length} docs)`)
process.exit(0)
