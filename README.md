# MusicPlus

> **Türkçe dokümantasyon:** [README.tr.md](README.tr.md)

**MusicPlus** is an open-source, self-hosted Spotify listening analytics, personalized music discovery, playback control, and playlist manager. It is designed to run cleanly for a single user or multiple users.

**Version:** `v1.0.0` · **License:** `AGPL-3.0-only` · **Repository:** [github.com/BatuhanGns/MusicPlus](https://github.com/BatuhanGns/MusicPlus)

## What Is MusicPlus?

Spotify's API only returns your 50 most recently played tracks. MusicPlus bridges that gap by incrementally syncing your listening history and liked songs (`GET /me/tracks`), storing long-term data in Google Sheets (or purely in your browser via **Local Mode**), caching locally in IndexedDB for fast offline-ready access, generating personalized anti-repetition discovery mixes, and offering full playback control via Spotify Connect and the Web Playback SDK.

## Key Features

- **Spotify OAuth & Single/Multi-User Support**: Works out of the box for a single user (`MAX_USERS=1`) or multiple users (`MAX_USERS=0`).
- **Listening History & Incremental Sync**: Pulls recent plays and liked songs (`GET /me/tracks`), stores detailed current-year records and yearly summaries in Google Sheets (`User{id}_Detailed`, `User{id}_Summary`), and transfers only new rows to IndexedDB.
- **Local-First Mode**: Automatically activates when Google Sheets is not configured, keeping listening records, liked songs, recommendation history, and preferences locally in IndexedDB.
- **Statistics & Insights**: Today, This Week, This Month, This Year, and All Time views with hourly activity, track duration distribution, Last 72 Hours feed, and Top 20 Tracks & Artists.
- **Personalized Discovery Engine**: Generates distinct collections (*Made For You*, *Rediscover*, *New Discoveries*, *Similar to Your Likes*, *From Favorite Artists*, *Long Time No Hear*, *Recently Played*) capped at 100 tracks each, with recommendation history tracking to prevent repetition, and one-click saving to a private Spotify playlist.
- **Persistent Player (Mini + Fullscreen)**: Spotify Connect device switching, Web Playback SDK (requires Spotify Premium), shuffle/repeat, volume/mute, and Media Session support.
- **Synced Lyrics**: Time-synced (`.lrc`) and plain lyrics powered by LRCLIB with an interactive full-screen lyrics view.
- **Playlist Manager**: Browse playlists in a 4×2 paged grid (with horizontal swipe on mobile), sort/shuffle/like/follow in bulk, or generate new playlists from your history.
- **Multi-Language (i18n) & Custom Language Import**: Defaults to English (`en`) with built-in support for `tr`, `de`, `es`, and `fr`. Users can import/export custom `.json` translation files locally on their device.
- **Weekly Leaderboard (Multi-User)**: Compares total weekly listening time and play counts across users without exposing track or artist details.
- **History Import & JSON Backup**: Import Spotify *Extended streaming history* / *Account data* (`.zip` / `.json`) and export/import versioned `musicplus.backup` JSON files.
- **PWA & Web Push Notifications**: Installable Progressive Web App with an optional subscription renewal reminder (disabled by default; sends a notification 1 day before the configured date).

## Screenshots

This repository does not currently include sample screenshots containing personal data. After deploying your own instance, you may capture screenshots with personal details masked.

## Tech Stack

- **Backend**: Node.js (`>=18`), Express, `cookie-session`, `googleapis`, `web-push`, `dotenv`
- **Frontend**: Vanilla HTML/CSS/JavaScript (SPA), IndexedDB, Service Worker (PWA), JSZip (CDN)
- **Database**: Google Sheets API v4 (optional; falls back to IndexedDB Local Mode)
- **External APIs**: Spotify Web API & Web Playback SDK, LRCLIB

## Requirements

- **Node.js** `18` or higher
- A **Spotify Developer** application (`Client ID` and `Client Secret`)
- *(Optional — for Full Mode)* A Google Cloud project with Google Sheets API enabled, a Service Account JSON key, and a blank Google Spreadsheet (`SHEET_ID`). If omitted, MusicPlus runs in **Local Mode**.
- **Spotify Premium** (optional; required only for Web Playback SDK and remote playback control).

## Installation & Setup

```bash
git clone https://github.com/BatuhanGns/MusicPlus.git
cd musicplus
npm install
cp .env.example .env
```

Fill in `.env` with your credentials, uncomment `Mode=Development` for local development, and run:

```bash
npm start
```

Open `http://localhost:3000` in your browser.

### Spotify Developer Setup

1. Create an app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard).
2. Under **Redirect URIs**, add:
   - Local: `http://localhost:3000/callback`
   - Production / Render / Self-hosted: `https://your-domain.com/callback`
3. Under **APIs used**, check **Web API** and **Web Playback SDK**.
4. Copy the **Client ID** and **Client Secret** into `.env`.

> **Note**: While your Spotify app is in *Development Mode*, add each user's Spotify email under Dashboard → *User Management*.

### Google Sheets Setup (Optional)

1. Create or select a project in [Google Cloud Console](https://console.cloud.google.com/) and enable the **Google Sheets API**.
2. Create a Service Account (**IAM & Admin → Service Accounts**) and generate a JSON key (**Keys → Add Key → Create new key**).
3. Create a blank Google Spreadsheet and share it as **Editor** with the Service Account `client_email`.
4. Copy the spreadsheet ID from the URL (`https://docs.google.com/spreadsheets/d/<SHEET_ID>/edit`) into `SHEET_ID`.
5. Required tabs (`Secrets`, `NewListening`, `Playlists`, `Settings`, `PushSubs`, `NotifLog`, `Config`, and per-user `User{id}_Detailed` / `User{id}_Summary`) are created automatically on startup.

## Environment Variables

See `.env.example` for the full template. Never commit `.env` to version control.

| Variable | Required | Description |
| --- | --- | --- |
| `SESSION_SECRET` | Yes (Prod) | Long random secret for signing session cookies. |
| `SPOTIFY_CLIENT_ID` | Yes | Spotify Developer app Client ID. |
| `SPOTIFY_CLIENT_SECRET` | Yes | Spotify Developer app Client Secret. |
| `GOOGLE_CLIENT_EMAIL` | Optional (Full Mode) | Google Service Account email. |
| `GOOGLE_PRIVATE_KEY` | Optional (Full Mode) | Service Account `private_key` (with `\n` escapes). |
| `SHEET_ID` | Optional (Full Mode) | Target Google Spreadsheet ID. |
| `TZ` | No | Timezone (default: `Europe/Istanbul`). |
| `Mode` | No | Set to `Development` for local development only. |
| `DEV_BASE_URL` | No | Local base URL (default: `http://localhost:3000`). |
| `BASE_URL` | No | Public URL when running behind a reverse proxy. |
| `PORT` | No | HTTP port (default: `3000`). |
| `MAX_USERS` | No | Max users (`0` = unlimited; `1` for single-user). |
| `SUMMARY_YEARS` | No | Years of summary history to retain (default: `3`). |
| `CRON_KEY` | Recommended | Secret key for `GET /api/cron?key=...`. |
| `KEEP_ALIVE` | No | Set to `off` to disable 10-minute `/api/health` self-ping. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | No | Web Push VAPID keys (auto-generated in `Config` if omitted). |
| `VAPID_SUBJECT` | No | VAPID contact (`mailto:...` or `https://...`). |

## Local Mode

If `GOOGLE_CLIENT_EMAIL`, `GOOGLE_PRIVATE_KEY`, or `SHEET_ID` are not set (or if Google Sheets is temporarily unreachable), MusicPlus automatically runs in **Local Mode**:
- Listening history, liked songs, recommendation history, and preferences are stored locally in the browser's IndexedDB.
- Spotify OAuth, playback, stats, and discovery collections continue working seamlessly.
- When Google Sheets is reconnected later, pending local rows can be synced automatically.

## Render Deployment

1. Create a new **Web Service** on Render connected to your repository.
2. **Build Command**: `npm install`
3. **Start Command**: `npm start`
4. Add environment variables from `.env.example` (omit `Mode` and `DEV_BASE_URL`; Render provides `RENDER_EXTERNAL_URL`).
5. On free-tier plans that sleep, configure an external cron job (e.g., cron-job.org):
   - Every 10 minutes: `GET https://<your-app>/api/health`
   - Every 30 minutes: `GET https://<your-app>/api/cron?key=<CRON_KEY>`

## PWA Installation

MusicPlus includes a Web App Manifest (`/manifest.json`) and Service Worker (`/sw.js`). On supported browsers, you can install it directly from **Settings → App** or your browser's install prompt.

## Multi-Language Support (i18n) & Custom Language Files

- **Default Language**: English (`en`).
- **Built-in Languages**: English (`en`), Turkish (`tr`), German (`de`), Spanish (`es`), French (`fr`).
- **Dynamic Discovery**: Built-in locale files live in `locales/<code>.json`. Any valid locale file added to `locales/` is automatically discovered by `GET /api/locales` without modifying application code.
- **Custom User Language Files**: In **Settings → Language**, users can click **Import Language File** to load a custom `.json` file into IndexedDB on that device only (never sent to Google Sheets or other users), **Export JSON** to share translations, or **Remove** imported languages.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for bug reports, Pull Request guidelines, and the **Language Contribution Guide** (including `locales/schema.json` validation).

## License & Version

Licensed under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)**. See [LICENSE](LICENSE) for details.

The application version (`v1.0.0`) is managed centrally in `package.json` (`version` field) and exposed to the UI via `/api/me` and `/api/health`.
