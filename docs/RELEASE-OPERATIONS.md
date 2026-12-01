# OrdenAI release operations

This runbook is the evidence contract for preview and limited-pilot production
releases. It does not declare OrdenAI generally available. A release remains
blocked until every required artifact is attached to the release record.

## Current hard stop

This checkout is a local release candidate, not a production deployment.
**Do not push production `main`** until the environment, Firebase policy,
Node 22, emulator, Lighthouse, backup/restore, two-canary and seven-day gates in
this runbook pass.

The connected Vercel project can start a production deployment from a `main`
push before GitHub finishes its production-configuration job. Never use that
job to discover whether production is configured. Validate target state first,
on an isolated preview/staging deployment, and retain the output.

Before changing `main`, run **Production release preflight** for the reviewed
candidate commit. For routine releases, manually dispatch it from the candidate
branch, supplying that branch's full 40-character HEAD SHA and the exact
confirmation `PREFLIGHT_PRODUCTION`. The workflow checks that the input,
dispatch event, checkout and freshly fetched origin branch HEAD all identify
the same commit.

For the first run, or whenever the manual workflow is not yet available on the
default branch, create a **lightweight** tag on the exact reviewed commit and
push only that tag:

```powershell
git tag ordenai-production-candidate-YYYYMMDD-SHORTSHA FULL_40_CHARACTER_SHA
git push origin refs/tags/ordenai-production-candidate-YYYYMMDD-SHORTSHA
```

Before pushing, verify the workflow file is present in that commit, the
candidate branch's remote HEAD equals `FULL_40_CHARACTER_SHA`, the worktree is
clean and the tag name does not already exist locally or remotely. Repository
rules must protect `ordenai-production-candidate-*` tags from update or
deletion. Do not use an annotated or force-updated tag. A tag push skips only
the manual confirmation input: the workflow still requires the exact tag
pattern, verifies the lightweight remote tag resolves to the event SHA and
waits for protected-production environment approval.

Both triggers resolve the release solely from GitHub's immutable event SHA. The
stable `production-preflight` check uses the protected `production`
environment and retains configuration, application, dependency,
Firebase-emulator, Lighthouse and secret-scan evidence. It never deploys
application code or Firebase policy and does not require the candidate to be
on `main`. Protect the `production` GitHub Environment with required reviewers
so production values are released only for the exact reviewed SHA.

A successful preflight is necessary but not sufficient for launch. It does not
replace preview readiness and synthetic probes, Firebase production deployment
evidence, backup/restore, two canaries or the signed seven-day observation
below.

## Owners and release record

Assign these named people before starting:

- release owner: makes the go/no-go decision;
- incident commander: can suspend a tenant and coordinate recovery;
- data owner: approves exports, restores and reconciliation;
- security owner: approves credential rotation and tenant-isolation evidence.

The release record must contain the commit SHA, preview and production
deployment IDs, Firebase project alias (never a credential), start/end times,
the people above, every command result listed here and links to retained
artifacts. Do not paste environment values, bearer tokens, customer data or raw
database exports into tickets or chat.

### Machine-verifiable evidence manifest

Copy [`release-evidence.template.json`](./release-evidence.template.json) into
the ignored `.release-evidence/` directory and populate it only from retained
provider receipts and reviewed observations. The checked-in template has
`status: "incomplete"`, placeholders and one example daily entry, so it cannot
pass by itself. Duplicate the daily entry until the record contains exactly
seven consecutive observations; never pre-fill future days or copy a prior
day's result.

Run the validator against the exact candidate commit:

```powershell
$candidateSha = git rev-parse HEAD
node scripts/validate-release-evidence.mjs --manifest=.release-evidence/production.json --expected-sha=$candidateSha --json
```

Exit code `0` means the manifest is structurally complete and internally
consistent. It requires:

- the candidate and rules SHA on every retained artifact;
- successful backup/export and isolated restore/import operation receipts;
- matching nonempty source/restore counts and SHA-256 checksums for the legacy
  and new canaries;
- one legacy and one new canary, each with equivalent web, dashboard, WhatsApp
  and Telegram records and exact-once side-effect evidence;
- healthy readiness, queues, isolation probes and authentication evidence;
- exactly seven consecutive, 18-to-30-hour-spaced daily observations signed by
  the release owner, with the final observation no more than 36 hours old.

Every artifact needs a query-free access-controlled HTTPS, `gs://` or `s3://`
URI plus the SHA-256 digest of the retained file. Do not use expiring signed
URLs in the manifest. The validator does not contact providers and cannot prove
that an operator-supplied artifact is authentic; the release, data and security
owners must retrieve the files, verify their digests and review their contents.
Unknown fields, missing evidence, placeholders, mismatches, stale observations
and any nonpassing gate fail closed. A passing manifest supplements rather than
replaces CI, production configuration checks or owner approval.

## Pre-deployment checks

Run configuration validation inside the target deployment environment so the
process receives the same variables as the application:

```powershell
node scripts/validate-environment.mjs --target=preview --json
node scripts/validate-environment.mjs --target=production --json
```

For a local, access-controlled environment file:

```powershell
node scripts/validate-environment.mjs --target=preview --env-file=.env.preview --json
```

The validator reports names and error codes only. It never reports configured
values. A nonzero exit blocks deployment. Preview warnings must be reviewed;
production App Check, privileged MFA and Twilio signature enforcement are hard
failures when disabled.

Before approving the exact SHA, run `npm run release:verify-auth`. The probe
does not create an account: it verifies that email/password authentication is
enabled and that `ORDENAI_PUBLIC_ORIGIN` and `VITE_FIREBASE_AUTH_DOMAIN` are
present in Firebase Auth's authorized-domain configuration. Production
preflight records this as the `auth_config` gate.

### Required target configuration

The last production inspection found these release-candidate additions missing
or unverified:

```text
ORDENAI_CREDENTIALS_KEY
CRON_SECRET
ORDENAI_PUBLIC_URL
ORDENAI_PUBLIC_ORIGIN
ORDENAI_ALLOWED_ORIGINS
FIRESTORE_REGION
ORDENAI_REQUIRE_APP_CHECK
ORDENAI_REQUIRE_PRIVILEGED_MFA
ORDENAI_AI_PRIMARY
ORDENAI_AI_FALLBACK
REQUIRE_TWILIO_SIGNATURE
VITE_FIREBASE_APPCHECK_SITE_KEY
SENTRY_DSN
VITE_SENTRY_DSN
SENTRY_TRACES_SAMPLE_RATE
VITE_SENTRY_TRACES_SAMPLE_RATE
VITE_APP_RELEASE
```

The validator also requires all six Firebase browser values; either
`FIREBASE_SERVICE_ACCOUNT` or the complete split Firebase Admin credential;
`ORDENAI_AI_PRIMARY`, `ORDENAI_AI_FALLBACK` and the selected server-side provider
keys. The client/Admin Firebase project IDs must match. Encryption, cron and
provider credentials must be distinct. Never place a server secret in a
`VITE_` variable.

Configuration is not complete until:

- App Check is provisioned for the exact public origins and enforcement works;
- Identity Platform TOTP is enabled and every platform admin, owner and
  organization admin has enrolled and completed a fresh sign-in;
- active Twilio integrations have signature credentials and exact callback URLs;
- Sentry server/client events arrive with release IDs and PII scrubbing verified;
- `CRON_SECRET` authenticates all three scheduled handlers;
- `/api/ready` returns success using the target variables and Firebase project.

Then run:

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd audit --omit=dev --audit-level=high
git diff --check
```

The dependency audit requires network access and sends the dependency graph to
the npm advisory service. Run it only in approved CI or an explicitly approved
operator environment. Zero high and critical production advisories is the
gate. The latest local audit reported zero high/critical, one low and six
moderate transitive advisories. Retain the JSON report, review the transitive
findings on every lockfile change and do not describe the dependency tree as
having “zero vulnerabilities.”

Use `.firebaserc.example` as a template for local aliases. Replace both
placeholders in an untracked `.firebaserc`; never guess or commit live project
IDs. Confirm the active project before any Firebase command:

```powershell
firebase use
firebase projects:list
```

Deploy policy only after the alias/project ID has been checked twice:

```powershell
firebase deploy --project PREVIEW_PROJECT_ID --only "firestore:rules,firestore:indexes,storage"
```

Repeat against production only from the reviewed release commit and with the
security/data owners present. Version-controlled rules and indexes are not
active until this succeeds. Save the Firebase deployment output and rerun the
emulator matrix plus target authorization probes.

## Scheduled operations

`vercel.json` defines three authenticated schedules:

| Schedule | Endpoint | Required evidence |
| --- | --- | --- |
| Every minute | `/api/cron-order-outbox` | Due ordering, stale-lease reclaim, order/reservation delivery, retry and dead-letter replay |
| Hourly | `/api/cron-ttl-cleanup` | Only expired bounded records are removed |
| Every 15 minutes | `/api/cron-daily-reports` | Location-local aggregates refresh without combining currencies |

Confirm the Vercel plan supports the every-minute schedule. Vercel does not
automatically retry a failed cron invocation: the durable outbox and the next
scheduled run provide application-level recovery. Alert on authentication
failures, stale queues, dead letters, skipped reports and repeated cron errors.

For each target, retain successful `GET` or `HEAD` evidence from:

```text
/api/health
/api/ready
/api/cron-order-outbox
/api/cron-ttl-cleanup
/api/cron-daily-reports
```

Never paste `CRON_SECRET` into a release record.

## Additive enterprise-tenancy migration

Migrate one legacy owner at a time. First generate a bounded, PII-free plan
with the real location metadata:

```powershell
npm run migration:dry-run -- --owner=OWNER_UID --limit=5000 --organization-name="GROUP_NAME" --location-name="LOCATION_NAME" --slug=PUBLIC_SLUG --home-region=FIRESTORE_REGION --country=COUNTRY_CODE --timezone=IANA_TIMEZONE --currency=CURRENCY_CODE --locale=LOCALE
```

An apply-ready report contains a 64-character `planChecksum` and an exact
`confirmation` value. Retain and review that JSON. The apply command must use
the same arguments plus both reviewed values:

```powershell
npm run migration:apply -- --owner=OWNER_UID --limit=5000 --organization-name="GROUP_NAME" --location-name="LOCATION_NAME" --slug=PUBLIC_SLUG --home-region=FIRESTORE_REGION --country=COUNTRY_CODE --timezone=IANA_TIMEZONE --currency=CURRENCY_CODE --locale=LOCALE --plan-checksum=REVIEWED_CHECKSUM --confirm=REVIEWED_CONFIRMATION --json
```

The command refuses bulk scope, truncation, tenant conflicts, changed plans,
missing metadata and an inexact confirmation. It creates or completes only the
default organization, location, owner membership and slug reservation; adds
`orgId`, `locationId` and `schemaVersion` to matching legacy operational
documents; and records a PII-free migration receipt and audit event. It never
deletes a record, removes a legacy field, activates the organization, publishes
the location or enables channel routing. A completed plan is replay-safe.

If an apply is interrupted, do not reverse its writes. Rerun the dry-run,
review the current checksum, apply the new plan if needed, and then reconcile.

## Tenant migration reconciliation

Both the legacy canary and the new canary must produce a passing read-only
report:

```powershell
node scripts/reconcile-tenant-migration.mjs --org=ORG_ID --location=LOCATION_ID --limit=5000 --json
```

The command performs no writes and exits `2` on a mismatch. It compares legacy
and canonical document counts, ID checksums, PII-free semantic checksums,
integer-minor-unit order/expense totals by currency, tenant scope and schema
version. A truncated result is always a mismatch; increase the bounded limit
and rerun rather than accepting partial evidence.

Attach the JSON output for:

1. one migrated legacy organization/location;
2. one newly created organization/location;
3. immediately before canary activation;
4. after each canary day;
5. immediately before broader rollout.

Checksums prove two reads agreed for that run; they are not backups and do not
prove business correctness by themselves.

## Canary activation and seven-day gate

Day zero requires:

- environment validation passes for preview and production;
- CI, dependency, rules and Storage authorization gates pass;
- organization, location and at least one active owner membership exist;
- the published catalog revision matches the revision used by synthetic orders;
- both canary reconciliation reports pass;
- health and readiness probes return success;
- order/reservation outbox, TTL cleanup and daily-report cron probes succeed;
- one test order succeeds through web, dashboard, WhatsApp and Telegram using
  unique idempotency keys;
- each test produces one order, audit event, CRM increment and outbox event;
- cancellation produces compensating inventory evidence;
- customer-visible payment status never treats a link opening as confirmation.

Record these observations once per 24-hour period for seven consecutive days:

| Gate | Required result |
| --- | --- |
| `/api/health` and `/api/ready` | Healthy throughout the observation window |
| Tenant authorization | Zero cross-tenant or cross-location successes |
| Authentication | No unexplained verification or MFA bypass |
| Orders | No duplicate orders or divergent channel records |
| CRM identity | No duplicate normalized phone/email identities |
| Outbox | No unexplained dead letters; oldest pending item under five minutes |
| Daily reports | Prior/current location-local aggregates refresh; currencies remain separate |
| Cleanup | No unexpired record is removed; expired backlog remains bounded |
| Reconciliation | Counts, checksums and per-currency totals pass |
| Error monitoring | No unresolved high-severity regression |
| Customer support | No unresolved data-loss, privacy or ordering incident |
| Synthetic order | One successful create/status/cancel probe per canary |

The release owner signs each day. Any P0/P1 incident, tenant-boundary failure,
duplicate side effect, reconciliation mismatch or restore uncertainty stops the
canary and resets the seven-day clock after remediation.

## Tenant order-routing flag and rollback

The migration is additive. Never roll back by deleting `orgId`, `locationId`,
`schemaVersion`, canonical order records, ledgers, audit events or outbox
records.

`organizations/{orgId}.orderRouting.mode` is the authoritative tenant switch:

- `canonical` (also the compatibility default when the field is absent) allows
  the versioned canonical order core.
- `paused` makes web, dashboard and channel canonical writers fail closed for
  that organization.
- `legacy_channel_compatibility` keeps web and dashboard writers paused and
  delegates only WhatsApp/Telegram checkout to the legacy server writer.
  It requires an expiry no more than 24 hours away. A missing, invalid or
  expired expiry resolves to `paused`, never to legacy routing.

Every change requires the current expected mode, a stable change/reason ID and
an exact confirmation string. It writes an immutable audit event. Example
containment:

```powershell
npm run tenant:order-routing -- --org=ORG_ID --mode=paused --expected-mode=canonical --reason=incident-order-core --change-id=CHANGE_ID --actor=PLATFORM_ADMIN_UID --confirm=SET_ORDER_ROUTING:ORG_ID:paused --json
```

If the incident owner approves the degraded channel-only bridge, set it from
`paused` with a short ISO-8601 expiry:

```powershell
npm run tenant:order-routing -- --org=ORG_ID --mode=legacy_channel_compatibility --expected-mode=paused --reason=incident-order-core --change-id=NEXT_CHANGE_ID --actor=PLATFORM_ADMIN_UID --expires-at=ISO_EXPIRY --confirm=SET_ORDER_ROUTING:ORG_ID:legacy_channel_compatibility --json
```

Restore `canonical` with another reviewed command and a new change ID only
after health, synthetic-order and reconciliation evidence passes. The
compatibility bridge intentionally does not create canonical audit, inventory
ledger or durable outbox effects; retain its legacy order/notification evidence
and reconcile it before restoration.

Additional controls remain:

- A channel integration uses the canonical order core only when its complete
  `enterpriseRouting` block contains organization, location, catalog slug and
  catalog revision. A partial block fails closed.
- The global `ORDENAI_ALLOW_LEGACY_CHANNEL_ORDERS=true` escape hatch remains
  available only for isolated local compatibility tests and must be
  absent/false in production. Tenant rollback does not depend on it.
- Organization `suspended` status is the containment switch for a compromised
  or corrupt tenant. The platform-admin status endpoint requires a custom claim
  and privileged MFA.
- Rotating `ORDENAI_CREDENTIALS_KEY` makes existing encrypted integration
  credentials unreadable. Rotation therefore requires a reviewed
  decrypt/re-encrypt or reauthorization procedure; changing only the variable
  is not a safe rollback.

Rollback sequence:

1. declare the reason, owner, affected tenant(s), first bad deployment and
   timestamp;
2. set the affected tenant to `paused`; suspend the organization as well if
   any non-order write could worsen impact;
3. preserve request IDs, redacted logs, audit IDs and reconciliation output;
4. use short-lived `legacy_channel_compatibility` only when its known degraded
   side effects are explicitly accepted;
5. roll back to the last saved deployment version;
6. run health/readiness and a non-production synthetic order;
7. rerun tenant reconciliation;
8. restore `canonical`, then reactivate one canary only after the data and
   security owners approve;
9. keep all additive fields and record every flag change in the incident
   timeline.

## Incident response

### Severity

- P0: confirmed public PII/secret exposure, cross-tenant access, destructive
  corruption or broad ordering outage.
- P1: one-tenant corruption, repeated duplicate side effects, failed
  notifications with customer impact or privileged-authentication failure.
- P2: degraded noncritical feature with a safe workaround and no data boundary
  impact.

### First 30 minutes

1. Open an incident record and assign the incident commander.
2. Record detection time, affected routes/tenants and the last known good
   deployment. Use identifiers and request IDs, not PII.
3. For P0/P1, freeze rollout. Suspend only affected organizations unless the
   blast radius is unknown; then stop all new order intake.
4. Preserve redacted Vercel/Sentry logs, immutable audit IDs, outbox state and a
   read-only reconciliation report.
5. Revoke active invitations and sessions when identity compromise is
   plausible. Rotate only the affected credential class; do not rotate the
   channel encryption key without the migration procedure above.
6. Decide whether PITR, backup restore, surgical correction or deployment
   rollback is appropriate. No production import is permitted during triage.

### Recovery and closure

- Restore service in a canary scope first.
- Verify authorization, one synthetic order, outbox delivery, CRM identity and
  reconciliation before reactivation.
- Record data/customer notification decisions with legal/privacy owners.
- Close only after monitoring is stable, the data owner signs the evidence and
  corrective actions have owners and dates.
- Produce a blameless review covering timeline, root cause, blast radius,
  detection gap, recovery evidence and regression tests.

## Firestore PITR, backup and restore drill

Firestore PITR is disabled by default and retains minute-granularity versions
for up to seven days only after it has been enabled. Managed exports/imports
require billing and IAM permissions. Scheduled backups can retain daily/weekly
copies for up to 14 weeks. Review the current official
[PITR](https://firebase.google.com/docs/firestore/use-pitr),
[managed export/import](https://firebase.google.com/docs/firestore/manage-data/export-import)
and [backup](https://firebase.google.com/docs/firestore/backups)
documentation before each drill.

### Verify protection

Use placeholders explicitly; never substitute from memory:

```powershell
gcloud firestore databases describe --project=PREVIEW_PROJECT_ID --database='(default)' --format='json(pointInTimeRecoveryEnablement,earliestVersionTime,versionRetentionPeriod,locationId)'
firebase firestore:backups:schedules:list --project PREVIEW_PROJECT_ID --database '(default)'
```

Enabling PITR or creating a backup schedule changes external state and requires
data-owner approval. Example reviewed commands are:

```powershell
gcloud firestore databases update --project=PREVIEW_PROJECT_ID --database='(default)' --enable-pitr
firebase firestore:backups:schedules:create --project PREVIEW_PROJECT_ID --database '(default)' --recurrence DAILY --retention 14w
```

### Export

Choose a bucket in or near the database location, with lifecycle, encryption
and access policies reviewed by the data owner:

```powershell
gcloud firestore export gs://PREVIEW_BACKUP_BUCKET/ordenai/drills/DRILL_ID --project=PREVIEW_PROJECT_ID --database='(default)' --async
```

For PITR, choose a whole-minute RFC 3339 timestamp no earlier than
`earliestVersionTime`:

```powershell
gcloud firestore export gs://PREVIEW_BACKUP_BUCKET/ordenai/pitr/DRILL_ID --project=PREVIEW_PROJECT_ID --database='(default)' --snapshot-time=YYYY-MM-DDTHH:MM:00Z --async
```

Record the operation ID and wait for successful completion. An export is not a
substitute for rules/index backups; rules, indexes and Storage rules are
restored from the reviewed commit.

### Restore drill

Imports overwrite matching document IDs and leave unrelated documents in the
destination. Therefore:

1. create or select an empty, isolated restore-test Firebase project;
2. verify its project ID twice and deny public traffic;
3. grant only the documented import/bucket access;
4. import the completed export into that isolated project;
5. deploy rules/indexes from the source commit;
6. point a short-lived Admin credential at the restore project and run the
   reconciliation command for both canaries;
7. run read-only counts and one non-customer synthetic workflow;
8. record elapsed time, recovered timestamp, operation IDs, counts/checksums and
   any missing capabilities;
9. remove access and dispose of the restore project under a separately reviewed
   retention decision.

```powershell
gcloud firestore import gs://PREVIEW_BACKUP_BUCKET/ordenai/drills/DRILL_ID --project=RESTORE_TEST_PROJECT_ID --database='(default)'
```

Never use the production project as the destination of a drill. A production
restore requires a declared incident, incident-commander approval, a preserved
pre-restore export and an explicit merge/overwrite plan.

## Go/no-go

Go requires every local/CI check, both canary reports, a completed restore drill
and seven signed consecutive canary days. Anything unknown is a no-go. Rollout
proceeds by tenant cohort; there is no global activation step.

Run the two canaries and seven-day observation on an isolated staging/preview or
otherwise explicitly limited non-`main` environment. Only after the release
record is complete may the release owner authorize the production `main` push.
Immediately record the resulting deployment ID, re-run readiness and synthetic
orders, and stop rollout on any mismatch.
