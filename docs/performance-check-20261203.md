# Production performance check — 3 December 2026

This was a small, read-only check from one Windows client. It used a synthetic
Review Officer account for authenticated API reads and made no database writes.
It is a baseline, not a national-scale capacity or geographic latency test.

| Operation | Load | Result | Median | 95th percentile |
| --- | ---: | --- | ---: | ---: |
| Administrator sign-in page | 60 GETs, 10 concurrent | 60 HTTP 200 | 0.55–0.73 s across three rounds | 0.69–1.79 s |
| MedDRA search | 60 GETs, 10 concurrent | 60 HTTP 200 | 0.79–1.13 s | 1.37–9.09 s |

The 9.09-second tail was in the first MedDRA round. Two later rounds had a
95th percentile near 1.4 seconds. An earlier 40-request run during deployments
returned four HTTP 502 responses; later 20-request and 30-request repeats did
not reproduce them. Hosting logs are needed to determine whether the failures
were rollout-related or a capacity issue. A previous browser run also observed
an unusually long first sign-in; it was not reproduced in this check.

One real-user path was measurably improved: product dictionary search previously
waited on an optional AI request; it was still pending during early waits and
showed an unverified name after a 12-second wait. After separating AI from dictionary search, the same live
search returned the explicit WHODrug-unavailable result in 0.98 seconds with
no AI request.

Before a large operational rollout, repeat this test from Nigerian networks
with multiple real sessions, representative case and line-list workloads,
percentile and error-rate targets, and hosting logs. Do not treat these
single-client results as a service-level guarantee.

## Live workflow observations — 4 December 2026

These are single synthetic runs, not capacity measurements. The Ondo-profile
demo's 69-case preflight completed in about 8 seconds and correctly blocked
all cases lacking resolved reaction coding. A separate generic synthetic
line list took about 33 seconds to validate on its first pass and 21 seconds
to validate after a second upload. Its E2B(R3) preflight took about 1.5
seconds, and its downloaded XML passed the official ICH XSD.

The PSUR evaluator waited about 89 seconds for AI scientific review of the
sample report. That is a material interactive delay in a daily workflow;
the next performance improvement should move long AI work to a resumable
background task with visible progress and safe retry semantics.

A later three-user browser run on 4 December used the synthetic officer,
evaluator, and peer accounts concurrently from one Windows client. Across 36
authenticated route visits, all 36 completed, no HTTP 5xx responses were
observed, and completed page-load times had a 1.33-second median and
2.71-second 95th percentile (maximum 3.20 seconds). This covers normal
navigation and data reads, not concurrent AI reviews or uploads. It does not
measure Nigerian-network latency or national-scale capacity.
