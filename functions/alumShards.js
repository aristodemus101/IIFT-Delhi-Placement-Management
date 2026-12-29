/**
 * Pure sharding logic for the alum directory. No Firebase imports, so it is
 * unit-tested from the app suite (src/__tests__/alumShardsFn.test.js), the
 * same arrangement as apolloLimits.js.
 *
 * This MUST stay in step with SHARD_FIELDS / LIVE_FIELDS in src/lib/alumni.js.
 * A parity test asserts the two lists are identical — if they drift, the
 * client merges fields the writer never wrote.
 */

/** Allow-list. Anything not named here never enters a shard. */
const SHARD_FIELDS = [
  'id', 'name', 'company', 'role', 'batch', 'program', 'campus',
  'domain', 'location', 'linkedin', 'rollNo', 'course',
  'hasPhone', 'hasEmail', 'oldRecord', 'unverified',
  'searchText', 'nameKey', 'companyKey',
  // Everything mutable is sharded too, INCLUDING call state. The overlay
  // then only covers alumni edited since the last rebuild (bounded by
  // updatedAt), instead of everyone ever called — which would grow with the
  // campaign until the saving vanished.
  'manualPcIds', 'commentCount', 'callStatus', 'callCount', 'doNotContact',
]

/**
 * Fields the client's live overlay may override. They ARE sharded as well;
 * the overlay only corrects alumni edited since the last rebuild, so its
 * size tracks the edit rate rather than the corpus.
 */
const LIVE_FIELDS = [
  'callStatus', 'callCount', 'doNotContact',
]

const SHARD_SIZE = 400

function toShardRow(record) {
  const out = {}
  for (const k of SHARD_FIELDS) {
    const v = record?.[k]
    if (v !== undefined) out[k] = v
  }
  return out
}

/**
 * Deterministic: sorted by id, so an unchanged corpus produces byte-identical
 * shards and a regeneration that changes nothing writes nothing.
 */
function buildShards(records, { size = SHARD_SIZE } = {}) {
  const rows = (records || [])
    .filter((r) => r && r.id)
    .slice()
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(toShardRow)

  const shards = []
  for (let i = 0; i < rows.length; i += size) {
    shards.push({ index: shards.length, rows: rows.slice(i, i + size) })
  }
  return shards
}

/** Second line of defence behind the allow-list. */
function shardLeaksContact(shards) {
  const banned = ['phone', 'phones', 'email', 'emails', 'contact']
  for (const shard of shards || []) {
    for (const row of shard?.rows || []) {
      for (const k of Object.keys(row)) if (banned.includes(k)) return true
    }
  }
  return false
}

/** Stable digest of a shard's rows, to skip writes that change nothing. */
function shardDigest(shard) {
  return JSON.stringify(shard?.rows || [])
}

module.exports = {
  SHARD_FIELDS, LIVE_FIELDS, SHARD_SIZE,
  toShardRow, buildShards, shardLeaksContact, shardDigest,
}

/**
 * Should a rebuild publish this corpus?
 *
 * A rebuild DELETES shards the new corpus no longer needs, so a query that
 * wrongly returned few or no rows would wipe the published directory. Clients
 * fall back to the full 22k read, so nothing is lost permanently — but the
 * saving is gone and nobody is told. A genuine loss of >10% of alumni is an
 * incident in its own right, so refusing and flagging is correct either way.
 *
 * @returns {{ok: true} | {ok: false, reason: string}}
 */
function shouldPublish(newCount, prevCount) {
  if (!prevCount) return { ok: true }                       // first ever build
  if (newCount === 0) return { ok: false, reason: 'empty-corpus' }
  if (newCount < prevCount * 0.9) return { ok: false, reason: 'corpus-shrank' }
  return { ok: true }
}

/** Minimum gap between full rebuilds; each one reads the whole collection. */
const MIN_REBUILD_GAP_MS = 30 * 60 * 1000

/** True if enough time has passed since the last successful build. */
function mayRebuild(lastBuiltMs, nowMs = Date.now()) {
  if (!lastBuiltMs) return true
  return nowMs - lastBuiltMs >= MIN_REBUILD_GAP_MS
}

module.exports.shouldPublish = shouldPublish
module.exports.mayRebuild = mayRebuild
module.exports.MIN_REBUILD_GAP_MS = MIN_REBUILD_GAP_MS
