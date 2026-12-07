# Dependency audit status

**Updated:** 2026-11-28

The required `npm audit --json` and `npm audit --omit=dev --audit-level=high` commands were attempted during the current security session. Both failed before receiving advisory data because `registry.npmjs.org` could not be resolved (`ENOTFOUND`). This is an unavailable audit, not a clean bill of health. Historical advisory counts in older logs are not current findings and have not been attributed to package IDs or paths.

No dependency was changed to remediate an advisory. The existing transitive ioredis version `5.10.1` was promoted to an explicit API dependency because the new rate limiter imports it directly; its package and lockfile version were already installed through BullMQ. This was not an audit remediation.

When registry access returns, rerun both commands, record advisory IDs, affected and installed versions, dependency paths, production/dev classification, exploitability, and compatible patched versions. Apply only compatible fixes and run regression checks. Do not use `npm audit fix --force` indiscriminately.
