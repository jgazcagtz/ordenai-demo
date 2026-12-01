# Privacy and retention operations

OrdenAI exposes these server-owned, Firebase-authenticated organization APIs:

- `GET|POST /api/v1/customers`
- `PATCH /api/v1/customers/:customerId`
- `POST /api/v1/customers/:customerId/suppress`
- `POST /api/v1/customers/:customerId/merge`
- `GET /api/v1/organizations/:orgId/customers/:customerId/export`
- `POST /api/v1/organizations/:orgId/customers/:customerId/erase`
- `GET /api/v1/organizations/:orgId/export`
- `GET|PUT /api/v1/organizations/:orgId/retention`
- `GET|POST|DELETE /api/v1/organizations/:orgId/deletion-request`
- `PATCH /api/v1/platform/organizations/:orgId/deletion-request`

Roles are enforced per operation. Customer list/upsert/update/suppression are
location-scoped; merge requires owner, admin or location-manager access.
Organization export/retention/customer erasure require active owners or admins.
Only an owner can request/cancel organization deletion, and only a
custom-claim platform admin with privileged MFA can review it.

Customer erasure requires the exact body
`{ "confirmation": "ERASE_CUSTOMER_DATA" }`. All mutations use idempotency,
tenant scope and PII-free audit records.

Customer merge is explicit and reviewable. It preserves the most restrictive
consent/suppression state, combines bounded business aggregates/tags and leaves
a PII-free alias tombstone instead of silently deleting the source identity.

Customer erasure pseudonymizes the CRM record and removes known contact,
delivery, free-text, conversation, and notification fields. It deliberately
preserves order prices, tax, item quantities, currency, state transitions,
reservation logistics, and immutable audit records. An active organization
legal hold blocks erasure.

## Organization deletion execution remains a no-go

An owner must first complete an organization export. A request then enters
`pending_review` with `executionState: not_authorized`; a legal hold blocks it.
The owner may cancel only while review is pending.

A platform administrator may approve or reject after reviewing retention and
export evidence. Approval changes the request to
`executionState: manual_execution_required`; it does **not** delete Firestore,
Storage, backups or provider data.

The repository still has no safe organization-deletion executor. Firestore
does not cascade-delete subcollections, and the application currently has
tenant data in top-level scoped collections, organization/location
subcollections, legacy location-keyed documents and asynchronous receipt/job
collections. There is not yet one authoritative collection registry that can
prove a new or legacy collection was not omitted. Firebase Storage likewise
has canonical organization prefixes and legacy restaurant/location prefixes,
while published records can retain asset URLs. Deleting only known prefixes
would create a false completion claim.

Consequently an approved request must remain blocked at manual execution until
all of the following exist and pass in an isolated restored project:

1. a versioned authoritative Firestore and Storage scope manifest;
2. a dry-run count/checksum plan tied to the approved export digest;
3. an exact confirmation and resumable executor with legal-hold rechecks;
4. post-run zero-residual queries for every manifest entry and nested
   subcollection;
5. separate evidence for Storage object versions, Firestore PITR/backups and
   each external messaging/payment provider.

No production operator should use ad-hoc recursive deletion or treat an
approved request as proof that data was erased.

`GET /api/cron-ttl-cleanup` runs hourly through Vercel and requires a valid
Bearer credential sourced from the `CRON_SECRET` environment variable. It
deletes expired API rate-limit buckets,
order/CRM/reservation idempotency receipts, reservation slot locks, and
organization invitations. Records without an `expiresAt` value and future
records are not deleted. The production project must retain the planned Vercel
Pro cron support and a separately generated `CRON_SECRET`; a failed run is
retried by the next hourly invocation rather than by Vercel.

The same authenticated invocation applies enabled retention policies in
bounded, resumable passes. At most five organizations are selected per default
pass; each organization advances server-only cursors for customers,
reservations and channel conversations. One inactive customer erasure is
processed per organization/pass through the existing atomic erasure contract,
completed reservations are pseudonymized in bounded pages, and one
conversation advances at most 50 message records per pass. Conversation
message cursors resume after interruption.

Retention never deletes orders, monetary totals, inventory ledgers, immutable
audit events or reservation logistics. It removes contact/free-text fields and
preserves business evidence. Policies that are disabled, malformed or under a
legal hold do not mutate tenant data. Legal hold and policy state are re-read
inside each mutation transaction; failure summaries expose only a hashed
organization scope and stable error code.

## Current bounded-operation caveats

- Exports are synchronous downloads: 2 MiB per customer and 8 MiB per
  organization, with per-collection/document limits. Larger tenants receive a
  fail-closed `413` and require the deferred asynchronous export-job path.
- Synchronous erasure is one atomic Firestore batch capped below Firestore's
  500-operation limit. Larger customer histories receive `413`; no partial
  erasure is performed.
- Organization exports omit encrypted credentials, secrets, and nested channel
  message subcollections. Customer exports include only messages matched to that
  customer.
- Automatic age-based customer, completed-reservation and channel
  conversation/message pseudonymization is implemented locally in the
  authenticated cleanup cron. Its required collection-group index, target
  deployment, scheduled runtime and production evidence remain external gates.
- Erasure does not remove immutable audit/financial evidence, Firestore
  backup/PITR copies before their expiry, or data held by external messaging and
  payment providers. Those require the documented incident/privacy operations
  process and provider-specific requests.
- Existing deterministic customer document IDs remain as pseudonymous technical
  identifiers. Direct contact fields and known free-text copies are removed.
- Legacy orders are matched through normalized phone/email because they do not
  carry a canonical customer ID. If multiple CRM records share an identity, the
  API fails closed until an authorized operator reviews and explicitly merges
  the duplicate.
- New customer interactions after a completed erasure are new collection events
  and can create fresh personal data. In-flight channel activity is not globally
  paused; operators should verify the completed request before closing a case.
- Automatic outbound marketing is not implemented. Consent does not authorize
  autonomous sending; any future outbound campaign remains manual-review-only.

These code paths and focused tests are local release-candidate evidence. Target
Firebase rules/index/Storage policy deployment, emulator authorization,
scheduled retention execution, an authoritative deletion manifest, backup
retention and provider-specific deletion verification remain production gates.
