# Weather Radio 2.0

Live internet radio whose music follows the weather in your city, with a moderated chat around it.

There are six stations: ☀️ sunny day, ⛅ cloudy day, 🌙 clear night, ☁️ cloudy night, 🌧️ rain and ⛈️ thunderstorm.
In **auto mode** the player picks the station from the real weather and switches when the weather changes,
between songs and never in the middle of one. It works like real radio: everyone on a station hears the same
second of the same song, and nobody can skip.

This is a full rewrite of my first Node.js project from 2021 ([branch `v1`](../../tree/v1)), keeping every idea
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

## Chat

**Rooms.** Six rooms, named like the stations. The chat is independent of the player, and the browser
remembers the last room you opened. A dot on a tab means new messages there; a red dot means someone replied
to you there (hover the tab to see how many).

**Replies.** Hover a message and press ↩ Reply. Your message then shows a short quote of the original, and
clicking the quote jumps to it. Replies to you get an accent stripe. A reply always stays in its own room.

**Smileys** are for everyone (the 😊 button).

**Formatting** is for moderators and admins only. The server decides it when a message is sent and stores it
with the message (`chat_messages.formatted`), so a regular user who types `[b]…[/b]` by hand just sees the
brackets. For moderators and admins the toolbar writes BB-code: select text and click, or click first and
type between the tags. Shortcuts: Ctrl+B, Ctrl+I, Ctrl+U, Ctrl+Shift+X.

| You type | You get |
|---|---|
| `[b]bold[/b]` `[i]italic[/i]` `[u]underlined[/u]` `[s]crossed out[/s]` | the usual styles |
| `[color=red]text[/color]` | red, orange, yellow, green, cyan, blue, purple, pink |
| `[rainbow]…[/rainbow]` `[glow]…[/glow]` `[shake]…[/shake]` | animated effects (off if your system asks for reduced motion) |
| `[spoiler]…[/spoiler]` | hidden until clicked |

While you type, a **preview** above the text box shows the result. Tags can be nested, and crossed tags
(`[b]bold [i]both[/b] italic[/i]`) are repaired the way browsers repair crossed HTML. Anything that isn't a valid tag (unknown tags, unclosed tags, other colors) is simply
shown as typed. The parser (`src/shared/bbcode.ts`) returns data, not HTML, and the browser builds elements
from it with fixed CSS classes, so formatting can never be used to inject scripts or styles.

**Moderation.** A ban covers all rooms; the ban notice appears in the room of the message the moderator
clicked. The flood limit (5 messages per 10 seconds) counts all rooms together.

## Sign in with Google, X and Telegram

The login window shows a button for every provider that is set up in `.env`; with none set up, there are
no buttons and everything else works as before. Each provider needs an "app" registered under **your**
developer account. That gives you a client ID and a client secret.

**How it works:** the browser goes to the provider and comes back with a one-time code. The server trades
that code for the user's identity, using the client secret and a PKCE check. On a first visit the user picks
a chat login, and the account is created. Logged-in users can add more sign-in methods in
**Settings → Sign-in methods**.

An existing account is **never** joined just because the Google e-mail matches it. Sign-up here does not
verify e-mails, so that would let someone register your e-mail first and share your account later. To use
Google with an existing account, log in with your password and press **Connect** in Settings.

**The redirect address.** Every provider needs the exact callback address, which is
`PUBLIC_URL/api/auth/<provider>/callback`:

| You run | `PUBLIC_URL` | Google callback to register |
|---|---|---|
| `npm start` | `http://localhost:3000` | `http://localhost:3000/api/auth/google/callback` |
| `npm run dev` | `http://localhost:5173` | `http://localhost:5173/api/auth/google/callback` |

You can register both. Same pattern for `/x/callback` and `/telegram/callback`. Sign-in from your phone
through the hotspot IP (`http://10.x.x.x:3000`) won't work: providers don't accept private IP addresses as
callbacks. It needs a real domain, or a tunnel (below).

### Google (free)

1. Open https://console.cloud.google.com, create a project (e.g. "Weather Radio").
2. Go to **Google Auth Platform**. Fill in **Branding** (app name, your e-mail). Under **Audience**,
   choose *External* and add your own Google account as a test user. While the app is "in testing", only
   test users can sign in, which is fine for you and your friends.
3. **Clients → Create client → Web application.** Under *Authorized redirect URIs*, add the callback(s) from
   the table above.
4. Copy the **Client ID** and **Client secret** into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

The app asks only for `openid email profile`, so Google needs no extra review.

### Telegram (free)

1. In Telegram, message **@BotFather** → `/newbot` → pick a name (people see it when they log in).
2. Open the BotFather **mini app** → your bot → **Login Widget**. Add the allowed URLs: your site's
   address (e.g. `http://localhost:3000`) **and** the callback (`http://localhost:3000/api/auth/telegram/callback`).
3. Copy the **Client ID** (the bot's number) and **Client Secret** into `TELEGRAM_CLIENT_ID` and
   `TELEGRAM_CLIENT_SECRET`.

This uses Telegram's newer OpenID Connect login, not the old widget. The app asks for `openid profile`
only, so nobody's phone number is requested. Telegram's docs don't say whether `localhost` addresses are
accepted. If BotFather refuses it, use a tunnel (below).

### X (paid per use)

X has no free API tier. Every "Log in with X" makes one small paid request (`GET /2/users/me`), so you
need a few dollars of credit.

1. Open https://developer.x.com → **Developer Console** → create an app, and buy a small amount of credit.
2. In the app's **User authentication settings**: enable **OAuth 2.0**, type *Web App* (a confidential
   client), and set the callback URI (e.g. `http://localhost:3000/api/auth/x/callback`; if X rejects
   `localhost`, use `http://127.0.0.1:3000/...` and set `PUBLIC_URL=http://127.0.0.1:3000`).
3. From **Keys and tokens**, copy the **OAuth 2.0 Client ID and Client Secret** (not the API key and secret
   of OAuth 1.0a) into `X_CLIENT_ID` and `X_CLIENT_SECRET`.

X does not give an e-mail address. The app asks for `users.read tweet.read`, which is what `/2/users/me` needs.

### When a provider refuses localhost: a tunnel

A tunnel gives your laptop a temporary public HTTPS address, which every provider accepts and which also
works on your phone. For example, with Cloudflare's free `cloudflared`:

```powershell
cloudflared tunnel --url http://localhost:3000
```

It prints an address like `https://random-words.trycloudflare.com`. Set that as `PUBLIC_URL`, register
`<that address>/api/auth/<provider>/callback` with the provider, and open the site through that address.
The address changes every time you start a quick tunnel; a named tunnel keeps it fixed.

## Languages

The page speaks English, German, Polish, French, Spanish, Russian and Ukrainian.
On the first visit it picks the browser's language (anything else → English); a visitor can
change it in **Settings → Language**. The choice is saved in that browser.

- All texts live in `src/shared/i18n/<language>.ts`. English (`en.ts`) is the source:
  TypeScript refuses to build if another language misses a key, and a test checks that
  every translation keeps the same `{placeholders}`.
- Words that change with numbers ("1 guest / 3 guests", "1 гость / 3 гостя / 5 гостей")
  are written once per form; the browser picks the right one (`Intl.PluralRules`).
- The server never sends finished sentences to translate. Errors and chat notices
  (bans) carry a **code** plus values, e.g. `{"code": "sys.banned", "params": {…}}`,
  and every reader sees them in their own language.

**Adding a language:** copy `en.ts` to e.g. `it.ts`, translate the values, then add it to
`Lang` in `types.ts` and to `LANGUAGES` / `DICTIONARIES` in `index.ts`. `npm run typecheck`
tells you if anything is missing.

## Feedback (messages to you)

The **Feedback** button in the footer opens a short form: topic (bug / suggestion / other),
message, and an optional e-mail to answer to. Logged-in users can leave the e-mail empty —
their account e-mail is used.

Every message is **saved in the database first**, then e-mailed to `FEEDBACK_EMAIL`.
So nothing is lost if the mail server is down or not set up yet. Read them any time:

```bash
npm run feedback        # the latest 20 (add a number for more: npm run feedback 50)
```

When you press *Reply* in your mail program, the answer goes to the sender, not to yourself.
Each visitor can send 3 messages per 10 minutes.

### Sending the e-mails through Gmail

1. Turn on **2-Step Verification** for the Google account: https://myaccount.google.com/security
2. Create an **App password**: https://myaccount.google.com/apppasswords
   (name it "Weather Radio"). Google shows 16 letters once — copy them.
3. Add to `.env`:

   ```ini
   FEEDBACK_EMAIL=v1rus3731@gmail.com
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=465
   SMTP_USER=v1rus3731@gmail.com
   SMTP_PASS=abcdefghijklmnop   # the app password, without spaces
   ```

4. Restart the server. Send yourself a test message from the page.

`SMTP_PASS` is a real password: it stays in `.env`, which is never committed.
Any other mail service works the same way (its SMTP host, port 465 or 587, user, password).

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

| | v1 (2021) | v2 |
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
| `npm run feedback [n]` | show the latest feedback messages |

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
| `PUBLIC_URL` | `http://localhost:3000` | the site's address (needed for social sign-in) |
| `GOOGLE_…`, `X_…`, `TELEGRAM_…` | — | social sign-in keys, see above |
| `FEEDBACK_EMAIL` | — | where feedback messages are e-mailed |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | —, `465` | the mail server that sends them (see "Feedback") |
| `SMTP_FROM` | `Weather Radio <SMTP_USER>` | the sender shown in the e-mail |

## Known limits

- Audio is served as whole files that the browser seeks into. That's fine for friends and a portfolio.
  A big public station would stream through Icecast or HLS instead.
- State (station queues, who is online) lives in one server process. Running several copies would need
  the Socket.IO Redis adapter and a shared scheduler.

Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0).
