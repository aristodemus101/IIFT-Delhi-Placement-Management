# Backups and restore

## What is running

Firestore **managed backup schedules** — not a cron job, not a script. Google
takes the snapshot server-side; there is no code here to rot.

| | |
|---|---|
| Project | `placement-management-6133f` (production) |
| Recurrence | Daily |
| Retention | 49 days (7 weeks) |
| Created | 2026-12-25 |

Check it:

```bash
npx firebase firestore:backups:schedules:list --project production
npx firebase firestore:backups:list --project production
```

The first snapshot appears within 24 hours of the schedule being created.

## Why managed rather than a scheduled export

A Cloud Function writing nightly exports to Storage was the other option. It
was rejected because:

- Functions deploy on **Track 2, manually** (see CLAUDE.md). A backup job
  nobody remembers to deploy is a backup that silently never runs — the worst
  possible failure, because you only discover it when you need the data.
- It would need its own service account, bucket, lifecycle rules and failure
  alerting. Managed schedules need none of that.
- Managed backups restore to a **new database** without touching the live one,
  which is what makes the restore drill below safe to actually perform.

## Restoring

**Read this before you need it.** A restore creates a NEW database; it does
not overwrite `(default)`. That is deliberate — you compare before you switch.

```bash
# 1. Find the backup you want
npx firebase firestore:backups:list --project production

# 2. Restore it into a NEW database, never over the live one
npx firebase firestore:databases:restore \
  --project production \
  --database restore-check \
  --backup projects/placement-management-6133f/locations/<LOC>/backups/<ID>

# 3. Inspect it before trusting it
#    Point a script at databaseId 'restore-check' and count documents:
#    students, intel, alumni, outreachContacts should be in the right order
#    of magnitude (≈490 / 3,260 / 22,427 / 9,000+ as of Dec 2026).

# 4. Only then decide. Options, in increasing order of disruption:
#    a. Copy the few collections you actually lost, with a script.
#    b. Point the app at the restored database (firebase.js databaseId).
#    c. Delete (default) and rename. Last resort.

# 5. Clean up, or you pay for two databases
npx firebase firestore:databases:delete restore-check --project production
```

## Restore drill

An untested backup is a guess. Run this **once per term**, and after any
change to the data model:

1. Restore the most recent backup to `restore-check` (step 2 above).
2. Count documents in the four main collections. Compare against production.
3. Spot-check one student, one intel record and one alum for field shape —
   particularly `_placement_summer` / `_placement_final`, which are nested.
4. Delete `restore-check`.
5. Note the date and the counts at the bottom of this file.

### Drill log

| Date | Backup used | Result |
|---|---|---|
| _(none yet — schedule created 2026-12-25, first snapshot within 24h)_ | | |

## What is NOT backed up

- **Cloud Storage** (`alum-base/**`, `imports/`). The alumni workbook is
  sealed to all clients by `storage.rules`; it is recoverable only from
  whoever holds the original file. Worth a manual copy somewhere durable.
- **Firestore security rules** and **Cloud Functions** — these live in this
  git repo, which is the backup. Confirm they are committed.
- **Secret Manager** (`APOLLO_API_KEY`, `APOLLO_WEBHOOK_TOKEN`). Not in any
  backup by design. If lost, reissue from the Apollo dashboard.
- **Auth users.** Firestore backups do not include Firebase Auth accounts.
  Users signing in with Google would simply sign in again, but their `uid`
  would change, which would orphan every `roles/{uid}` document. Export
  separately if this ever matters:
  `npx firebase auth:export users.json --project production`
