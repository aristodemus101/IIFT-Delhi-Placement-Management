import { defineConfig } from 'vitest/config'

// Firestore security-rules tests. Separate from the app suite because they
// need a running emulator (firebase emulators:exec provides it) and must run
// serially: every file shares one emulator instance, and each file's cleanup
// clears the whole database, so concurrent files would wipe each other's seed
// data mid-test.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/rules/**/*.test.js'],
    testTimeout: 20000,
    hookTimeout: 20000,
    fileParallelism: false,
    sequence: { concurrent: false },
  },
})
