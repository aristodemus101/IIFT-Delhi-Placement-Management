# PlacementOS — AGENTS.md

Project-level instructions for Codex and other coding agents.

> **The normative project instructions live in [`CLAUDE.md`](CLAUDE.md). Read that file first — all of it.**
>
> This file used to be a full copy of `CLAUDE.md`. It drifted: by the time it was
> replaced it still described a permissions model that had been rebuilt, an
> Apollo budget that had been superseded, and a version scheme the pipeline no
> longer used. Two 900-line near-duplicates cannot be kept honest by hand, so
> the duplicate is gone. Everything below is the delta that is specific to
> agents other than Claude Code.

---

## Reading order

1. **[`CLAUDE.md`](CLAUDE.md)** — stack, deploy flow, roles, collections, schemas,
   invariants, the Engineering Operating System, and the skill chains.
2. **[`docs/IAM.md`](docs/IAM.md)** — the normative authorization reference. Read
   before touching any role, scope, permission or `firestore.rules` change.
3. **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)** — system shape and data flow.
4. **[`README.md`](README.md)** — setup and the human-facing contribution flow.

---

## Codex-specific conventions

- **Co-author line:** `Co-Authored-By: Codex <noreply@openai.com>` — use the model
  actually used. (Claude Code uses its own line; see `CLAUDE.md`.)
- Everything else in `CLAUDE.md` → *Git / Commit Conventions* applies unchanged:
  stage specific files, never `git add -A`; never push to production without
  explicit user confirmation.

---

## Non-negotiables (full list in `CLAUDE.md` → Known Invariants)

These are the ones most often broken by an agent working from a stale summary:

1. **Never rename `faculty_coordinator`** — internal key, stored in Firestore.
2. **Firestore rules are the authoritative security layer.** UI permission
   checks are UX only. A change to `src/lib/iam.js` that is not mirrored in
   `firestore.rules` and `functions/iam.js` is incomplete — `iamParity.test.js`
   and `iam.test.js` will fail.
3. **Functions and rules do NOT deploy via the GitHub Actions pipeline.** Pushing
   to `main` ships the frontend only.
4. **The alumni workbook in Storage is sealed** (`allow read, write: if false`
   for every role, master admin included). Do not add a signed-URL callable or
   an "admin can download" path.
5. **`config/authorizedUsers` must always exist.**
6. **SIP columns are never stored on the student doc.**

---

## Before you start

Run the tests. They encode most of the invariants above:

```bash
npx vitest run          # unit + parity suites
npm run test:rules      # Firestore rules (needs a JDK + emulator)
```
