# EventHub: Event Management & Registration Platform

Organizations sign up, create events, build a public landing page and a custom registration form, set free ticket categories with capacity, publish at `/event/<slug>`, and manage participants (search, filter, CSV export).

## Tech stack and why
| Layer | Choice | Reason |
|---|---|---|
| Backend | Node.js + Express | Small, readable REST API |
| Database | SQLite (`better-sqlite3`) | Relational data (events, tickets, fields, registrations) with FK constraints and **synchronous transactions**, so seats can't be oversold. Zero setup. |
| Auth | bcrypt (10 rounds) + JWT in an **httpOnly, SameSite=Lax** cookie | Passwords hashed; token not readable by JS |
| Frontend | Vanilla JS single-page app, no build step | Easy to run and explain; hash routes for the dashboard, `/event/:slug` for public pages |
| Email | Nodemailer (any SMTP, e.g. Mailtrap). Falls back to console log | Sandbox is fine |
| Files | Local `uploads/` (PNG/JPG/WEBP/GIF, 3 MB max, random names) | Simple |

## Setup
```bash
npm install
cp .env.example .env     # set JWT_SECRET; SMTP_* optional
npm start                # http://localhost:3000
npm test                 # integration tests
```
Deploying: use Render/Railway with a **persistent disk** mounted for `data.db` and `uploads/` (SQLite and local files are lost on ephemeral disks). Set `NODE_ENV=production` and `JWT_SECRET`.

## Database schema
```
orgs(id, name, email UNIQUE, phone, pass, logo, description, role, active)
events(id, org_id FK, slug UNIQUE, name, description, category, date, start_time, end_time, mode,
       venue, organizer, contact_email, contact_phone, banner, logo, status, max_regs,
       reg_start, reg_end, theme JSON, sections JSON, gallery JSON, video, takedown)
tickets(id, event_id FK, name, quantity)
fields(id, event_id FK, label, type, required, options JSON, rules JSON, pos)
regs(id, code UNIQUE, event_id FK, ticket_id FK, name, email, phone, answers JSON, created, UNIQUE(event_id,email))
orgs 1-* events 1-* tickets / fields / regs ; tickets 1-* regs.  All child FKs ON DELETE CASCADE.
```
Design notes: landing-page `theme` and `sections` are JSON (flexible, always loaded with the event). Form fields are rows (ordered, validated). `regs.answers` is keyed by **field label at submission time**, so editing the form later never corrupts old registrations.

## Security
- Every event route uses the `own` middleware: SQL filters `id AND org_id = logged-in org`, so another org's event returns 404. Enforced server-side.
- Server-side validation on every input (client-side HTML5 validation is only a convenience). Image URLs must match `/uploads/...`, colors/fonts are whitelisted, all output is HTML-escaped.
- CSV export neutralizes spreadsheet-formula injection.
- Registration runs in one DB transaction that re-checks status, date window, event cap and ticket cap.
- No secrets in git (`.env` ignored, `.env.example` provided).

## Features completed
**Core (modules 1-9):** org signup/login/logout, dashboard (stats, upcoming/past, recent registrations, quick create), 3-step event creation, landing page builder (7 section types, add/remove/reorder, headline/tagline, color, font, banner/logo, preview), dynamic form builder (field types, required toggle, custom options, presets), ticket categories with capacity, registration window and max limit, remaining seats, auto-close, publish/unpublish/close/reopen/cancel/delete with readable slug, public registration with unique ID, confirmation page and email, participant table (search, ticket and date filters, details, CSV export), per-event stats.

**Bonus:**
- **Admin panel:** log in with `ADMIN_EMAIL` / `ADMIN_PASSWORD` from `.env` (created on startup). Lists all organizations and events, shows platform totals, activates/deactivates organizations (deactivated orgs can't log in) and takes events down or restores them.
- **QR ticket:** the confirmation page shows a QR of the registration ID with Download and Print buttons. The confirmation email attaches the QR PNG.
- **Drag-and-drop** reordering of landing sections and form fields (up/down buttons remain for keyboard users).
- **Templates:** Classic, Minimal and Dark.
- **Chart:** registrations-over-time bar chart (inline SVG) on the event overview.
- **File-upload form field** (PNG/JPG/WEBP/PDF, 3 MB) and **custom validation rules** (min/max length for text, min/max value for numbers), validated on client and server.
- **Media:** event photo gallery (up to 8) and promo video link on the landing page.
- **Tests:** `npm test` runs 6 integration tests (auth, org isolation, form rules, capacity, duplicate email, CSV, QR, admin actions) against an in-memory database.
- **Rate limiting** on login, signup, registration and public uploads.

## Skipped / known issues
- Only three templates, all CSS-based variants of one layout.
- Registration window times use the server time zone.
- No email verification. Rate limiter is in-memory (resets on restart, per-instance).
- The QR encodes the registration ID only; there is no organizer check-in scanner screen.
- Uploaded files are served from `uploads/` under unguessable random names but are not access-controlled.
- The frontend has no automated tests; it was only syntax-checked, so click through it before the demo.
- Slug is fixed at creation so shared links never break.

## Assumptions
- Name and email are always collected; other fields are configurable. A duplicate email can't register twice for the same event.
- New events start as DRAFT with a "General" ticket (100) and Phone / College fields as a starting point.
- "Cancel" sets status CANCELLED (hidden publicly, restorable). "Delete" removes everything.

## Test credentials
Organization: sign up in the app, then paste your account here before submitting, e.g. `demo@acme.com / password123`.
Admin: whatever you set as `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env` (also paste it here, and set the same env vars on your deployment).
