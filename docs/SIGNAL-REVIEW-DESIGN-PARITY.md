# Signal Review — design A functionality inventory

Baseline: `0dfb2d1`; captured before redesign on 2026-12-27. A local source snapshot is retained at `artifacts/signal-review/signals-before.tsx`.

## Existing behavior to retain

- Page permission `signal.view`; decisions, edits, detection and candidate promotion restricted by `signal.decide`.
- Live/demo data source indicator, loading, unavailable/error and empty states; refresh after mutations.
- Rerun detection: progress, disabled repeat action, zero/result/error feedback.
- Product/reference deep links, exact product scoping, keyword search (reference, product ID/name, concern, literature headline), clear filter.
- All, Potential, Under review, Confirmed (open), Refuted, Monitoring and Closed buckets with counts. Refuted records also appear in Closed.
- Seven signals per page; deep-linked signal visible in the appropriate status view.
- Reference, product, reaction, labelled status, case count, validated line-list source and closed-confirmed distinction.
- Detection method, period, all statistics including confidence intervals; links to supporting cases.
- Literature publication/date/author/headline, context excerpt, keywords and original source link; missing-source HTTPS link repair for authorised users.
- Supporting document ID/version/page/reviewer note.
- Recorded decision rationale, reviewer and date; closure rationale, author and date.
- Start review, resume monitoring record for review; mutation busy state and success/error feedback.
- Confirm/refute selection, required rationale (at least ten trimmed characters), explicit record decision and cancel.
- Authorised edit: product, reaction, detection method and period; required fields; save/cancel.
- Move potential/under-review signals to monitoring with required rationale.
- Close open confirmed signal with required closure rationale; confirmation does not imply closure.
- Preserve line-list editing restrictions and original-decision provenance; permission explanations for viewers.
- Document candidates: finding, excerpt, document/version/page/section, status and existing-signal linkage; priority and assessment notes; Flag, Assess, Dismiss; promote to potential signal only with human review note and complete source identifiers; loading/empty/errors and refresh.
- Batch/branch clusters: include non-serious toggle, 30-day grouping, count, period, products/branches/batches, pattern explanation, quality warnings, case links, pagination and empty states.

## Design A

Use the existing cobalt/navy/white/pale-gray palette. A signal queue sits beside a full evidence/assessment inspector. Secondary workspaces expose document candidates and batch/branch clusters. Keep status text, keyboard focus, responsive stacking and reduced-motion support. Animate selection and expansion briefly; do not animate clinical values or auto-record decisions.

## Verification

- All 11 original signal API actions remain present; service implementations are unchanged.
- TypeScript, targeted ESLint and production build pass.
- Existing signal lifecycle, literature-signal and PSUR signal-integration suites: 17 tests pass.
- Isolated browser checks exercise desktop (1512px), tablet (1024px) and phone (390px), overflow, search/status/deep links, draft retention, source repair, review start, confirmation and audit event, closure, monitoring/resume, candidate controls, cluster case links, reduced motion and viewer permissions.
- Screenshots are under `artifacts/signal-review/`. They use synthetic records in the real page component and app shell. No live database records are read or changed by the UI check.
- The normal development preview encountered a TanStack/Vite module-loading timeout. Visual checks therefore use a client-side fixture harness; the normal production build succeeds.

To repeat the browser check, start `node node_modules/vite/bin/vite.js --config e2e/signal-review-preview/vite.config.mjs`, then run `node e2e/signal-review-design.cjs` in another terminal. The harness points to an invalid test domain; Playwright intercepts its requests with in-memory records. It is not a deployment or a live operational environment.
