# Architecture

Bismuth Mail is a Next.js App Router app: the **browser owns the product data**, and the **server only delivers mail** (plus small helpers for changelog and optional OAuth).

## Layers

```
┌─────────────────────────────────────────────────────────┐
│  Browser (React)                                        │
│  IndexedDB via Dexie  ·  SendingProvider  ·  UI          │
└───────────────────────────┬─────────────────────────────┘
                            │ fetch JSON
┌───────────────────────────▼─────────────────────────────┐
│  Next.js API routes                                     │
│  /api/smtp/*  ·  /api/resend/*  ·  /api/google/*        │
│  /api/changelog                                         │
└───────────────────────────┬─────────────────────────────┘
                            │
              SMTP (Nodemailer)  or  Resend HTTP API
```

| Concern | Where |
| ------- | ----- |
| Contacts, lists, campaigns, logs, tags, templates, suppressions | IndexedDB (`lib/db.ts`) |
| SMTP verify / batch send | `app/api/smtp/*` |
| Resend OAuth + batch send | `app/api/resend/*` + `lib/resend-auth.ts` (tokens in `localStorage`) |
| Google Drive OAuth (dev) | `app/api/google/token` + `lib/google-auth.ts` |
| Release notes | `changelog.yaml` → `GET /api/changelog` |

There is **no** server-side database for subscribers or campaign content.

## Navigation

Sidebar (`components/app-shell.tsx`):

| Label | Route | Role |
| ----- | ----- | ---- |
| Mail | `/campaigns` | Campaign hub and workspace |
| Lists | `/lists` | Lists, contacts, tags, suppression |
| Settings | `/smtp` | SMTP / Resend, Senders, Backup (`components/settings-nav.tsx`) |

`/` redirects to `/campaigns`. Legacy `/editor` and `/send` redirect into the campaigns tree.

Campaign routes and send UX: [campaigns.md](./campaigns.md).

## Data model (schema v9)

Database name: `NewsletterApp`. Constant: `DB_SCHEMA_VERSION = 9`.

| Table | Purpose |
| ----- | ------- |
| `smtpConfigs` | Delivery connection (SMTP fields; Resend uses host `smtp.resend.com`) |
| `senders` | From identity + signature + link to a connection |
| `emailLists` | List metadata + custom field definitions |
| `contacts` | People on a list (email, names, customData, unsubscribed) |
| `newsletters` | Campaign: subject, preheader, HTML, sender, listIds, utm, status |
| `sendLogs` | Per-recipient result (`[newsletterId+contactEmail]` unique) |
| `suppressedEmails` | Global do-not-send emails |
| `contactTags` | Tags keyed by email (`[email+tag]` unique) |
| `templates` | Operator-saved compose snapshots |

Campaign status: `draft` → `sending` → `sent` | `sent_with_errors`.

Removed in v9: dynamic **segments** (and `newsletter.segmentId`). Audience targeting is **list IDs only**; tags are for list management, not send filters.

Backup format is versioned JSON (`lib/backup.ts`) including `appVersion` and `dbSchemaVersion`.

## Sending pipeline

1. UI calls `startSend(newsletterId, { retryFailedOnly? })` on `SendingProvider` (`lib/sending-context.tsx`).
2. One global send at a time; `beforeunload` warns while active.
3. Pre-flight: `/api/resend/test` or `/api/smtp/test`.
4. Recipients: active contacts on selected lists, deduped by email, minus suppressions (`lib/repositories/campaign-repository.ts`).
5. Selection: remaining vs failed-only via `lib/send-engine.ts` and existing `sendLogs`.
6. Batches:
   - **Resend** (host `smtp.resend.com`): `/api/resend/send-batch`, up to 100 per request
   - **SMTP**: `/api/smtp/send-batch`, size from `maxConnections` / `delayMs` (capped)
7. Each result upserts a log; campaign status updates when the run finishes or aborts.

Progress lives in the sidebar and deep-links to `/campaigns/:id/compose`. Delivery details live under `/campaigns/:id/logs`.

Payload shapes are validated with Zod (`lib/validations.ts`).

## Email composition

- Block types (`lib/email-builder.ts`): `text`, `image`, `button`, `divider`, `html`, `columns`
- Merge: `{{field}}` from contact + custom fields (`lib/merge-fields.ts`)
- Optional static UTM on `http`/`https` links (`lib/utm.ts`)
- HTML sanitized (DOMPurify); plain-text alternative derived for multipart
- Uploaded images can ship as CID inline parts (`lib/attachments.ts`)

## Storage & backup

- Dexie mutations mark backup state dirty (`lib/backup-state.ts`)
- Manual export/import and sidebar quick export (`components/backup-section.tsx`, `components/sidebar-backup-button.tsx`)
- Google Drive connect / rolling `bismuth-mail-latest.json` / autosave: **only when `NODE_ENV === "development"`** (`isGoogleDriveExperimentalEnabled`)

## PWA

- `app/manifest.ts`, icons under `public/icons/`, `public/sw.js`
- Registration via `components/pwa-register.tsx` (skipped in `next dev`)
- Install prompt: `components/install-prompt.tsx`

## Security model

The server is a **mail proxy**, not a multi-tenant backend. Credentials and contact data leave the browser only for the send/test APIs you invoke. Deploy behind HTTPS and access control if anyone untrusted can reach the host.
