# BalanceLeft

Offline-first personal budget calendar. No backend and no accounts. Everything stays in the browser (`localStorage`). The name, short name and tagline live in `config.js` (`APP`). Change them there; the page title, header, export filenames and service-worker cache name all read that constant. `manifest.webmanifest` is the first-visit copy of `appManifest()` (the service worker also builds the manifest from `APP`).

The visible name is **BalanceLeft**. Saved data still uses the existing `budgetpulse.*` storage keys, so a rename does not wipe a phone that already has data.

## Features

- Colour-coded calendar of the projected balance, plus a smaller free-to-spend figure on each day
- Cleared balance today, next to free to spend (balance after upcoming bills and remittances until the next payday)
- Repeating bills and paydays
- Family remittance log and borrow/lend tracker
- What-if sandbox (not saved, does not change real entries)
- Payday split across bills, remittance, savings goals and crypto DCA
- Repeating edits: this one only, this and future, or all future from a date — past days stay as they were
- Bank CSV import with column mapping, common dates, and duplicate flags
- Backup and restore (merge or replace), with a reminder if there has been no backup for 30 days
- Multi-currency (USD, SGD, MYR, AED, MMK, and any extra code you add) with live rates from a no-key feed, cached offline, and a manual override that a refresh will not replace
- Payday pace alert on Home when projected spending, plus what is already scheduled, falls below your limit
- Local snapshots of the last three saves, and an optional Supabase sync that stays off until `config.js` has a URL and anon key (`docs/SYNC.md`)
- Goals, crypto portfolio and DCA, rule-based coach, optional AI chat
- Works offline after the first online load, including when the site is hosted in a sub-path such as `/budgetpulse/`

## Run locally

```bash
python3 -m http.server 8765
```

Open http://localhost:8765 . For a sub-path, serve the parent folder and open `/budgetpulse/` (or whatever the directory is named). All asset URLs, the manifest `start_url` / `scope`, and the service worker registration are relative. A new version is picked up the next time the app is opened online; offline, the last cached copy is used.

```bash
node tests/logic.test.js
```

The same command runs in GitHub Actions on every push and pull request.

## AI coach

Settings → AI coach. Default: xAI `https://api.x.ai/v1/chat/completions`, model `grok-4.7`, or any OpenAI-compatible base URL and model. The key lives only in `localStorage` (`budgetpulse.ai`) and is never exported.

Not financial advice.
