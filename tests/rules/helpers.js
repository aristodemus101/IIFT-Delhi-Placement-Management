/**
 * Shared harness for the Firestore security-rules tests.
 *
 * These run against the emulator (`npm run test:rules` starts it). They are
 * the first rules tests in this repo: before this, firestore.rules was
 * completely unverified (docs/IAM.md §5, R4).
 */
import fs from 'node:fs'
import path from 'node:path'
import { initializeTestEnvironment } from '@firebase/rules-unit-testing'

export const PROJECT_ID = 'placement-mgmt-rules-test'

export async function makeEnv() {
  return initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: fs.readFileSync(path.resolve('firestore.rules'), 'utf8'),
      host: '127.0.0.1',
      port: 8080,
    },
  })
}

/**
 * Authenticate as a user holding `role` in roles/{uid}.
 *
 * Every rule in this repo resolves authority by READING roles/{uid}
 * (`roleData()`), not from token claims, so the doc has to be seeded with
 * rules disabled — exactly as the real app's bootstrap writes it.
 */
export async function seedRole(env, uid, role, extra = {}) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc(`roles/${uid}`).set({
      role,
      isMasterAdmin: extra.isMasterAdmin === true,
      email: extra.email || `${uid}@iift.edu`,
      displayName: extra.displayName || uid,
      ...extra,
    })
  })
}

export async function seedDoc(env, pathStr, data) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc(pathStr).set(data)
  })
}

/** A batch/cohort doc — hasValidCohort() requires it to exist for student writes. */
export async function seedBatch(env, cohort = '2026-2028') {
  await seedDoc(env, `batches/${cohort}`, { cohort, label: cohort, active: true })
}

export const studentDoc = (cohort = '2026-2028', extra = {}) => ({
  name: 'Test Student',
  rollNo: 'X1',
  cohort,
  ...extra,
})
