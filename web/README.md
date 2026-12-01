# JobHunter web (phone UI)

Next.js 16 app (App Router, Cache Components) that reads/writes the JobHunter Google Sheet through API routes.
API contract: `lib/types.ts`. Sheet schema: `../src/sheet/schema.ts` (imported directly, single source of truth).

## Env vars

| Name | What |
|---|---|
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Service-account key: raw JSON (Vercel) or a path to the key file (local) |
| `SHEET_ID` | Spreadsheet id |

See `.env.example`. Both are server-only (no `NEXT_PUBLIC_`).

## Local dev

1. `cp .env.example .env.local` and fill it (the key file path can point to the repo's key file).
2. `npm install`
3. `npm run dev` → http://localhost:3000
4. Backend unit tests (from the repo root, fake Sheet, no network): `node --import tsx --test "web/lib/server/*.test.ts"`

## Access

- No authentication (Selim's choice, 2026-12-01): anyone with the URL can read and change the jobs. Keep the URL private.
- Not indexed: every response sends `X-Robots-Tag: noindex, nofollow` (`next.config.ts` `headers()`) and
  `app/robots.ts` disallows everything.

## Deploy on Vercel

1. Import the GitHub repo in Vercel, **Root Directory = `web`**, framework Next.js.
2. Keep **"Include files outside the Root Directory in the Build Step"** enabled (the app imports `../src/sheet/schema.ts`;
   `next.config.ts` sets `turbopack.root` / `outputFileTracingRoot` to the repo root).
3. Add the 2 env vars (Production + Preview). Paste the key JSON as one value.
4. Share the Sheet with the service account email (Editor) if not already done.
5. Deploy, open the URL on the phone, "Add to Home Screen".
