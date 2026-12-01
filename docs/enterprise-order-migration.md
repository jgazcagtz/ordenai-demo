# Enterprise order migration

The canonical writer is `createCanonicalOrder` in `api/_orderCore.js`. It owns
price calculation, tenant fields, idempotency, customer aggregates, audit
events, tracking-token hashing, inventory ledger events, and notification
outbox creation. Acceptance freezes and debits recipe/BOM ingredient movements;
cancellation restores those exact frozen movements once. Missing recipes keep
the compatibility product-stock path, while malformed or cross-tenant recipes
fail closed.

## Channel rollout

`api/_channelEngine.js` now calls `createCanonicalOrderFromChannel` before its
legacy writer. The adapter activates only when a channel integration contains
all four routing values:

```js
{
  orgId: "organization-id",
  locationId: "location-id",
  catalogSlug: "published-location-slug",
  catalogRevision: "revision-seen-by-the-channel"
}
```

The authoritative values are grouped under `enterpriseRouting`. Set all four in
one reviewed migration write. A partial routing block is rejected rather than
falling back to an unscoped order. An integration with no routing block also
fails closed by default and must be reconnected. The
`ORDENAI_ALLOW_LEGACY_CHANNEL_ORDERS=true` escape hatch exists only for a
time-bounded, isolated compatibility drill; leave it absent/false in production.
Once routing is present, catalog or pricing failures are returned instead of
trusting conversation/client prices. Routing refresh preserves immutable
organization/location scope while advancing to the location's current
published catalog revision.

The provider event key is claimed transactionally before conversation/order
work and becomes the canonical idempotency key. Retried WhatsApp or Telegram
events cannot create a second order. Routed webhook receipts use a bounded
processing lease: if the order committed but later channel bookkeeping failed,
a retry re-enters the same canonical receipt without repeating CRM, audit,
inventory or outbox effects.

## Dashboard/manual rollout

New manual-order clients call `POST /api/v1/orders` with a Firebase bearer token
and `X-Idempotency-Key`. The body supplies organization, location, published
catalog slug/revision, product IDs and quantities, fulfillment, customer, and
payment-handoff selection. It must not send authoritative prices or totals.

During compatibility mode the canonical order also carries the legacy
`restaurantId`, `total`, item `price`, `orderType`, customer, and source fields
used by the current dashboard. Migrate reads to `orgId`, `locationId`,
`totalMinor`, `currency`, `timezone`, and the canonical status machine before
removing those compatibility fields.

The order lifecycle is `pending → accepted → preparing → ready → completed`,
with `rejected` and `cancelled` terminal alternatives. Payment handoff is
separate and never uses link opening as confirmation. Dashboard/agent status
changes call `PATCH /api/v1/orders/:orderId/status`; direct Firestore order
writes are denied.

## Catalog and outbox cutover

Before routing any writer, publish an immutable catalog revision for the exact
location and confirm that the writer sends the revision it displayed. The
server recalculates price/tax from that revision and records frozen currency,
locale, timezone and menu snapshots.

`notificationOutbox` and `reservationOutbox` are processed by the same
authenticated cron. Due items are leased in deterministic order, expired
processing leases are reclaimed, failures retry with backoff and exhausted
events become replayable dead letters. A committed order/reservation and its
outbox event are one transactional unit; external delivery is not.

## Organization administration

All organization administration endpoints require a verified Firebase bearer
token. Roles come from server-owned membership documents; platform
administration comes only from the `platformAdmin: true` Firebase custom claim.

- `GET|POST /api/v1/organizations/:orgId/locations` lists locations or creates
  a draft location. Creation is limited to active `org_owner` and `org_admin`
  members and reserves the public slug globally in the same transaction.
- `PATCH /api/v1/organizations/:orgId/memberships/:userId` changes a
  membership's role, status, or location access. Organization administrators
  cannot manage privileged roles, users cannot elevate themselves, referenced
  locations must belong to the organization, and the final active owner cannot
  be demoted, suspended, or revoked.
- `PATCH /api/v1/platform/organizations/:orgId/status` activates or suspends a
  pilot organization. This route requires the platform custom claim; a
  suspension requires a reason. Suspended organizations cannot resolve public
  catalogs or create new web, dashboard, WhatsApp, or Telegram orders.

Every successful location creation, membership update, activation, and
suspension writes an immutable `auditEvents` record with the actor and tenant
scope. `orgId` comes from the route and is never accepted as a mutable field.

## Cutover gate

For each pilot tenant, verify order counts and amount checksums across legacy
and canonical readers, then set the complete integration routing block. Keep
legacy compatibility fields/readers for two stable releases, but do not enable
the legacy channel writer in production. Do not enable an integration until its
immutable `publicCatalogs/{slug}` revision and location record exist.

Generate the bounded, read-only evidence with:

```powershell
node scripts/reconcile-tenant-migration.mjs --org=ORG_ID --location=LOCATION_ID --limit=5000 --json
```

A mismatch or truncated collection blocks cutover. Follow
[`RELEASE-OPERATIONS.md`](RELEASE-OPERATIONS.md) for canary activation,
rollback, incident response and the seven-day release gate.
