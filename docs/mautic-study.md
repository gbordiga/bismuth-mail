# Mautic study: what to learn, what to refuse

## 1. What this document is

This is a **study of concepts** taken from reading Mautic (`mautic/mautic`, branch `7.x`, commit `87f3b77`), a GPL-3.0 marketing-automation application, and an assessment of which of those concepts are worth re-implementing in Bismuth Mail. **No Mautic source code was copied, transcribed, translated or committed.** Nothing below is a port; everything here is a functional requirement, a data-model concept, or a judgement about fit, written in my own words so that an implementer can build an independent implementation. Where a Mautic identifier appears (a class name, an entity field name, a constant) it is named only so that a reader can look it up — never as something to reuse. Mautic's code is an expressive work; line-by-line translation into TypeScript would be a derivative work, so the only legitimate route from this document to our codebase is "read the requirement, design the code."

## 2. Licensing note

| Fact | Consequence |
| --- | --- |
| Mautic is GPL-3.0 (`"license": "GPL-3.0"` in its `composer.json`, GPLv3 text in `LICENSE.txt`) | Strong copyleft, no linking exception. |
| Bismuth Mail is MIT (`LICENSE`, `package.json`) | Must stay MIT: the product ships as a source-visible Electron app and vendored MIT/Apache deps only. |
| GPL-3.0 §5 | Any file that incorporates Mautic code, in whole or in translated part, must carry GPL-3.0, and the combined distribution must be GPL-3.0. |

The three honest options are:

1. **Do not copy.** Read for ideas, implement independently. Costs design time, keeps MIT. This is the only option consistent with the current product.
2. **Relicense to GPL-3.0** if a genuine port of Mautic code is ever wanted. That is a product decision, not an engineering one: it ends the ability to ship a permissively licensed desktop app, and it obliges us to publish corresponding source for the whole work. Nothing in this study justifies that price.
3. **Study-only**, i.e. exactly what this document is: concepts in, no bytes out.

**Recommendation: option 1/3 — study-only, permanently.** Add to the review checklist that a PR which quotes more than an identifier from Mautic is rejected, and that "it's just one function" is not an exception. If a future engineer feels they need Mautic's *exact* algorithm, the correct move is to describe the behaviour in the issue and implement it from the description, not to open the file while typing.

## 3. Stack reality check

Mautic is a Symfony application: PHP 8, Doctrine ORM entities, MySQL, Twig templates, Symfony Form/Validator/Security, cron-driven commands, event dispatcher. Bismuth Mail is React 19 + TypeScript in an Electron renderer, Dexie/IndexedDB, an IPC boundary to Nodemailer and the Resend HTTP API, no server and no scheduler.

Size, measured from the repository tree I read:

| Area | Files | Size |
| --- | --- | --- |
| Whole project, PHP | ~5.0k | 23.0 MB |
| `CoreBundle` | 815 | 4.34 MB |
| `LeadBundle` (contacts, segments, import, DNC) | 786 | 4.43 MB |
| `EmailBundle` (emails, send, bounce mailbox) | 354 | 2.24 MB |
| `CampaignBundle` | 317 | 1.90 MB |
| Twig templates | — | 2.70 MB |
| Front-end JS (Mautic's own) | — | 1.70 MB |

For scale: our whole `lib/` tree (domain logic, repositories, mail paths) is roughly **5.8k lines** of TypeScript.

**Fraction of a hypothetical port that would survive translation: effectively zero at the line level, and roughly 15–20% at the concept level.** The parts that are pure logic are small and already simple in our codebase (predicate evaluation, bounce classification, CSV planning). The bulk is server-shaped and has no local-first analogue: Doctrine mappings and repository query builders (SQL joins, subqueries, `NOT EXISTS` for tag semantics), Symfony DI wiring and form types, permission voters, cron commands, segment *materialisation* against MySQL, an IMAP mailbox fetcher, an event dispatcher used as the extension mechanism. None of that has a meaning in a single-process app with no scheduler and no multi-user permissions.

Practical expectation to set: reading Mautic tells you **what the states are and which trade-offs a mature product made**. It will never hand you a diff. Budget this study as design input, not as a source of code that "just needs translating".

---

## 4. Findings per subsystem

### 4.1 Segments / audience filters

**Mautic's model.** A segment is a named, saved *materialised membership list*. Its definition is a flat, ordered array of filters; each filter carries a field, a field type, an operator, a value, and a *glue* (`and`/`or`) that applies to that row relative to the previous one. There is no nesting and no parentheses; the array is evaluated left to right, and a pre-pass collapses runs of `or` filters on the same field+operator into a single "including any" filter, which is why a segment's stored definition and its effective semantics are not the same thing. Filters address one of several *objects*: the contact, the contact's company, company-all, or "behaviors" (things the contact did — email reads, page hits, devices). Each custom field has a declared type (`text`, `select`, `multiselect`, `number`, `boolean`, `date`, `datetime`, `lookup`, plus geo/locale types), and the available operators are **gated by that type** — a text field offers "starts with", a numeric field offers greater/less than, a multiselect offers "contains all of". Operators include equality, inequality, comparison, `empty`/`not empty`, `like`, `between`, `in`, `in all`, `regexp`, `starts with`, `ends with`, `contains`, and two *relative-date* operators meaning "within the last N" / "in the next N", plus named relative dates (today, yesterday, this week/month/year, anniversary).

Membership is **persisted**: a rebuild command runs the definition as SQL and writes contact↔list rows, with per-row flags recording that a contact was added or removed *manually* (so a later rebuild does not undo the operator's hand edit), a `lastBuiltDate` used to decide whether a rebuild is needed, and a cached contact count. Rebuilds run in batches with sleeps, are resumable, and can be run in the background. Segments are also usable inside campaign decisions and email inclusion/exclusion lists.

**The problem it solves.** Persisting membership is how Mautic gets constant-time "who is in this segment" for a multi-million-contact MySQL install: the expensive evaluation happens once per rebuild instead of once per send, and campaign decisions can be answered with a join. Everything about the model — the manual add/remove flags, the rebuild queue, the count cache, the "segment is out of date" state — exists to make that denormalisation survivable.

**What transfers.**

- **Field-typed operators.** This is the single most valuable idea in the whole subsystem and we already have half of it. We store `CustomField.type` as `text | number | date` but the evaluator ignores it: `custom.*` comparisons are string comparisons for all three types. A `number` field compared with `is` on `"10"` vs `"9"`, or a `date` field compared with `contains`, is currently nonsense that silently returns a plausible answer. Requirement: the operator list offered in the UI, and the comparison performed, must both be derived from the declared field type — `number` gets numeric `is/isNot/greaterThan/lessThan`, `date` gets `is/before/after/withinLastDays`, `text` keeps `contains/startsWith/endsWith`.
- **`empty` / `not empty`.** Ours cannot express "has a phone number" or "custom field X was never filled". Mautic's operators for this are type-agnostic and cost nothing locally. Add `isEmpty`/`isNotEmpty` and offer them for every field.
- **Relative dates evaluated at evaluation time.** Mautic can only ship "in the last 30 days" because it snapshots the definition at rebuild time. We evaluate dynamically, so a relative window is *better* here: it means what it says at send time. Requirement: `withinLastDays: N` against `now`, with the recipient count and the actual send using **the same clock reading**, otherwise the number shown in the composer disagrees with what leaves.
- **The "did this campaign already reach them" predicate.** Worth naming because Mautic has no filter for it and models it with campaign membership instead; ours (`campaignSent` / `campaignNotSent` over the current run's send log) is a local-first advantage. Keep it.
- **Explicit handling of incomplete filters.** Mautic skips filters whose value is empty (except for the operators that legitimately take no value), because a half-filled row in a saved definition would otherwise change the audience silently.

**What we should refuse.**

- **Materialisation, and every consequence of it**: no membership table, no manual add/remove flags, no rebuild command, no `lastBuiltDate`/staleness state, no count cache, no batch-with-sleep rebuild. Our predicates are pure functions over an in-memory audience (`lib/segments.ts`); at our scale (thousands, not millions) the whole audience is loaded anyway. Adopting materialisation would add a second source of truth that can drift from the contact rows — the exact class of bug our `status`/`unsubscribed` dual-write already demonstrates.
- **The flat glue list.** Sequential `and`/`or` with a pre-pass that rewrites filters is hard to reason about and impossible to display honestly. Our `{ match: "all" | "any", conditions }` is one level deep and honest. If the two-level need appears (`(A and B) or C`), the right shape is an explicit nested group node with a hard depth limit of 2, not glue.
- **The object dimension** (contact / company / company-all). We have no companies. Skip.
- **Behaviour filters** (email read, click, page hit, device, UTM). These need event tables and, in our case, tracking that we deliberately do not do — we record delivery, never engagement. They also need a server to receive the events.
- **The huge operator surface.** `regexp`, `like`, `between`, `in_all`, `anniversary` are five ways to create a support ticket. Ship what the field type can express and nothing else.

**Two defects this comparison exposed in our own code.**

1. `{ field: "status", op: "isNot", value: "" }` currently matches **everyone** (`matchStatus` treats an unrecognised value as "not that status"), `{ field: "status", op: "is", value: "" }` matches **nobody**, and `{ field: "tag", op: "isNot", value: "" }` matches **everyone**, including contacts with no tags at all. A condition with a missing value should never silently widen an audience. Requirement: reject empty values at save time for every operator that requires one, and treat leftovers defensively as "no match" rather than "match all".
2. A deleted segment is cleared from every campaign referencing it (`deleteSegment`), which is the right call. Mautic instead refuses to delete a segment used by a campaign. Ours is better for a single operator; keep it and note the invariant in the doc.

### 4.2 Contact model

**Mautic's model.** A contact ("lead") is a single global record, independent of any list, carrying roughly: identity (`firstname`, `lastname`, `email`, `phone`, `mobile`, `title`, `position`), postal address (`address1`, `address2`, `city`, `state`, `zipcode`, `country`, `timezone`), CRM fields (`company`, `position`, `owner` = an assigned user, `stage` = a pipeline stage, `points` = a numeric lead score with a change log, `color`, `internal` = a free-form JSON blob for integrations, `preferredProfileImage`), engagement bookkeeping (`lastActive`, `dateIdentified`, `dateAdded`, `dateModified`, `ipAddresses`, `devices`, `utmTags`, `socialCache`, `groupScores`), `notes`, `tags`, plus collections for do-not-contact entries, frequency rules and campaign membership. **There is no single "status" field.** "Can we email this person" is *derived* by looking up do-not-contact entries for the channel; "is this person engaged" is derived from events and points.

**The problem it solves.** Mautic is a CRM-shaped marketing database with many users, many channels (email, SMS, notifications, web), integrations and a scoring model. A contact there is the join point of everything, so it accumulates every dimension a plugin might need. `owner` and `stage` exist because a sales team reads the same record the marketing team writes.

**What transfers.**

- **Separating "who they are" from "may we send".** Mautic's cleanest structural decision is that contactability is a *separate fact with its own provenance*, not a field on the person. We already do this (`suppressedEmails` beside `contacts`) and it is the right call for the same reason: one address can be several contact rows (one per list), and a suppression must be address-global or it is not a suppression. Keep this; do not move contactability into `Contact.status` more than it already is.
- **A reason, not a boolean.** Every do-not-contact entry carries a reason, a timestamp, and a comment. Ours carries `reason` and `createdAt` but no `note`; a suppression created by a bounce currently records nothing about *which* campaign or which server verdict produced it. Requirement (small): allow an optional `note`/`source` on `suppressedEmails` and thread the campaign id plus the reply text through `DeliveryAttemptResult` into `applyDeliveryOutcome`, so the Suppression screen can answer "why is this address blocked?" without cross-referencing send logs.
- **`lastActive` as a derived value, not a stored field.** Mautic stores it and therefore has a field that can go stale. We should not store it: "last contact with this address" is `max(sendLogs.sentAt)` and is already computable in `timeline-repository`. Requirement (only if a UI needs it): expose it as a derived value, never a column.

**What we should refuse — this is the CRM bloat list.**

| Refused concept | Why |
| --- | --- |
| `points` + points change log + `groupScores` | Scoring exists to drive automation decisions. We have no automation and no engagement events to score. |
| `stage`, `owner`, `color` | Pipeline and assignment for a team of users. We have one operator, who is also the owner of everything. |
| Companies, `company`/`position` as first-class objects, company segments | A whole bundle's worth of modelling for a feature that a `custom.<Name>` text field covers 95% of. |
| `devices`, `ipAddresses`, `utmTags`, `socialCache`, social identities | Requires tracking infrastructure we deliberately do not run. |
| `notes` as a related table | Mailchimp's "Notes" column already lands in `customData`; a full notes entity with authorship and timestamps is a CRM feature. |
| `frequencyRules` as a stored per-contact table | The *idea* is worth taking (see 4.5), the table is not: a cap ("at most 1 email per 7 days") is computable from `sendLogs`. |
| `internal` JSON blob | A generic escape hatch invites untyped state. Our `customData` is already typed by `EmailList.customFields`. |

**Two states we have that the study says are unfulfillable or mis-named.**

1. **`pending` cannot ever be resolved locally.** It means "double opt-in awaiting confirmation", which in Mautic is a hosted confirmation URL that flips a contact to subscribed. We have no server, cannot host that URL, and cannot receive the confirmation. A contact can therefore only enter `pending` via an import and leave it by hand. That contradicts `docs/architecture.md`, which presents `pending` as a normal lifecycle state with no caveat. Options: keep it as an explicit *import-only* state and document it as such, or drop it from `ContactStatus` and map incoming "pending" rows to `archived`. Recommend documenting it, not dropping it (imports from Mailchimp will keep arriving with it, and silently reclassifying them would change the audience).
2. **`cleaned` vs `invalid` are two words for one fact.** A hard bounce sets `Contact.status = "cleaned"` *and* inserts `suppressedEmails.reason = "invalid"`. `invalid` reads as "malformed address", which is a different thing entirely, and we already reject malformed addresses at import via `isValidEmail`. Requirement: rename the suppression reason to something that says "the receiving server rejected this address permanently" (Mautic's word for it is `bounced`) with a Dexie migration mapping old rows, so the Suppressions UI stops mislabelling bounces.

### 4.3 Email / campaign content model

**Mautic's model.** This is the part a mature product got wrong in an instructive way, and it is the most useful section for judging our rewrite.

A Mautic email has **four overlapping representations of its body**:

1. `content` — a serialised array keyed by *slot* (in practice a single `text` slot in modern themes), rendered through a **theme**: a Twig template that owns the layout and marks regions as fillable. The theme's manifest declares which builders it supports; a "legacy" builder means literally filling slot divs.
2. `template` — the theme name, plus per-email "custom HTML" for themes that accept a whole document.
3. `customHtml` — a full HTML document, stored separately.
4. A separate **GrapesJS plugin** that stores its own editor document as **MJML source**, in its own table keyed to the email, plus an "editor state" blob merged into `content`. Saving the editor writes MJML *and* the compiled HTML, and the two must be kept in sync by the save path; drafts of a live email are staged as separate draft rows that can be applied, discarded or saved-as-draft, and a `revision` counter exists for variants.

Plus: `emailType` distinguishing a template email from a segment/broadcast email, `plainText`, `utmTags`, `headers`, `preheaderText` (injected by an event listener as a hidden div before `<body>`), `unsubscribeForm`/`preferenceCenter` links, `assetAttachments`, and A/B variants as *child emails* with their own sent/read counters, where "read" requires tracking.

**The problem it solves.** Themes were Mautic's answer to "let a designer ship a layout and a marketer fill it"; GrapesJS was bolted on later because marketers wanted a canvas. Neither could replace the other, because published emails and customer themes depend on the old one. The four representations are not a design; they are an archaeological record of three migrations. The `revision`/draft machinery exists to let someone edit a *live* campaign without changing what the running send produces.

**What transfers.**

- **The lesson, mainly: one canonical representation, with the renderer behind a seam.** Our decision record (`docs/wysiwyg-decision.md`) already does this — one document, our own serializer, editor replaceable, whole-document `html` mode as a separate deliberate escape hatch. Mautic's four-representation state is the counter-example that justifies that decision, and it is worth quoting in reviews when someone proposes "just store the editor's JSON too".
- **Draft-of-a-live-campaign as an explicit concept.** We have `run` (incremented on "Edit again", which preserves delivery history) but editing a *sent* campaign mutates the content in place: the previous run's logs then describe an email that no longer exists. Mautic's staging model answers a real question we currently answer by "the log is the record, the content may drift". Cheapest honest fix: a small `campaignRevisions` table with one row per `run` holding the content that run actually sent, written on "Edit again" before the content changes. This keeps the campaign row lean (content can carry megabytes of base64 attachments) and lets Delivery render exactly what went out. Effort medium; changes no existing decision; strongly recommended.
- **Preheader as part of the document, not an injection.** Mautic injects the preheader by string-replacing into `<body>` at send time; that is why it needs a listener and a search pattern. We store `preheader` as a field and our serializer should emit the hidden div itself. Keep ours; it is strictly better and should be stated as a rule in the serializer's contract.
- **The A/B variant counters are a tracking trap.** Mautic can pick a winner because it measures reads. We record no opens; an A/B feature without measurement is a random-number generator. Refuse.

**What we should refuse.**

- Themes and slot-filling entirely. A theme is a hosted asset serving many authors; we have one operator and a document model.
- Any second persisted body format. If a future editor cannot read our document, that is a serializer/editor problem to solve at the editor boundary, not a reason to persist a parallel format.
- Storing MJML (or any intermediate) as the source of truth. MJML is allowed to be the *renderer* behind `serializeEmailDocument`, which is a swap that does not change the store.
- `emailType` / variant children / plain-text authoring (we derive plain text).

### 4.4 Campaign / automation graph

**Mautic's model.** A campaign is a directed graph of events rooted at one or more entry points (segment joins, form submissions, manual additions, API). Each event has a type (`action`, `decision`, `condition`), a channel and channel id (e.g. `email` + email id), a parent event, and a `decisionPath` (`yes`/`no`) describing which branch of a parent decision it hangs from. Triggers are modelled on the event: an absolute date, an interval with a unit, "immediate", or an "optimised" mode; plus a restricted time window (hours, days of week), and per-campaign settings for restartability and republish behaviour. State lives in a per-contact, per-event log: every contact in the campaign has a row per pending/completed event, which is what makes retries, delays, "wait 3 days then send" and decision branching work. A scheduler command drains due rows. Contacts are added to the campaign individually or in bulk from a segment; campaign emails have a non-repeatable/repeatable notion so a contact is not mailed the same campaign email twice.

**The problem it solves.** Drip sequences need *durable per-contact, per-step state with due dates*, executed by something that runs when nobody is looking. That is a server.

**What it would take us.** A background scheduler inside Electron (the app must be running, or be a login item, or the sequence silently stalls — a desktop app is closed, a laptop sleeps); a persisted state machine with due timestamps and a resumable claim/complete protocol robust to the process dying mid-step; per-contact enrolment with retry and cancellation semantics; decision evaluation against events we do not record (opens, clicks); and a UI that does not lie about "in progress" when the machine is off. Conservatively: 4–8 weeks, and the product would be permanently coupled to "the app happens to be open".

**Recommendation: refuse.** Do not build a campaign graph, scheduler, enrolment state machine, or per-contact event log. If sequencing is ever required, the honest local-first shape is the opposite of Mautic's: **a saved plan the operator executes manually** — e.g. a "follow-up" object that references campaign N, a wait interval, and a segment, and whose only automated behaviour is a reminder in the hub plus a one-click "send now" that resolves the audience with the same resolver the send uses. That is a to-do list, not an engine, and it degrades gracefully when the app is closed. It is also the only version that does not quietly send mail from a background process, which fits our security model ("mail leaves the machine only when the operator sends").

### 4.5 Bounce and do-not-contact handling

**Mautic's model.** Do-not-contact is a **table of entries**, one per contact per channel, each with a reason drawn from a small fixed set — contactable (0), unsubscribed by the contact, bounced, unsubscribed by an operator. "Contactable" is computed by scanning the entries and returning the first non-contactable reason. Precedence is enforced on write: an operator- or bounce-generated entry will **not overwrite an entry whose reason is "unsubscribed by the contact"** unless the caller explicitly forces it — the person's own decision outranks a machine inference. Every entry can carry a comment (the code writes the campaign subject that failed) and an optional channel id (which email caused it). Sending paths check contactability before queueing; campaign conditions can branch on it; segments can filter on the specific reason.

Bounces arrive **out of band**: Mautic monitors an IMAP mailbox for DSNs and feedback-loop reports, parses them (structure first, then a large body-text rule set for providers that send non-standard reports), and classifies each into a ~20-value *category* (unknown user, mailbox full, inactive account, DNS unknown, antispam, content reject, command reject, defer, delayed, concurrent, oversize, out-of-office, autoreply, user reject, warning, …). Each category maps to a bounce *type* (hard, soft, blocked, autoreply, temporary, generic) and a **permanence flag**. The permanence flag — not the type — decides whether the failure is final. Additionally a per-message retry counter escalates: after N attempts the send is marked failed and the contact is made do-not-contact even if the individual bounce looked soft.

**The problem it solves.** A self-hosted mailer has no webhook telling it what happened to a message; it can only learn from the bounce message that arrives in an inbox, and bounce text is chaotically non-standard. Hence a parser with hundreds of rules and a taxonomy wide enough to absorb whatever a receiving MTA wrote.

**What transfers — this is the highest-value section for us.**

1. **Permanence is a separate axis from type.** Their table is explicit: antispam → soft/blocked, mailbox full → soft, out of office → soft/autoreply, unknown user → hard, inactive → hard, unrecognised → **hard**, defer → soft. Our classifier (`classifyDeliveryFailure`) collapses everything to `permanent | transient | unknown` from the SMTP reply code, which is a coarser but *correct-by-construction* version of the same idea, because our SMTP path hands us a per-recipient reply code instead of a human-written paragraph. Keep the three-way classification; it is the transferable concept, and our implementation is better suited to our inputs.
2. **But the classification is only wired to one channel, and the study makes that visible.** `classifyDeliveryFailure` reads SMTP reply codes; `permanent` is set only by the SMTP batch path. Neither Resend path ever sets it, so `deliveryFollowUp` never suppresses and never marks a contact `cleaned` for a Resend send — and it cannot, because Resend reports mailbox verdicts **asynchronously by webhook**, which a no-backend app cannot receive; Resend's own 4xx/5xx describes the *request* (auth, payload, rate), not the recipient. `docs/architecture.md` states flatly that "a permanent 5xx rejection during a send marks the contact `cleaned` and suppresses the address", which is true for SMTP and structurally impossible for Resend. Requirement: say so in the docs, and in the Delivery screen label a Resend failure as "request rejected / outcome unknown" rather than implying the mailbox was judged. This is not a bug to fix with code — it is a limitation to state honestly, and the strongest argument in the whole study for the frequency-cap guard below as a deliverability safety net, since bounce feedback on the HTTP channel will never arrive.
3. **Unrecognised does not mean "retry forever".** Mautic treats an unparseable bounce as hard. We treat `unknown` as "change nothing", which for a *synchronous* reply is right (we could not tell, so try again next run) but leaves a contact who fails forever with an unexplained verdict. Requirement: derive an escalation from our own data instead of adding a counter field — count failed attempts for the address across `sendLogs`; at N (say 3–5) distinct failures with no success in between, surface it in Reports ("addresses that keep failing" already exists) and offer a one-click "clean and suppress". No new column, no scheduler, no drift.
4. **Frequency caps as a first-class sending rule.** Mautic stores per-contact, per-channel caps (N messages per day/week/month) plus a pause window, and applies them at send time *in addition to* do-not-contact. We have nothing: an operator can mail the same person three times in a week from three campaigns and the app will not mention it. This is the single best low-cost idea in the study for a single-operator app, because it protects the deliverability reputation the whole product depends on. Requirement: at audience resolution, compute per-address sends in the last 7 and 30 days from `sendLogs` (same data the Reports screen already reads), and either warn on the confirm dialog ("12 recipients received 2+ messages in the last 7 days") or exclude them behind an explicit toggle. Never silently drop people.
5. **Reason precedence must be a rule, not an accident.** Their write path encodes "a person's unsubscribe outranks a machine inference". Ours happens to behave similarly only because `suppressEmail` is first-write-wins: whichever reason landed first sticks. That is order-dependent, not principled, and it breaks after a restore or an import that runs before a send. Requirement: make precedence explicit in one function (`unsubscribed` > `manual` > `bounced`), applied on write, with a test for each ordering.
6. **"Blocked by the operator" is not "unsubscribed".** Mautic keeps those two apart (a manual do-not-contact reason distinct from the person's own unsubscribe). We do not: `handleAddSuppressed` suppresses with reason `manual` *and* writes `status = unsubscribed` onto every contact row for that address, so the Lists UI tells the operator the person unsubscribed when in fact the operator blocked them, and the operator's later "remove from suppression" also flips them to `subscribed` — granting consent nobody gave. Requirement: a manual block should leave `Contact.status` alone and act purely through the global suppression (which already outranks any contact status at audience resolution), and removing it should restore whatever the contact row says. This is a two-line change with a test, and it removes a false statement from the UI.
6. **Provenance on the reason.** See 4.2: a note saying which campaign and which server reply produced the block.
7. **A deliberate, auditable escape hatch for transactional mail.** Mautic lets an email be marked "send even to do-not-contact", gated by a dedicated permission, and it also suppresses the unsubscribe headers for such emails. We have no transactional mail — except the **test send**, which bypasses both suppression and the audience and is already documented as writing no log. That is the right behaviour; the study's contribution is to state it explicitly: a bypass exists, it is named, it is not logged as a delivery, and it must never be reachable from a campaign send.

**What we should refuse.**

- The IMAP mailbox monitor, the DSN parser and the body-text rule set. We have no bounce mailbox and no inbound mail at all; SMTP already gives us a synchronous per-recipient verdict, and the HTTP channel gives us nothing beyond the request status. Copying that machinery would be adopting a solution to a problem we do not have.
- The 20-category taxonomy. It exists to absorb arbitrary human-written bounce prose. We could adopt perhaps 5 categories (unknown mailbox, mailbox full/quota, policy/antispam reject, domain/DNS, other) if the Delivery UI ever needs to explain *why* — and only if a provider actually gives us that detail, which SMTP reply text sometimes does. Not before.
- Per-channel do-not-contact. We have exactly one channel; a channel column would be a column with one value.
- The channel-id-on-DNC idea, in that form. We have `sendLogs`, which is a richer record; a suppression note referring to a campaign id is enough.

### 4.6 Import

**Mautic's model.** Import is a multi-step, stateful, resumable job. The operator uploads a file, chooses delimiter/enclosure/escape and a batch limit, then gets a **mapping form** whose direction is *field → column*: every Mautic field (core + custom, grouped by group) is a dropdown listing the file's columns; the initial selection is guessed by normalising each CSV header (lowercase, alphanumerics, underscores) and matching it against field aliases. On the same form there are **import-level defaults** that apply to every row: owner, target segment, tags, plus two behavioural switches — "skip if contact already exists" and "create new contacts". Rows are then processed line by line with per-line error capture (a log entry per line, with the failing row and message), counters for inserted/updated/ignored, a `lastLineImported` pointer so an interrupted import resumes rather than restarts, and a status lifecycle (queued, in progress, imported, failed, stopped, delayed, manual). Duplicate detection is not fixed to email: fields can be flagged as unique identifiers, and the import merges into an existing contact when one is found (or refuses to create when "create new" is off). The whole thing can run in the background from the CLI and can be stopped and resumed.

**The problem it solves.** Importing a million rows from an unknown CSV into a MySQL cluster without holding it all in memory, without losing your place if PHP times out, and without creating duplicate people.

**What transfers — and this lands on a real gap in our importer.**

- **A reviewable mapping shown before import — which we already have, but with the guess quality as the weak point.** Our import dialog already renders one dropdown per target field (email, first/last name, unsubscribed, tags, then each custom field), each with an explicit "Skip", pre-filled from a substring heuristic, and it is shown before the import runs. That matches Mautic's field → column direction, so the direction is not the gap. Two things are: the guess is crude (`h.includes("mail")` also matches "Mailing Address", `h.includes("first")` matches "First Purchase Date", and the alias list contains Italian tokens like `nome`/`cognome`), and **the file's unmapped columns are never named**, so a column the operator expected to import vanishes silently. Requirement: normalised *token-equality* matching against a small explicit alias table before falling back to substring, plus a visible list of unmapped columns with a one-click "add as a custom field". Effort S–M, UI plus a pure helper; no change to `planContactImport`.
- **A per-row outcome report, not just totals.** We report one aggregate toast ("Imported N. Skipped M (invalid: …, duplicates in file: …, already in list: …, suppressed: …)"). Mautic's per-line log is overkill, but the shape is right: the operator needs to know *which* rows failed and why, downloadable as CSV. Requirement: extend `ContactImportPlan` to carry a bounded list of rejected rows (line number, address, reason), show the first N in the dialog, and allow export of the full list. This changes no existing decision and makes the importer trustworthy.
- **A status column implies a suppression, whatever the source file is.** Our Mailchimp path does this (unsubscribed and cleaned rows also join the suppression list, so a migrated audience is not mailed the people who already left). Our **generic** CSV path does not: it writes `status = unsubscribed` on the contact row and stops there, so an address that asked to be removed while on another list stays reachable through that other list. Requirement: one helper applies "this row's status is not sendable" → contact status *plus* the matching global suppression, and both import paths call it. Effort S; it is a correctness bug, not an enhancement.
- **An explicit upsert decision.** Ours is insert-only for contact fields: anyone already on the list is counted in `alreadyInList` and skipped, even though their tags *are* applied (a real, silent inconsistency — a row can be "skipped" and still be mutated). Mautic's two switches are the right model to copy conceptually: "skip existing" vs "update existing", chosen by the operator, and applied uniformly to fields and tags. Requirement: add a three-way choice — *skip*, *update empty fields only* (safe default: never overwrite a value the operator set), *overwrite* — and apply it to `customData` and tags together. This is the single most useful import change.
- **Import-level defaults.** Default status for rows with no status column, default tags for the whole file, and the target list — all in one place on the mapping step. We have the list and (implicitly) the import timestamp; the rest is a small form.

**What we should refuse.**

- The resumable, background, batch-limited job with a status lifecycle and a line pointer. Our files are read into memory by `parseCSV` and written by `bulkAdd`; a single-digit-MB CSV is a sub-second operation. If a file is ever large enough to hurt, the answer is a progress indicator and chunking inside one synchronous pass, not a job queue with persisted state.
- The CLI importer, priorities (low/normal/high), stop/resume, and the seven-state status enum.
- Field-level "unique identifier" configuration. Our identifier is the email address, full stop, and that is correct for an email-only app; generalising it would create a second dedupe rule that segments, suppressions and merges would all have to learn.
- Owner/stage/company column handling — nothing exists to map them to.

---

## 5. Concrete recommendations

Effort: **S** ≤ half a day, **M** 1–3 days, **L** 4–8 days. "Changes a decision?" means it modifies something already recorded in `docs/architecture.md` or `docs/wysiwyg-decision.md`.

| # | Recommendation | Subsystem | Effort | Changes a decision? |
| --- | --- | --- | --- | --- |
| 1 | Add a licence guard: no Mautic code, no translations; identifiers only in docs/reviews | process | S | no — makes the existing MIT decision explicit |
| 2 | Field-typed operators and comparisons; `number`/`date` custom fields stop being string-compared | segments | M | no — completes what `CustomField.type` already promises |
| 3 | Add `isEmpty` / `isNotEmpty` operators for every field | segments | S | no |
| 4 | Reject conditions with a missing value at save; make unknown-field/unknown-value conditions never widen an audience | segments | S | no — fixes a live footgun |
| 5 | Add `withinLastDays` relative-date operator, evaluated with one clock reading shared by count and send | segments | S | no |
| 6 | Refuse nested groups unless a real case appears; if it does, add a bounded group node, never a flat glue list | segments | — | confirms the DSL decision |
| 7 | Split the suppression reason vocabulary: `invalid` → `bounced` (with Dexie migration), add optional `note`/`source` | suppressions | S | no — corrects a misnomer |
| 8 | Make reason precedence explicit (`unsubscribed` > `manual` > `bounced`) in one write path, with ordering tests | suppressions | S | no — replaces accidental first-write-wins |
| 9 | Derived soft-bounce escalation from `sendLogs` (N failures, no success in between) surfaced in Reports with a one-click clean+suppress | delivery | S | no |
| 10 | Frequency-cap guard at audience resolution: 7-day / 30-day counts from `sendLogs`, warn on confirm, optional exclusion toggle | delivery | M | **yes** — new sending rule; must be documented in `campaigns.md` |
| 11 | Snapshot content per run (`campaignRevisions`, one row per `run`) so Delivery shows exactly what was sent | content | M | no — extends the `run` model |
| 12 | Preheader emitted by the serializer, not injected by string replacement | content | S | confirms the document decision |
| 13 | Import: token-equality header guessing plus a visible list of unmapped columns ("add as custom field") | import | S–M | no |
| 14 | Import: explicit skip / update-empty / overwrite choice applied uniformly to `customData` and tags | import | M | no — closes the "skipped but tagged" inconsistency |
| 15 | Import: bounded per-row rejection list, shown and exportable | import | S | no |
| 16 | Import: one helper maps a non-sendable imported status to contact status **and** global suppression; generic CSV must call it too | import | S | no — fixes a live gap |
| 17 | Manual block (`handleAddSuppressed`) must not write `status = unsubscribed`; a manual block is a suppression, not a consent change | suppressions | S | no — removes a false statement in the UI |
| 18 | Document `pending` as an import-only state that cannot be resolved locally | contacts | S | **yes** — contradicts `architecture.md` as written |
| 19 | Derive "last active" from `sendLogs`; never add a stored column | contacts | S | no |
| 20 | Document that a Resend failure is a *request* verdict, not a mailbox verdict: no per-recipient bounce can be known without a webhook. Label such failures "outcome unknown" in Delivery | delivery | S | **yes** — corrects the claim in `architecture.md` that a 5xx marks a contact `cleaned`, which holds only for SMTP |
| 21 | **Do not build** the campaign graph, scheduler, enrolment state machine or per-contact event log | campaigns | — | confirms the no-server boundary |
| 22 | **Do not build** the IMAP bounce mailbox, DSN parser or body-text rule set | delivery | — | no |
| 23 | **Do not build** materialised segments, membership flags, rebuild commands or count caches | segments | — | confirms dynamic evaluation |
| 24 | **Do not build** themes, slots, or a second persisted body format; do not store MJML | content | — | confirms one-document decision |
| 25 | **Do not build** points, stages, owners, companies, devices, IPs, social identities, contact UTM tags, notes tables | contacts | — | confirms single-operator scope |
| 26 | **Do not build** per-channel DNC, a permission system, or A/B variants | all | — | no |
| 27 | **Do not build** a resumable/background import job with a status lifecycle | import | — | no |
| 28 | Optional: a "follow-up" reminder object instead of a campaign graph, executed manually | campaigns | L | new scope — needs a product decision first |

Sequencing if only some are funded: **7, 8, 4, 2, 3** (correctness of the audience and the suppression list come first, they are all small), then **16, 17, 14, 13** (import and suppression honesty), then **10** (deliverability), then **11** (content history). Items 21–27 are one-line ADR entries, not work; items 18 and 20 are corrections to documents that currently overstate what the app does.

---

## 6. What I could not verify

- **Version.** I read `7.x` at commit `87f3b77`. I did not diff against other branches or tags, so anything said about "7.x" may be narrower than the project's range.
- **Slot mechanics.** `Email.content` is stored as an array and theme templates carry fillable slot markers, but I could not locate the helper that binds content keys to slots (my guesses at its path 404'd). The slot model above is inferred from the entity field, the theme manifest declaring supported builders, and the theme templates — not from the rendering path.
- **Which "behaviour" segment filters exist in this version.** I found their user-facing labels in translations but not the code that registers most of them (`EmailBundle`'s segment subscriber is nearly empty in this tree). Treat 4.1's behaviour-filter list as "labels exist", not "features verified".
- **Bounce rules.** The rule-number definition class is an empty placeholder with a TODO, and the actual matching rules are inline in the two parsers plus a serialized mapping. I read the category → (permanence, type) mapping in full but only sampled the parse rules; I cannot state the complete rule set.
- **Frequency-rule enforcement.** I read the entity (number, unit, channel, pause window) and one guard that consults it, but not the code that decides how a capped message is deferred or dropped.
- **Campaign execution.** I read the campaign and event entities (parent, decision path, trigger mode/interval/window, channel) and the graph helpers, but not the executor or the scheduler that drains per-contact event logs. The description of runtime behaviour in 4.4 is therefore structural, not behavioural.
- **GrapesJS integration depth.** I read the storage side (per-email MJML row, editor state merged into content, draft handling) but not the controller that compiles and injects HTML, so the exact sync contract between MJML and stored HTML is unverified.
- **Import performance design.** I read the processing loop, the mapping form and the duplicate-resolution entry point, but not the full duplicate query or the field-cleaning rules, so "merges into an existing contact" is accurate at the level of intent, not of field-by-field merge policy.
- **Bundles outside the brief** (`PointBundle`, `PageBundle`, `ChannelBundle`, CRM plugins) were only skimmed for context; I make no claims about them beyond what I needed for comparison.
