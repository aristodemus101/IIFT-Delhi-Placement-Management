# PlacementOS — IIFT Delhi Placement Management

A batch placement management system built with React + Firebase for the IIFT Delhi placement team.

---

## What's in it

| Module | What it does |
|---|---|
| **Roster** | Student records per cohort: filters, sort, CSV/Excel import, Quick Profile lookup |
| **Placed** | Placed students, by summer and final cycle |
| **Activity** | Opportunities and recruitment pipeline |
| **Intel** | Recruiter intelligence — which companies hire at which colleges, benchmarked against IIFT |
| **Outreach** | LinkedIn → contact enrichment via Apollo, with SPOC marking and per-user credit caps |
| **Alum Base** | 22,427-record alumni directory with cohort assignment to PC members |
| **Analytics** | Placement trends, TPO activity, Apollo credit spend by day/week/month |
| **Approvals** | Two-person approval queue for imports, placements and deletions |
| **Team Access** | Roles, page/action permissions, PC groups, cohorts |

---

## Live URLs

| Environment | URL | When to use |
|---|---|---|
| **Production** | https://iiftd-pc.web.app | The real app. Used by the placement team. |
| **Staging** | https://placement-mgmt-staging.web.app | For testing changes before they go live. |

---

## How deployments work

This project uses **GitHub Actions** for automated deployments. You never need to run build or deploy commands manually.

There are **two independent deploy tracks**, and this is the most important
thing to understand about the project:

| What | How it deploys | Trigger |
|---|---|---|
| **Frontend** (the website, everything in `src/`) | GitHub Actions, automatic | push to `main` |
| **Cloud Functions + Firestore rules** | **Manual** `firebase deploy` | run by a human |

**A push to `main` deploys the frontend only.** If you changed
`functions/index.js` or `firestore.rules`, you must deploy those by hand (see
*Deploying Firebase rules or functions* below). Forgetting this is why a new
feature can appear in the UI but error at runtime.

### Frontend track

```
[Make changes on your machine]
         ↓
npm run build && npx vitest run      ← verify locally first
         ↓
git push origin main
         ↓
GitHub builds and deploys → iiftd-pc.web.app
AND tags the next patch version + creates a release with a changelog
         ↓
gh run list --limit 5                ← watch until ✓ completed success
```

**Production is live only when the run reports `✓ completed success`.** A green
build with a failed deploy step still shows as a failed run, and the site does
**not** update.

### Which branch

Day-to-day work goes **directly to `main`**. The branches still exist and are
wired up, and you should use them for anything risky:

- push to **`staging`** → deploys to the staging project. Use this for schema
  changes, permission changes, or anything touching import logic.
- open a **pull request** → GitHub posts a temporary preview URL (7-day expiry).

**Never push to production without the user's explicit confirmation.**

---

## Setting up locally

### Prerequisites
- Node.js 22+ (hard requirement — `firebase-tools` v16+ refuses to run on Node 20)
- A Google account that is on the authorized team list

### Steps

```bash
# 1. Clone the repo
git clone https://github.com/aristodemus101/IIFT-Delhi-Placement-Management.git
cd IIFT-Delhi-Placement-Management

# 2. Install dependencies
npm install

# 3. Create your local environment file
cp .env.local.example .env.local
# Then open .env.local and fill in the Gemini API key

# 4. Start the dev server (runs against staging Firebase)
npm run dev
```

The dev server runs at `http://localhost:5173` and automatically connects to the **staging** Firebase project.

---

## Environment variables

Create a `.env.local` file in the project root (this file is gitignored — never commit it):

```
# NO Gemini key here. Anything prefixed VITE_ is COMPILED INTO THE PUBLIC
# BUNDLE by Vite and is readable by every visitor. The Gemini key lives in
# Secret Manager behind the callGemini Cloud Function:
#   firebase functions:secrets:set GEMINI_API_KEY
```

Get the Gemini API key from the team lead. The Firebase config is hardcoded in `src/lib/firebase.js` — no env vars needed for Firebase.

### How staging vs production is selected

The app picks the Firebase project automatically based on the URL:
- `localhost` or `placement-mgmt-staging` in the URL → uses staging Firebase
- Any other domain (e.g. `iiftd-pc.web.app`) → uses production Firebase

You don't need to set anything manually.

---

## Firebase projects

| Project | ID | Used for |
|---|---|---|
| Production | `placement-management-6133f` | Live data |
| Staging | `placement-mgmt-staging` | Testing |

Both projects have separate Firestore databases, Storage buckets, and Auth users. Changes in staging never affect production.

---

## GitHub Actions secrets (for new repo admins)

The CI/CD pipeline requires three secrets set in **GitHub → Settings → Secrets and variables → Actions**:

| Secret | What it is |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT_PLACEMENT_MANAGEMENT_6133F` | Service account JSON for the **production** project. The name is derived from the project id — `deploy-production.yml` references it exactly, so renaming it breaks the deploy. |
| `FIREBASE_SERVICE_ACCOUNT_PLACEMENT_MGMT_STAGING` | Service account JSON for the **staging** project. |

If the **Build** step passes but **Deploy** fails with `PERMISSION_DENIED` on
`firebasehosting.googleapis.com`, the service account lost access. Run
`firebase use production` **first**, then `firebase init hosting:github` —
running it against staging generates a staging secret, which is the usual
mistake. Alternatively grant the account **Firebase Hosting Admin** +
**Service Usage Consumer** in GCP IAM.

To get a service account JSON:
1. Firebase Console → select the project → gear icon → **Project Settings**
2. **Service accounts** tab → **Generate new private key**
3. Copy the entire contents of the downloaded JSON file into the secret

---

## Rolling back a bad deploy

### Option 1 — Firebase instant rollback (fastest, no code change)
1. Go to [Firebase Console → Hosting](https://console.firebase.google.com/project/placement-management-6133f/hosting/sites)
2. Click **Release history**
3. Find the last good version → click the three dots → **Rollback**

Live within seconds.

### Option 2 — Git revert (leaves a clean history)
```bash
# Find the bad commit hash
git log --oneline

# Revert it
git revert <commit-hash>

# Push to main — CI will redeploy automatically
git push origin main
```

---

## Roles and access

Roles are managed on the **Team Access** page inside the app. There are seven
roles, plus a separate master-admin flag.

| Role | What they can do |
|---|---|
| **Admin** | Everything except what master admin gates. Approves changes, deletes students, sees financial figures. |
| **Convener** / **Treasurer** / **Assistant to the Convener** | The three PC offices. Identical permissions: everything a committee member can do, plus approving placement changes, writing student records and managing intel. They do **not** get student deletion or financial figures. Separate roles for accountability and audit attribution, not a power gradient. |
| **Committee Member** | Proposes changes but cannot approve them. Full day-to-day access to Intel, Outreach and Alum Base. |
| **TPO** | Own outreach entries. Read-only elsewhere. Can see alumni names but **never** their phone or email. |
| **Faculty Incharge** | Analytics (TPO tab). Read-only. |

**Master admin** is a separate flag, not a role — a user can be `admin` without
it, and there can be **more than one**. Master admins bypass the allowlist and
can toggle the flag on other admins. The list is in `src/lib/roleConfig.js` →
`MASTER_ADMIN_EMAILS`. **The last active master admin cannot be removed, by any
path.**

Access is **scope-based**: a role maps to a set of scopes, and each check asks
whether the caller holds the scope. Page and action access can be narrowed
per-role from the Team Access grid — never widened beyond `admin`. The normative
reference is [`docs/IAM.md`](docs/IAM.md).

There is no "Viewer" role.

---

## Project structure

```
placement-mgmt/
├── .github/workflows/
│   ├── deploy-production.yml   ← Runs on push to main
│   ├── deploy-staging.yml      ← Runs on push to staging branch
│   └── preview.yml             ← Runs on pull requests
├── functions/
│   └── index.js                ← Firebase Cloud Functions (Push to Sheets, etc.)
├── src/
│   ├── lib/
│   │   ├── firebase.js         ← Firebase config + project selection logic
│   │   ├── iam.js              ← Role → scope matrix (pure data)
│   │   ├── permissions.js      ← Page/action/field tables, Team Access grid
│   │   ├── usePermissions.js   ← Runtime permission hook
│   │   ├── roleConfig.js       ← MASTER_ADMIN_EMAILS
│   │   ├── AuthContext.jsx     ← Auth state + role loading
│   │   ├── BatchContext.jsx    ← Active cohort state
│   │   ├── PendingChangesContext.jsx  ← Proposal/approval workflow
│   │   ├── firestoreCache.js   ← Shared-socket + fetch-once caching
│   │   ├── alumni.js           ← Alum Base pure helpers
│   │   ├── intel.js            ← Intel mapping, dedup, fuzzy match
│   │   └── gemini.js           ← Column auto-mapping for the Remapper
│   ├── components/
│   │   ├── Layout.jsx          ← Sidebar + nav shell
│   │   ├── UI.jsx              ← Shared UI components
│   │   └── AlumUI.jsx          ← Search, combobox, pager, toast
│   ├── pages/
│   │   ├── AdminPage.jsx       ← Team Access, page/action grid, cohorts
│   │   ├── DashboardPage.jsx   ← Stats overview
│   │   ├── RosterPage.jsx      ← Student list + filters + import
│   │   ├── ActivityPage.jsx    ← Opportunities tracker
│   │   ├── PlacedPage.jsx      ← Placed students
│   │   ├── IntelPage.jsx       ← Recruiter intelligence
│   │   ├── OutreachPage.jsx    ← Apollo contact enrichment
│   │   ├── AlumBasePage.jsx    ← Alumni directory
│   │   ├── AnalyticsPage.jsx   ← Placement analytics
│   │   └── ApprovalsPage.jsx   ← Pending change approvals
│   └── main.jsx
├── docs/
│   ├── IAM.md                  ← Normative authorization reference
│   └── ARCHITECTURE.md         ← System shape and data flow
├── firestore.rules             ← Firestore security rules
├── storage.rules               ← Storage security rules
├── firebase.json               ← Hosting + functions config
└── .firebaserc                 ← Project aliases (staging/production)
```

---

## Deploying Firebase rules or functions

Rules and functions are **not** deployed automatically by CI (only hosting is). To deploy them manually:

```bash
# Deploy Firestore + Storage rules
firebase deploy --only firestore:rules,storage -P production

# Deploy Cloud Functions
firebase deploy --only functions -P production

# Deploy everything
firebase deploy -P production
```

Always deploy rules to staging first and test before doing production.

---

## Common tasks

### Add a new team member
1. Go to **Team Access** → **Add person** → enter their email and pick a role.
2. They can be added **before** they have ever signed in — the allowlist
   (`config/authorizedUsers`) is read on first login, so the role is waiting
   for them.

### Add a new cohort of committee members
**Team Access** → **New group**. A PC group (e.g. `PC2628`) records who
administers; a *batch* records which students are administered. They are
different things.

### Add a new student cohort
1. Go to **Team Access** → **Cohorts** section → **New Cohort**
2. Import students via the **Import** button on the Roster page

### Update the Gemini API key
1. Update `.env.local` locally (for dev)
2. Rotate the Gemini key with `firebase functions:secrets:set GEMINI_API_KEY`, then redeploy `callGemini`. It is NOT a GitHub secret and must never become a `VITE_` variable.
3. Push any commit to trigger a rebuild — the new key will be baked in

---

## Running the tests

```bash
npx vitest run          # unit + permission-parity suites
npm run test:rules      # Firestore rules against the emulator
```

`test:rules` needs a JDK:

```bash
brew install openjdk
export JAVA_HOME=$(brew --prefix openjdk)
```

Run the rules suite **before** touching `firestore.rules`. It is a
characterization suite — it pins existing behaviour, so a change that moves any
role's access fails loudly rather than silently.

---

## A note on dependencies

If you regenerate `package-lock.json`, use **npm 10.8.2** (Node 20's npm), not
npm 11. npm 11 drops `"optional": true` from 26 of the 49 `@esbuild/*` platform
packages, and `npm ci` then fails on the Linux CI runner with
`EBADPLATFORM ... Unsupported platform for @esbuild/netbsd-arm64`.

Only *generation* is version-sensitive — the resulting lockfile installs fine
under Node 22. Verify with exactly what CI runs:

```bash
npm ci && npm run build && npx vitest run
```

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 18 + Vite |
| Routing | React Router v6 |
| Database | Firebase Firestore |
| Auth | Firebase Authentication (Google) |
| Storage | Firebase Storage |
| Hosting | Firebase Hosting |
| Functions | Firebase Cloud Functions (Node.js) |
| AI | Google Gemini API |
| CI/CD | GitHub Actions |
