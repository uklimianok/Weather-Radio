# Weather Radio 2.0

Live internet radio whose music follows the weather in your city, with a moderated chat around it.

There are six stations: ☀️ sunny day, ⛅ cloudy day, 🌙 clear night, ☁️ cloudy night, 🌧️ rain and ⛈️ thunderstorm.
In **auto mode** the player picks the station from the real weather and switches when the weather changes,
between songs and never in the middle of one. It works like real radio: everyone on a station hears the same
second of the same song, and nobody can skip.

This is a full rewrite of my 2022 university project ([branch `main`](../../tree/main)), keeping every idea
of the original and fixing how it was built.

## Quick start (Windows, macOS, Linux)

You need **Node.js 24 LTS** (22.18+ works) and **Docker Desktop**, which runs the database.

```powershell
npm install
Copy-Item .env.example .env        # macOS/Linux: cp .env.example .env
docker compose up -d               # starts PostgreSQL on port 5433
npm run build                      # builds the web page
npm start                          # → http://localhost:3000
```

Open `.env` and set `COOKIE_SECRET` to a long random string. This command generates one:
`node -e "console.log(crypto.randomBytes(32).toString('hex'))"`

The radio is silent until you add music (next section).

**While developing**, use `npm run dev` instead of build + start. It runs the server with auto-restart and
the page on http://localhost:5173 with instant reload.

**Why port 5433?** If PostgreSQL is already installed on your computer, it uses the standard port 5432.
Our Docker database uses 5433, so the two never get in each other's way.

**No Docker?** Use your installed PostgreSQL instead: create a user `radio` (password `radio`) and the
databases `weather_radio` and `weather_radio_test`, then set the port in `DATABASE_URL` in `.env` to 5432
(and set `TEST_DATABASE_URL` the same way for the tests).

## Adding your music

Your music is never stored in git (it's big and copyrighted). It lives in the `music/` folder, which git ignores.

### 1. Sort files into station folders

```
music/
├── sun/            ☀️ Sunny day
├── clouds-day/     ⛅ Cloudy day
├── moon/           🌙 Clear night
├── clouds-night/   ☁️ Cloudy night
├── rain/           🌧️ Rain
├── storm/          ⛈️ Thunderstorm
├── all/            plays on every station
└── (anything else) imported, but plays nowhere until you assign it
```

Sub-folders are fine (`rain/linkin park/numb.mp3` counts as `rain`). Supported formats: mp3, ogg, opus,
m4a, aac, flac, wav, webm.

### 2. Scan

```powershell
npm run music scan
```

The scan reads each **new** file once: its length, plus artist and title from the tags. A file without
tags falls back to its name, so name such files `Artist - Title.mp3`. Then the scan:

- adds new files, and removes tracks whose files you deleted,
- rebuilds the folder-based station lists (if you move a file to another folder, it moves station),
- tells the **running server** about the change through PostgreSQL `NOTIFY`. No restart is needed:
  the song on air finishes, and the next one comes from the new list.

Run the scan again whenever you add, move or delete files.

### 3. Fine-tune (optional)

A file can only sit in one folder. To put a track on **several** stations, assign it by hand:

```powershell
npm run music stations                 # how many tracks / minutes each station has
npm run music list                     # all tracks with their ids and stations
npm run music list rain                # only one station
npm run music list unsorted            # tracks on no station
npm run music assign 12 rain storm     # track 12 also plays on rain and storm
npm run music unassign 12 storm
npm run music explicit 12 on           # shows an "E" badge in the player
npm run music rename 12 "Linkin Park" "Numb"
```

Hand-made assignments are marked with `*` in `list`, and a scan never removes them.

Prefer SQL? The data lives in three tables: `tracks` (one row per file), `stations` (the six stations)
and `station_tracks` (which track plays where; `source` is `folder` or `manual`). Example:

```sql
INSERT INTO station_tracks (station_id, track_id, source) VALUES ('storm', 12, 'manual');
NOTIFY music_changed;   -- tells the running server
```

## Making yourself admin

There is deliberately no web page for this. Register on the site, then run:

```powershell
npm run user:role -- YourLogin admin       # or moderator, or user
```

| Role | Can |
|---|---|
| user | listen, chat |
| moderator | + delete messages, ban/unban users with a lower role |
| admin | + the same, for moderators too |

Roles are checked again on every moderation action, so a demoted moderator loses their powers at once.

## How it works

```
Browser (Vite + TypeScript, no framework)        Server (Node.js + TypeScript)
──────────────────────────────────────           ─────────────────────────────────────────
header   → GET /api/weather?city=…        ───►   WeatherService (10-min cache) → Open-Meteo
player   → socket "radio:tune"            ◄──►   RadioService → 6 × StationScheduler
           <audio src="/media/:id">       ───►   /media/:id (by id only, HTTP Range)
chat     → socket "chat:send" …           ◄──►   ChatService → ChatRepository / BansRepository
login    → POST /api/auth/login           ───►   AuthService → sessions table + httpOnly cookie
                                                          │
                                                     PostgreSQL ◄── npm run music scan (NOTIFY)
```

**Live sync.** For each station, the server keeps a shuffled queue (Fisher–Yates) and remembers *when* the
current track started. A browser that tunes in seeks to `server time − startedAt`. The browser measures how
far its own clock is from the server's (like NTP does) and corrects any drift every 5 seconds.

**Layers.** These follow the same shape as a Spring app: `*.repository.ts` holds the SQL,
`*.service.ts` holds the rules, and routes and socket handlers are thin controllers. `app.ts` wires
everything together through constructors, so tests can build the same app against a test database.

**Shared code.** `src/shared/` is used by both sides: the station list, the weather → station rule, the
input rules (zod schemas), and the typed list of every Socket.IO event. A typo in an event name is a
compile error.

**No build step for the server.** Node runs the `.ts` files directly (type stripping), and `tsc` only
checks types.

```
src/
├── shared/        stations, types + socket events, validation rules
├── server/
│   ├── app.ts     builds the app      index.ts  starts it
│   ├── db/        pool + migration runner
│   ├── http/      REST routes
│   ├── realtime/  Socket.IO handlers
│   └── modules/   auth · users · chat · radio · weather · presence
├── client/        index.html, styles.css, main.ts, components/, lib/
└── cli/           music · user:role · migrate
migrations/        SQL schema
tests/             unit/ + integration/ (real PostgreSQL + real sockets)
```

## What changed since v1

| | v1 (2022) | v2 |
|---|---|---|
| Who sent a chat message | taken from the message (`data.login`), so anyone could pose as anyone | taken from the server-side session |
| Per-user state | five parallel arrays that drifted apart (`slice` vs `splice`) | one `Map` per connection |
| Chat XSS | messages inserted with `innerHTML` | text nodes only |
| Registration checks | browser only; server trusted a "checks passed" flag | same zod rules on both sides; the server decides |
| Login | loaded the whole `users` table into memory | indexed `WHERE lower(login) = …`, same answer for "no user" and "wrong password", rate limited |
| Sessions | "logged in" flag in a socket array | random token in an httpOnly, signed cookie; only its hash stored |
| Secrets | DB password and weather API key in the code | `.env`; Open-Meteo needs no key |
| Waiting for async work | `setTimeout(…, 250 * songs)`, `setTimeout(…, 2500)` | `async/await`; durations measured once at scan |
| Clock sync | assumed browser and server clocks match | measured offset + drift correction |
| Time zones | manual `getTimezoneOffset()` maths | `timestamptz` in the DB, `Intl` in the browser |
| Database | tables from a `.txt`, no foreign keys | versioned migrations, foreign keys, constraints |
| Music | 226 MB of MP3s committed to git | ignored folder + `npm run music` |
| Weather | each browser called OpenWeather with the key | server calls Open-Meteo, cached |
| Recently played | commented out | done |
| Tests | none | 58 (unit + integration) |

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | server + page with auto-reload (http://localhost:5173) |
| `npm run build` / `npm start` | production build / run (http://localhost:3000) |
| `npm test` | all tests (needs the database from `docker compose up -d`) |
| `npm run typecheck` | TypeScript check |
| `npm run music <cmd>` | music library, see above |
| `npm run user:role -- <login> <role>` | change a user's role |
| `npm run db:migrate` | apply migrations (the server also does this on start) |

## Settings (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | — | PostgreSQL connection string |
| `COOKIE_SECRET` | — | 32+ random characters, signs the session cookie |
| `MUSIC_DIR` | `./music` | where your audio files are |
| `PORT` | `3000` | |
| `WEATHER_PROVIDER` | `open-meteo` | `fake` = offline weather that changes every 10 minutes (handy for testing auto mode) |
| `DEFAULT_CITY` | `Poznań` | city shown before a visitor picks one |
| `NODE_ENV` | `development` | `production` enables secure cookies and JSON logs |

## Known limits

- Audio is served as whole files that the browser seeks into. That's fine for friends and a portfolio.
  A big public station would stream through Icecast or HLS instead.
- State (station queues, who is online) lives in one server process. Running several copies would need
  the Socket.IO Redis adapter and a shared scheduler.

Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0).
