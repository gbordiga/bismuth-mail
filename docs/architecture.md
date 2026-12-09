# Architecture

Bismuth Mail is a desktop app. The window owns the product data in IndexedDB, and the Electron main process delivers mail and writes folder backups.

## Layers

```
┌─────────────────────────────────────────────────────────┐
│  Renderer (React + IndexedDB)                           │
└───────────────────────────┬─────────────────────────────┘
                            │ IPC
┌───────────────────────────▼─────────────────────────────┐
│  Electron main                                          │
│  Nodemailer · Resend HTTP · folder backup · updater     │
└─────────────────────────────────────────────────────────┘
```

| Concern | Where |
| ------- | ----- |
| Contacts, lists, campaigns, logs, tags, segments, templates, suppressions | IndexedDB (`lib/db.ts`) |
| SMTP verify / batch send | Electron IPC → `lib/mail/smtp-*` (Nodemailer) |
| Resend OAuth + batch and single send | Loopback OAuth in the main process + `lib/mail/resend-*` |
| Folder backup | Main-process `fs` into the app data folder, or one the operator picks |
| Release notes | `changelog.yaml` bundled beside the app |

There is **no** server-side database for subscribers or campaign content.

## Navigation

Sidebar (`components/app-shell.tsx`):

| Label | Route | Role |
| ----- | ----- | ---- |
| Mail | `/campaigns` | Campaign hub and workspace |
| Lists | `/lists` | Lists, contacts, statuses, tags, segments, suppression |
| Reports | `/reports` | Local delivery reports |
| Settings | `/smtp` | SMTP / Resend, Senders, Data (`components/settings-nav.tsx`) |

`/` redirects to `/campaigns`. Legacy `/editor` and `/send` redirect into the campaigns tree.

Campaign routes and send UX: [campaigns.md](./campaigns.md).

## Data model (schema v14)

Database name: `NewsletterApp`. Constant: `DB_SCHEMA_VERSION = 14`.

| Table | Purpose |
| ----- | ------- |
| `smtpConfigs` | Delivery connection. `kind` is `"smtp"` or `"resend"`; the SMTP fields only apply to the former |
| `senders` | From identity + signature + link to a connection |
| `emailLists` | List metadata + custom field definitions |
| `contacts` | People on a list (email, names, customData, `status`, `consent`, `unsubscribed`) |
| `newsletters` | Campaign: subject, preheader, `contentJson` (the document), `htmlContent` (full HTML mode only), sender, listIds, `segmentId`, `templateMode` (`document` or `html`), utm, status, `run` |
| `sendLogs` | Per-recipient result (`[newsletterId+run+contactEmail]` unique) plus `providerMessageId` |
| `suppressedEmails` | Global do-not-send addresses, with a reason: `unsubscribed` > `manual` > `bounced` |
| `contactTags` | Tags keyed by email (`[email+tag]` unique) |
| `segments` | Saved audience filters: a name plus a serialized predicate definition |
| `templates` | Operator-saved compose snapshots. `contentJson` is the document; attachments are emptied on save |

Campaign status: `draft` → `sending` → `sent` | `sent_with_errors`.

Removed in v9: the original bespoke **segment filter table** (and `newsletter.segmentId`). v12 brings segments back as a small serializable predicate DSL rather than a per-column filter table; see [Segments](#segments).

Added in v10: `smtpConfigs.kind`. Before it, the channel was inferred by comparing `host` to the string `"smtp.resend.com"`, which meant the Resend path depended on a magic value. `lib/delivery-channel.ts` now owns that decision through `inferDeliveryKind` (used only to read legacy rows) and `capabilitiesFor`.

Added in v11: `newsletters.run` and `sendLogs.run`. Reopening a sent campaign used to delete its delivery log. It now increments `run`, so the previous history survives and the Delivery screen can switch between sends. Resume, retry-failed and the recipient selection all read only the current run — otherwise a contact delivered in run 0 would look already delivered in run 1.

Added in v12: contact status and consent, campaign `segmentId` and `templateMode`, and the `segments` table. `Contact.unsubscribed` stays on disk and is kept in step with `status`, so every pre-v12 call site keeps reading the same answer; the migration derives `status` once from the boolean (no existing address changes audience) and leaves `consent` undefined, because an address imported earlier has no recorded source and inventing one would be a lie.

Added in v13: the suppression reason `invalid` is rewritten to `bounced`. The old word described a hard bounce, but it reads as "malformed address" — something `isValidEmail` rejects at import, before a send could ever learn it. Nothing else in the row changes: same email, same `createdAt`, same place in the do-not-send list.

Added in v14: `newsletters.contentJson` and `templates.contentJson` hold the document envelope. The upgrade only renames `templateMode` from `blocks` to `document`. Rows written as a block array are not converted; without `contentJson` they are unreadable, and the send path refuses them.

## Delivery channels

`lib/delivery-channel.ts` is the single place that describes what a channel can do:

| Capability | SMTP | Resend |
| ---------- | ---- | ------ |
| `batch` | yes | yes (100 per request) |
| `batchAttachments` | yes | **no** |
| `attachments` | yes | yes (single sends only) |
| `tunableRate` | yes | no |
| `mailboxVerdict` | yes | **no** |

`mailboxVerdict` is what makes a failed delivery meaningful. SMTP receives the receiving server's reply per recipient, so a 5xx rejection is a fact about an address and `deliveryFollowUp` turns it into `cleaned` + a `bounced` suppression. Resend answers an HTTP request; a rejection there is a request verdict whose delivery outcome is unknown, so `deliveryFollowUp` ignores `permanent` for that channel — it would otherwise clean and suppress an address on the strength of something nobody observed.

`planBatchRoute(kind, attachmentCount)` returns `"single"` when a channel cannot batch a message that carries files. Resend rejects every email in a batch that has an attachment, and inline CID images count as attachments, so those campaigns post one contact at a time (`/api/resend/send`) with bounded concurrency instead of failing the whole batch. This is a rule enforced by the module rather than by a call-site check, so a new channel cannot silently inherit the wrong behaviour.

## Sending pipeline

1. UI calls `startSend(newsletterId, { retryFailedOnly? })` on `SendingProvider` (`lib/sending-context.tsx`).
2. One global send at a time; the close guard blocks quitting while a send is live.
3. Pre-flight: `/api/resend/test` or `/api/smtp/test`.
4. Recipients: the sendable contacts on the selected lists (status `subscribed`), optionally narrowed by the campaign's `segmentId`, deduped by email, minus suppressions (`lib/repositories/campaign-repository.ts`).
5. Selection: remaining vs failed-only via `lib/send-engine.ts` and existing `sendLogs`.
6. Route: `planBatchRoute(kind, attachmentCount)`. Then
   - **Resend batch** (`/api/resend/send-batch`, up to 100) or **Resend single** (`/api/resend/send`)
   - **SMTP** (`/api/smtp/send-batch`), size from `maxConnections` / `delayMs` (capped)
7. Each result upserts a log, including the provider message id when the channel returns one.
8. A **permanent** failure does two things, decided once in `deliveryFollowUp` (`lib/delivery-outcome.ts`) and written by `applyDeliveryOutcome` (`lib/delivery-log.ts`): the address joins the suppression list as `bounced`, and the contact rows move to `cleaned`. Transient and unknown failures change nothing, so the next run can try again.

### What a failure means depends on the channel

Only the SMTP path reports a mailbox verdict. `classifyDeliveryFailure` (`lib/api/smtp-response.ts`) reads the reply code, and a 5xx rejection is a statement about the address, so it is the only thing that ever sets `permanent` and reaches step 8.

**Resend cannot do that**, and no Resend route sets `permanent` (`grep -rn permanent lib/mail/resend*.ts` finds nothing). An HTTP send reports whether Resend *accepted the request*; the mailbox verdict arrives later, by webhook, and this app records no webhook. A Resend failure is therefore a **request verdict with an unknown delivery outcome**: the Delivery screen labels such rows "Outcome unknown" rather than "Failed", adds no suppression, and leaves the contact status alone. The same rule is why a Resend campaign never cleans an address — there is nothing to learn from an API call that the app has not already learned.

Progress lives in the sidebar and deep-links to `/campaigns/:id/compose`. Delivery details live under `/campaigns/:id/logs`, which lists one tab per run.

Payload shapes are validated with Zod (`lib/validations.ts`).

## Attachment limits

Providers reject oversized or unsupported files, and they do it per recipient, so a campaign can be half delivered before anyone notices. `lib/attachments.ts` measures a message before it leaves:

| Limit | Value | Where enforced |
| ----- | ----- | -------------- |
| One file | 5 MB | adding an attachment |
| Inline image | 2 MB | adding an image |
| Files per message | 20 | adding an attachment |
| File content in base64 | 25 MB (Resend) | adding an attachment, and before send |
| Encoded message | 40 MB (Resend) | before send |
| Blocked types | executables and scripts | adding an attachment, and before send |

`measureAttachmentBudget(content, html)` walks the document (including inline image filenames) and the stored files, and `attachmentProblems(budget)` returns every problem at once, so the compose screen can name all of them instead of one at a time.

## Test send

`lib/test-send.ts` sends one copy to an address the operator types, with the subject prefixed `[TEST]`. It routes by channel like a real send (Resend single or SMTP single) and applies the same attachment checks first. It deliberately returns only `{ ok, message }` and writes no `sendLogs` row: a test is not a delivery to the audience, and recording it would mark the real contact as already sent.

## Email composition

- Two composers, chosen per campaign by `newsletter.templateMode`:
  - **Document** (`document`): `contentJson` is the canonical document (`lib/email-document.ts`). `serializeEmailDocument` turns it into the body and `buildEmailShell` wraps that in the 600px document with the sender signature and the mailing footer. Merge fields are applied after that assembly, per recipient. Old block arrays are not converted.
  - **Full HTML** (`html`): the campaign's `htmlContent` is a complete document supplied by the operator. `buildTemplateHtml` (`lib/html-template.ts`) substitutes `{{unsubscribe_url}}`, `{{preheader}}`, `{{postal_address}}` and `{{campaign_name}}`, then sanitizes with a permissive but script-free DOMPurify profile. Nothing is wrapped and no footer is appended; the compose screen warns when `{{unsubscribe_url}}` is missing and refuses the send.
- Placeholders are replaced before sanitizing and always with an escaped value, so a campaign name cannot break out of an attribute. `{{field}}` merge fields resolve afterwards per recipient.
- Merge: `{{field}}` from contact + custom fields (`lib/merge-fields.ts`)
- Optional static UTM on `http`/`https` links (`lib/utm.ts`)
- HTML sanitized (DOMPurify); plain-text alternative derived for multipart
- Uploaded images can ship as CID inline parts (`lib/attachments.ts`)

## Contact status

`Contact.status` is one of Mailchimp's five states, and only `subscribed` is sendable:

| Status | Meaning | In the audience |
| ------ | ------- | --------------- |
| `subscribed` | Opted in and confirmed | yes |
| `pending` | Double opt-in waiting for confirmation — **import-only, not locally resolvable** | no |
| `unsubscribed` | Asked to stop | no |
| `cleaned` | Hard bounce (5xx, SMTP only) | no |
| `archived` | Shelved by the operator (Mailchimp `transactional` imports land here) | no |

`pending` is deliberate and stays. There is no relay and no confirmation URL in a local-first app, so this app can never move an address *out* of `pending` on its own: it arrives from a Mailchimp export that still has an unconfirmed double opt-in, and it leaves only when an operator sets another status by hand. Silently reclassifying it at import would change the audience behind the operator's back, so it is kept and labelled as what it is — the Lists status menu explains this on the item itself.

`Contact.unsubscribed` stays on disk and is written alongside `status` by `setEmailSubscription` and `setContactStatusByIds` (`lib/repositories/contact-repository.ts`), so every pre-v12 call site keeps reading the same answer. `effectiveContactStatus` (`lib/contact-status.ts`) reads a row that predates the field. `Contact.consent` is `{ source, at, note? }` and exists for GDPR defensibility, not for filtering.

## Suppression

`suppressedEmails` is the global do-not-send list, and it outranks any contact status at audience resolution: an address on it is skipped on every list.

A suppression is a **fact about the address**, which is why it is separate from `Contact.status`. Blocking someone by hand in the Suppression tab writes the suppression and nothing else — it does not claim the person unsubscribed, so removing the block restores whatever the contact row says instead of granting `subscribed`.

The reason is a precedence ladder, decided in one function (`preferredSuppressionReason` in `lib/suppression.ts`):

```
unsubscribed  >  manual  >  bounced
```

`suppressEmail` is not first-write-wins. A stronger existing reason is never downgraded, and a stronger incoming reason replaces a weaker one, so the answer does not depend on whether the import ran before the send or the bounce landed after the unsubscribe. Backups carry the same rule through `prepareRestorePayload`.

An unsubscribe or a bounce discovered at import goes to **both** places, from one helper (`buildImportOutcome` in `lib/import-contacts.ts`): the contact row gets its status, and the address joins the global list. Writing only the row would leave the person reachable through every other list they are on.

## Segments

A segment is a saved predicate over the audience (`lib/segments.ts`):

```ts
{ match: "all" | "any", conditions: Array<{ field, op, value }> }
```

- `field`: `status | tag | listId | subscribedAt | custom.<Name> | campaignSent | campaignNotSent`
- `op`: `is | isNot | contains | before | after | in`

`evaluateSegment(def, subject, ctx)` is pure; `ctx` carries tags by email and the emails the campaign already reached in this run. A campaign targets `{ listIds, segmentId? }` and the segment intersects the lists. An empty segment means everyone, and an empty `any` means nobody — never silently the full list. Segments live in the `segments` table as `name` + a JSON `definition`.

**An incomplete condition never widens the audience.** Every field except `campaignSent` / `campaignNotSent` (whose value is ignored) needs a value, enforced at both layers:

- the composer blocks the save and the send (`segmentDefinitionProblem`), marking the offending row;
- the evaluator fails closed (`evaluateCondition`), so a condition that arrives half built from a restored backup or a hand-edited row matches **nobody**, not everybody.

That matters because `status is not` with no value used to be true for every contact: an operator who added the condition and had not picked a value yet would have mailed the whole list. `isNot` against an unknown status, and `isNot` against an unparseable list id, likewise no longer match.

## Reports

`/reports` (`components/reports-section.tsx`) reads only local data, computed by `lib/reports.ts`:

| Panel | Function |
| ----- | -------- |
| Delivery totals | `deliveryTotals` |
| Failure rate per recipient domain | `failureRateByDomain` — the signal that Gmail or Outlook is throttling |
| Audience growth | `audienceGrowth` — running total, daily for a short history and monthly otherwise |
| Campaign ranking | `summarizeCampaigns` — every run counts |
| Addresses that keep failing | `repeatFailures` |

All of it is **delivery**, never engagement: the app records no opens or clicks.

A contact's own history is a drawer on a Lists row (`components/contact-timeline.tsx`), querying `sendLogs` by `contactEmail` and joining campaign names (`lib/repositories/timeline-repository.ts`).

## Contact import

`lib/import-contacts.ts` holds the shared planner (`planContactImport`): invalid addresses, duplicates in the file, addresses already on the list and suppressed addresses are all counted, and tags are attached to the email even for rows that are not imported.

`lib/import-mailchimp.ts` recognises a Mailchimp audience export by its header row (`Email Address`, `First Name`, `Last Name`, `Member Rating`, `Tags`, `Status`, `Timestamp of Opt-in`, `Notes`) and reuses that planner rather than duplicating the dedupe rules:

| Mailchimp column | Lands as |
| ---------------- | -------- |
| `Status` | `Contact.status` (`subscribed`, `unsubscribed`, `pending`, `cleaned`); unsubscribed and cleaned rows also join the global suppression list |
| `Tags` | `contactTags`, comma or semicolon separated |
| `Timestamp of Opt-in` | `Contact.consent.at` with source `mailchimp-import`, and `subscribedAt` |
| `Member Rating`, `Notes` | custom data fields |

A generic CSV keeps the existing manual column mapping and records `consent.source = "csv-import"`; a contact added by hand records `manual`. Both paths build their rows through `buildImportOutcome`, so an unsubscribed row from *either* file writes the contact status **and** the global suppression. A generic CSV "Unsubscribed = yes" used to flip only the imported row, which left the person reachable through every other list they were on.

## Storage & backup

- Dexie mutations mark data changed (`lib/backup-state.ts`) and schedule a snapshot
- A snapshot is written ~4s after a change and again when the window closes: `lib/backup-export.ts` collects every table, the main process writes it (`electron/main/ipc/backup.ts`)
- The folder is `app.getPath("userData")/backups` unless the operator picks another one (`lib/folder-backup.ts`), so a normal install needs no setup
- Each write rotates the previous snapshot to `bismuth-mail-previous.json`, and an empty database never overwrites a snapshot that holds records
- **Backups never contain credentials**: `collectBackup` strips `password` from every connection (`redactConfigSecrets` in `lib/backup.ts`). The folder is often a synced one, so a snapshot has to be shareable. After a restore, connections show "Needs password" until the operator enters credentials again; Resend's token lives in the OS keychain and is never exported
- A snapshot covers every table, including `segments`, and `prepareRestorePayload` adds the defaults a new field needs: a contact restored without a status gets one derived from `unsubscribed`, and a global suppression outranks a sendable status so a restored address on the do-not-send list stays out of the audience
- When the database is empty, `components/backup-restore-prompt.tsx` offers the snapshot back; Settings → Data can also export or import a JSON file

## Desktop lifecycle

| Concern | Where |
| ------- | ----- |
| Window geometry | `electron/main/window-state.ts` + `lib/window-state.ts`, saved to `userData/window-state.json` |
| Close guard | `lib/close-guard.ts` + `components/close-guard-bridge.tsx` |
| Sleep blocker during a send | `powerSaveBlocker` in `electron/main/index.ts` |
| Menu | `installApplicationMenu`: standard roles on macOS, no menu elsewhere |
| Renderer crash | One automatic reload, then an error box |

Closing runs `app:close-request` → `app:close-reason` so the renderer can finish last-chance
work (saving a draft) and report a reason to confirm (an in-flight send). The window is then
destroyed rather than closed, because `beforeunload` cannot answer once the session is being
torn down. A restored window is clamped to the saved display and recentered if that monitor
is gone, and a corrupt state file falls back to the centered default.

## Updates

Installed builds check GitHub Releases through `electron-updater`. `pnpm dev` does not.

## Security model

Mail leaves the machine only when the operator sends. There is no public send API. SMTP passwords and Resend tokens stay in local storage on this computer.
