# EventHub: Event Management & Registration Platform

A full-stack web app where organizations sign up, create events, build a public landing page and a custom registration form without writing code, collect free registrations, and manage participants from a dashboard.

| | |
|---|---|
| **Live demo** | https://eventhub-nohc.onrender.com |
| **Demo video** | `<PASTE LOOM / YOUTUBE LINK>` |
| **Repository** | https://github.com/shri2310sti/EventHub |

> Built for the Addon Shareware Private Limited hiring assignment (Event Management & Registration Platform).

---

## Table of contents
1. [Features](#features)
2. [Tech stack and reasoning](#tech-stack-and-reasoning)
3. [Setup](#setup)
4. [Test credentials](#test-credentials)
5. [Database schema](#database-schema)
6. [Security and data handling](#security-and-data-handling)
7. [Project structure](#project-structure)
8. [Features completed, skipped and known issues](#features-completed-skipped-and-known-issues)
9. [Assumptions](#assumptions)
10. [Testing](#testing)
11. [AI usage](#ai-usage)

---

## Features

**For organizations**
- Sign up (name, email, phone, password, logo, description), log in and log out. Every organization has its own dashboard.
- Dashboard with total events, active events, total registrations, upcoming and past events, recent registrations and a quick "Create event" action.
- Step-by-step event creation: basics, organizer and media, review.
- **Landing page builder:** headline and tagline, banner and logo, accent color, font, three templates (Classic, Minimal, Dark), seven section types (About, Schedule, Speakers/Guests, Sponsors, Venue, FAQs, Contact), add/remove/reorder sections by buttons or drag-and-drop, photo gallery, promo video link and a preview before publishing.
- **Dynamic form builder:** nine field types plus file upload, required/optional toggle, custom options for dropdown/radio/checkbox, min/max length and value rules, presets for common fields and drag-and-drop ordering.
- **Ticket categories and capacity:** multiple categories with quantities, a per-event maximum, registration start and end dates, live remaining seats, and automatic closing when seats run out or the end date passes.
- **Publishing:** readable public URL (`/event/techfest-2027`), publish, unpublish, close or reopen registrations, cancel or delete the event.
- **Event management:** per-event stats, registrations per ticket category, registrations-over-time chart, participant table with search (name, email, phone), filters (ticket category, registration date), full participant details and CSV export.

**For visitors**
- Open the public link without logging in, view the full landing page, pick a ticket category, fill the form and register.
- Unique registration ID, confirmation page, confirmation email, and a downloadable/printable **QR ticket**.

**For the platform owner (admin panel)**
- Separate admin login: view all organizations and events, platform-wide totals, activate or deactivate organizations, and take down or restore events.

---

## Tech stack and reasoning

| Layer | Choice | Why |
|---|---|---|
| Backend | Node.js + Express | Small, readable REST API with clear routing and middleware. |
| Database | **SQLite** via `better-sqlite3` | The data is relational (organizations → events → tickets, form fields, registrations) and needs foreign keys, unique constraints and **transactions**. SQLite provides all three with zero setup, and its synchronous transactions make the seat-capacity check and the insert one atomic step, so seats cannot be oversold. |
| Authentication | `bcryptjs` + JWT in an **httpOnly, SameSite=Lax** cookie | Passwords are hashed, and the token cannot be read by browser JavaScript. |
| Frontend | Vanilla JavaScript single-page app, no build step | Easy to run, read and explain. Hash routes for the organizer area, `/event/:slug` for public pages. |
| File uploads | `multer`, stored in local `uploads/` | Simple and sufficient for banners, logos, gallery images and form files. |
| Email | `nodemailer` (any SMTP, e.g. Mailtrap or Gmail) | A sandbox is fine. Without SMTP configured, emails are printed to the server console. |
| QR codes | `qrcode` | Generates the ticket PNG server-side. |
| Tests | Node's built-in test runner | No extra dependency. |

---

## Setup

**Requirements:** Node.js 18 or newer.

```bash
git clone https://github.com/shri2310sti/EventHub.git
cd EventHub
npm install
cp .env.example .env      # then edit the values
npm start                 # http://localhost:3000
```

### Environment variables (`.env.example`)

| Variable | Required | Description |
|---|---|---|
| `PORT` | No | Server port (default `3000`). |
| `JWT_SECRET` | **Yes** | Long random string used to sign login tokens. |
| `DB_FILE` | No | SQLite file path (default `data.db`). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | No | SMTP credentials for confirmation emails. If `SMTP_HOST` is empty, emails are logged to the console instead. |
| `MAIL_FROM` | No | Sender shown on confirmation emails. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | For admin panel | The platform admin account is created on startup from these values. |

The database tables are created automatically on first start. No migration step is needed.

### Deployment (Render)
The live demo is deployed on Render's free tier:
- Build command `npm install`, start command `npm start`.
- Environment variables: `NODE_ENV=production`, `NODE_VERSION=22`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, plus optional `SMTP_*` and `MAIL_FROM` (a Mailtrap sandbox inbox for confirmation emails).
- The app sets `trust proxy` so the rate limiter sees real client IPs behind Render's proxy.
- SQLite and `uploads/` need a **persistent disk** to survive restarts. The free tier has none, so data resets on restart or redeploy, and the first request after inactivity can take about a minute.

---

## Test credentials

| Role | Email | Password |
|---|---|---|
| Organization | `demo@eventhub.com` | `Demo@12345` |
| Platform admin | `admin@eventhub.com` | `Admin@74e3bfc9#2026` |

Admin login uses the same login page. The admin is redirected to the admin panel automatically.

> The live demo runs on a free Render instance without a persistent disk, so its data resets when the service restarts or redeploys. If the organization account above is missing, sign up again with the same email and password. The admin account is recreated automatically from environment variables.

---

## Database schema

```mermaid
erDiagram
    ORGS ||--o{ EVENTS : owns
    EVENTS ||--o{ TICKETS : has
    EVENTS ||--o{ FIELDS : defines
    EVENTS ||--o{ REGS : receives
    TICKETS ||--o{ REGS : "chosen in"

    ORGS {
        int id PK
        text name
        text email UK
        text phone
        text pass "bcrypt hash"
        text logo
        text description
        text role "org or admin"
        int active
    }
    EVENTS {
        int id PK
        int org_id FK
        text slug UK
        text name
        text description
        text category
        text date
        text start_time
        text end_time
        text mode "ONLINE or OFFLINE"
        text venue
        text organizer
        text contact_email
        text contact_phone
        text banner
        text logo
        text status "DRAFT PUBLISHED CLOSED CANCELLED"
        int max_regs
        text reg_start
        text reg_end
        json theme
        json sections
        json gallery
        text video
        int takedown
    }
    TICKETS {
        int id PK
        int event_id FK
        text name
        int quantity
    }
    FIELDS {
        int id PK
        int event_id FK
        text label
        text type
        int required
        json options
        json rules
        int pos
    }
    REGS {
        int id PK
        text code UK "REG-XXXXXXXX"
        int event_id FK
        int ticket_id FK
        text name
        text email
        text phone
        json answers
        text created
    }
```

**Design decisions**
- `events.theme`, `events.sections` and `events.gallery` are JSON. Their shape is flexible and they are always loaded together with the event.
- Form fields are separate rows so they can be ordered, validated and edited individually.
- `regs.answers` stores answers keyed by the **field label at submission time**, so editing the form later never corrupts earlier registrations.
- `UNIQUE(event_id, email)` prevents the same email registering twice for one event.
- All child tables use `ON DELETE CASCADE`. Indexes exist on `events.org_id` and `regs(event_id, created)`.

---

## Security and data handling

- **Passwords** are hashed with bcrypt. Login errors never reveal whether an email exists.
- **Access control is enforced on the server.** Every event route runs an `own` middleware whose SQL filters by `id` **and** the logged-in `org_id`. Another organization's event returns 404. Admin routes require `role = admin`.
- **Validation on client and server.** The server re-validates every input: formats, lengths, enums, image paths, theme colors and fonts (whitelisted) and form-field rules.
- **Capacity is race-safe.** Registration runs in one database transaction that re-checks event status, the registration window, the event limit and the ticket limit before inserting.
- **Output escaping.** All user content rendered in the browser is HTML-escaped.
- **CSV export** neutralizes spreadsheet formula injection.
- **Uploads** are restricted by MIME type and size (3 MB) and saved under random file names.
- **Rate limiting** on login, signup, registration and public uploads.
- **No secrets in the repository.** `.env` is git-ignored, and `.env.example` is provided.

---

## Project structure

```
server.js            Express API, auth, access control, registration logic, admin routes
public/index.html    Single page shell
public/app.js        Frontend: dashboard, builders, public landing page, admin panel
public/style.css     Styles, responsive layout, landing page templates
tests/api.test.js    Integration tests
.env.example         Environment variable template
```

---

## Features completed, skipped and known issues

### Completed

| # | Module | Status |
|---|---|---|
| 1 | Organization registration and authentication | Done |
| 2 | Organization dashboard | Done |
| 3 | Event creation (banner, logo, gallery, promo video link) | Done |
| 4 | Landing page builder (3 templates, sections, theme, preview, drag-and-drop) | Done |
| 5 | Dynamic registration form builder (all field types, file upload, custom rules) | Done |
| 6 | Ticket categories and capacity | Done |
| 7 | Publishing and public link | Done |
| 8 | Participant registration (unique ID, confirmation page, email, QR ticket) | Done |
| 9 | Event management dashboard (stats, chart, search, filters, CSV export) | Done |
| 10 | Admin panel (bonus) | Done |
| 11 | UI/UX: responsive layout, loading, empty and error states | Done |

Other bonus items completed: QR tickets, drag-and-drop builders, extra templates, charts, file-upload fields, custom validation rules, automated tests.

### Skipped
- Organizer check-in scanner screen for QR tickets. The QR encodes the registration ID only.
- Email verification.
- Additional layouts beyond the three CSS-based template variants.

### Known issues and limitations
- Registration start and end times use the server's time zone.
- The rate limiter is in-memory, so it resets on restart and is per instance.
- Uploaded files are served under unguessable random names but are not access-controlled.
- The frontend has no automated tests. Only the API is covered by tests.
- On hosts without a persistent disk, the database and uploads reset on redeploy.

---

## Assumptions

- Name and email are always collected. All other registration fields are configurable by the organizer.
- One email can register once per event.
- A new event starts as a draft with a "General" ticket (100 seats) and optional Phone and College fields as a starting point.
- "Cancel" sets the event to cancelled (hidden publicly, restorable). "Delete" permanently removes the event and its registrations.
- Registrations are free, so there is no payment flow. Ticket categories only control who registers and how many seats each has.
- The event URL slug is generated from the event name at creation and does not change afterwards, so shared links never break.
- Ticket quantities cannot be lowered below the number already registered, and categories with registrations cannot be deleted.
- The platform admin account is created from environment variables rather than through public sign-up.

---

## Testing

```bash
npm test
```

Six integration tests run against an in-memory database and cover: signup validation and login, isolation between organizations, form rules, capacity limits and duplicate emails, participant search and CSV export, QR ticket generation, and admin actions (deactivate organization, take down event).

---

## AI usage

AI tools were used to help build this project, as the assignment permits. I reviewed, ran and tested the code, and I can explain and modify every part of it.