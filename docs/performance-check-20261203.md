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
