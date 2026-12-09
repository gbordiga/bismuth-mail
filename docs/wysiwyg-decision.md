# Decision record: WYSIWYG email editor

**Status:** decided · **Revised 2026-12-08 (v2)** — supersedes the draft of the same date, whose central recommendation is withdrawn; see §0 · **Scope:** compose surface (`components/newsletter-editor.tsx`), email content model (replaces `lib/email-builder.ts` / `lib/columns.ts`), send pipeline (`lib/preview.ts`, `lib/mail/*`)

## 0. Decisions that changed this document

This record was first written under the assumption that `EditorBlock[]` would remain the storage *and* send contract, with the new editor merely projecting into it. The product owner has since decided otherwise, in three statements:

1. **"Modello dati: usiamo un modello avanzato anche se dobbiamo rifare"** — a genuinely modern document model for email content, accepting that the pipeline is rewritten. §1's original recommendation (keep blocks, treat the editor as a UI) is **withdrawn**.
2. **"Campagne esistenti lascia stare"** — no migration of existing campaigns.
3. **"Template vecchi anche, siamo ancora in dev"** — no migration of saved templates either.

Consequences, which the rest of this document is built on: the **editor's native document model is canonical** for authored content; there is **no converter** from `EditorBlock[]`, **no dual-read path**, and **no format discriminator for legacy content**. Old rows are allowed to become unreadable. §5 of the previous draft ("Migration of existing campaigns") is deleted, and the risks that existed only because of legacy migration are gone with it.

Everything factual below about candidate libraries (versions, publish dates, licences, the Unlayer-CDN disqualification, the dead `grapesjs-preset-newsletter`, the React 19 gaps) is carried over from the 2026-12-08 research and was **not** re-researched. Items still unverified are labelled as such.

## 1. Recommendation

**Pick `@react-email/editor` (Resend) as the editing surface, and let the document it edits become the canonical stored and sent representation of a campaign.** We adopt its ProseMirror/TipTap document as the authored content, pin its vocabulary in a schema we own (`lib/email-document.ts`), and write the **document → email HTML serializer ourselves** (`lib/email-serialize.ts`). `EditorBlock[]`, `blockToHtml`, `buildFullHtml`, `lib/columns.ts` and the block-JSON-in-`htmlContent` convention are replaced, not wrapped.

**Runner-up: bare TipTap 3 (`@tiptap/react`) with hand-written email nodes**, serialized by the same `lib/email-serialize.ts`. The serializer work (the critical path, §11 steps 1–2) is identical; the difference is that TipTap hands us no email vocabulary — no row/column semantics, no button/image attributes, no inspector, no slash-command set — so we build those too.

**Adjacent option, worth naming because the premise changed:** if our own serializer's Outlook output disappoints in review, the fix is a serializer swap to **MJML 5.4.1** (`document → MJML → HTML`), not an editor swap. Making the document canonical is what buys that optionality: the stored content is editor-neutral, so the rendering backend is a replaceable module behind one function. That was not true under the block model.

Rejected outright (unchanged): **Unlayer `react-email-editor`** (loads `https://editor.unlayer.com/embed.js` at runtime — hard fail under our CSP and offline), **GrapesJS + `grapesjs-preset-newsletter`** (preset dead since 2023-06-09), **`easy-email-editor` OSS** (no React 19 support by its own comparison table), **Lexical** (viable but strictly more DIY than TipTap for the same result), **`react-email` CLI/`React Email` components as an editor** (code-only; there is no UI outside the separate `@react-email/editor` package).

**Ground truth in the repo, verified while revising:** `DB_SCHEMA_VERSION` is **12**; `Newsletter.htmlContent` is a JSON block array in `blocks` mode or a whole HTML document in `html` mode (`lib/db.ts`); `TemplateMode = "blocks" | "html"`; `renderCampaignHtml` (`lib/preview.ts`) already branches on it; `smtpSendBatchSchema` (`lib/validations.ts`) validates `templateMode` + `templateHtml` and carries `blocks: editorBlockSchema[]`. `lib/columns.ts` stores a 2×50% row as **JSON inside a block's `content` string**, and `lib/attachments.ts` flattens those children to find data-URL images. All of that is in scope for rewrite; the whole-document `html` mode (`lib/html-template.ts`) is a live feature and is **not** in scope.

## 2. Comparison

Versions and dates verified on 2026-12-08 against npm, GitHub releases and vendor docs. "Not verified" is stated where I could not confirm.

| Candidate | Email-safe HTML it actually emits | Offline / bundleable | License | Maintenance health (verified) | React 19 fit | Effort to integrate | Document vocabulary fit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **`@react-email/editor` 1.8.15** (pick) | Renders through React Email components → nested `<table role="presentation">`, `<tr>/<td>`, Outlook-tested `Row`/`Column`/`Container`/`Section`; `Button` carries Outlook padding workaround. We ship **our own** serializer, so this markup is the reference implementation we copy rather than the bytes we send. | ✅ npm only, no CDN, no runtime fetch; ESM + `exports` map (needs a bundler with package exports — Vite 8 is fine). Watch: `@tiptap/html` (a direct dep) has a `happy-dom` peer; `react-email`'s `CodeBlock` ships every Prism grammar. | MIT (`@react-email/editor`, `react-email`, TipTap core) | 1.8.15 published 2026-12-04; `react-email` 6.11.19 same day; repo pushed 2026-12-08, 20,045★, 49 open issues; package first published 2026-02-18 → young, fast-moving (0.0.0-experimental → canary → 1.x in 10 months) | ✅ peer `react ^18 \|\| ^19` | **High** (~5–7 weeks): schema binding, serializer, editor shell, tests | ✅ **by design** — its nodes are section/row/column/text/image/button/divider/HTML, which is the vocabulary email needs |
| **TipTap 3.35.2** (runner-up) | Whatever we serialize. Headless: zero opinion on HTML, so we own Outlook fidelity 100%. | ✅ pure npm, ESM, `@tiptap/react` peer `react ^17 \|\| ^18 \|\| ^19` (verified on npm page) | MIT core; 70+ extensions MIT. Collaboration, Comments, Track Changes, AI Toolkit, DOCX conversion are paid and irrelevant to us | 3.35.2 published 2026-12-07 (daily cadence); repo extremely active; `@tiptap/react` 34M weekly downloads | ✅ declares `^19.0.0`; React 19 supported | **High+** (~7–9 weeks): every email node, menu, slash command, image handling, inspector | ⚠️ we invent the whole vocabulary, and it must stay stable because it is now the stored format |
| **MJML 5.4.1 / `mjml-browser` 5.4.1** | Excellent: compiles to bulletproof table HTML with Outlook conditionals and responsive stacking. | ✅ pure npm, MIT, runs in browser (`mjml-browser`) and Node | MIT | 5.4.1 published 2026-09-10; 6.0.0-alpha.1 2026-10-09 (Node 22+, not stable); Snyk "healthy" | n/a (not a React editor) | n/a | Not an editor — the **fallback rendering backend** behind our serializer |
| **`@faire/mjml-react` 4.0.1** | MJML output via React components. | ✅ npm | MIT | 4.0.1 published 2026-06-01; peer `react ^19` supported | ✅ | n/a | Not an editor |
| **Lexical 0.54.0** | Whatever we serialize. | ✅ npm, ESM | MIT | 0.54.0 published 2026-12-02; monthly releases; React 17 dropped in v0.47.0, baseline React 18, docs say "tested with React 18 and 19" | ✅ (peer `>=18`) | **Very high**: no email vocabulary at all, smaller ecosystem of table/column nodes, we build menus from scratch | ⚠️ most work of any option |
| **GrapesJS 0.23.9 + `grapesjs-preset-newsletter` 1.0.2** | Preset emits table-based, inlined-CSS email HTML — the classic approach, reasonable quality, but static since 2023. | ⚠️ core bundles fine, **but** the canvas is an `<iframe>`/`srcdoc`; our CSP has no `frame-src` so it inherits `default-src 'self'` — whether a `srcdoc` frame is permitted under it is **not verified** and would need a CSP relaxation (a security-policy change I would not make casually). | Core BSD-3-Clause (verified in `packages/core/LICENSE`); preset BSD-3-Clause | Core healthy: 0.23.9 on 2026-11-03, repo pushed 2026-11-29, 26 open issues. **Preset dead**: 1.0.2 published 2023-06-09, last commit same day, Snyk rates maintenance "inactive". Alternative `grapesjs-mjml` 1.0.8 (~Mar 2026, BSD-3) is alive but not used by the preset path. | Core ✅; `@grapesjs/react` 2.0.0 peer `react ^18 \|\| ^19` | High (plugin surgery on a dead preset, or MJML plugin + MJML compile step) | ⚠️ project JSON we would then have to make our own format anyway, with a canvas/CSP question attached |
| **Unlayer `react-email-editor` 2.1.3** | Best out-of-the-box email HTML of any option. Irrelevant — see next column. | ❌ **fails**: `loadScript` defaults to `https://editor.unlayer.com/embed.js?2` and `unlayer.createEditor` lives on Unlayer's servers. Blocked by `script-src 'self'`; broken offline. | Wrapper MIT, **the editor is commercial** | Wrapper 2.1.3 published 2026-10-04 | ✅ `react >=16.8` | Low technically, **impossible** practically | n/a |
| **`react-email` 6.11.19 (CLI / components)** | Table-based components, good output. | ✅ npm | MIT | Very healthy | ✅ | n/a | **Not an editor**: the CLI/preview server is a code-authoring tool. The *editor* is the separate `@react-email/editor` package above. |
| **`easy-email-editor` 4.17.1** (+ `easy-email-core`, MJML-based) | Good MJML output. | ✅ npm, self-hosted | MIT (OSS); Pro is $99–$799/mo | 4.17.1 published 2026-06-10 | ❌ **no**: its own OSS-vs-Pro table lists "React 19 Support ❌ Not supported"; also Chrome-only in OSS | High (final-form, antd-style UI, `mjml-browser` 4.x peer) | ⚠️ MJML JSON, someone else's format |
| **`@react-email-dnd/editor` 0.3.3** | Renders via its own renderer package (React Email based). | ✅ npm | MIT | 0.3.3 published **2025-12-04**, single maintainer, 0 dependents → ~1 year stale | unclear (not verified) | Medium | ⚠️ own JSON model |
| **Do nothing (keep today's block editor)** | Best possible: it is the pipeline. | ✅ | — | Ours | ✅ | 0 | ✅ — but it is the model being replaced |

## 3. Why this one, under the new premise

The old argument was "keep the blocks, the editor is a UI". With blocks gone, the question changes: **which candidate gives us the best document *and* the shortest path to email-safe HTML?** Three things follow.

1. **`@react-email/editor` gets stronger, because the parts it supplies are exactly the parts we would otherwise have to write twice.** Owning the pipeline means owning (a) a node set with email semantics and (b) a serializer. `@react-email/editor` already has (a) — section/row/column with widths, image with width/alignment/link/alt, button with colours/radius/padding, divider, raw HTML — and its React Email renderer is a **working reference implementation of (b)** that we can read while writing ours. Bare TipTap has neither: we would be inventing the vocabulary *and* the serializer, and the vocabulary is now the stored file format, so inventing it badly is a data-model mistake, not a UI mistake.
2. **Bare TipTap gets relatively weaker for the same reason.** It is still the right runner-up — the serializer is package-independent and the schema is ours either way — but "one less third-party schema and version to track" used to be a real saving. It isn't any more: the schema is now the product's data model, so it has to be deliberately designed and owned regardless, and TipTap gives us nothing to design it *from*.
3. **Licensing and offline are still not negotiable, and it clears both.** MIT npm package, no project id, no domain allowlist, no hosted assets, no telemetry hook in the library. Unlayer fails on the first constraint; GrapesJS's email path fails because the preset that produces the email output is three and a half years dead and its canvas raises an unresolved CSP question; `easy-email-editor` OSS fails React 19 by the vendor's own table.

**The one thing we do not take from the vendor is the renderer.** We write `serializeEmailDocument()` ourselves, emitting the same inline-styled table markup `blockToHtml` emits today (which is the dialect we have already reasoned about for Outlook/Gmail/Apple Mail), because (i) it keeps `@react-email/render` — documented at ~188 KB gzipped for a browser build — out of the renderer bundle, (ii) it keeps the email-HTML guarantee under our control now that there is no block pipeline to hide behind, and (iii) it lets the serializer's fidelity story be a fixture suite rather than a dependency's release notes. The vendor renderer stays available in dev tooling, as an oracle to diff our output against.

Runner-up exists because factor (1) is the *architecture*, not the package: if `@react-email/editor`'s 1.x churn or its Tiptap version pin becomes a problem, we mount bare TipTap 3 on the same document and keep the serializer. That is the whole point of picking a headless-ish editor.

## 4. The canonical document model

### 4.1 Shape

The stored format is a **TipTap/ProseMirror-shaped JSON document** — `{ type: "doc", content: [...] }` — with a node vocabulary we define. TipTap-compatibility is deliberate: it means any TipTap 3 surface can mount the document, so the editor package is a UI choice, not a data-format choice.

```ts
// lib/email-document.ts
export const DOC_VERSION = 1

/** Exactly what is persisted per campaign / template. */
export interface StoredContent {
  docVersion: number            // this envelope's version; see §4.3
  document: EmailDocument       // authored content, canonical
  attachments: StoredAttachment[] // files, not content: never serialized into the body
}

export interface StoredAttachment {
  id: string                    // stable; keys the attachment list, never a `cid` source
  filename: string
  mimeType: string
  size: number
  dataUrl: string               // data:<mime>;base64,...
}

export interface EmailDocument { type: "doc"; content: EmailNode[] }

export type EmailNode =
  | SectionNode | RowNode | TextNode | HeadingNode
  | ImageNode | ButtonNode | DividerNode | SpacerNode | RawHtmlNode

interface NodeBase { id: string }          // stable, unique in the document, never regenerated on load

export interface SectionNode extends NodeBase {
  type: "section"
  attrs: { paddingX?: number; paddingY?: number; backgroundColor?: string; maxWidth?: number }
  content: EmailNode[]                     // no nested section
}

export interface RowNode extends NodeBase {
  type: "row"
  attrs: { gap?: number; backgroundColor?: string; stackOnMobile?: boolean }
  content: ColumnNode[]                    // 1–4 columns
}

export interface ColumnNode extends NodeBase {
  type: "column"
  attrs: { width: number }                 // percent; siblings must sum to 100
  content: EmailNode[]                     // leaves only: no section/row inside a column
}

export interface TextNode extends NodeBase {
  type: "text"
  attrs: { align?: "left" | "center" | "right"; fontSize?: number; color?: string; lineHeight?: number }
  content: InlineNode[]
}

export interface HeadingNode extends NodeBase {
  type: "heading"
  attrs: { level: 1 | 2 | 3; align?: "left" | "center" | "right"; color?: string }
  content: InlineNode[]
}

export type InlineNode =
  | { type: "text"; text: string; marks?: Mark[] }
  | { type: "hardBreak" }
  | { type: "inlineCode"; text: string }

export type Mark =
  | { type: "bold" } | { type: "italic" } | { type: "underline" }
  | { type: "strike" } | { type: "link"; attrs: { href: string } }

export interface ImageNode extends NodeBase {
  type: "image"
  attrs: {
    src: string                            // data: (inline/CID) or https: (remote)
    alt: string
    widthPx?: number                       // absent → natural width, capped at 100%
    align: "left" | "center" | "right"
    href?: string                          // wrapping link; may contain {{merge}} tokens
    filename?: string                      // set at upload; used to name the MIME part
    size?: number
  }
}

export interface ButtonNode extends NodeBase {
  type: "button"
  attrs: {
    text: string                           // may contain {{merge}} tokens
    href: string                           // may contain {{merge}} tokens
    bgColor: string; textColor: string
    radius: number; paddingX: number; paddingY: number
    align: "left" | "center" | "right"; fontSize: number
    fontWeight: 400 | 600 | 700
  }
}

export interface DividerNode extends NodeBase {
  type: "divider"
  attrs: { thickness: number; color: string; widthPercent: number; align: "left" | "center" | "right" }
}

export interface SpacerNode extends NodeBase { type: "spacer"; attrs: { height: number } }

/** Escape hatch. Rendered verbatim through `sanitizeEmailHtml`, never parsed into nodes. */
export interface RawHtmlNode extends NodeBase { type: "rawHtml"; attrs: { html: string } }
```

Deliberate properties:

* **1–4 columns** are real nodes, not JSON-inside-a-string (`lib/columns.ts` dies). Equal and unequal widths are both expressible; the 2×50% constraint disappears with the block model.
* **Attachments are a sibling array, not nodes.** They are files, they have no position in the layout, and keeping them out of `document` means the serializer never has to skip them and the editor never has to render an invisible node.
* **Nothing in the model is HTML.** Only `rawHtml.attrs.html` is, and only on purpose. That shrinks today's untrusted-HTML surface from "every text block goes through `sanitizeEditorHtml` and its fixed tag/attribute allowlist" to "`rawHtml` nodes and the sender signature go through `sanitizeEmailHtml`".
* **`docVersion` sits on the envelope**, not on the document, so the attachment shape and the node shape version together.

### 4.2 Where it lives

| Store | Column | Contents |
| --- | --- | --- |
| `newsletters` | **`contentJson`** (new) | `JSON.stringify(StoredContent)` — the canonical authored content |
| `newsletters` | `htmlContent` (kept, narrowed) | Only meaningful in `html` mode: the operator's whole HTML document. Block JSON is no longer written here. |
| `newsletters` | `templateMode` | `"document" \| "html"` — renamed from `"blocks" \| "html"` because "blocks" would become a lie |
| `templates` | **`contentJson`** (new) | Same envelope, with `attachments: []` enforced on save (a template carries layout, not files). No `templateMode` on this table: templates have never had a whole-document mode, and adding one is not part of this change. |

`htmlContent` + `html` mode is untouched: `buildTemplateHtml` (`lib/html-template.ts`), its four `{{placeholder}}`s and its sanitizer stay exactly as they are. The two modes remain orthogonal features — a document composer, and a whole-document escape hatch — with no third "legacy" member.

### 4.3 Versioning the document

Two independent versions, and the distinction matters:

* **`DOC_VERSION`** (in the envelope) versions the **document format** — node types, attributes, attachment shape. Adding a button attribute, changing the meaning of `row.attrs.gap`, or restructuring links bumps it. It is checked on every read.
* **`DB_SCHEMA_VERSION`** (in `lib/db.ts`) versions the **Dexie store** — indexed tables and columns. Bumping it for campaigns is required once (§9), and adding a node attribute later is *not* a reason to bump it again.

Policy: because the document is ours and cheap to migrate, we accept a small **migration ladder** `migrateDocument(raw: unknown): EmailDocument | null` (`v1 → v2 → …`) that runs on read in the editor and before serialization at send time. This is deliberately *not* the thing we refused: it is forward-migration of our own format, with no legacy `EditorBlock[]` converter anywhere in it. A stored `docVersion` newer than the build's `DOC_VERSION` is not migrated downwards — it fails validation and the editor refuses to open (§9).

Validation is a zod schema in `lib/email-document.ts`, used twice: as the runtime guard on stored/restored content, and as the request-body schema for the send handlers (§5, row 12), replacing `editorBlockSchema`. Enforced limits, mirroring today's payload caps:

* depth ≤ 4 (`doc → section → row → column → leaf`),
* ≤ 2,000 nodes,
* serialized envelope ≤ 8 MB. This is a **new** cap: today the `blocks` array is unbounded and only each block's `content` string has a limit (`z.string().max(8_000_000)`), so a stored row could in principle grow past any budget check. 8 MB of envelope is still well inside the 25 MB base64 / 40 MB encoded ceilings once the images in it are counted as base64, so the cap is a sanity rail, not a new product limit,
* image `src` as data URL ≤ `IMAGE_MAX_BYTES` (2 MB) and `isAllowedImageMime`,
* node ids unique within the document; duplicate ids are a save error, not a silent rename (they would collide in `cid:` derivation).

## 5. What gets rewritten

Honest inventory. "Replaced" = deleted and reimplemented; "adapted" = same idea, new input.

| # | Current | Verdict | What happens |
| --- | --- | --- | --- |
| 1 | `blockToHtml`, `columnsToHtml`, `columnChildrenHtml` (`lib/email-builder.ts`) | **Replaced** | `serializeEmailDocument(doc, { cidMode })` → body HTML. Node→markup mapping reuses the *exact* proven patterns: rows become `<table role="presentation" width="100%"><tr><td width="X%" valign="top" style="…">` with the attributes `columnsToHtml` uses today; image, button (`<a>` with `display:inline-block` padding), divider (`<hr>`) and text (`<div style="padding:8px 0;text-align:…">`) keep today's exact markup; `heading` reuses the text wrapper with the `<h1>`–`<h3>` element the sanitizer already allows inside a text block, so the shipped fidelity does not regress by accident. `spacer` → `<div style="height:Npx;line-height:Npx;font-size:0;">&nbsp;</div>`. `rawHtml` → `sanitizeEmailHtml`. |
| 2 | `buildFullHtml` (`lib/email-builder.ts`) | **Replaced** | `buildEmailShell(bodyHtml, { preheader, signature, unsubscribeHref, postalAddress })` in `lib/email-shell.ts` — wrapper, hidden preheader, sender signature, footer, fonts, `<style>` block all move over unchanged. Splitting body from shell keeps the body markup free of per-recipient values: merge substitution stays a single pass over the assembled string, exactly as today (§6.1). |
| 3 | `lib/columns.ts` (whole file) | **Deleted** | Rows and columns are nodes. `parseColumnsContent` / `serializeColumnsContent` / `columnChildBlocks` have no successor. |
| 4 | CID derivation keyed off `block.id` — `imageContentId` (`lib/attachments.ts`) | **Adapted** | The function is unchanged; the *input* becomes `imageNode.id`, and the walker that finds image nodes changes (§6.2). Requirement: node ids are generated on insert, persisted, and never regenerated on load or on copy — the `cid` must be identical on every render of the same stored document. |
| 5 | `collectMailAttachments(blocks)`, `blocksWithColumnChildren`, `listCampaignAttachments` | **Replaced** | `collectDocumentAttachments(content: StoredContent): MailAttachment[]` — one recursive `walkDocument` over the envelope, reading `image` nodes with `data:` src (→ `cid: imageContentId(node.id)`) plus every `attachments[]` entry (→ no cid). `listCampaignAttachments` becomes `listDocumentAttachments(content)` with the same `AttachmentSummary` output, so the composer's paperclip list needs no change. `parseDataUrl`, `sanitizeFilename`, `formatFileSize`, `imageContentId`, `isBlockedAttachment` and every constant stay as they are. |
| 6 | `measureAttachmentBudget(blocks, html)` | **Adapted** | New signature `measureAttachmentBudget(content: StoredContent, html: string)`. Same output shape (`AttachmentBudget`), same 25 MB base64 / 40 MB encoded constants, same blocked-extension check over every stored filename — it just walks the document instead of flattening blocks. `attachmentProblems` and the constants are untouched. |
| 7 | `planBatchRoute(kind, attachmentCount)` (`lib/delivery-channel.ts`) | **Unchanged** | Signature and semantics stay; only the call site reads `collectDocumentAttachments(content).length`. |
| 8 | `parseCampaignBlocks(htmlContent)` (`lib/preview.ts`) | **Deleted** | `parseStoredContent(raw: string): StoredContent \| null` in `lib/email-document.ts`, with the strict validator. There is no "wrap the raw string in an `html` block" fallback any more: unparseable content is *inert*, not silently rendered (§9). |
| 9 | `blocksForTemplate(blocks)` (`lib/templates.ts`) | **Deleted** | `templateContentFrom(doc: EmailDocument): StoredContent` → `{ docVersion, document, attachments: [] }`. Saving a template is a copy of the document with the file list emptied; nothing is filtered out of the layout any more because attachments are not layout. |
| 10 | Merge-field application point (`lib/merge-fields.ts` via `renderCampaignHtml`) | **Adapted (same point, new obligation)** | `replaceMergeFields(html, contact)` is unchanged and still runs **after serialization, per recipient, on the assembled HTML string**. What changes is the obligation on the serializer and editor: text must be emitted verbatim (escape `& < >` only; never touch `{`/`}`), tokens must not be split across marks or nodes, and the editor inserts merge fields as a single text run. §6.1 has the guards. |
| 11 | `renderCampaignHtml` / `buildCampaignPreviewHtml` (`lib/preview.ts`) | **Adapted** | `CampaignRenderInput.blocks: EditorBlock[]` → `content: StoredContent`; `templateMode` becomes `"document" \| "html"`. Internals: serialize body once per call, build shell per recipient, then merge fields, then UTM — same order as today (template placeholders → merge fields → UTM), which is a correctness property, not a style choice. |
| 12 | `editorBlockSchema` / `smtpSendBatchSchema.blocks` (`lib/validations.ts`) | **Replaced** | A single `storedContentSchema` (zod mirror of §4.1) used both for stored rows and request bodies. `smtpSendBatchSchema` carries `content` instead of `blocks`; `templateMode: z.enum(["document", "html"])`; the `.refine()` becomes "a campaign without a full HTML template needs a non-empty document". |
| 13 | Send handler payloads (3 of the 4) | **Adapted** | `/api/resend/send` (`resend-send.ts`), `/api/resend/send-batch` (`resend-send-batch.ts`), `/api/smtp/send-batch` (`smtp-send-batch.ts`) all receive `content` where they received `blocks`, and call `collectDocumentAttachments` / `renderCampaignHtml` instead of `collectMailAttachments` / block rendering. `/api/smtp/send` (`smtp-send.ts`) is **unchanged**: it already takes a rendered `html` string plus an `attachments` array, so it is downstream of the model entirely. `lib/test-send.ts` (the composer's test-send path, not a route) swaps its `blocks` input for `content` and its budget call accordingly. |
| 14 | `lib/sending-context.tsx` | **Adapted** | `parseCampaignBlocks(newsletter.htmlContent)` → `parseStoredContent(newsletter.contentJson)`; `templateMode ?? "blocks"` → `?? "document"`; `collectMailAttachments(blocks)` → `collectDocumentAttachments(content)`; `campaignPayload()` sends `content`. |
| 15 | `lib/operator.ts` (`CampaignDraftFields`, `campaignDraftSnapshot`) | **Adapted** | `htmlContent: string` → `contentJson: string`. Dirty-tracking now compares serialized envelopes, so `JSON.stringify` must be deterministic — it is, because the document is built by our own constructors with fixed key order; do not build `StoredContent` by spreading user objects. |
| 16 | `lib/repositories/campaign-repository.ts` | **Adapted** | `saveCampaignDraft` writes `contentJson` + `templateMode`; `htmlContent` only for `html` mode. |
| 17 | `lib/db.ts` | **Replaced (types), bumped (store)** | `TemplateMode = "document" \| "html"`; `Newsletter.contentJson?: string`, `Template.contentJson?: string` (templates never had a mode, so no `templateMode` on that row); `DB_SCHEMA_VERSION = 13` (§9). |
| 18 | `lib/backup.ts` normalizers | **Adapted** | `withNewsletterDefaults` / `normalizeTemplates` pass `contentJson` through only when `isStoredContent(parsed)` holds, otherwise `null`; `templateMode` coerces unknown → `"document"`. The v12 upgrade's `if (newsletter.templateMode !== "html") newsletter.templateMode = "blocks"` backfill stays where it is (it is history, and Dexie still runs it for a database coming from v11); it will stamp `"blocks"` on legacy rows, which is exactly the inert state §9 describes. |
| 19 | `components/newsletter-editor.tsx` (~1,997 lines) | **Adapted (large)** | `blocks` state → `{ document, attachments }`; the block rail (up/down, type picker) and `splitCampaignBlocks`/`mergeCampaignBlocks` go away; the editor owns layout ordering. Autosave, leave guard, `measureAttachmentBudget` gate on send, template save/load and preview all stay, fed from the new state. `applyTemplate` keeps its "applying a template must leave HTML mode" rule, now `setTemplateMode("document")`. **Land after the concurrent editor work merges.** |
| 20 | `components/rich-text-editor.tsx` | **Kept, narrowed** | Still the signature editor in `components/sender-section.tsx`. Stops being used for post body text. `components/columns-block-editor.tsx` is deleted. |
| 21 | `lib/html-template.ts`, `lib/utm.ts`, `lib/html-text.ts`, `lib/send-error.ts` | **Unchanged** | Whole-document mode, UTM stamping, HTML→text, error serialization. |

## 6. Merge fields and CID images in the new model

These two are what make a campaign personalised and what make an uploaded image actually appear. Neither may regress silently, so both get an explicit contract and an explicit test.

### 6.1 Merge fields

* **Where substitution happens today, and still happens:** `renderCampaignHtml` assembles the HTML string (shell + body, or `buildTemplateHtml` output), then calls `replaceMergeFields(html, contact)` once per recipient, then `applyUtm`. Nothing about the new model moves that. The document never holds resolved values, and no value is ever substituted before serialization.
* **Serializer obligations** (each gets a fixture):
  * text and attribute values are escaped for `&`, `<`, `>` only — `{` and `}` pass through untouched;
  * a token inside a marked run stays inside that run: `{{firstName}}` bolded emits `<strong>{{firstName}}</strong>`, never `<strong>{{first</strong>Name}}`;
  * tokens in `button.attrs.href`, `button.attrs.text`, `image.attrs.href`, `image.attrs.alt` are preserved verbatim through `escapeHtmlAttribute`.
* **Editor obligations:** a "Merge field" slash command / toolbar menu inserts the token as **plain text in one text run** (listed from `EmailList.customFields` + `email`, `firstName`, `lastName`). It is not an atomic node — an atomic node would need its own serializer branch and its own survival rules; a text run survives everything for free.
* **Guard against split tokens:** `serializeEmailDocument` scans the emitted HTML for a `{{` with no matching `}}` before the next `<` and reports it, and the composer surfaces it as a warning (not a hard failure — a user may legitimately type `{{`). This is the cheap detector for the one failure mode the typed model introduces: a token divided across two nodes by a mark boundary.
* **Preview** keeps `SAMPLE_MERGE_CONTACT` (`buildCampaignPreviewHtml`), so the preview dialog shows real values and the canvas shows the raw token.

### 6.2 CID images

* `imageContentId(nodeId)` is unchanged (`img-<sanitized id>`), so part names stay human-readable and Resend's `content_id` / nodemailer's `cid` keep working.
* The serializer takes `{ cidMode: boolean }`. With `cidMode: true` (send), an `image` node whose `src` is a `data:` URL is emitted as `src="cid:img-<nodeId>"`; with `false` (editor canvas, preview dialog) the data URL is emitted as-is. This preserves today's `blockToHtml(block, preview)` behaviour exactly, and keeps preview honest: the preview shows the image because the data URL is right there, and the send swaps it for the CID reference.
* `collectDocumentAttachments` produces the matching parts: `{ filename: node.attrs.filename ?? "image.<ext>", content: base64, contentType: mime, cid: imageContentId(node.id) }`. The two derivations must agree by construction — both call `imageContentId(node.id)`, and both are covered by one test that asserts "a document with one inline image yields exactly one attachment with `cid: "img-<id>"` **and** a body whose `<img src>` is `cid:img-<id>`".
* Stable ids are the whole mechanism: ids are minted on insert, stored in the document, and never regenerated. Copy/paste must mint new ids (the editor's paste handler, not the serializer, is responsible); `validateDocument` rejects duplicates rather than papering over them.
* Files in `attachments[]` get no `cid` — they are attachments, not inline parts — and the existing `MAX_CAMPAIGN_ATTACHMENTS` / blocked-extension rules apply to them only.

## 7. Attachments and the file budget

Nothing about the limits changes; only the traversal does.

* **Constants stay:** 25 MB of base64 across files (`ATTACHMENT_TOTAL_MAX_BASE64_BYTES`), 40 MB encoded total (`EMAIL_TOTAL_MAX_ENCODED_BYTES`), 20 files (`MAX_CAMPAIGN_ATTACHMENTS`), 5 MB per file, 2 MB per inline image, and `BLOCKED_ATTACHMENT_EXTENSIONS` unchanged.
* **One traversal:** `walkDocument(document, visitor)` in `lib/email-document.ts` visits nodes depth-first and is the single place that knows how to reach a leaf. `serializeEmailDocument`, `collectDocumentAttachments` and `measureAttachmentBudget` all consume it, so a new nesting rule can never make the serializer and the budget disagree about what exists.
* **Budget inputs:** `measureAttachmentBudget(content: StoredContent, html: string)` sums (a) `content.attachments[].dataUrl` base64 lengths, (b) every `image` node with a `data:` src, and (c) `utf8ByteLength(html)` for the encoded total. `blockedFiles` is computed from every stored file's `filename` — the `attachments[]` entries *and* inline image nodes, which is what today's loop does (it checks `block.props.filename` for both `image` and `attachment` blocks). Dropping the image half of that check would be a silent loosening, since `isAllowedImageMime` validates the declared MIME and not the extension the user typed.
* **Where it is enforced:** unchanged call sites — the composer's pre-send gate (`attachmentProblems(measureAttachmentBudget(...))` before the confirm dialog) and `sendTestEmail`'s guard, which now takes `content` instead of `blocks`.
* **Column children are no longer a special case.** Today `blocksWithColumnChildren` exists because column children live inside a JSON string; with real nodes the recursive walk covers them, which removes a whole class of "we forgot the nested case" bug.

## 8. Removal list

Deletable once the rewrite lands, with no compatibility shim, because nothing legacy is read:

**Files:** `lib/columns.ts` (covered today by `lib/__tests__/attachments.test.ts` and `attachment-budget.test.ts`, which are rewritten, and by no dedicated columns test), `components/columns-block-editor.tsx` — plus `lib/templates.ts` if `templateContentFrom` moves into `lib/email-document.ts`.

**From `lib/email-builder.ts`** (the file itself is replaced by `lib/email-document.ts` + `lib/email-serialize.ts` + `lib/email-shell.ts`): `EditorBlock`, `BlockType`, `blockToHtml`, `columnsToHtml`, `columnChildrenHtml`, `isEmptyEditorHtml`, `editorPlainText`, `LEGACY_TEXT_SEED`, `EDITOR_ALLOWED_TAGS`, `EDITOR_ALLOWED_ATTR`, `sanitizeEditorHtml`, `FullHtmlOptions`/`buildFullHtml` (→ `buildEmailShell`). **Kept:** `sanitizeEmailHtml` (raw HTML nodes + signature), `escapeHtmlText`, `escapeHtmlAttribute`.

**From `lib/attachments.ts`:** `blocksWithColumnChildren`, `collectMailAttachments` (→ `collectDocumentAttachments`), `splitCampaignBlocks`, `mergeCampaignBlocks`, `CampaignBlock`, `listCampaignAttachments` (→ `listDocumentAttachments`). `AttachmentSummary`, `MailAttachment`, `AttachmentBudget`, `AttachmentProblem` and every constant and small helper stay.

**From the composer:** the block-type picker, the per-block move up/down buttons, `normalizeBlocks`, `blocksFromTemplate`, and the `blocks` state itself.

**Schemas and tests:** `editorBlockSchema`; `lib/__tests__/email-builder.test.ts`, `attachments.test.ts`, `attachment-budget.test.ts`, `preview.test.ts`, `validations.test.ts`, `operator.test.ts` and `test-send.test.ts` fixtures are rewritten against document fixtures — not relaxed. `delivery-channel.test.ts` is untouched (`planBatchRoute` keeps its signature). The route contract tests (`resend-routes`, `send-batch-route`, `smtp-routes`) keep their assertions and change only the payload envelope; if an assertion about behaviour needs weakening, the model is wrong.

**Not removed, deliberately:** the whole-document `html` mode and `lib/html-template.ts`; the `rawHtml` node (it is the reason a pasted Mailchimp table still survives); `components/rich-text-editor.tsx` (sender signature); every delivery-channel, segmentation and logging module.

## 9. Forward compatibility

* **Document format:** `DOC_VERSION = 1` today, with `migrateDocument()` as the read-side ladder (§4.3). Adding a node or attribute is a `DOC_VERSION` bump plus one migration function — never a Dexie bump.
* **Store:** `DB_SCHEMA_VERSION` **12 → 13**. `db.version(13)` declares the same store definitions with **no `.upgrade()` body**: `contentJson` is an unindexed optional string, so Dexie needs the version number only to record that the shape moved. No bulk conversion runs, by decision.
* **Rows written before v13** (`htmlContent` holding a block array, `templateMode: "blocks"` or absent): they are **not** migrated, not converted, and not dual-read. `parseStoredContent` returns `null` because there is no `contentJson` and the block array is not a document; the editor opens them as unreadable and offers a blank document; the send path refuses them with a clear message. Deleting them is optional — they are inert either way, and leaving them costs nothing while the data is still disposable. (This revision deliberately does not delete rows in an upgrade: an upgrade that destroys data is not reversible, and the decision authorises discarding campaigns, not silently deleting them.)
* **A build in the field seeing `templateMode: "document"`:** that build's union is `"blocks" | "html"`, so it resolves `newsletter.templateMode ?? "blocks"` to an unknown member and renders `htmlContent`, which is now empty for document campaigns. It shows an empty body; it does not corrupt anything. **We accept this explicitly**: we are in dev, there is no released audience to protect, and the alternative (writing a block projection alongside the document) is the dual-write the owner rejected. Say it out loud in the release notes rather than pretend it cannot happen.
* **A build in the field seeing an unknown `docVersion`:** same reasoning — but here the *newer* build is the one that must be defensive, so `migrateDocument` fails closed (returns `null`, editor refuses to open, send refuses). No downgrade path is written, and none is needed while the data is disposable.

## 10. Risks

Under the new premise the risk profile has shifted in two directions at once: **round-trip fidelity is essentially a non-issue** (there is no legacy content whose appearance must survive, and nothing is converted), while **Outlook output fidelity is a new top risk** because the serializer is ours end to end. The list below is ordered accordingly.

1. **Outlook output fidelity of our own serializer — now the highest risk.** It used to be somebody else's problem (the block pipeline). Now we own `document → HTML` end to end, and the parts most likely to be wrong are exactly the ones that only fail in the Word rendering engine: unequal-width columns inside a 600 px container, button padding, image `width` vs `max-width`, background colours on cells vs rows. Mitigation: (a) reuse `blockToHtml`/`columnsToHtml`'s markup *verbatim* for the node types that have an equivalent today, so the change is "same HTML, better source model", not "new HTML"; (b) a golden-HTML fixture suite asserting on the attributes that matter (tables not divs for rows, inline styles only, no flex/grid/custom properties, no `@media`-dependent layout); (c) if review says the output is worse, swap the serializer backend to MJML — a one-function change now that the document is canonical. **Unverified here:** I have no way to render Outlook in this environment; the fidelity claim is structural, not observed.
2. **`@react-email/editor` is young and moves fast** (first publish 2026-02-18; experimental → canary → 1.8.x within ten months; open issue #3949, filed 2026-11-30, documents missing runtime peer deps under strict pnpm installs: `happy-dom` for `/` , `@tiptap/extension-list` for `/extensions`, `@floating-ui/dom` for `/ui`). This risk is now **higher in consequence** than before, because the document is the stored format and a vendor schema change could force a `DOC_VERSION` migration. Mitigations: pin exact versions (no `^`), commit the lockfile, and — the important one — **the vendor's node names/attrs are adopted, not trusted**: `lib/email-document.ts` is the authority, our zod schema validates every read, and any vendor extension that drifts gets replaced by one of ours that emits the same JSON. The document stays mountable by any TipTap 3 surface, so an exit to bare TipTap costs the extension work only, not the data.
3. **Vendor-schema mismatch during the spike (unverified).** Whether `@react-email/editor`'s column extensions store equal widths, what attribute names it uses for button colours/padding, and whether its `StarterKit` can be configured down to our vocabulary are all **not verified**. The spike in §11 step 0 exists to answer this before the serializer is written; if the mismatch is large, the runner-up (bare TipTap) uses the same document and the same serializer, so the fallback is a UI swap.
4. **Bundle size.** `@react-email/editor` depends on `react-email@6.11.19`, whose `CodeBlock` ships every Prism grammar in one module; the vendor documents this as a known dev-time compile problem with a `pnpm patch` workaround. Separately, `@react-email/render` is documented at ~188 KB gzipped for a browser build — we **do not** import it (§3), which keeps our own serializer the only send-path code. Not measured in *this* project yet: build time and bundle delta are an open question to answer with one throwaway branch before committing.
5. **CSP, unverified specifics.** `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:` (verified in `electron/main/index.ts`) should be fine for a DOM-rendered editor using inline styles. Two things must be checked in the packaged build, not dev: (a) that the theme CSS contains no `@import`/`url(https://fonts…)`; (b) that the editor mounts in the document rather than an iframe (a `srcdoc` frame would need `frame-src`). Neither is confirmed here.
6. **Send-path regression risk is concentrated, not eliminated.** `blocks` → `content` changes six modules at once (`lib/validations.ts`, `lib/preview.ts`, the three handlers `resend-send.ts` / `resend-send-batch.ts` / `smtp-send-batch.ts`, plus the two callers `lib/test-send.ts` and `lib/sending-context.tsx`). Mitigation: one `storedContentSchema` shared by stored rows and request bodies, contract tests per route built from a single fixture envelope, and two explicit invariants asserted in tests — "inline image ⇒ exactly one `cid` part and a matching `<img src>`" and "merge token survives bolding, links and attributes". Preview and send must use the *same* serializer; if a preview looks right and the email looks wrong, that is the bug this rule is designed to expose.
7. **No legacy safety net.** A serializer bug now means a wrong email goes out, where previously the block path was at least a known quantity. The compensating control is that preview renders the identical code path, so the operator sees the bug before the audience does.
8. **No block drag-and-drop in `@react-email/editor`.** It ships slash commands, bubble menus and an inspector, not a block rail. Reordering is a product expectation we currently satisfy with up/down buttons; add drag handles with TipTap's drag-handle extension, or keep the up/down affordance for v1.
9. **Product expectation gap.** The user asked for "advanced WYSIWYG". This pick buys strong text/formatting/columns/buttons/images and a real inspector — but not a free-form canvas, absolute positioning or background sections. If a Mailchimp-style canvas is the actual bar, the honest answer is a commercial SDK, and none of the commercial ones survive the offline/CSP constraint.

Risks removed by dropping the migration: rich-text round-trip fidelity of legacy blocks, `blocksToDoc` lossy cases, "never write `htmlContent` for an unchanged legacy doc", legacy template conversion, and the whole class of bugs where a converted document diverges from the block JSON it was projected from. The forward-compatibility hazard does **not** go away with them — it just changes shape, from "unknown third member" to "renamed member", and §9 states the accepted consequence.

## 11. Implementation sketch

Reordered for the rewrite. Steps 1–2 are the critical path: the serializer is now the thing most likely to be wrong, and everything downstream consumes its output, so it is written and proven against fixtures before any UI exists. Sizes are rough; no code here.

0. **Spike, 1–2 days.** Mount `@react-email/editor` in a throwaway branch, dump the JSON for a document containing a 2-column row, an image, a button and a divider, and diff its node names/attrs against §4.1. Confirms or corrects risk 3, and measures build time and bundle delta (risk 4). Exit criterion: a mapping table "vendor node → our node" with no unresolved cells, or the decision to go bare TipTap.
1. **`lib/email-document.ts` (new, ~400 LOC).** Types, `DOC_VERSION`, zod schema, `createEmptyDocument`, `walkDocument`, `validateDocument` (ids, widths, depth, caps), `migrateDocument` (v1 identity), `parseStoredContent`, `templateContentFrom`. Pure, no React. Tests (new `lib/__tests__/email-document.test.ts`, ~300 LOC): one valid document per node type, malformed envelopes (bad version, duplicate ids, column widths not summing to 100, nesting violations, oversized image) each asserting a clean rejection.
2. **`lib/email-serialize.ts` + `lib/email-shell.ts` (new, ~350 LOC).** `serializeEmailDocument(doc, { cidMode })` and `buildEmailShell(bodyHtml, options)`, reusing `blockToHtml`'s markup for equivalent nodes. Tests (new `lib/__tests__/email-serialize.test.ts`, ~350 LOC): golden HTML per node, an Outlook-critical assertion set (row → `<table role="presentation">`, inline styles only, no `display:flex`, `cid:` substitution on/off), merge-token preservation fixtures, and one test asserting that the shell output for a known input is byte-identical to today's `buildFullHtml` output for the equivalent block arrangement.
3. **Attachments and budget (~150 LOC of edits + rewrites).** `collectDocumentAttachments`, `measureAttachmentBudget(content, html)`, keep `imageContentId`, keep the constant/blocked list; delete `blocksWithColumnChildren` and the split/merge helpers. Rewrite `attachments.test.ts` / `attachment-budget.test.ts` around document fixtures, including the nested-column case and the inline-image `cid` invariant.
4. **Send pipeline (~250 LOC).** `lib/validations.ts` (`storedContentSchema` in place of `editorBlockSchema`, `templateMode` enum), `lib/preview.ts` (`content`, `"document" | "html"`), `resend-send.ts`, `resend-send-batch.ts`, `smtp-send-batch.ts`, `test-send.ts`, `lib/sending-context.tsx`. Update the three route contract tests' payloads (`resend-routes`, `send-batch-route`, `smtp-routes`) plus `preview.test.ts`, `validations.test.ts` and `test-send.test.ts`, add the `document` mode case, and keep every existing assertion.
5. **Editor surface (~300 + ~450 LOC).** `lib/email-editor-extensions.ts` (vendor extensions bound to our node names/attrs; merge-field command; image upload → data URL with `IMAGE_MAX_BYTES`/`isAllowedImageMime`; `rawHtml` node with an "Edit HTML" dialog) and `components/email-editor.tsx` (provider, theme tokens, insert toolbar, reorder, `editable` for read-only campaigns). Tests for the upload guard and the merge-field insertion shape.
6. **Composer rewire (~350 LOC of edits in `components/newsletter-editor.tsx`).** Replace `blocks` state with `{ document, attachments }`; feed autosave/leave-guard/template/preview from it; delete the block rail. **Lands after the concurrent editor work merges** — another agent is in that file now.
7. **Store and plumbing (~120 LOC).** The `Newsletter` / `Template` type fields and the `TemplateMode` rename land with step 1 (everything else needs them to compile); this step adds `db.version(13)` with no upgrade body, plus `campaign-repository.ts`, `operator.ts` and the `backup.ts` normalizers, and one backup test asserting an old snapshot without `contentJson` restores without throwing.
8. **Removal and docs (~-700 LOC, ~60 LOC docs).** Delete §8's dead code and its tests; update `docs/architecture.md` ("Email composition", the data-model section) and `docs/campaigns.md` ("Compose surface") to describe the two modes and the document shape.

Rough total: **5–7 weeks** of focused work for the `@react-email/editor` route, of which about 45% is steps 1–2. The runner-up (bare TipTap) adds the node/menu/inspector work of step 5 — call it **7–9 weeks** — with no change to steps 1–4 and 6–8.

## 12. Open questions and unverified items

* Vendor node names, attributes and column width storage (step 0 answers this).
* Whether the vendor's column extensions can be limited to our 1–4 column model without forking them.
* Measured build time and renderer bundle delta in *this* project.
* Theme CSS: any remote `@import`/font URL, and whether the editor mounts in-document rather than in a frame.
* Outlook rendering of the new serializer's unequal-width rows — structurally reasoned, not observed; needs a manual check before the first real send.
