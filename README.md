# Bismuth Mail

Desktop email campaign app. Configure delivery (SMTP or Resend), manage lists, compose in the document editor, and send from this computer — data stays in IndexedDB.

**Version:** 0.11.0 · [All releases](https://github.com/gbordiga/bismuth-mail/releases)

![Electron](https://img.shields.io/badge/Electron-45-47848f?logo=electron)
![React](https://img.shields.io/badge/React-19-61dafb?logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6?logo=typescript)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06b6d4?logo=tailwindcss)
![License](https://img.shields.io/badge/License-MIT-green)

## Download

Installers for [0.11.0](https://github.com/gbordiga/bismuth-mail/releases/tag/v0.11.0). The [latest release](https://github.com/gbordiga/bismuth-mail/releases/latest) is the one the app updates from.

| Platform | Install |
| --- | --- |
| Windows | [Setup (x64)](https://github.com/gbordiga/bismuth-mail/releases/download/v0.11.0/Bismuth-Mail-Setup-0.11.0.exe) · [portable exe](https://github.com/gbordiga/bismuth-mail/releases/download/v0.11.0/Bismuth-Mail-0.11.0.exe) |
| macOS Apple silicon | [dmg](https://github.com/gbordiga/bismuth-mail/releases/download/v0.11.0/Bismuth-Mail-0.11.0-arm64.dmg) · [zip](https://github.com/gbordiga/bismuth-mail/releases/download/v0.11.0/Bismuth-Mail-0.11.0-arm64-mac.zip) |
| macOS Intel | [dmg](https://github.com/gbordiga/bismuth-mail/releases/download/v0.11.0/Bismuth-Mail-0.11.0.dmg) · [zip](https://github.com/gbordiga/bismuth-mail/releases/download/v0.11.0/Bismuth-Mail-0.11.0-mac.zip) |
| Linux | [AppImage](https://github.com/gbordiga/bismuth-mail/releases/download/v0.11.0/Bismuth-Mail-0.11.0.AppImage) · [deb (amd64)](https://github.com/gbordiga/bismuth-mail/releases/download/v0.11.0/bismuth-mail_0.11.0_amd64.deb) |

## Features

- **Delivery connections** — SMTP servers (delay, max connections, connection test, duplicate) and Resend (OAuth or API key; HTTP batch API for sends). Each connection declares its channel, so a campaign is routed by what that channel can actually do
- **Sender profiles** — From name/email, signature, reply-to, unsubscribe address, and postal address under Options
- **Lists & contacts** — Custom fields, CSV import/export (tags + unsubscribe), Mailchimp export import, tags per email, bulk actions, search, and a global suppression list
- **Contact status** — Mailchimp's five states (subscribed, pending, unsubscribed, cleaned, archived) plus a consent record naming where each address came from; only subscribed contacts receive mail, and a hard bounce marks the contact cleaned
- **Segments** — Saved audience filters over status, tags, list, subscribe date, custom fields and whether this campaign already reached someone; a campaign's To field shows the segment and a live recipient count
- **Mail workspace** — Campaign hub at `/campaigns`; compose, send (confirm dialog + live progress), and delivery logs on the same campaign
- **Block editor** — Text (with alignment), image (URL or upload), button, divider, columns, raw HTML; campaign file attachments; merge fields `{{field}}`; optional UTM on links; preheader and postal footer
- **Full HTML templates** — Paste a client or exported document and send it as written, with escaped placeholders for the unsubscribe link, preheader, postal address and campaign name
- **Reports** — Delivery totals, failure rate per recipient domain, audience growth, campaign delivery ranking, addresses that keep failing, and a per-contact delivery timeline. Delivery only: there are no opens or clicks to report
- **Templates** — Save a campaign as a reusable template and start new mail from it
- **Deliverability basics** — `List-Unsubscribe` mailto header, multipart text/plain, sanitized HTML, CID inline images for uploads, and a permanent rejection suppresses the address for good instead of retrying it
- **Send diagnostics** — Per-recipient logs kept per send run, with search/filter/export, provider message ids; failed rows can open, copy, and download the full error payload
- **Send test** — One copy to an address you choose, prefixed `[TEST]`, never recorded as a delivery; attachment size and blocked-type problems are caught before the real send
- **Data** — Everything is saved automatically: `bismuth-mail-latest.json` lands in the app data folder a few seconds after a change and again when the window closes, with the previous snapshot kept beside it. Point it at a Drive, iCloud, or Dropbox folder if you want that client to sync it. Backups carry no credentials, so a restored connection asks for its password once. If the app starts empty, it offers the snapshot back; Settings → Data can also export or import a JSON file
- **Updates** — Installed builds can download updates from GitHub Releases
- **Setup guide & changelog** — First-run checklist (reopen from the sidebar) and in-app version history from `changelog.yaml`

## Tech Stack

| Layer      | Technology |
| ---------- | ---------- |
| App        | [Electron](https://www.electronjs.org/) + [Vite](https://vite.dev/) |
| UI         | [React 19](https://react.dev/), [Radix UI](https://www.radix-ui.com/), [Tailwind CSS 4](https://tailwindcss.com/), [shadcn/ui](https://ui.shadcn.com/) |
| Storage    | [Dexie](https://dexie.org/) (IndexedDB), schema v14 |
| Email      | [Nodemailer](https://nodemailer.com/) (SMTP) · Resend HTTP API (batch, or single when a message carries files) |
| Validation | [Zod](https://zod.dev/) |
| Tests      | [Vitest](https://vitest.dev/) |
| Language   | TypeScript 5.9 |

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) 22+
- [pnpm](https://pnpm.io/) 10+

### Install & run

```bash
git clone https://github.com/gbordiga/bismuth-mail.git
cd bismuth-mail
pnpm install
pnpm dev
```

```bash
pnpm lint && pnpm test && pnpm build
pnpm dist:linux    # or dist:win / dist:mac
```

A `v*` tag builds the installers on GitHub Actions and publishes the release. Resend connects in the system browser via a local callback, or you can paste an API key. No environment variables are required.

## How It Works

1. **Settings → Delivery** — Connect Resend or add an SMTP server
2. **Settings → Senders** — Create a sender linked to that connection
3. **Lists** — Build lists, import contacts (CSV or a Mailchimp export), set statuses, tag people, and save segments
4. **Mail** — Compose a campaign (the document editor, or a full HTML document), pick lists or a segment, review the send checklist, send, then open Delivery logs when you need them
5. **Reports** — Delivery totals, failure rate by domain, audience growth, and a person's own delivery timeline

All contacts, campaigns, and logs live in IndexedDB on this computer. The app keeps a snapshot in its app data folder on its own, so there is nothing to save by hand. Settings → Data shows that folder, lets you choose a different one, and restores the snapshot.

## Project Structure

```
bismuth-mail/
├── electron/main/           # Window, IPC, OAuth loopback, updater
├── electron/preload/        # contextBridge
├── src/                     # React entry and routes
├── components/              # Shell, lists, compose, logs, data, UI
├── lib/mail/                # SMTP and Resend handlers
├── lib/                     # Dexie, send engine, email builder
└── changelog.yaml
```

## Quality and CI

GitHub Actions on `main` (push/PR), Node 22 + pnpm:

`pnpm lint` → `tsc --noEmit` → `pnpm test` → `pnpm build`

Vitest covers SMTP batch contracts, delivery channel routing, bounce classification, email building, merge fields, attachments, backup, CSV, send engine, and operator helpers. Tag `v*` builds installers on GitHub Actions.

## Security Notes

- Delivery credentials stay on this computer and are used by the local Electron process.
- The Resend sign-in session is encrypted with the operating system keychain. If that encryption is unavailable, the session lasts only until the app quits.
- Backup snapshots exclude SMTP passwords and API keys, so a snapshot kept in a synced folder does not leak credentials.
- There is no public send endpoint to abuse.

## Changelog

See [changelog.yaml](changelog.yaml) for version history (also shown in-app).

## Contributing

1. Fork and create a feature branch
2. Keep changes focused; run `pnpm lint`, `pnpm test`, and `pnpm build`
3. Open a pull request

## License

[MIT](LICENSE)
