# Bismuth Mail

Self-hosted email campaign tool. Configure delivery (SMTP or Resend), manage lists, compose with a block editor, and send from one browser — data stays in IndexedDB, no server database.

**Live:** [bismuth-mail.vercel.app](https://bismuth-mail.vercel.app) · **Version:** 0.7.1

![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![React](https://img.shields.io/badge/React-19-61dafb?logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6?logo=typescript)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06b6d4?logo=tailwindcss)
![License](https://img.shields.io/badge/License-MIT-green)

## Features

- **Delivery connections** — SMTP servers (delay, max connections, connection test, duplicate) and Resend (OAuth or API key; HTTP batch API for sends)
- **Sender profiles** — From name/email, signature, reply-to, unsubscribe address, and postal address under Options
- **Lists & contacts** — Custom fields, CSV import/export (tags + unsubscribe), tags per email, bulk actions, search, and a global suppression list
- **Mail workspace** — Campaign hub at `/campaigns`; compose, send (confirm dialog + live progress), and delivery logs on the same campaign
- **Block editor** — Text (with alignment), image (URL or upload), button, divider, columns, raw HTML; campaign file attachments; merge fields `{{field}}`; optional UTM on links; preheader and postal footer
- **Templates** — Save a campaign as a reusable template and start new mail from it
- **Deliverability basics** — `List-Unsubscribe` mailto header, multipart text/plain, sanitized HTML, CID inline images for uploads
- **Send diagnostics** — Per-recipient logs with search/filter/export; failed rows can open, copy, and download the full error payload
- **Backup** — JSON export/import with prepared restore counts and snapshot rollback; quick save from the sidebar; Google Drive sync is **dev-only experimental**
- **PWA** — Installable app shell with service worker (production)
- **Setup guide & changelog** — First-run checklist (reopen from sidebar) and in-app version history from `changelog.yaml`
- **Dark mode** — System-aware theme toggle

## Tech Stack

| Layer      | Technology |
| ---------- | ---------- |
| Framework  | [Next.js 16](https://nextjs.org/) (App Router) |
| UI         | [React 19](https://react.dev/), [Radix UI](https://www.radix-ui.com/), [Tailwind CSS 4](https://tailwindcss.com/), [shadcn/ui](https://ui.shadcn.com/) |
| Storage    | [Dexie](https://dexie.org/) (IndexedDB), schema v9 |
| Email      | [Nodemailer](https://nodemailer.com/) (SMTP) · Resend HTTP batch API |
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

Open [http://localhost:3000](http://localhost:3000).

```bash
pnpm build && pnpm start   # production
pnpm lint && pnpm test     # checks
```

### Environment (optional)

Copy `.env.example` to `.env.local` only if you need **Google Drive backup in development**:

```bash
NEXT_PUBLIC_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-client-secret
```

- Redirect URI: `{origin}/google/callback` (e.g. `http://localhost:3000/google/callback`)
- Scope: `drive.file`
- Google Drive UI and autosave are gated with `NODE_ENV === "development"` — they do not appear in production builds

**Resend** needs no env vars: connect via OAuth (dynamic client registration + PKCE) or paste an API key on the Resend connection in Settings → SMTP.

## How It Works

1. **Settings → SMTP** — Add an SMTP server or connect Resend
2. **Settings → Senders** — Create a sender linked to that connection
3. **Lists** — Build lists and import contacts (CSV supported)
4. **Mail** — Compose a campaign, review the send checklist, send, then open Delivery logs when you need them

All contacts, campaigns, and logs live in the browser. Use Backup (or the sidebar save) to export JSON.

## Project Structure

```
bismuth-mail/
├── app/
│   ├── api/
│   │   ├── changelog/       # Parses changelog.yaml
│   │   ├── google/          # OAuth token exchange (Drive, optional)
│   │   ├── resend/          # Register, token, test, send-batch
│   │   └── smtp/            # test, send, send-batch (Nodemailer)
│   ├── (dashboard)/         # Mail, Lists, Settings pages
│   │   ├── campaigns/       # Hub, /new, /:id/compose|logs (/send → compose)
│   │   ├── lists|smtp|senders|backup/
│   │   └── editor|send/     # Compatibility redirects → /campaigns
│   ├── google|resend/callback/
│   └── page.tsx             # → /campaigns
├── components/              # Shell, lists, compose, logs, backup, UI
├── hooks/                   # Dexie tables, changelog
├── lib/
│   ├── db.ts                # Dexie schema v9 + types
│   ├── sending-context.tsx  # Global send orchestration
│   ├── send-engine.ts       # Recipient selection / resume / retry
│   ├── email-builder.ts     # Block → HTML
│   ├── repositories/        # Campaign, logs, suppression, tags
│   └── __tests__/           # Vitest
├── docs/                    # Architecture & campaign docs
└── changelog.yaml           # In-app release notes
```

More detail: [docs/architecture.md](docs/architecture.md) · [docs/campaigns.md](docs/campaigns.md)

## Quality and CI

GitHub Actions on `main` (push/PR), Node 22 + pnpm:

`pnpm lint` → `tsc --noEmit` → `pnpm test` → `pnpm build`

Vitest covers SMTP/Resend batch contracts, email building, merge fields, attachments, backup, CSV, send engine, and operator helpers. No CD workflow is defined in this repo.

## Security Notes

- Delivery credentials are entered in the UI and posted to `/api/smtp/*` or `/api/resend/*` to test and send.
- Treat the app as an **internal / self-hosted** tool unless you add authentication and hardening.
- Baseline: HTTPS only, restrict who can reach the deploy, do not expose it publicly without auth, rate limits, and monitoring.

## Changelog

See [changelog.yaml](changelog.yaml) for version history (also shown in-app).

## Contributing

1. Fork and create a feature branch
2. Keep changes focused; run `pnpm lint`, `pnpm test`, and `pnpm build`
3. Open a pull request

## License

[MIT](LICENSE)
