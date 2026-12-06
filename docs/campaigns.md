# Campaigns (Mail)

How mail campaigns work in Bismuth Mail **today** (v0.7). Compose and send share one surface; delivery history is a sibling route.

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

**Edit again** (`resetCampaignToDraft`) clears logs, sets status to `draft`, and unlocks compose. That is the only path back to rewriting a sent campaign.

## Compose surface

Primary UI: `components/newsletter-editor.tsx` inside `components/campaign-workspace.tsx`.

Includes:

- Name, sender, lists, subject, preheader, UTM toggle
- Block editor + attachments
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

Recipients = union of selected lists, subscribed contacts only, deduped by email, minus `suppressedEmails`.

Tags help organize people in Lists; they do **not** filter campaign audiences (dynamic segments were removed in 0.7 / schema v9).

## Components (current)

| File | Role |
| ---- | ---- |
| `campaign-list.tsx` | Hub |
| `campaign-workspace.tsx` | Chrome (back, title, status) |
| `newsletter-editor.tsx` | Compose + send actions |
| `send-confirm-dialog.tsx` | Pre-send confirm |
| `campaign-send-logs.tsx` | Delivery phase |
| `sending-context.tsx` | Global send engine binding |

`components/send-campaign.tsx` is **legacy** and not mounted by any route. Do not treat it as the send UI.

## Historical note

Earlier product docs described a three-tab workspace (Compose \| Send \| Logs) with status-based defaults. The shipping model collapsed **Send into compose** (dialog + toasts + progress) and kept **Logs** as Delivery. The unified campaign object and `/campaigns/:id/*` routes remain; the separate Send phase does not.
