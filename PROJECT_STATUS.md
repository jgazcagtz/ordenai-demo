# OrdenAI Release-Candidate Status

Last updated: 2026-07-27

## Current classification

OrdenAI is a **release candidate for a free, limited pilot**. It is not
approved for general enterprise availability, and this release candidate has
not been pushed to the production `main` deployment.

The local Node 22.23.1 quality gates passed: lint, 250 tests,
eleven-locale editorial/key checks, type checking, production build,
prerendered SEO checks and the 200 KiB marketing bundle budget. The local
responsive browser matrix also passed at the release viewport set, including
Arabic RTL, long German copy and CJK. Every candidate must reproduce these
results in exact-SHA CI, the Firebase emulator authorization matrix and
Lighthouse before promotion; local proof never replaces retained remote
evidence. The latest local production dependency audit reported **0 high,
0 critical, 1 low and 6 moderate transitive advisories**.

## Implemented in the release candidate

### Security and tenancy

- Organization/location tenancy with immutable scope on operational records.
- Server-owned memberships, expiring invitations, seven operational roles and
  platform administration limited to Firebase custom claims.
- Verified-email owner bootstrap and privileged TOTP MFA enforcement code.
- Deny-by-default Firestore/Storage sources: anonymous reads are limited to
  published `publicCatalogs/{slug}` and operational writes go through APIs.
- Exact origin/body/rate controls, App Check integration, redacted errors/logs,
  signed Twilio callbacks, encrypted channel credentials and SSRF-safe scraping.
- Private tenant-scoped uploads and CSV-only menu import.
- Explicit single-owner enterprise-tenancy dry-run/apply tooling with a
  reviewed plan checksum, exact confirmation token, additive-only writes,
  resumable receipts and PII-free reconciliation evidence.
- Audited tenant order-routing modes (`canonical`, `paused`, and expiring
  channel-only legacy compatibility). Web/dashboard writers fail closed during
  rollback; migration fields and canonical history are never removed.

### Restaurant operations

- One idempotent order core for web, dashboard, WhatsApp and Telegram with
  server-calculated integer-minor-unit totals, frozen catalog/currency/timezone
  snapshots, opaque tracking tokens, audit events and durable notifications.
- Order-state and payment-handoff state machines; link opening is not payment
  confirmation.
- Ingredient recipe/BOM consumption and exact cancellation compensation.
- Immutable catalog revisions with per-location price, availability, schedule
  and modifier overrides.
- Inventory ingredients, recipes, suppliers, receiving, transfers, waste,
  purchase orders, partial receipts and stock counts.
- Station-aware KDS with item states, SLA timers, recall, offline replay and
  audited manager overrides.
- Transactional timezone-safe reservations/table locks.
- Daily per-location, per-timezone and per-currency aggregates by channel and
  product; cancelled/rejected orders are excluded and expenses feed P&L without
  mixing currencies.
- CRM consent/suppression, customer merge, bounded export/erasure, legal holds
  and automatic cursor-resumable pseudonymization for inactive customers,
  completed reservations and channel conversations/messages.
- Manual-review organization-deletion requests. Destructive execution remains
  a no-go until an authoritative Firestore/Storage scope manifest, isolated
  dry-run verification and provider/backup deletion evidence exist.
- Leased order/reservation outbox delivery with stale-lease recovery,
  exponential retries, dead letters and tenant-scoped replay.

### Responsive, localization and discovery

- Mobile-first customer/staff/owner/KDS layouts and shared semantic tokens.
- Eleven locale resources including Arabic RTL.
- Localized prerendered marketing routes, canonical/hreflang metadata,
  noindex/private-route policy, real 404 contracts and locale/menu sitemaps.
- Sanitized server-rendered public menus with Restaurant/Menu structured data.
- Legal/trust/status routes and a 200 KiB gzip anonymous-marketing bundle gate.

## Security invariants

- A diner never reads customer, order, reservation, channel or private chatbot
  documents directly from Firestore.
- A user cannot write their role, membership, `orgId` or `locationId`.
- Public and staff order writers cannot supply authoritative price/tax totals.
- Duplicate request/webhook keys cannot repeat CRM, inventory, audit or outbox
  effects.
- Phone numbers never authorize order history/status; only hashed opaque
  tracking tokens do.
- Owner AI and scraping require authenticated, tenant-scoped access. Public AI
  has separate App Check, origin and quota boundaries.
- Public responses and customer assets do not disclose provider/configuration
  details or secrets.

## Exact production configuration still required

The retained production preflight for the latest reviewed application commit
found these 20 values missing. Each must be configured in both the correct
Vercel target and the GitHub production environment, then pass
`npm run release:validate` without exposing its value:

- [ ] `VITE_FIREBASE_API_KEY`
- [ ] `VITE_FIREBASE_AUTH_DOMAIN`
- [ ] `VITE_FIREBASE_PROJECT_ID`
- [ ] `VITE_FIREBASE_STORAGE_BUCKET`
- [ ] `VITE_FIREBASE_MESSAGING_SENDER_ID`
- [ ] `VITE_FIREBASE_APP_ID`
- [ ] `FIREBASE_ADMIN_CREDENTIALS`
- [ ] `ORDENAI_CREDENTIALS_KEY` (must preserve access to existing encrypted
  channel credentials)
- [ ] `CRON_SECRET` (must be unique and separate from the encryption key)
- [ ] `ORDENAI_PUBLIC_URL`
- [ ] `ORDENAI_PUBLIC_ORIGIN`
- [ ] `ORDENAI_ALLOWED_ORIGINS`
- [ ] `FIRESTORE_REGION`
- [ ] `VITE_FIREBASE_APPCHECK_SITE_KEY`
- [ ] `SENTRY_DSN`
- [ ] `VITE_SENTRY_DSN`
- [ ] `SENTRY_TRACES_SAMPLE_RATE`
- [ ] `VITE_SENTRY_TRACES_SAMPLE_RATE`
- [ ] `ORDENAI_AI_PRIMARY`
- [ ] `ORDENAI_AI_FALLBACK`

Also revalidate the existing server-only AI keys and the already configured
enforcement flags, retire the legacy browser AI selector variables, and keep
all secrets separated. App Check must be provisioned before it is enforced;
Identity Platform TOTP must be enabled and privileged users enrolled; Sentry
must be tested with PII scrubbing. `VITE_APP_RELEASE` must continue to be
derived from the exact candidate SHA. Merely creating a variable name does not
satisfy the gate.

## External no-go gates

- [ ] Vercel production variables, domains, runtime and support for the
  every-minute cron are confirmed; all three cron handlers run successfully.
- [ ] Firebase project/region are confirmed and the reviewed Firestore rules,
  Storage rules and indexes are deployed to the intended project.
- [ ] Firestore/Storage emulator authorization matrix passes in CI.
- [ ] The release commit reproduces the passing local integrated Node 22.23.1
  quality and production dependency results in CI, including the secret scan.
- [ ] Lighthouse CI meets performance/accessibility/SEO thresholds. The local
  responsive/browser matrix already passes, including Arabic RTL, long German
  and CJK, and must be reproduced against preview.
- [ ] App Check, privileged MFA, Twilio signature validation, Sentry PII
  scrubbing, health/readiness and three scheduled workers pass in target
  environments.
- [ ] Firestore PITR/backup/export is configured and an isolated restore drill
  reconciles successfully.
- [ ] The authenticated retention cron and required `settings(enabled, orgId)`
  collection-group index run successfully in the target project. Organization
  deletion remains blocked until an exhaustive versioned Firestore/Storage
  manifest and external provider/backup receipts are implemented and verified.
- [ ] One legacy canary completes the reviewed dry-run/checksum-confirmed
  additive apply path, and that legacy canary plus one new pilot organization
  pass count/checksum reconciliation and equivalent synthetic orders through
  all four sources.
- [ ] Preview and limited-production smoke tests produce exactly one order,
  CRM update, inventory movement and notification per request.
- [ ] Both canaries complete seven signed consecutive observation days with no
  authorization, duplication, data-loss, queue or restore uncertainty.

## Pilot boundaries

- The pilot is free; there is no SaaS billing or entitlement enforcement.
  Capacity remains bounded by documented API/import/export limits and fair-use
  operational controls. Do not claim “unlimited.”
- There is no uptime SLA or verified 24/7 support/availability claim.
- Provider-hosted payment links are the only payment capability.
- POS hardware/integration, native payments/refunds, SSO and SCIM are deferred.
- The current physical Firestore region is recorded as `homeRegion`; this is
  not a data-residency guarantee or a multi-region data-plane claim.

## Go/no-go

`main` must not be pushed for production until every external gate above has a
retained artifact and named owner. A `main` push can start the connected Vercel
production deployment before GitHub reports a missing secret, so CI is not a
safe preflight substitute. Anything unknown is a no-go.

See [`docs/RELEASE-OPERATIONS.md`](docs/RELEASE-OPERATIONS.md) for environment,
deployment, incident, rollback, backup/restore, canary and seven-day evidence
procedures.
