# JobHunter – project brief for Claude Code

Personal tool that finds software-engineering jobs for Selim Boudagga (Full-Stack Software Engineer, Sousse, Tunisia, graduated 2026),
scores them, and applies automatically when the application is just an email. Built with an advisor in Claude chat; this file is the handoff.

## How Selim wants answers
- Brief, straight to the point, technical is fine (he is a software engineer).
- When he has to do something: a short numbered stepper.

## Targets
- Roles: Junior / entry-level (0–2 yrs) Full-Stack, Backend (Node/NestJS), Frontend (React), AI/LLM application engineer.
- Locations: Sousse, Monastir, Remote (Tunisia or worldwide/EMEA). Tunis on-site: keep but score lower, never auto-send.
- Updated by Selim (2026-12-01): on-site/hybrid **anywhere in Tunisia** is OK (Tunis and other cities score a bit lower
  than Sousse/Monastir). **Outside Tunisia: remote only** — no relocation, no on-site abroad (config `onsite_anywhere` = FALSE,
  `locations_accept` includes Tunisia/Tunisie). Remote jobs from anywhere (worldwide, EMEA, MENA, Gulf, Europe) are kept.
- Recall over precision: the rule filter rejects only what is certain; anything ambiguous goes to the AI.
  Missing an eligible job is worse than scoring a few extra.
- Reject (title): Senior / Sr. / Staff / Principal / Head of / Director, internships (intern, stage, stagiaire, PFE,
  alternance). Reject (description): 5+ years required. "Lead", "manager", "architect" are NOT rejected by title:
  the AI judges them from the description. A "Senior" label from the job site alone is not a rejection either.
  No salary filter (show salary if listed).
- Remote jobs: tag eligibility Worldwide / EMEA / EU-only / US-only / Tunisia / MENA / Restricted / Unknown;
  skip US-only and Restricted (residency in far countries). MENA (open to neighbouring countries) is kept.

## Architecture (decided)
```
GitHub Actions (4×/day, Tunis 06:17/11:17/15:17/19:17; started by Apps Script Dispatch.gs via workflow_dispatch
  because GitHub's cron never fired for this repo; the cron stays as a backup, a run < 2 h old is never doubled)
  collectors → normalize → dedupe → rule filter → AI score → write Google Sheet
  if apply_method = email AND score ≥ 70 AND checks pass → build email + cover letter PDF → Status "Queued"
Google Sheet = database (service account via Sheets API)
Apps Script bound to the Sheet (every 30 min): send Queued emails from Selim's Gmail with CV attached,
  track replies, 1 follow-up after 7 days, Closed after 14, daily digest 20:00
Next.js on Vercel = phone UI (PWA) reading/writing the Sheet through API routes
```

## Sources
| Source | Method |
|---|---|
| Remotive, RemoteOK, Arbeitnow, Himalayas, Jobicy | public JSON APIs |
| We Work Remotely | RSS |
| Greenhouse / Lever / Ashby boards | public JSON per company (watchlist in config, empty for now) |
| LinkedIn / Indeed / Glassdoor | JSearch API (RapidAPI free tier, 200/month: 1 search per run, rotating `jsearch_searches`), no LinkedIn scraping. Also the route to Bayt, Wuzzuf, GulfTalent, Rekrute (Google Jobs) |
| Tanitjobs, Keejob, TunisieTravail | Scraping within robots.txt (cheerio), polite rate. Keejob via its llms-full.txt + Markdown pages |
| Emploitic (Algeria) | Listing pages' schema.org JobPosting data |
| Not scraped (2026-12-01) | OptionCarriere (robots.txt disallows), Bayt/Wuzzuf/GulfTalent (block bots), Rekrute (needs its search page), Naukrigulf (no response). Never bypass bot protection |
| Job alert emails | Apps Script parses Gmail label `jobs/raw` (backup) |
Every run logs per-source counts to `source_health`; alert if a source returns 0 twice in a row.

## AI
- Primary: Claude via `claude -p` in GitHub Actions, authenticated with `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`,
  uses the Pro plan's Agent SDK monthly credit). Use a small/fast model for scoring, JSON output only.
- Fallback: Gemini API free tier (key from AI Studio) behind the same `LLMProvider` interface.
- Batch 10 jobs per scoring call. Never re-score a job (store results). Retry with backoff on rate limits.
- Scoring output per job: score 0–100, reasons, remote_eligibility, apply_method (email/form/portal/linkedin),
  hr_email + hr_name (only if written in the posting), recommended_channel, language (en/fr),
  plus the letter slots below.

## Letters (templates/ – FINAL, approved by Selim; do not restyle)
- `cover_letter.html`: A4 design, pastel header with light spiral pattern (inline vector SVG from `scripts/make_pattern.py`),
  fonts bundled in `templates/fonts/`. Render with Puppeteer (`printBackground: true`, A4).
- `cover_letter.{en,fr}.md`, `email.{en,fr}.md`: fixed formal text. Style: formal, concise, polite, straight to the point.
- `followup.{en,fr}.md`: the single follow-up sent in the same thread after 7 days without reply (approved by Selim 2026-12-01).
- `proof_bank.json`: 7 approved one-sentence proofs (EN/FR). The AI only PICKS ids, never writes claims.
  proof_1 = type internship_final, proof_2 = type other.
- AI fills only: `fit_focus` (4–12 word noun phrase), `proof_1_id`, `proof_2_id`, `greeting`, `salutation` (FR).
- Code fills: job_title, company, source_phrase, opening_stack, location_line, cover_letter_phrase, availability, contact info, headline.
- `style_rules.json`: values, banned phrases, checks before auto-send. `scripts/render_preview.py` shows the full fill → PDF flow.
- No tailored paragraph, no AI-written hook (Selim's decision).
- Cover letter PDF attached only if the posting asks for one.

## Applying (decided by Selim 2026-12-01)
- Email-apply postings are rare (0 of the first 120 scored jobs), so auto-send is not the main channel. Every job with
  score ≥ `review_threshold` (50, lowered from 55 by Selim 2026-12-01) gets an **apply kit** (cleaned title, cover letter text + PDF in Drive, email text, link)
  and status `Review`: Selim applies by hand in ~2 minutes. Auto-send stays for email postings with score ≥ `score_threshold` (70).
- On-site/hybrid jobs outside Sousse/Monastir are never auto-sent (kit only).
- LinkedIn/Indeed job alerts forwarded to Gmail (label `jobs/raw`) become a source in step 5.
- Later add-on: unsolicited applications to Tunisian IT companies (public recruitment emails), never automatic: each one
  waits for Selim's approval, max 3/day, 1 per company per 90 days.

## Auto-send safeguards
Email address must appear in the posting · score ≥ 70 · all checks pass · max 1 application per company per 30 days ·
max 8 emails/day · business hours in the company's time zone · random delay · 2-hour cancel window in the UI.
Dry run turned OFF by Selim on 2026-12-02 (no 3-day dry run: "I want to start applying as quick as possible").

## Decided by Selim 2026-12-02
- Spontaneous applications become a main channel: Tunisian IT companies' recruitment addresses published on their own
  websites (contacts tab, origin `public`, `source_url`). Every draft waits for Selim's approval in the app
  (send_status `Approval` → approve → `Pending` → sent by Apps Script), max `spontaneous_daily_cap` 10/day,
  1 per company per `spontaneous_cooldown_days` 90.
  Email text (`templates/spontaneous.{fr,en}.md`): Selim's own wording, verbatim (2026-12-04), do not edit; it names no
  company and the banned-phrase list does not apply to it. Never mention his city ("based in Sousse" blocks the draft). Companies: `data/companies_tn.json`
  (44 on 2026-12-04), every address read on the company's own site, then `scripts/spontaneous-import.ts`.
- Form answers: for each apply kit, read the real form fields (ATS APIs / apply page) and prepare an answer per field
  from the CV only (no invented facts), humanized and straight to the point (`applications.form_answers`).
- LinkedIn: free routes only for now (alert emails + JSearch free quota used fully). Never scrape LinkedIn.

## Google Sheet tabs
`jobs`, `applications`, `contacts`, `source_health`, `config` (keywords, threshold, daily cap, blacklist, watchlist, dry_run).
Every row has a UUID `id`; always address rows by id, never by row number.
Statuses: New → Review / Queued → Sent → Replied / Followed-up → Interview → Offer / Rejected / Closed.

## Secrets (never in code or in the Sheet)
GitHub Actions secrets / Vercel env: GOOGLE_SERVICE_ACCOUNT_JSON, SHEET_ID, CLAUDE_CODE_OAUTH_TOKEN, GEMINI_API_KEY,
RAPIDAPI_KEY. Apps Script: Script Properties.

## Still pending
- CV LaTeX source → apply fixes: ATS-readable header (text labels + full URLs), "Grok"→"Groq", hyphenation/spacing,
  and 3 versions (FR 2 pages, EN 2 pages, EN 1 page).
- Selim's real LinkedIn URL (placeholder in samples). Portfolio removed from letters; still in nothing else.

## Build order
1. Sheet schema + config tab  2. Collectors (remote APIs → JSearch → Tunisian scrapers)  3. AI scoring
4. Letter/email builder + PDF  5. Apps Script sender, reply tracking, follow-ups, digest  6. Next.js UI  7. 3-day dry run
