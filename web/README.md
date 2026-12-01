# JobHunter web (phone UI)

Next.js 16 app (App Router, Cache Components) that reads/writes the JobHunter Google Sheet through API routes.
API contract: `lib/types.ts`. Sheet schema: `../src/sheet/schema.ts` (imported directly, single source of truth).

## Env vars

| Name | What |
|---|---|
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Service-account key: raw JSON (Vercel) or a path to the key file (local) |
| `SHEET_ID` | Spreadsheet id |
| `APP_PASSCODE` | Login passcode |
| `APP_SECRET` | Random, ≥ 32 chars, signs the session cookie. Changing it signs everyone out |

See `.env.example`. All are server-only (no `NEXT_PUBLIC_`).

## Local dev

1. `cp .env.example .env.local` and fill it (the key file path can point to the repo's key file).
2. `npm install`
3. `npm run dev` → http://localhost:3000 (redirects to `/login`).
4. Backend unit tests (from the repo root, fake Sheet, no network): `node --import tsx --test "web/lib/server/*.test.ts"`

## Auth

- `POST /api/auth/login { passcode }` → httpOnly cookie `jh_session` (HMAC-SHA256 signed `{exp}`, 30 days, SameSite=Lax, Secure in production).
- `proxy.ts` (Next 16 name for middleware): `/api/*` without a valid cookie → 401 JSON; pages → redirect to `/login`.
  Every route handler checks the cookie again.
- 5 wrong passcodes from one IP in 15 min → 429. The counter is in memory, per serverless instance (reset on cold start).

## Deploy on Vercel

1. Import the GitHub repo in Vercel, **Root Directory = `web`**, framework Next.js.
2. Keep **"Include files outside the Root Directory in the Build Step"** enabled (the app imports `../src/sheet/schema.ts`;
   `next.config.ts` sets `turbopack.root` / `outputFileTracingRoot` to the repo root).
3. Add the 4 env vars (Production + Preview). Paste the key JSON as one value.
4. Share the Sheet with the service account email (Editor) if not already done.
5. Deploy, open the URL on the phone, log in, "Add to Home Screen".
