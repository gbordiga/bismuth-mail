# Campaigns (Mail)

How mail campaigns work in Bismuth Mail **today** (v0.10). Compose and send share one surface; delivery history is a sibling route.

## Information architecture

```
Sidebar                         Campaign
─────────                       ──────────────────────────
Mail  ────────────────────────► /campaigns          hub
                                 /campaigns/new     new compose
                                 /campaigns/:id     → compose
                                 /campaigns/:id/compose
                                 /campaigns/:id/logs   Delivery
                                 /campaigns/:id/send   → compose (compat)
```

Lists and Settings stay outside the campaign object — they are shared resources.

## Routes

| Route | Role |
| ----- | ---- |
| `/campaigns` | Hub: search, create, open, duplicate, delete |
| `/campaigns/new` | Compose before first persist |
| `/campaigns/:id` | Redirects to `/campaigns/:id/compose` |
| `/campaigns/:id/compose` | Write, checklist, send / resume / retry, “Edit again” |
| `/campaigns/:id/logs` | Delivery summary + log table (search, filter, export) |
| `/campaigns/:id/send` | Compatibility redirect → compose |
| `/editor`, `/send` | Compatibility redirects into `/campaigns` |

Default phase helper (`campaignDefaultPhase` in `lib/operator.ts`) always returns `compose` for every status. Opening a campaign from the hub lands on compose; logs are reached from Delivery links and toasts.

## Lifecycle

```
draft ──Send Now──► sending ──► sent
                      │            │
                      │            └── sent_with_errors
                      └── abort with pending → stays sending (resume later)
```

| Status | Compose | Delivery logs |
| ------ | ------- | ------------- |
| `draft` | Editable | Empty until first send |
| `sending` | Progress / abort; locked body while live | Updates with the run |
| `sent` / `sent_with_errors` | Read-only body; resume remaining / retry failed / Edit again | Full history |

**Edit again** (`startNewCampaignRun`) increments `newsletter.run` instead of deleting logs. The previous delivery history stays readable in the Delivery screen; resume and retry-failed read only the current run, so a contact delivered in run 0 still receives run 1.

## Compose surface

Primary UI: `components/newsletter-editor.tsx` inside `components/campaign-workspace.tsx`.

Includes:

- Name, sender, lists, subject, preheader, UTM toggle
- Audience: lists plus an optional segment, with a live recipient count
- Composer switch: block editor, or a full HTML document
- Autosave / dirty leave handling (`campaignLeaveAction`)
- Readiness checklist (`isSendReady`: sender, connection, lists, recipients, subject)
- **Send** → `SendConfirmDialog` → `startSend(newsletterId)`
- Resume, send remaining, retry failed (when status and logs allow)
- Preview with merge fields

Send progress is global (`SendingProvider`). A second campaign cannot start until the active one finishes or aborts. Sidebar progress links to the active campaign’s compose URL.

## Delivery logs

`components/campaign-send-logs.tsx` at `/campaigns/:id/logs`:

- Summary cards (recipients / delivered / failed / remaining)
- Search, status filter, export
- Failed rows: open / copy / download full API or SMTP error payload

Logs never start a send; send actions stay on compose (and confirm dialog).

## Hub actions

| Action | Behavior |
| ------ | -------- |
| Open | `/campaigns/:id` → compose |
| Duplicate | New `draft` campaign |
| Delete | Campaign + its send logs (with confirm) |
| New | `/campaigns/new` |

## Audience

Recipients = **subscribed** contacts on the selected lists (status must be `subscribed`), optionally narrowed by the campaign's `segmentId`, deduped by email, minus `suppressedEmails`.

### Segments

`Newsletter.segmentId` points at a row in `segments` and intersects with `listIds`. The To field shows the segment as a dashed chip next to the list chips, with a live recipient count computed by the same resolver the send uses, so the number cannot disagree with what actually leaves. A campaign with `segmentId: null` sends to the lists unfiltered.

A segment is `{ match: "all" | "any", conditions: [...] }` over `status`, `tag`, `listId`, `subscribedAt`, `custom.<Name>`, `campaignSent` and `campaignNotSent`. It is created and edited from the To popover; the editor shows how many people the segment currently matches before you attach it.

An empty `all` segment matches everyone; an empty `any` matches nobody. A deleted segment is cleared from every campaign referencing it rather than silently widening the send.

A condition that needs a value and does not have one **blocks the send**: the editor refuses to save it, the composer says which condition is unfinished, and the evaluator fails closed so a half-built condition from an old backup matches nobody instead of everyone. `campaignSent` / `campaignNotSent` are the only fields whose value is ignored.

### Frequency cap

The app has no bounce feedback on the HTTP channel, so the only deliverability protection it can offer is to notice that the same address is about to be mailed again. It is computed from `sendLogs` — the same rows `/reports` reads — by `summarizeFrequencyCap` (`lib/frequency-cap.ts`). No new table, no new column.

At send time, before the confirm dialog's Send button is enabled, the dialog reports the addresses in the current audience that already received **2 or more messages in the last 7 days**:

> 3 recipients received 2+ messages in the last 7 days (up to 5). Mailing them again raises complaint and spam-rate risk.

The 30-day count is computed alongside so a slow drip is still visible.

Excluding them is an explicit **toggle, off by default**. Turning it on removes those addresses from this send only — contact rows, tags and the suppression list are untouched, and the recipient count in the dialog updates to what will actually leave. Nobody is ever dropped silently: without the toggle the send goes to the full audience, warning and all.

### Contact status

Only `subscribed` receives mail. `pending`, `unsubscribed`, `cleaned` (hard bounce) and `archived` are kept for the record and excluded from every send. `pending` is **import-only and not locally resolvable**: with no relay there is no confirmation link, so this app can never confirm an address on its own — it arrives from a Mailchimp export and is moved by hand once the opt-in is proven.

A permanent 5xx rejection during a send marks the contact `cleaned` and suppresses the address as `bounced`. That is an SMTP-only fact: Resend answers a request, not a mailbox, so a Resend failure is recorded as a request verdict with an unknown delivery outcome and never cleans or suppresses anyone.

### Templates and composer mode

`Newsletter.templateMode` selects the composer:

- `document` — the document editor; `contentJson` is the canonical content and `buildEmailShell` wraps the serialized body in the standard 600px document with the sender signature and the mailing footer. Campaigns stored as block lists are not converted.
- `html` — `htmlContent` is a complete HTML document supplied by the operator. It is sent as written, with `{{unsubscribe_url}}`, `{{preheader}}`, `{{postal_address}}` and `{{campaign_name}}` substituted (escaped) and the document sanitized without scripts. No wrapper, no footer, and `{{field}}` merge fields still resolve per contact. The send is refused when `{{unsubscribe_url}}` is missing.


## Components (current)

| File | Role |
| ---- | ---- |
| `campaign-list.tsx` | Hub |
| `campaign-workspace.tsx` | Chrome (back, title, status) |
| `newsletter-editor.tsx` | Compose + send actions |
| `send-confirm-dialog.tsx` | Pre-send confirm |
| `campaign-send-logs.tsx` | Delivery phase |
| `sending-context.tsx` | Global send engine binding |
| `segment-editor.tsx` | Segment list/editor, opened from the To popover |

`components/send-campaign.tsx` was removed in 0.9: it was legacy, unmounted, and duplicated the compose screen. Its test-send logic lives in `lib/test-send.ts`.

## Historical note

Earlier product docs described a three-tab workspace (Compose \| Send \| Logs) with status-based defaults. The shipping model collapsed **Send into compose** (dialog + toasts + progress) and kept **Logs** as Delivery. The unified campaign object and `/campaigns/:id/*` routes remain; the separate Send phase does not.
