# ASTRODAY prepaid period — rollout runbook
Status: candidate, not deployed. No live model qualification, production DB migration, payment or Telegram sends were performed.

## Decisions
- Keep PostgreSQL and current Railway API, frontend, ephemeris and scheduler. Wonder is design only; Floot and Railway Agent are not runtime dependencies. No service deletions until a parity-tested release and rollback.
- Use existing OpenAI key server-side. Candidate gpt-6.1-terra: $1/$5 per million standard input/output; batch $0.50/$2.50. Candidate fallback gpt-6.2-sol only if approved and explicitly budgeted; do not switch silently. Model list and real access must be checked before activation.
- Payment-confirmed period is [start,endExclusive) in account timezone. Plan all eligible dates, reuse saved trial or prior ready forecasts. First two days urgent standard, rest Batch groups up to 5 dates (reduce group size based on verified output/context limits). At most one billable request per claim, never 30-day output in a single huge response by default.
- A complete batch may take up to 24 hours. Do not advertise instant month access unless all dates are ready. Display real progress from counts; keep current forecast immediately accessible. For short periods or earlier deadline use standard within budget.
- Shared facts, ephemeris and natal calculation independent of editorial; separate monthly background and long episode interpretation cached by profile/episode/version. Daily view remains complete and distinct. Store app and Telegram canonical text once.
- Provider upload/creation/lookup/import uses batch-executor.mjs. Use a scheduler-owned DB adapter for CAS. If POST timeout or worker crashes after entering uploading/creating, stop for reconciliation; find original provider batch by opaque metadata, not resubmit blindly. 429 retry_after handling and bounded backoff belong to adapter. Quota/auth -> config blocker; never burn budget in a retry loop.
- New optional DB schema migration is additive, not applied. Existing forecast schema and entitlement transaction must be inspected before integration. Account identifier is internal only; never include it or payment details in API metadata or JSONL.
- Each run reserves daily/global and per-order budget under DB locks before external POST. Store actual usage and cost including reasoning tokens, release unused balance only after confirmed terminal result. Respect canceled/refunded access, changed profile and stale facts. No generated forecast can bypass real access checks.
- After full successful import delete input/output/error files with separate maintenance step where allowed; do not delete unimported batch outputs. Retention must account for OpenAI Batch file behavior; no guarantee of zero retention. Pseudonymous derived facts only.

## Required integration order
1. Read actual deployed API and scheduler source, schema, build and rollback; back up canonical DB. Verify original code can be rebuilt from GitHub. Existing live services are Railway functions, not branch deployments.
2. Run executable tests and DB transaction/concurrency tests in a synthetic isolated DB; test 5–10 real-model examples without customer identifiers and compare authorial quality. Approve Terra or Sol only after results.
3. Wire verified payment webhook (existing YooKassa external flow), enqueue paid period transactionally, and use actual ephemeris adapter. Prevent duplicate enqueue on webhook replay or return URL. Preserve legacy subscriptions.
4. Implement DB adapter/worker: poll pending state, import each date through v4, use same-account serial lock for cross-batch focus uniqueness, actual usage settlement and partial retry. Implement standard path with same no-ambiguous-retry rules.
5. Wire Wonder UI to authenticated server results, never demo data; add generation progress and retry; use saved forecast in Telegram only. Test trial, paid, renewal, expired, refund, changed profile, timezone, interruption, payment replay, opt-out, blocked bot and message order. No bulk test sends.
6. Run a one-account actual API + Telegram acceptance test, with verified private account and explicit consent. Only then release and monitor. Stop on failures. Rollback leaves original data and ready forecasts intact.

## Files
paid-period-contract.mjs — date planning and JSONL.
batch-executor.mjs — transport and resumable execution.
forecast-render-contract-v4.mjs — authorial prompt, validation, common renderer.
telegram-delivery-contract.mjs — delivery decisions.
worker-v3-schema-candidate.sql — candidate durable storage.
Existing app status reported openaiConfigured:false and gpt-6-sol; this cannot be called an activated Terra release.
