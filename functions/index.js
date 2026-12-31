const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https')
const { defineSecret }                  = require('firebase-functions/params')
const { initializeApp }                 = require('firebase-admin/app')
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore')
const limits = require('./apolloLimits')

initializeApp()

// Secrets — set via `firebase functions:secrets:set <NAME>`. Injected into the
// function runtime only; never present in the client, Firestore, or git.
const APOLLO_API_KEY       = defineSecret('APOLLO_API_KEY')
const APOLLO_WEBHOOK_TOKEN = defineSecret('APOLLO_WEBHOOK_TOKEN')

// Public base URL of the deployed functions (for building the phone webhook_url).
// asia-south1 Gen-2 functions are served at:
//   https://<region>-<project>.cloudfunctions.net/<fn>
const FUNCTIONS_BASE_URL = 'https://asia-south1-placement-management-6133f.cloudfunctions.net'

// Per-year playground sheet IDs (service account must have editor access on each)
const PLAYGROUND_SHEET_IDS = {
  '27': '1vItl6Nbb7_zQNzuXTgooGYXC1ir---msiUf5E-Rkx94',
  '28': '145E7AxnihIY4KuHfpuLJG2Z0km64oRWk',
}
const DEFAULT_SHEET_ID = PLAYGROUND_SHEET_IDS['27']

// Fetch an access token from the GCE metadata server (works in Cloud Run / Gen 2 functions)
async function getAccessToken() {
  const res = await fetch(
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
    { headers: { 'Metadata-Flavor': 'Google' } }
  )
  if (!res.ok) throw new Error(`Metadata server error: ${res.status} ${await res.text()}`)
  const { access_token } = await res.json()
  return access_token
}

// Minimal Sheets API wrapper using plain fetch + access token
async function sheetsRequest(token, sheetId, method, path, body) {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}${path}`
  const res = await fetch(url, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json()
  if (!res.ok) throw new Error(`Sheets API ${method} ${path} → ${res.status}: ${JSON.stringify(data.error || data)}`)
  return data
}

async function assertAdmin(auth) {
  if (!auth?.uid) throw new HttpsError('unauthenticated', 'Must be signed in')
  const snap = await getFirestore().doc(`roles/${auth.uid}`).get()
  if (!snap.exists || !['admin', 'committee'].includes(snap.data()?.role)) {
    throw new HttpsError('permission-denied', 'Admin access required')
  }
}

const ALLOWED_ORIGINS = [
  'https://iiftd-pc.web.app',
  'https://iiftd-pc.firebaseapp.com',
  'http://localhost:5173',
  'http://localhost:4173',
]

exports.pushFilteredToSheet = onCall({ region: 'asia-south1', invoker: 'public', cors: ALLOWED_ORIGINS }, async (request) => {
  await assertAdmin(request.auth)

  const { rows, headers, label, yearCode } = request.data
  if (!Array.isArray(rows) || !rows.length)       throw new HttpsError('invalid-argument', 'No rows provided')
  if (!Array.isArray(headers) || !headers.length) throw new HttpsError('invalid-argument', 'No headers provided')

  // Resolve which sheet to write to based on year code (e.g. '27', '28')
  const spreadsheetId = (yearCode && PLAYGROUND_SHEET_IDS[yearCode]) || DEFAULT_SHEET_ID

  const now      = new Date()
  const timePart = now.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).replace(':', '')
  const tabName  = `${label} ${timePart}`.slice(0, 100)

  let token
  try {
    token = await getAccessToken()
  } catch (e) {
    throw new HttpsError('internal', 'Could not get access token: ' + e.message)
  }

  // Create new tab
  let newSheetId
  try {
    const addRes = await sheetsRequest(token, spreadsheetId, 'POST', ':batchUpdate', {
      requests: [{ addSheet: { properties: { title: tabName } } }]
    })
    newSheetId = addRes.replies[0].addSheet.properties.sheetId
  } catch (e) {
    throw new HttpsError('internal', 'Failed to create tab: ' + e.message)
  }

  // Write data
  try {
    await sheetsRequest(token, spreadsheetId, 'PUT',
      `/values/'${tabName}'!A1?valueInputOption=USER_ENTERED`,
      { values: [headers, ...rows] }
    )
  } catch (e) {
    throw new HttpsError('internal', 'Failed to write data: ' + e.message)
  }

  // Style header row
  try {
    await sheetsRequest(token, spreadsheetId, 'POST', ':batchUpdate', {
      requests: [
        {
          repeatCell: {
            range: { sheetId: newSheetId, startRowIndex: 0, endRowIndex: 1 },
            cell: {
              userEnteredFormat: {
                textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } },
                backgroundColor: { red: 0.18, green: 0.35, blue: 0.64 },
              },
            },
            fields: 'userEnteredFormat(textFormat,backgroundColor)',
          },
        },
        {
          updateSheetProperties: {
            properties: { sheetId: newSheetId, gridProperties: { frozenRowCount: 1 } },
            fields: 'gridProperties.frozenRowCount',
          },
        },
        {
          autoResizeDimensions: {
            dimensions: { sheetId: newSheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: headers.length },
          },
        },
      ],
    })
  } catch (_) {
    // Styling failure is non-fatal
  }

  return {
    tabName,
    sheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit#gid=${newSheetId}`,
    rowCount: rows.length,
    yearCode: yearCode || '27',
  }
})


// ═══════════════════════════════════════════════════════════════════════════
//  Apollo LinkedIn → contact enrichment
//  - enrichContacts: onCall, admin|committee, spends Apollo credits (guarded)
//  - apolloPhoneWebhook: public onRequest, receives async phone numbers
// ═══════════════════════════════════════════════════════════════════════════

const APOLLO_MATCH_URL = 'https://api.apollo.io/api/v1/people/match'
const OUTREACH_COLLECTION = 'outreachContacts'
const USAGE_DOC = 'config/apolloUsage'

// Atomically increment usage counters, including nested day-bucket counters
// like phoneByDay.<day>. update() interprets a key containing "." as a nested
// field path (set() does not), so the day buckets increment reliably instead
// of creating a literal dotted field name. Falls back to creating the doc on
// the first-ever write (when update() fails because the doc doesn't exist).
// `increments` is a flat map of dottedFieldPath → number.
async function bumpUsage(db, increments) {
  const ref = db.doc(USAGE_DOC)
  const data = { lastUpdated: FieldValue.serverTimestamp() }
  for (const [path, n] of Object.entries(increments)) {
    data[path] = FieldValue.increment(n)
  }
  try {
    await ref.update(data)
  } catch (e) {
    // Doc doesn't exist yet → create it. Expand dotted paths into a nested
    // object so the initial structure is correct.
    const seed = { lastUpdated: FieldValue.serverTimestamp() }
    for (const [path, n] of Object.entries(increments)) {
      const segs = path.split('.')
      let node = seed
      for (let i = 0; i < segs.length - 1; i++) {
        node[segs[i]] = node[segs[i]] || {}
        node = node[segs[i]]
      }
      node[segs[segs.length - 1]] = n
    }
    await ref.set(seed, { merge: true })
  }
}

// YYYY-MM-DD in Asia/Kolkata — the key for the daily phone budget.
function todayKeyIST() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())
  return parts // en-CA gives YYYY-MM-DD
}

// resolveCompany lives in apolloLimits.js (pure + unit-tested); aliased here.
const resolveCompany = limits.resolveCompany

// Server-side authorization for enrichContacts (the money-spending action).
// Mirrors the client's usePermissions logic so a Team Access grant actually
// takes effect: admin always allowed; otherwise the role must appear in the
// /config/actionAccess override for 'enrichContacts' if one exists, else in the
// hardcoded default. This is what lets you grant TPOs access via the toggle
// (and lets you revoke it) without ever editing/redeploying this function.
const ENRICH_DEFAULT_ROLES = ['admin', 'committee']

async function assertEnrichRole(auth) {
  if (!auth?.uid) throw new HttpsError('unauthenticated', 'Must be signed in')
  const db = getFirestore()
  const roleSnap = await db.doc(`roles/${auth.uid}`).get()
  const role = roleSnap.exists ? roleSnap.data()?.role : null
  if (!role) throw new HttpsError('permission-denied', 'No role assigned')
  if (role === 'admin') return // admin is always allowed

  // FAIL CLOSED. This used to swallow a read failure and fall back to the
  // defaults, which silently re-granted access to a role an admin had
  // explicitly revoked in config — and this call spends real money. If the
  // override cannot be read, the permission is unknown, and unknown is not
  // permission.
  let allowed
  try {
    const cfg = await db.doc('config/actionAccess').get()
    const override = cfg.exists ? cfg.data()?.enrichContacts : null
    allowed = Array.isArray(override) ? override : ENRICH_DEFAULT_ROLES
  } catch (err) {
    console.error('actionAccess read failed; refusing to enrich', err)
    throw new HttpsError('unavailable',
      'Could not verify your permission to enrich contacts. Try again shortly.')
  }

  if (!allowed.includes(role)) {
    throw new HttpsError('permission-denied', 'You do not have permission to enrich contacts.')
  }
}

// Count Apollo calls in the trailing hour from the usage ledger.
async function callsInLastHour(db) {
  const cutoff = Timestamp.fromMillis(Date.now() - 60 * 60 * 1000)
  const snap = await db.collection('apolloCallLog').where('at', '>=', cutoff).count().get()
  return snap.data().count
}

// target: { kind: 'url', value } or { kind: 'id', value } — people/match
// accepts either a LinkedIn URL or an Apollo person id.
async function callApolloMatch(apiKey, target, wantPhone, webhookUrl) {
  const body = target.kind === 'id' ? { id: target.value } : { linkedin_url: target.value }
  if (wantPhone) {
    body.reveal_phone_number = true
    body.webhook_url = webhookUrl
  }
  const res = await fetch(APOLLO_MATCH_URL, {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache',
    },
    body: JSON.stringify(body),
  })
  if (res.status === 401 || res.status === 403) {
    throw new HttpsError('internal', 'APOLLO_AUTH') // bad key — caller maps to admin alert
  }
  if (res.status === 429) {
    throw new HttpsError('resource-exhausted', 'Apollo rate limit (429). Try again later.')
  }
  if (!res.ok) {
    const txt = await res.text()
    throw new Error(`Apollo ${res.status}: ${txt.slice(0, 200)}`)
  }
  return res.json()
}

exports.enrichContacts = onCall(
  { region: 'asia-south1', invoker: 'public', cors: ALLOWED_ORIGINS, secrets: [APOLLO_API_KEY, APOLLO_WEBHOOK_TOKEN] },
  async (request) => {
    await assertEnrichRole(request.auth)
    const db = getFirestore()

    const { urls, apolloIds, wantPhone } = request.data || {}
    const urlArr = Array.isArray(urls) ? urls : []
    const idArr = Array.isArray(apolloIds) ? apolloIds.map(x => String(x || '').trim()).filter(Boolean) : []
    if (urlArr.length === 0 && idArr.length === 0) {
      throw new HttpsError('invalid-argument', 'Provide urls or apolloIds to enrich.')
    }

    // 1. Build the unified target list.
    //    - URLs: validated + de-duped by normalized URL.
    //    - Apollo ids (from people search): de-duped as-is.
    const { valid, invalid, duplicates } = limits.dedupeAndValidate(urlArr)
    const seenIds = new Set()
    const idTargets = []
    for (const id of idArr) { if (!seenIds.has(id)) { seenIds.add(id); idTargets.push({ kind: 'id', value: id }) } }
    const urlTargets = valid.map(v => ({ kind: 'url', value: v.original, normalized: v.normalized }))
    const allTargets = [...idTargets, ...urlTargets]

    const perCall = limits.checkPerCallCaps(allTargets.length, !!wantPhone)
    if (!perCall.ok) throw new HttpsError('failed-precondition', perCall.error)

    // 2. Skip anyone already enriched (never pay twice).
    //    URL targets dedup by linkedinUrlNormalized; id targets by apolloId.
    const toEnrich = []
    const skipped = []
    for (const t of allTargets) {
      const q = t.kind === 'id'
        ? db.collection(OUTREACH_COLLECTION).where('apolloId', '==', t.value).limit(1)
        : db.collection(OUTREACH_COLLECTION).where('linkedinUrlNormalized', '==', t.normalized).limit(1)
      const existing = await q.get()
      if (!existing.empty) {
        const data = existing.docs[0].data()
        const needsPhone = wantPhone && !data.phone && data.phoneStatus !== 'pending'
        if (needsPhone) {
          toEnrich.push({ ...t, existingId: existing.docs[0].id })
        } else {
          skipped.push(t.value)
        }
      } else {
        toEnrich.push(t)
      }
    }

    if (toEnrich.length === 0) {
      return { enriched: 0, skipped: skipped.length, invalid, duplicates, message: 'All submitted contacts are already enriched.' }
    }

    // 3. Rolling hourly Apollo-call cap.
    const callsLastHour = await callsInLastHour(db)
    const hourly = limits.checkHourlyRate(callsLastHour, toEnrich.length)
    if (!hourly.ok) throw new HttpsError('resource-exhausted', hourly.error)

    // 4. Account-wide daily phone budget. Count BOTH already-delivered phones
    //    (phoneByDay) AND still-in-flight requests (phoneRequestedByDay) — a
    //    burst of concurrent requests must not each pass the check before any
    //    webhook lands. Requested-but-undelivered is reconciled: when a webhook
    //    resolves it moves from "requested" to "delivered", so we don't want to
    //    double-count. We take the max of (requested, delivered) per day as the
    //    conservative "committed" figure.
    //    RESERVED IN A TRANSACTION, up front. Previously this read the
    //    counters with a plain get() and only incremented them AFTER the
    //    Apollo calls, so two concurrent requests both saw the same figure,
    //    both passed, and the account could overspend its daily budget. The
    //    reservation is now written inside the same transaction that reads
    //    it, so the second caller sees the first one's claim.
    //
    //    Reserving before the work means a crashed call leaves the budget
    //    slightly over-reserved for the rest of the day — the safe direction
    //    when the alternative is spending money that was never checked.
    let allowedPhone = 0
    const dayKey = todayKeyIST()
    if (wantPhone) {
      const callerUid = request.auth.uid
      allowedPhone = await db.runTransaction(async (tx) => {
        const usageSnap = await tx.get(db.doc(USAGE_DOC))
        const u = usageSnap.exists ? usageSnap.data() : {}

        // PER-PERSON FIRST. Someone at their own cap must be told that, not
        // that the shared pool is gone — and the per-call cap is not a daily
        // one, so without this a single user could take four calls of 25.
        const myUsed = u?.phoneByUserDay?.[dayKey]?.[callerUid] || 0
        const mine = limits.checkPerUserPhoneBudget(
          myUsed, toEnrich.length, limits.DEFAULT_DAILY_PHONE_PER_USER,
        )
        if (!mine.ok && mine.allowedPhone === 0) {
          throw new HttpsError('resource-exhausted', mine.error)
        }

        // Then the account-wide pool, which can only narrow it further.
        const delivered = u?.phoneByDay?.[dayKey] || 0
        const requested = u?.phoneRequestedByDay?.[dayKey] || 0
        const committed = Math.max(delivered, requested)
        const budget = limits.checkDailyPhoneBudget(
          committed, mine.allowedPhone, limits.DEFAULT_DAILY_PHONE_BUDGET,
        )
        if (!budget.ok && budget.allowedPhone === 0) {
          throw new HttpsError('resource-exhausted', budget.error)
        }

        const grant = Math.min(mine.allowedPhone, budget.allowedPhone)
        // Claim against BOTH counters in the same transaction, so a burst of
        // concurrent calls cannot slip past either cap.
        tx.set(db.doc(USAGE_DOC), {
          phoneRequestedByDay: { [dayKey]: requested + grant },
          phoneByUserDay: { [dayKey]: { [callerUid]: myUsed + grant } },
        }, { merge: true })
        return grant
      })
    }

    const apiKey = APOLLO_API_KEY.value()
    const webhookToken = APOLLO_WEBHOOK_TOKEN.value()
    const enrichedBy = { uid: request.auth.uid, email: request.auth.token?.email || '' }

    let enriched = 0, notFound = 0, errors = 0, phoneRequested = 0
    const cards = []

    for (let i = 0; i < toEnrich.length; i++) {
      const t = toEnrich[i]
      const thisWantsPhone = wantPhone && phoneRequested < allowedPhone
      const requestId = `${Date.now()}_${Math.random().toString(36).slice(2)}_${i}`
      const webhookUrl = `${FUNCTIONS_BASE_URL}/apolloPhoneWebhook?token=${encodeURIComponent(webhookToken)}&rid=${encodeURIComponent(requestId)}`

      // Log the Apollo call for the hourly-rate ledger (count-based).
      await db.collection('apolloCallLog').add({ at: FieldValue.serverTimestamp(), by: enrichedBy.uid })

      let data
      try {
        data = await callApolloMatch(apiKey, t, thisWantsPhone, webhookUrl)
      } catch (err) {
        if (err instanceof HttpsError && err.message === 'APOLLO_AUTH') {
          await db.collection('auditLog').add({
            type: 'apollo_enrich', status: 'auth_error', by: enrichedBy, at: FieldValue.serverTimestamp(),
            detail: 'Apollo rejected the API key (401/403).',
          })
          throw new HttpsError('internal', 'Apollo API key was rejected. Contact an admin to check the key.')
        }
        errors++
        continue
      }

      const person = data?.person
      const confidence = person?.match_confidence || 'none'
      if (!person || confidence === 'none') { notFound++; continue }

      const email = person.email || ''
      // Phone comes async via webhook; mark pending if we requested it.
      const phoneStatus = thisWantsPhone ? 'pending' : 'not_requested'
      if (thisWantsPhone) phoneRequested++

      const company = resolveCompany(person)
      const industry = limits.resolveIndustry(person)
      const title = limits.cleanTitle(person, company)
      // Prefer the real LinkedIn URL from the enrichment result; fall back to
      // the input URL for url-targets. Store the normalized form for dedup.
      const resolvedUrl = person.linkedin_url || (t.kind === 'url' ? t.value : '')
      const resolvedNormalized = resolvedUrl
        ? limits.normalizeLinkedinUrl(resolvedUrl)
        : (t.kind === 'url' ? t.normalized : '')

      const docData = {
        linkedinUrl: resolvedUrl,
        linkedinUrlNormalized: resolvedNormalized,
        apolloId: person.id || (t.kind === 'id' ? t.value : ''),
        name: person.name || [person.first_name, person.last_name].filter(Boolean).join(' ') || '',
        title,
        company,
        // Apollo's own industry string, stored verbatim. The response always
        // carried this; the code read only organization.name and dropped it.
        // Blank for contacts enriched before this shipped — it populates going
        // forward rather than being backfilled, since re-enriching costs
        // credits against the daily budget.
        industry,
        email,
        phone: '',
        phoneStatus,
        requestId: String(requestId), // stored as string — Apollo request ids exceed JS safe-int range
        location: [person.city, person.state, person.country].filter(Boolean).join(', '),
        matchConfidence: confidence,
        enrichedBy,
        enrichedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }

      if (t.existingId) {
        // Existing email-only record getting a phone request — update in place.
        await db.collection(OUTREACH_COLLECTION).doc(t.existingId).set(
          { phoneStatus, requestId: String(requestId), updatedAt: FieldValue.serverTimestamp() },
          { merge: true }
        )
      } else {
        await db.collection(OUTREACH_COLLECTION).add(docData)
      }

      enriched++
      cards.push({
        linkedinUrl: docData.linkedinUrl, name: docData.name, title: docData.title,
        company: docData.company, email: docData.email, phoneStatus,
        location: docData.location, matchConfidence: confidence,
      })
    }

    // 5. Update usage counters (email = 1 credit each enriched; phone credits
    //    counted on delivery via the webhook, not here).
    // Phone slots were RESERVED in the transaction above, so only the unused
    // ones are returned here — incrementing again would double-count them.
    const unusedPhone = Math.max(0, allowedPhone - phoneRequested)
    await bumpUsage(db, {
      emailCreditsLifetime: enriched,
      ...(unusedPhone ? {
        [`phoneRequestedByDay.${dayKey}`]: -unusedPhone,
        [`phoneByUserDay.${dayKey}.${request.auth.uid}`]: -unusedPhone,
      } : {}),
    })

    await db.collection('auditLog').add({
      type: 'apollo_enrich', status: 'completed', by: enrichedBy, at: FieldValue.serverTimestamp(),
      detail: `enriched=${enriched} phoneRequested=${phoneRequested} notFound=${notFound} errors=${errors} skipped=${skipped.length}`,
    })

    return {
      enriched, notFound, errors,
      skipped: skipped.length,
      phoneRequested,
      invalid, duplicates,
      cards,
    }
  }
)

// People Search: find people by criteria (title + company), no credits spent.
// Returns masked results (name/title/company/linkedin/location only — email &
// phone come back masked from Apollo and are NOT returned to the client). The
// user then picks whom to reveal via enrichContacts (which spends credits).
// Gated by the same enrichContacts permission (per the chosen access model).
//
// Apollo API notes (verified against docs.apollo.io):
//  - People search endpoint: POST /mixed_people/api_search
//  - Company search endpoint: POST /mixed_companies/search
//  - ALL params go in the QUERY STRING, not a JSON body.
//  - There is NO free-text company-NAME filter on people search. Company must
//    be an org ID (organization_ids[]) or domain (q_organization_domains_list[]).
//    So when a company name is given, we first resolve it to an org id via the
//    company-search endpoint, then filter people by that id.
const APOLLO_PEOPLE_SEARCH_URL   = 'https://api.apollo.io/api/v1/mixed_people/api_search'
const APOLLO_COMPANY_SEARCH_URL  = 'https://api.apollo.io/api/v1/mixed_companies/search'
const SEARCH_MAX_PER_PAGE = 25

// apolloQuery (repeated array keys: key[]=a&key[]=b) lives in apolloLimits.js
// (pure + unit-tested); aliased here.
const apolloQuery = limits.apolloQuery

async function apolloPost(baseUrl, params, apiKey) {
  const url = `${baseUrl}?${apolloQuery(params)}`
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
  })
  return res
}

async function readApolloError(res) {
  try {
    const b = await res.json()
    return b?.error || b?.message || (Array.isArray(b?.errors) ? b.errors.join('; ') : '') || JSON.stringify(b).slice(0, 300)
  } catch (_) {
    try { return (await res.text()).slice(0, 300) } catch (_) { return '' }
  }
}

exports.searchPeople = onCall(
  { region: 'asia-south1', invoker: 'public', cors: ALLOWED_ORIGINS, secrets: [APOLLO_API_KEY] },
  async (request) => {
    await assertEnrichRole(request.auth) // same permission as fetch, per design
    const db = getFirestore()
    const auditBy = { uid: request.auth.uid, email: request.auth.token?.email || '' }

    const { titles, company, page } = request.data || {}
    const titleList = Array.isArray(titles)
      ? titles.map(t => String(t || '').trim()).filter(Boolean)
      : (typeof titles === 'string' && titles.trim() ? [titles.trim()] : [])
    const companyStr = typeof company === 'string' ? company.trim() : ''
    const pageNum = Number.isInteger(page) && page > 0 ? Math.min(page, 500) : 1

    if (titleList.length === 0 && !companyStr) {
      throw new HttpsError('invalid-argument', 'Provide a job title and/or a company to search.')
    }

    const apiKey = APOLLO_API_KEY.value()

    const fail = async (status, detail, sent) => {
      await db.collection('auditLog').add({
        type: 'apollo_search', status: 'error', by: auditBy, at: FieldValue.serverTimestamp(),
        detail: `status=${status} body=${detail} sent=${JSON.stringify(sent)}`,
      }).catch(() => {})
      if (status === 401 || status === 403) throw new HttpsError('internal', 'Apollo API key was rejected. Contact an admin.')
      if (status === 429) throw new HttpsError('resource-exhausted', 'Apollo rate limit (429). Try again shortly.')
      throw new HttpsError('internal', `Apollo search error (${status})${detail ? `: ${detail}` : ''}`)
    }

    // ── Step 1: resolve the company name → org id(s), if a company was given ──
    let organizationIds = []
    if (companyStr) {
      const coParams = { q_organization_name: companyStr, page: 1, per_page: 5 }
      let coRes
      try { coRes = await apolloPost(APOLLO_COMPANY_SEARCH_URL, coParams, apiKey) }
      catch (_) { throw new HttpsError('internal', 'Could not reach Apollo company search.') }
      if (!coRes.ok) await fail(coRes.status, await readApolloError(coRes), coParams)
      const coData = await coRes.json()
      const orgs = Array.isArray(coData?.organizations) ? coData.organizations : []
      organizationIds = orgs.map(o => o.id).filter(Boolean).slice(0, 5)
      if (organizationIds.length === 0) {
        // No matching company — return an empty, clearly-explained result.
        await db.collection('auditLog').add({
          type: 'apollo_search', status: 'no_company', by: auditBy, at: FieldValue.serverTimestamp(),
          detail: `company=${JSON.stringify(companyStr)} matched no organization`,
        }).catch(() => {})
        return { results: [], page: 1, totalPages: 1, totalEntries: 0, note: `No company matching "${companyStr}" was found in Apollo.` }
      }
    }

    // ── Step 2: people search by title + resolved org id(s) ──────────────────
    const peopleParams = { page: pageNum, per_page: SEARCH_MAX_PER_PAGE }
    if (titleList.length) peopleParams.person_titles = titleList
    if (organizationIds.length) peopleParams.organization_ids = organizationIds

    let res
    try { res = await apolloPost(APOLLO_PEOPLE_SEARCH_URL, peopleParams, apiKey) }
    catch (_) { throw new HttpsError('internal', 'Could not reach Apollo people search.') }
    if (!res.ok) await fail(res.status, await readApolloError(res), peopleParams)

    const data = await res.json()
    const people = Array.isArray(data?.people) ? data.people : []
    const pagination = data?.pagination || {}

    // api_search returns MASKED results: first_name + last_name_obfuscated,
    // title, organization.name — NO full last name, LinkedIn URL, email, or
    // phone (those unlock only on enrichment). Each result carries an Apollo
    // person `id`, which enrichContacts uses to reveal the real details.
    // We return only these display-safe fields; nothing sensitive leaks.
    const results = people.map(p => {
      const maskedLast = p.last_name_obfuscated || ''
      const displayName = [p.first_name, maskedLast].filter(Boolean).join(' ') || p.name || 'Unknown'
      return {
        apolloId: p.id || '',
        name: displayName,
        title: p.title || '',
        company: p.organization?.name || limits.resolveCompany(p),
        hasEmail: !!p.has_email,
        hasPhone: p.has_direct_phone === 'Yes' || p.has_direct_phone === true,
      }
    }).filter(r => r.apolloId) // only results we can later enrich by id

    await db.collection('auditLog').add({
      type: 'apollo_search', status: 'completed', by: auditBy, at: FieldValue.serverTimestamp(),
      detail: `titles=${JSON.stringify(titleList)} company=${JSON.stringify(companyStr)} orgIds=${organizationIds.length} page=${pageNum} results=${results.length}`,
    })

    return {
      results,
      page: pageNum,
      totalPages: pagination.total_pages || 1,
      totalEntries: pagination.total_entries || results.length,
    }
  }
)

// Public webhook: Apollo POSTs revealed phone numbers here minutes later.
// NOT a Firebase-authenticated caller — guarded by a secret token in the query.
// Writes via Admin SDK (bypasses Firestore rules, which is correct here).
exports.apolloPhoneWebhook = onRequest(
  { region: 'asia-south1', invoker: 'public', secrets: [APOLLO_WEBHOOK_TOKEN] },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).send('Method not allowed'); return }

    // 1. Verify the secret token — reject anything without the exact match.
    const token = req.query.token
    if (!token || token !== APOLLO_WEBHOOK_TOKEN.value()) {
      res.status(403).send('Forbidden')
      return
    }

    const rid = req.query.rid ? String(req.query.rid) : ''
    const db = getFirestore()

    try {
      // Extract phone from the payload defensively (Apollo's shape varies).
      const body = req.body || {}
      const person = body.person || body.people?.[0] || body
      const phone = person?.phone_numbers?.[0]?.sanitized_number
        || person?.sanitized_phone
        || person?.phone
        || ''

      // 2. Find the target contact by requestId (stored as string).
      let targetRef = null
      if (rid) {
        const q = await db.collection(OUTREACH_COLLECTION).where('requestId', '==', rid).limit(1).get()
        if (!q.empty) targetRef = q.docs[0].ref
      }
      if (!targetRef) {
        // Nothing to update (already processed, or unknown rid) — ack anyway so Apollo stops retrying.
        res.status(200).send('ok')
        return
      }

      const doc = await targetRef.get()
      const data = doc.data() || {}

      // 3. Idempotency — if already resolved, ack without double-counting credits.
      if (data.phoneStatus === 'done') { res.status(200).send('ok'); return }

      if (phone) {
        await targetRef.set({ phone, phoneStatus: 'done', updatedAt: FieldValue.serverTimestamp() }, { merge: true })
        // Phone delivered → +8 credits; count against the day's budget ledger.
        const dayKey = todayKeyIST()
        await bumpUsage(db, {
          phoneCreditsLifetime: 8,
          [`phoneByDay.${dayKey}`]: 1,
        })
      } else {
        // Apollo had no mobile on file for this person.
        await targetRef.set({ phoneStatus: 'none', updatedAt: FieldValue.serverTimestamp() }, { merge: true })
      }

      res.status(200).send('ok')
    } catch (err) {
      // Ack with 200 even on internal error — Apollo retries indefinitely on non-2xx,
      // and our idempotency guard already prevents double-processing. Log for debugging.
      await db.collection('auditLog').add({
        type: 'apollo_webhook', status: 'error', at: FieldValue.serverTimestamp(),
        detail: String(err && err.message || err).slice(0, 300),
      }).catch(() => {})
      res.status(200).send('ok')
    }
  }
)

// ── IAM (PC committees, officer roles, membership) ───────────────────────────
// Required AFTER initializeApp() above, which iam.js deliberately does not
// call itself. See docs/IAM.md §3.
Object.assign(exports, require("./iam"))

// ── Gemini proxy ─────────────────────────────────────────────────────────────
// WHY THIS EXISTS. `VITE_GEMINI_KEY` is a Vite env var, which means Vite
// INLINES IT AS A LITERAL into the client bundle at build time. The key was
// therefore readable by anyone who loaded the site, and on 2026-12-15 it was
// drained: 14,915 requests / 74.9M input tokens, averaging ~5,000 input tokens
// a request — nothing the Remapper or Activity pages generate. The key must
// never go back into the client.
//
// Every Gemini call now goes through here. The key lives in Secret Manager,
// the caller must be signed in with a role, and a per-user daily cap bounds
// the damage if an account is compromised.
const GEMINI_API_KEY = defineSecret('GEMINI_API_KEY')

// Generous for real use (the Remapper is a handful of calls per import),
// tight enough that a stolen session cannot burn a month of credits.
const GEMINI_DAILY_PER_USER = 200

/** IST day key, matching the Apollo counters so the two read alike. */
function istDayKey(d = new Date()) {
  return new Date(d.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

async function assertGeminiRole(auth) {
  if (!auth?.uid) throw new HttpsError('unauthenticated', 'Must be signed in')
  const db = getFirestore()
  const roleSnap = await db.doc(`roles/${auth.uid}`).get()
  const role = roleSnap.exists ? roleSnap.data()?.role : null
  if (!role) throw new HttpsError('permission-denied', 'No role assigned')
  return role
}

/** Reserve one call against the per-user daily cap, atomically. */
async function reserveGeminiCall(db, uid) {
  const ref = db.doc('config/geminiUsage')
  const day = istDayKey()
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    const data = snap.exists ? snap.data() : {}
    const used = data?.byUserDay?.[day]?.[uid] || 0
    if (used >= GEMINI_DAILY_PER_USER) {
      throw new HttpsError('resource-exhausted',
        `Daily limit of ${GEMINI_DAILY_PER_USER} AI requests reached. Try again tomorrow.`)
    }
    tx.set(ref, { byUserDay: { [day]: { [uid]: used + 1 } } }, { merge: true })
  })
}

exports.callGemini = onCall(
  { region: 'asia-south1', invoker: 'public', cors: ALLOWED_ORIGINS, secrets: [GEMINI_API_KEY] },
  async (request) => {
    await assertGeminiRole(request.auth)
    const db = getFirestore()
    await reserveGeminiCall(db, request.auth.uid)

    const prompt = String(request.data?.prompt || '')
    if (!prompt.trim()) throw new HttpsError('invalid-argument', 'prompt is required')
    // Bound the payload. The shortlist matcher embeds student rows, so this
    // also caps how much data one call can ship to Google.
    if (prompt.length > 200000) {
      throw new HttpsError('invalid-argument', 'prompt too large')
    }

    const url = 'https://generativelanguage.googleapis.com/v1beta/models/'
      + 'gemini-2.5-flash:generateContent?key=' + GEMINI_API_KEY.value()

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 2048 },
      }),
    })
    if (!res.ok) {
      const body = await res.text()
      console.error('Gemini call failed', res.status, body.slice(0, 500))
      throw new HttpsError('unavailable', `Gemini ${res.status}`)
    }
    const data = await res.json()
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || ''
    return { text: raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim() }
  },
)

// ── Alum directory shards ────────────────────────────────────────────────────
// Reading the directory costs 22,427 document reads. The same rows packed into
// ~57 documents cost 57 — identical data, 393x cheaper, because Firestore
// bills per document. Search stays exact: the client still holds every row.
//
// RECURSION SAFETY. This is the repo's first and only Firestore trigger, and a
// trigger that writes to the collection it watches is the classic unbounded
// cost bug. This one watches /alumni and writes ONLY to /alumDirectoryShards,
// a different collection with no trigger of its own, so it cannot re-enter.
// Never add a trigger on alumDirectoryShards.
//
// Regeneration is DEBOUNCED: a bulk edit of 22k alumni must not run 22k
// rebuilds. The trigger only stamps a dirty marker; the scheduled job below
// rebuilds at most once every 10 minutes, and only when something changed.
const { onDocumentWritten } = require('firebase-functions/v2/firestore')
const { onSchedule }        = require('firebase-functions/v2/scheduler')
const shards                = require('./alumShards')

const SHARD_COLL = 'alumDirectoryShards'
const DIRTY_DOC  = 'config/alumShardState'

/**
 * Fields whose change must force a shard rebuild.
 *
 * SHARD_FIELDS minus LIVE_FIELDS. The live fields are deliberately EXCLUDED:
 * they are sharded (so the overlay stays bounded by edit rate) but the client
 * overlay re-reads them for every alum touched since the last build, so a
 * stale shard copy of one is corrected on read and costs nothing.
 *
 * Including them here is a costly mistake rather than a conservative one:
 * `callStatus`, `callCount` and `commentCount` are in SHARD_FIELDS, so a
 * single logged call would mark the directory dirty and the next tick would
 * re-read all 22,427 alum documents — reintroducing exactly the cost the
 * sharding removed, on the single most common committee action.
 */
const REBUILD_FIELDS = shards.SHARD_FIELDS.filter(
  (f) => !shards.LIVE_FIELDS.includes(f),
)

function staticFieldsChanged(before, after) {
  if (!before || !after) return true          // create or delete
  for (const f of REBUILD_FIELDS) {
    const a = before[f]
    const b = after[f]
    if (JSON.stringify(a) !== JSON.stringify(b)) return true
  }
  return false
}

exports.onAlumWritten = onDocumentWritten(
  { region: 'asia-south1', document: 'alumni/{alumniId}' },
  async (event) => {
    const before = event.data?.before?.data() || null
    const after  = event.data?.after?.data() || null

    // Logging a call, posting a note or toggling do-not-contact changes only
    // LIVE fields, which the client overlay re-reads. No rebuild needed — this
    // is what keeps routine committee work from triggering 22k-doc rebuilds.
    if (!staticFieldsChanged(before, after)) return

    await getFirestore().doc(DIRTY_DOC).set(
      { dirty: true, dirtiedAt: FieldValue.serverTimestamp() },
      { merge: true },
    )
  },
)

exports.rebuildAlumShards = onSchedule(
  { region: 'asia-south1', schedule: 'every 10 minutes', timeoutSeconds: 540, memory: '1GiB' },
  async () => {
    const db = getFirestore()
    const stateRef = db.doc(DIRTY_DOC)
    const state = await stateRef.get()
    if (!state.exists || state.data()?.dirty !== true) return   // nothing to do

    // A full rebuild reads all 22,427 alum documents, so it must not run back
    // to back. A bulk import sets the dirty flag on every write; without this
    // floor the job would rebuild every 10 minutes throughout, costing far
    // more than the sharding saves.
    const prev = state.data() || {}
    if (!shards.mayRebuild(prev.builtAt?.toMillis?.() || 0)) return

    // Clear the flag FIRST. A write arriving mid-rebuild re-sets it and is
    // picked up next run, rather than being swallowed by this one.
    await stateRef.set({ dirty: false }, { merge: true })

    const snap = await db.collection('alumni').where('deleted', '!=', true).get()
    const records = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    const built = shards.buildShards(records)

    // REFUSE to publish an implausibly empty or shrunken corpus.
    //
    // Without this, a query that returned nothing — a transient fault, a
    // rules change, every row matching `deleted` — would leave every existing
    // shard id in `old` and the delete loop would wipe the published
    // directory. Clients would fall back to the full 22k read: correct, but
    // the saving gone and nobody alerted. A real deletion of >10% of alumni
    // is an incident, so stopping and leaving the flag set is right either
    // way.
    const verdict = shards.shouldPublish(records.length, prev.alumCount || 0)
    if (!verdict.ok) {
      console.error(`REFUSING to publish (${verdict.reason}): ${prev.alumCount} -> ${records.length}`)
      await stateRef.set({ dirty: true, lastError: verdict.reason }, { merge: true })
      return
    }

    // Refuse to publish contact detail, whatever upstream did.
    if (shards.shardLeaksContact(built)) {
      console.error('REFUSING to write shards: contact field present')
      await stateRef.set({ dirty: true, lastError: 'contact-leak' }, { merge: true })
      return
    }

    const existing = await db.collection(SHARD_COLL).get()
    const old = new Map(existing.docs.map((d) => [d.id, d.data()?.digest || '']))

    let written = 0
    let batch = db.batch()
    let ops = 0
    for (const shard of built) {
      const id = `shard-${String(shard.index).padStart(4, '0')}`
      const digest = shards.shardDigest(shard)
      if (old.get(id) === digest) { old.delete(id); continue }  // unchanged
      batch.set(db.collection(SHARD_COLL).doc(id), {
        index: shard.index,
        rows: shard.rows,
        digest,
        builtAt: FieldValue.serverTimestamp(),
      })
      old.delete(id)
      written++
      if (++ops >= 400) { await batch.commit(); batch = db.batch(); ops = 0 }
    }
    // Anything left in `old` is a shard the corpus no longer needs.
    for (const staleId of old.keys()) {
      batch.delete(db.collection(SHARD_COLL).doc(staleId))
      if (++ops >= 400) { await batch.commit(); batch = db.batch(); ops = 0 }
    }
    if (ops > 0) await batch.commit()

    await stateRef.set({
      shardCount: built.length,
      alumCount: records.length,
      builtAt: FieldValue.serverTimestamp(),
      lastError: FieldValue.delete(),
    }, { merge: true })

    console.log(`alum shards: ${records.length} alumni -> ${built.length} shards, ${written} written`)
  },
)

// ── Derived counters on the alum doc ─────────────────────────────────────────
/**
 * WHY THESE EXIST.
 *
 * `commentCount`, `callStatus` and `callCount` live on the alum document so the
 * directory can show a badge and filter on them without reading every
 * subcollection (22,427 alumni x 2 subcollections is not a page load). They are
 * DERIVED values, and the client cannot be the one to write them:
 *
 *   firestore.rules allows an alum-doc update only for `canWriteAlumni()`
 *   (admin | officer) or a PC member changing ONLY the do-not-contact fields
 *   (`onlyDncFieldsChanged`). `commentCount`, `callStatus` and `callCount` are
 *   not in that allow-list. So a plain `committee` member — who MAY post a
 *   comment (`canCommentAlumni`) and MAY log a call (`canLogAlumCalls`) — had
 *   the subcollection write succeed and the parent update denied. The entry
 *   saved; the badge and status silently never moved.
 *
 * Widening the rule was the wrong fix: it would let any PC member write an
 * arbitrary number into a field the UI presents as a fact, and a
 * client-maintained counter drifts whenever the second write fails. These
 * triggers are authoritative instead, so the client never writes them at all.
 *
 * Both RECOUNT from the subcollection rather than using FieldValue.increment:
 * the figure must match what the reader sees (`deleted !== true` for comments,
 * strongest-status-wins for calls), and an increment cannot tell a soft-delete
 * from any other field edit. A recount is self-healing — it converges on the
 * truth even if an event is lost or delivered twice, which matters because
 * Eventarc delivery is at-least-once.
 */

/** Recount a counter field and write it only when the value actually moved. */
/**
 * Cap on how many subcollection entries a recount reads.
 *
 * A recount reads the alum's whole thread, so cost per write grows with that
 * alum's history: N entries on one alum cost O(N^2) reads over the campaign.
 * In practice a thread is a handful of entries, but the bound must not be the
 * data's good manners. Beyond this the figures are clamped (see below) rather
 * than paid for.
 */
const COUNTER_SCAN_LIMIT = 300

/**
 * Recompute a derived counter from its subcollection and write it only if it
 * moved.
 *
 * Runs inside a transaction: two call logs landing on the same alum
 * concurrently would otherwise both read the pre-write count and both persist
 * the lower figure, leaving no pending event to correct the last one. The
 * transaction makes the read-recount-write atomic, so the loser retries
 * against the committed state.
 */
async function syncAlumCounter(alumniId, subcollection, compute) {
  const db = getFirestore()
  const alumRef = db.doc(`alumni/${alumniId}`)
  const subRef = db.collection(`alumni/${alumniId}/${subcollection}`)
    .limit(COUNTER_SCAN_LIMIT)

  await db.runTransaction(async (tx) => {
    // Reads first: Firestore transactions forbid a read after a write.
    const alumSnap = await tx.get(alumRef)

    // The alum doc may be gone (deleted corpus, test fixture). Writing here
    // would resurrect it as a partial document holding nothing but counters.
    if (!alumSnap.exists) return

    const snap = await tx.get(subRef)
    const next = compute(snap.docs.map((d) => d.data()))
    const current = alumSnap.data() || {}

    // No-op guard: only write when a value actually moved. Editing a comment's
    // body, or any subcollection write that leaves the derived figures alone,
    // must not touch the alum doc at all — each write here re-fires
    // onAlumWritten.
    const unchanged = Object.keys(next).every(
      (k) => JSON.stringify(current[k]) === JSON.stringify(next[k]),
    )
    if (unchanged) return

    // `updatedAt` MUST be stamped, not a private counter field. The client's
    // shard overlay selects alumni with `updatedAt > lastShardBuild` to correct
    // rows changed since the last rebuild (see loadDirectory in
    // src/lib/useAlumni.js). A counter written without moving `updatedAt` is
    // invisible to that query, so a freshly logged call would keep showing its
    // stale status until the next rebuild — up to 30 minutes later.
    //
    // This re-fires onAlumWritten, but every field written here is in
    // LIVE_FIELDS and therefore excluded from REBUILD_FIELDS, so it does NOT
    // mark the shards dirty. That exclusion is what stops one logged call from
    // costing a 22,427-document rebuild.
    tx.set(alumRef, { ...next, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
  })
}

exports.onAlumCommentWritten = onDocumentWritten(
  { region: 'asia-south1', document: 'alumni/{alumniId}/comments/{commentId}' },
  async (event) => {
    await syncAlumCounter(event.params.alumniId, 'comments', (docs) => ({
      commentCount: shards.visibleCommentCount(docs),
    }))
  },
)

exports.onAlumCallWritten = onDocumentWritten(
  { region: 'asia-south1', document: 'alumni/{alumniId}/calls/{callId}' },
  async (event) => {
    await syncAlumCounter(event.params.alumniId, 'calls', (docs) => {
      const statuses = docs.map((d) => d && d.status).filter(Boolean)
      return {
        callStatus: shards.overallCallStatus(statuses),
        callCount: statuses.length,
      }
    })
  },
)
