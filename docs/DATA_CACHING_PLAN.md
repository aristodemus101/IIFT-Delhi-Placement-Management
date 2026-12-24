# Fixing refetch-on-every-tab-switch

Status: **SHIPPED**. Implemented as `src/lib/firestoreCache.js`
(`useLiveCollection` / `useCachedCollection` / `freshnessLabel`). Kept as the
design record and the measurement that motivated it.

## The measurement

Every data hook in the app follows the same shape:

```js
useEffect(() => {
  const unsub = onSnapshot(query(...), snap => setRows(...))
  return () => unsub()          // ← dies the moment the tab unmounts
}, [])
```

So switching tabs tears the listener down and rebuilds it from zero.

| Collection | Docs | Re-read on every visit |
|---|---:|---|
| `alumni` | 10,036 | yes |
| `outreachContacts` | 9,035 | yes |
| `intel` | 3,260 | yes |
| `students` | 492 | yes |
| `opportunities` | 198 | yes |
| **Total** | **~23,000** | **per tab switch** |

That is the slowness, and it is also billed per document read.

Alum Base is already fixed (module-level cache, shipped in v1.1.0). The same
treatment should apply to the rest, but *not* the same mechanism for all of
them — the right pattern depends on how a collection actually changes.

## The two patterns

### A. Shared live listener — for data others change while you watch

One listener per collection for the whole app, not one per mount. Components
subscribe to a shared store; the last one to unmount does **not** close the
socket. Reopening the tab is instant because the data never left, and it is
still live, so another PC's edit appears within seconds.

Right for: **Outreach** (contacts enrich asynchronously via the Apollo
webhook, so rows change under you), **Alum Base comments/calls**,
**students** and **opportunities** (approval flow writes land continuously).

Cost: one open socket per collection for the session, which is what a live
collaborative app is supposed to have.

### B. Cached fetch with explicit refresh — for data that changes rarely

Fetch once into a module-level cache, serve every later mount from memory, and
offer a visible **Refresh** control. No socket at all.

Right for: **Intel**. 3,260 records that change when someone uploads a batch
or edits one record — not something that needs a live socket open all session.
A stale-time (say 5 minutes) plus a manual refresh is both cheaper and
honest about what the data is.

Alum Base's directory already uses this, correctly: 10k rows that change
rarely, with comments and calls on live listeners because *those* are
collaborative.

## What each page gets

| Page | Pattern | Why |
|---|---|---|
| Alum Base directory | B (done) | 10k rows, rarely edited |
| Alum Base comments / calls | A (done) | two PCs working the same alum |
| Outreach contacts | **A** | Apollo webhook fills phone numbers live |
| Apollo usage / call log | **A** | counters move while you watch |
| Intel | **B** + Refresh | batch uploads, not live collaboration |
| Students | **A** | approvals write constantly |
| Opportunities | **A** | pipeline moves during a drive |

## Implementation

One shared helper, `src/lib/firestoreCache.js`, with both patterns behind one
API so no page reimplements them:

```js
useLiveCollection(path, opts)    // pattern A — shared socket, survives unmount
useCachedCollection(path, opts)  // pattern B — fetch once, manual refresh
```

Both are keyed by uid and cleared on sign-out, so a second user never sees the
first one's data. Both share an in-flight promise, so two components mounting
together make one request.

The existing ad-hoc cache inside `useAlumni.js` moves into this helper so
there is one implementation, not two.

## What must not break

1. A write by another user still appears without a reload on every page using
   pattern A.
2. Sign-out clears every cache.
3. Intel must show a clear way to refresh, since it is no longer live.
4. No page loses data on first load — a cold cache still fetches.
