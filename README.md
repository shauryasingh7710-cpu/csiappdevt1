# Rollcall

**Shared sign-up lists that keep their place.**

Rollcall lets a group create a sign-up list, share one link, and join in seconds. It keeps confirmed spots exact, runs a fair automatic waitlist, updates every open browser live, and lets organizers export the roster as WhatsApp-ready text, CSV, or PDF.

- **Live app:** [rollcall-80uwve-preview.freebuff.site](https://rollcall-80uwve-preview.freebuff.site)
- **Repository:** [github.com/shauryasingh7710-cpu/csiappdevt1](https://github.com/shauryasingh7710-cpu/csiappdevt1)

## What it does

- **Create a list in under a minute.** Add a title, an optional note, and either no limit or a slot limit from 1 to 10,000.
- **Share one link.** The list page has a copy-link button and a WhatsApp share button.
- **Join without an account.** A participant enters a name and is confirmed or waitlisted immediately.
- **See changes live.** A WebSocket event tells every open page to refresh. A revision number prevents stale replies from replacing newer data.
- **Keep entries private to their owner.** Participants can rename or leave only their own entry. Organizers can edit list settings and remove entries to manage the list.
- **Stop duplicate entries.** One browser has one participant key. Eight simultaneous submissions from that browser create exactly one entry.
- **Fill open spots automatically.** When a confirmed person leaves, an organizer removes someone, the limit is raised, or the limit is removed, the earliest waitlisted people move up in order.
- **Export for any group chat.**
  - **WhatsApp text:** bold headings, numbered confirmed list, separate numbered waitlist, and the live link. Copy it or download a `.txt` file.
  - **CSV:** a UTF-8 spreadsheet with section, position, name, join time, and confirmation time.
  - **PDF:** a formatted roster with confirmed and waitlisted sections and page numbers.

## How the hard parts work

### Capacity and concurrency

Each join is one atomic SQL `INSERT ... SELECT` on Cloudflare D1. It checks the list's current confirmed count and chooses `confirmed` or `waitlisted` in the same statement. A database trigger also refuses any confirmed insert or promotion that would pass the limit.

- 12 people joining at once on a list with 3 spots gives **3 confirmed and 9 waitlisted**.
- No client sends a status. The server and database decide.
- Organizers cannot set a limit below the current confirmed count.
- Every change is a D1 batch: the roster change, any promotion, and the revision bump commit together.

### Duplicate protection

A participant key is a random 256-bit value kept in the browser and sent with write requests. Only its SHA-256 hash is stored. The database has a unique constraint on `(list_id, token_hash)`.

- Two tabs share the same key, so they share one entry.
- Repeated join requests are idempotent and return the existing entry.
- A duplicate join never overwrites the saved name.

### Ownership

- A participant can rename or remove an entry only with the matching participant key.
- A list has a separate random 256-bit organizer key, created when the list is created. Only its hash is stored in the database.
- Organizer settings, exports, and entry removal require that key. It lives in the organizer's browser storage, not in the URL.
- Mutating requests must come from the same origin. The realtime ticket route accepts only a room for an existing list and never grants publish rights to browsers. Broadcasts are published by the server after the database write succeeds.

### Realtime

- Room name: `list:<id>`.
- Browsers receive server-only broadcasts. They cannot publish to the room.
- Each connection refreshes the full list on its `ready` event, covering reconnects and missed broadcasts.
- D1 remains the source of truth.

### Session model

There are no passwords or email addresses. Organizer access and participant access are tied to unguessable keys stored in browser local storage.

- If a participant clears site data or switches devices, they cannot edit the old entry from the new browser.
- Organizer tools stay on the device where the list was created. Clearing site data loses access to the organizer panel and exports.
- All participants on the same browser profile share one participant identity per list.

This keeps joining fast and simple. Accounts and organizer recovery would be the next step for a larger deployment.

## Tech stack

- **Frontend:** React 19, TypeScript, Vite
- **Backend:** Hono on a Cloudflare Worker
- **Database:** Cloudflare D1 (SQLite)
- **Realtime:** Freebuff Sites Realtime (Durable Object rooms)
- **PDF export:** jsPDF, loaded only when needed
- **Fonts:** Fraunces and DM Sans, bundled through Fontsource

## Run locally

Requirements: Node.js 20+ and npm. This project was tested with Node 26 and Wrangler 4.148.0.

```bash
npm install
npm run check
```

Start the realtime helper in one terminal:

```bash
npm run realtime:local
```

Start the app Worker in a second terminal:

```bash
npm run preview:worker
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787). The Worker serves the built frontend, the API, D1, and the realtime connection. The database tables and triggers are created automatically on the first API request.

For frontend-only work, `npm run dev` starts Vite on port 5173. API routes are not available in that mode.

## Tests

With the local helper and app Worker running:

```bash
npm run test:api
```

The suite runs against `http://127.0.0.1:8787` by default and checks:

- 12 simultaneous joins against 3 spots
- 8 simultaneous duplicate submissions from one participant
- Ownership rejection for rename, leave, edit, and remove
- Cross-origin write rejection
- Realtime ticket validation and a real WebSocket broadcast
- Leaving, organizer removal, and automatic waitlist promotion in order
- Capacity raises, cap below confirmed count, and removing the limit
- Unlimited lists and input validation

The same 83 checks also passed against the hosted preview:

```bash
BASE_URL=https://rollcall-80uwve-preview.freebuff.site ALLOW_REMOTE_TESTS=1 npm run test:api
```

The suite creates fresh test lists, so it refuses to run against a non-local URL unless `ALLOW_REMOTE_TESTS=1` is set.

## API

All responses are JSON. Error responses use `{ "error": "..." }`.

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Health check |
| `POST` | `/api/lists` | Public | Create a list; returns the organizer key once |
| `GET` | `/api/lists/summaries?ids=...` | Public | Counts for up to 30 lists shown on the device dashboard |
| `GET` | `/api/lists/:id` | Public | List, ordered entries, and viewer flags |
| `POST` | `/api/lists/:id/join` | Participant key in body | Join or return the existing entry |
| `PATCH` | `/api/lists/:id/me` | Participant header | Rename own entry |
| `DELETE` | `/api/lists/:id/me` | Participant header | Leave and promote the next person |
| `PATCH` | `/api/lists/:id` | Organizer header | Edit title, note, and limit; promote when spots open |
| `DELETE` | `/api/lists/:id/participants/:participantId` | Organizer header | Remove an entry and promote the next person |
| `POST` | `/api/realtime/ticket` | Same-origin browser | Short-lived subscribe-only realtime ticket |

Private keys are sent with `X-Owner-Key` or `X-Participant-Key`. They are never returned in public list data.

Example:

```bash
curl -X POST http://127.0.0.1:8787/api/lists \
  -H 'Origin: http://127.0.0.1:8787' \
  -H 'Content-Type: application/json' \
  -d '{"title":"Sunday football squad","description":"10am at the park","capacity":12}'
```

## Data model

- `lists`: id, title, description, nullable capacity, organizer key hash, revision, timestamps.
- `participants`: auto-increment sequence, public id, list id, participant key hash, name, status, join time, promotion time. Unique on `(list_id, token_hash)`.
- `capacity_guard_insert`, `capacity_guard_promote`, `capacity_guard_update`: triggers that make over-capacity or below-confirmed limits impossible.

## Project structure

```text
src/                 React app
  pages/             Home and list pages
  components/        Modal, brand, icons, header
  api.ts             Typed API client
  storage.ts         Local device keys and saved lists
  export.ts          WhatsApp text, CSV, and PDF generation
  styles.css         Responsive design system
worker/
  index.ts           Hono API, auth checks, atomic mutations, realtime publish
  schema.ts          Tables, indexes, and capacity triggers
freebuff-realtime/   Server and browser realtime helpers
scripts/
  test-api.mjs       Concurrency, ownership, promotion, and realtime checks
deploy.json          Freebuff Sites manifest
wrangler.jsonc       Local Worker, D1, assets, and realtime bindings
```

## PDF note

The PDF uses built-in PDF fonts, which cover Latin scripts and common punctuation. Names in other scripts still export in full in the WhatsApp text and CSV formats; PDF export replaces unsupported glyphs with `?`.
