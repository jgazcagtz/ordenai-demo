# Dependency risk register

Last reviewed: 2026-08-15

The release gate runs `npm run audit:production` and rejects any high or critical advisory in production dependencies. Development-only advisories remain tracked here because `npm audit` does not distinguish build tooling from deployed application code.

## Accepted moderate production chain

- Chain: `firebase-admin` optional Storage SDK -> `@google-cloud/storage` 8.0.0 -> `gaxios` / `retry-request` / `teeny-request` -> `uuid`.
- Advisory: the affected UUID versions omit a bounds check only when callers provide a buffer to v3/v5/v6 UUID helpers.
- Reachability: OrdenAI does not call those UUID helpers or pass customer-controlled buffers into this chain. Storage access is server-authenticated and upload inputs remain constrained by application validation, Firebase Storage rules, content type, and size limits.
- Current constraint: `@google-cloud/storage` 8.0.0 is the latest published version and still declares the affected transitive ranges. `npm audit fix --force` proposes downgrading `firebase-admin` from 14 to 10, which would be a larger and less safe runtime regression.
- Owner: platform/runtime.
- Review by: 2026-09-15, or immediately when a compatible Storage SDK release removes the chain.

## Accepted development-only Lighthouse chain

- Chain: `@lhci/cli` 0.15.1 -> Lighthouse / Puppeteer / `extract-zip`, `tmp`, and related command-line packages.
- Reachability: CI and local performance auditing only. These packages are not bundled into browser assets or Vercel Functions and do not process customer requests. CI runs against a trusted, fixed preview URL and does not accept untrusted archives or temporary-path options.
- Current constraint: 0.15.1 is the latest `@lhci/cli` release. The audit suggestion is a downgrade to 0.1.0, which is not a compatible remediation and would remove current Lighthouse CI behavior.
- Mitigation: keep the runner isolated and ephemeral; do not use LHCI to open untrusted URLs or artifacts. The Vercel CLI was removed from project dependencies to eliminate its unrelated development-only critical/high chain.
- Owner: release engineering.
- Review by: 2026-09-15, or immediately when LHCI publishes a fixed dependency set.

## Accepted development-only Firebase CLI chain

- Chain: `firebase-tools` -> Pub/Sub -> OpenTelemetry core.
- Advisory: unbounded W3C baggage allocation.
- Reachability: emulator/deployment CLI only; no production request path imports `firebase-tools`.
- Mitigation: the CLI is not exposed as a service and receives no customer-supplied trace baggage.
- Owner: release engineering.
- Review by: 2026-09-15.
