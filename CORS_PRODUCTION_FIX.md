# Production CORS diagnosis

Read-only live checks on 2026-10-24 found:

| Request | Result |
| --- | --- |
| OPTIONS `/api/auth/oauth/providers`, Origin `https://budget-tracker.vercel.app`, GET, Authorization + Content-Type | 200, exact Allow-Origin, credentials allowed |
| GET providers with the same origin | 200, exact Allow-Origin, credentials allowed |
| Same preflight from `https://bugget-tracker.vercel.app` | 400 `Disallowed CORS origin`, no Allow-Origin |
| `https://budget-tracker.vercel.app/login` | 404 |
| `https://bugget-tracker.vercel.app/login` | 200, Spendze page |

The working Spendze frontend uses **bugget**, whereas the effective deployed
backend allowlist accepts **budget** and rejects **bugget**. The reported failure
was not reproducible for the stated budget origin. Private Render environment
values were not inspected; the live responses establish the effective mismatch.

Local origin parsing correctly trims whitespace/trailing slashes and treats an
explicit `CORS_ORIGINS` value as the complete allowlist. Defaults already include
both domains, but do not override deployment environment configuration.

The frontend's Authorization and Content-Type headers are already allowed.
Preflight is handled without executing the OAuth endpoint or origin validation;
the public providers endpoint does not require an authenticated session.

## Local correction

Move CORSMiddleware outside the complete FastAPI application. Previously an
unhandled exception produced a generic 500 outside CORS, hiding backend errors
behind missing CORS headers. Regression tests reproduced this before the fix.
The wrapper preserves the exact origins, methods, headers and credentials policy.
OAuth state, PKCE, sessions and account-linking checks are unchanged.

Reference: https://starlette.dev/middleware/#corsmiddleware-global-enforcement

## Required deployment configuration (after approval)

1. In Render, append any missing origins below to the existing `CORS_ORIGINS`
   comma-separated list, retaining every other legitimate origin:
   `https://budget-tracker.vercel.app,https://bugget-tracker.vercel.app`.
2. Ensure the same intended frontend origins are present in
   `OAUTH_FRONTEND_ORIGINS`, retaining other legitimate entries. This separate
   allowlist protects OAuth start/link/exchange requests. Do not use wildcards.
3. Keep Vercel `VITE_API_BASE_URL` pointed at
   `https://spendze-backend.onrender.com`; do not change OAuth credentials.
4. If budget is the intended public frontend hostname, configure that hostname
   in Vercel to serve this Spendze application; its login page currently returns
   404. Preserve the working hostname until that migration is verified.
5. After approval, deploy the backend change and restart/redeploy Render after
   environment changes. Recheck OPTIONS and GET from the actual browser origin,
   including Authorization and Content-Type headers, then test Google sign-in.

No production settings, database records or credentials were modified. No push
or deployment was performed. Live Google sign-in has not been verified.

## Validation

`pytest backend/tests -q -p no:cacheprovider --basetemp .test-tmp-cors-final`:
**126 passed**, with three dependency/test-fixture warnings.

Tests use isolated temporary databases and disabled external provider credentials.
Coverage includes both frontend domains, credentials, header casing, rejected
origins/headers/methods, explicit allowlist preservation, OPTIONS bypass of OAuth
logic, public GET and CORS headers on unhandled errors.
