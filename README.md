# OrdenAI

OrdenAI is a responsive restaurant operations and order-capture platform built
with React, TypeScript, Firebase and Vercel Functions. It supports public menu
and ordering experiences, owner operations, kitchen workflows, reservations,
customer records, reporting and WhatsApp/Telegram channels.

## Release status

**Status: local release candidate for a no-card sandbox and verified beta workspaces.**

This repository contains the production-hardening implementation, but it has
not been approved or deployed as a generally available enterprise release.
Environment, Firebase policy, CI/browser, recovery, migration and canary gates
remain open in [`PROJECT_STATUS.md`](PROJECT_STATUS.md).

Native payments, refunds, POS hardware/integrations, SSO and SCIM are outside
the beta. OrdenAI can hand customers to provider-hosted payment links; opening
a link is never treated as payment confirmation.

## Implemented release-candidate scope

- Organization/location tenancy, server-owned memberships and invitations for
  seven operational roles; privileged roles have TOTP MFA enforcement hooks.
- One server-authoritative order core for web, dashboard, WhatsApp and Telegram
  with integer-minor-unit pricing, immutable catalog/timezone/currency
  snapshots, idempotency, opaque tracking tokens, audits and a durable outbox.
- Inventory ledgers with ingredient recipe/BOM consumption and exact
  cancellation compensation, suppliers, receiving, transfers, waste,
  purchase orders, partial receipts and stock counts.
- Immutable catalog revisions with organization items and per-location
  availability, schedule, price and modifier overrides.
- A station-aware KDS with item states, SLA indicators, recall, audited manager
  overrides and reconnect-safe offline mutation replay.
- Timezone- and currency-scoped daily reporting by channel/product, with
  cancelled/rejected orders excluded and expenses kept separate by currency for
  P&L.
- CRM consent/suppression, idempotent customer merge, bounded exports/erasure,
  retention/legal holds and manual-review organization-deletion requests.
- Tenant-scoped dead-letter outbox replay, health/readiness endpoints and
  authenticated maintenance/reporting cron handlers.
- Responsive public and owner experiences, sanitized server-rendered public
  menus, localized marketing HTML/metadata/sitemaps, real 404/noindex contracts
  and eleven locale resources including Arabic RTL.
- Deny-by-default Firestore/Storage policy sources, strict origin/body/rate
  controls, App Check integration points, signed Twilio webhooks, encrypted
  channel credentials, log redaction and SSRF-hardened owner scraping.

Legacy `restaurantId = owner UID` records remain compatible during the
additive, tenant-scoped migration window. They are not the authorization source
for the new APIs.

## Local development

Requirements:

- Node.js 22.22.0
- npm
- A non-production Firebase project

```powershell
npm.cmd ci
Copy-Item .env.example .env
npm.cmd run dev
```

Never commit `.env` files or service-account credentials. Browser Firebase
configuration is intentionally public and relies on the reviewed Firestore,
Storage and App Check boundaries; server credentials and provider keys remain
server-only. Use the placeholders in `.env.example`; never copy production
secrets into a local file.

## Verification

```powershell
npm.cmd run check
npm.cmd audit --omit=dev --audit-level=high
npm.cmd run release:verify-auth -- --origin=https://ordenai.cloud
git diff --check
```

`npm run check` covers lint, Node contract tests, eleven-locale content checks,
the production build, the anonymous-marketing JavaScript budget, localized
prerendering and raw-HTML SEO checks. Firestore/Storage emulator authorization
and Lighthouse are separate CI jobs. `release:verify-auth` performs a safe,
non-account-creating probe that confirms the email/password provider and the
production Firebase Auth authorized domain before a release can pass.

The local Node 22.22.0 release gates passed lint, 266 test declarations, eleven-locale
checks, type checking, the production build, prerendered SEO checks and the
marketing bundle budget. Matching exact-SHA CI, Firebase emulator and Lighthouse
jobs are required for every release candidate; local proof does not replace
them. The latest local
production dependency audit reported **0 high, 0 critical, 1 low and 6
moderate transitive advisories**. High/critical is the release-blocking
threshold; the remaining transitive findings must stay visible and be reviewed
on every lockfile change.

## Architecture

- `src/`: React application, responsive primitives, services and locales
- `api/`: versioned public/owner APIs, channel adapters and cron handlers
- `firestore.rules`, `storage.rules`, `firestore.indexes.json`: policy and query
  contracts awaiting target-project deployment
- `scripts/`: environment validation, prerendering and additive migration tools
- `tests/`: security, tenancy, order, BOM, catalog, KDS, inventory, CRM,
  reporting, privacy, channel, responsive and SEO contracts
- `docs/`: migration, privacy and release/rollback/recovery runbooks

The enterprise model uses:

- `organizations/{orgId}`
- `locations/{locationId}`
- `organizations/{orgId}/members/{uid}`
- immutable `orgId` and `locationId` fields on operational records
- sanitized `publicCatalogs/{slug}` projections for anonymous reads

Top-level operational records carry immutable `orgId`, `locationId`,
timestamps and `schemaVersion`. Legacy `restaurantId = owner UID` records
remain supported only during the additive migration window.

## Supported locales

Spanish, English, French, Brazilian Portuguese, German, Italian, Japanese,
Arabic, Dutch, Korean and Chinese.

Automated locale checks do not replace editorial review. Customer-visible copy,
currency, time and directionality must pass the responsive release matrix.

## Scheduled operations

All handlers require `Authorization: Bearer $CRON_SECRET`.

The public sandbox uses short-lived signed sessions. Configure a dedicated
`ORDENAI_DEMO_SESSION_SECRET` (32+ characters, not reused for encryption, cron,
or AI providers). `ORDENAI_AUTO_ACTIVATION_ENABLED=false` is the emergency
switch for pausing only new verified-email workspace activations; existing
active restaurants remain available.

| Schedule | Endpoint | Purpose |
| --- | --- | --- |
| Every minute | `/api/cron-order-outbox` | Lease, deliver and retry order/reservation notifications |
| Hourly | `/api/cron-ttl-cleanup` | Remove records carrying an expired `expiresAt` |
| Every 15 minutes | `/api/cron-daily-reports` | Rebuild timezone-local daily aggregates in bounded batches |

The schedules are version-controlled, but plan support, target variables and
successful live invocations are still unverified release gates.

## Deployment

**Do not push `main` for production** until target Vercel/Firebase configuration
passes validation, Firebase rules/indexes are deployed and emulator-tested,
Node 22 and Lighthouse CI pass, a backup/restore drill succeeds, both canaries
reconcile and the seven-day soak is signed.

The GitHub production-configuration job is a guard, not a substitute for
preflight: a `main` push can start the connected production deployment before
the job reports missing secrets. Rollout is tenant-scoped and migrations remain
additive; never use a destructive migration reversal.

Operational procedures:

- [`PROJECT_STATUS.md`](PROJECT_STATUS.md)
- [`docs/RELEASE-OPERATIONS.md`](docs/RELEASE-OPERATIONS.md)
- [`docs/enterprise-order-migration.md`](docs/enterprise-order-migration.md)
- [`docs/PRIVACY-OPERATIONS.md`](docs/PRIVACY-OPERATIONS.md)

## License

Private — all rights reserved.
