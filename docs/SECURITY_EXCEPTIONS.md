# Security Exceptions Register

Security exceptions are allowed only when the reported dependency path is not
reachable in the deployed architecture. Each exception must have executable
evidence, a review trigger, and a remediation path. An exception never permits
an exposed secret, an unsafe binding, or an exploitable production dependency.

## DEP-2026-08-03-01 — React Router unstable RSC advisory

| Field | Value |
| --- | --- |
| Status | Accepted for Staging validation only |
| Package | `react-router-dom@7.18.2` / `react-router@7.18.2` |
| Advisory | `GHSA-qwww-vcr4-c8h2` |
| Scanner result | Two high Runtime findings representing the same transitive advisory |
| Deployment mode | Client-rendered React SPA using declarative routing |
| Applicability | Not reachable: the advisory requires unstable React Server Components APIs |
| Evidence | No RSC runtime, React Router framework package, server route modules, or unstable RSC API imports exist in `frontend/src` or `frontend/package.json` |
| Compensating controls | Staging-only deployment, `APP_ENABLED=false`, isolated Supabase/Cloudflare resources, remote safety gates, CSP, `noindex`, smoke and concurrency checks |
| Review triggers | Adding RSC/framework mode/SSR, changing router mode, upgrading React Router, or preparing a Production release |
| Remediation | Migrate the frontend from Create React App to the supported modern toolchain, then move to a patched router line and remove this exception |

The traditional navigation advisories affecting the previous React Router line
are addressed by the pinned `7.18.2` version. This exception covers only the
unstable-RSC advisory and must not be generalized to future advisories.

## Development-tooling debt

The full audits for the frontend and desktop workspaces include development-only
findings inherited from Create React App and desktop packaging tools. Their
production dependency audits are evaluated separately from the full audit.
These findings remain tracked debt; they do not authorize ignoring a Runtime
finding that is reachable by the deployed application.

Planned remediation:

1. Add an automated browser E2E suite for the critical authentication and order workflows.
2. Migrate the frontend build from Create React App to the supported modern toolchain.
3. Upgrade the desktop packaging toolchain and repeat full and Runtime audits.
4. Remove resolved entries from this register only after tests, builds, and Staging gates pass.
