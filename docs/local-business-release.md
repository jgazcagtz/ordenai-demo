# Local business release

OrdenAI now supports restaurants, packaged retail, products sold by weight or volume, florists, and service inquiries on the existing React/Vite, Firebase and Vercel stack.

## Merchant setup and daily work

- Select the business profile in Settings. Supported capabilities determine onboarding, navigation and server-side permissions. Existing businesses retain restaurant behavior unless an owner explicitly changes the profile. Profile changes pause publication for review.
- Import and review a CSV catalog; choose new products, updates, or individual rows before applying changes. SKU-based updates can be retried without duplicating successful rows. Products carry SKU, barcode, brand, pack description, sale unit and inventory mode. Published catalogs use immutable pages and revision-aware pagination.
- Search by name, SKU or barcode. A keyboard scanner can enter a barcode; on supported devices, the camera scanner performs a catalog lookup after explicit camera permission. Camera frames stay in the browser, and ambiguous detections require another scan or manual lookup.
- Configure pickup and delivery windows by weekday in the location timezone, within opening hours. Customers choose a date and window; quote, receipt and staff order details retain that exact window. This is a request for merchant confirmation, not a capacity reservation. Changed policies require a fresh quote.
- Use the shared basket at the counter or on a public catalog. Product options remain distinct lines. The server quotes prices, tax, fulfillment and delivery fees, and checks the quote again at confirmation. Customer messaging channels use the published catalog and the same pricing rules. Time windows are selected in the online catalog. When a window is required, WhatsApp and Telegram direct the customer there; the chat basket remains saved but is not transferred automatically.
- Count or receive direct stock in Inventory. Optional lots track quantities and local expiry dates; sale allocation uses the earliest eligible expiry. See [inventory migration](commerce-inventory-migration.md) for cost snapshots, old orders and reconciliation.
- Use Retail operations to open a cash session, record collection, change, confirmed manual transfers/cards, customer credit limits and fiado, returns/refunds, returnable deposits, and cash closing differences. Financial events and idempotency receipts are private, permanent API-managed records. Provider payment links do not themselves prove payment.
- Propose a substitution or final weight before fulfillment or payment. Eligible customers review the original and revised baskets using the original private receipt. Acceptance revalidates the quote; rejection retains the original order. Creating a proposal does not send a message.
- A counter draft saved offline remains pending. Reopen each draft for a fresh authoritative quote and confirmation; stored quotes are discarded. It is not a completed sale or an offline stock reservation.
- Services accept private inquiries and allow an operator to track a quote and progress. An inquiry is not a confirmed appointment or a captured payment.

## Reporting

Completed sales, tax, recorded collections, refunds, credit notes, current outstanding balances, operating expenses and ingredient purchases have separate meanings. Cost coverage is reported explicitly. Missing historical cost data is not presented as zero-cost profit. Old materialized reports must be rebuilt to populate the new fields.

## Search and discovery

- Eleven localized marketing pages share the same metadata and visible content source. Six Spanish/English industry pages cover abarrotes, local shops and restaurants with reciprocal alternate-language links.
- Published merchant pages return meaningful HTML, crawlable catalog pagination, canonical URLs and business/product/menu structured data before JavaScript runs. Names, prices, units, contact information and opening hours come from the published merchant data.
- Merchant sitemap entries exclude suspended organizations and unpublished or mismatched locations. Private workspaces, API routes, invalid catalogs and unknown routes remain outside indexing.
- Product structured data validates GTIN checksums and does not invent reviews, stock, prices or business claims. Search-engine inclusion and rankings remain external outcomes.

## Release sequence

1. Commit the complete candidate and run repository CI and Production release preflight against that exact SHA.
2. Dispatch preflight with `stage_indexes=true` when new indexes are required. Only after every preflight gate succeeds, it creates missing reviewed indexes and waits for `READY`; it does not delete indexes or migrate documents.
3. Publish that same SHA to main. Run the existing Firebase production policy workflow for the same SHA and verify the production deployment and domain health.
4. Verify canonical URLs, raw HTML, sitemap entries, live JavaScript assets and representative public routes on the production domains. Retain local browser and CI evidence separately from live provider/payment evidence.

## Verification boundaries

Behavioral tests cover quote and inventory transactions, large catalog pagination, financial idempotency, credit/return limits, tenant permissions and customer amendment decisions. Firebase emulator tests cover direct-client authorization. Browser fixtures exercise the real React checkout at narrow mobile and desktop widths with controlled API responses; fixture evidence does not prove live payment or messaging-provider delivery.

There is no bulk rewrite of existing orders, no reconstructed historical cost data, no new payment processor, and no automatic appointment booking. Restoring an older app deployment must not undo new financial ledgers or inventory movements; reconcile operational records before resuming affected transactions. If the restored server cannot validate fulfillment windows, pause the affected catalogs until a compatible version is deployed.
