import { db } from "@/lib/db"
import {
  createLeafNode,
  createStoredAttachment,
  createTextNode,
  serializeStoredContent,
  storedContentFrom,
  type ButtonNode,
  type HeadingNode,
  type ImageNode,
} from "@/lib/email-document"

const MARKER = "Example readers"
const TINY_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="

let started = false

async function inserted(write: Promise<unknown>): Promise<number> {
  const id = await write
  if (typeof id !== "number") throw new Error("Sample row was not saved")
  return id
}

/** Sample rows for local testing. Skips itself once the marker list exists. Dev only. */
export async function seedDevSample(): Promise<void> {
  if (started) return
  started = true
  const already = await db.emailLists.filter((list) => list.name === MARKER).first()
  if (already) return

  const now = new Date()
  const smtpId = await inserted(db.smtpConfigs.add({
    kind: "smtp",
    name: "Example SMTP",
    host: "127.0.0.1",
    port: 1025,
    secure: false,
    username: "example",
    password: "example",
    delayMs: 0,
    maxConnections: 2,
    createdAt: now,
  }))
  await db.smtpConfigs.add({
    kind: "resend",
    name: "Example Resend",
    host: "",
    port: 0,
    secure: true,
    username: "",
    password: "",
    delayMs: 0,
    maxConnections: 1,
    createdAt: now,
  })

  const senderId = await inserted(db.senders.add({
    name: "Ada Lovelace",
    email: "ada@example.com",
    replyTo: "ada@example.com",
    unsubscribeEmail: "unsub@example.com",
    postalAddress: "1 Example Street\nTurin",
    smtpConfigId: smtpId,
    signature: "<p>Ada Lovelace<br>Example press</p>",
    createdAt: now,
  }))

  const readersId = await inserted(db.emailLists.add({
    name: MARKER,
    description: "Sample list for trying the composer, segments and sends.",
    customFields: [
      { name: "plan", type: "text" },
      { name: "city", type: "text" },
    ],
    createdAt: now,
  }))
  const prospectsId = await inserted(db.emailLists.add({
    name: "Example prospects",
    description: "A second list, mostly pending.",
    customFields: [],
    createdAt: now,
  }))

  const people: Array<{
    listId: number
    email: string
    firstName: string
    lastName: string
    status: "subscribed" | "pending" | "unsubscribed" | "cleaned" | "archived"
    customData: Record<string, string>
  }> = [
    { listId: readersId, email: "ada@example.com", firstName: "Ada", lastName: "Lovelace", status: "subscribed", customData: { plan: "pro", city: "London" } },
    { listId: readersId, email: "grace@example.com", firstName: "Grace", lastName: "Hopper", status: "subscribed", customData: { plan: "pro", city: "New York" } },
    { listId: readersId, email: "alan@example.com", firstName: "Alan", lastName: "Turing", status: "subscribed", customData: { plan: "free", city: "Manchester" } },
    { listId: readersId, email: "katherine@example.com", firstName: "Katherine", lastName: "Johnson", status: "unsubscribed", customData: { plan: "pro", city: "Hampton" } },
    { listId: readersId, email: "bounced@example.com", firstName: "Bo", lastName: "Unced", status: "cleaned", customData: { plan: "free", city: "Nowhere" } },
    { listId: prospectsId, email: "pending@example.com", firstName: "Pat", lastName: "Pending", status: "pending", customData: {} },
    { listId: prospectsId, email: "archived@example.com", firstName: "Ari", lastName: "Archive", status: "archived", customData: {} },
    { listId: readersId, email: "linus@example.com", firstName: "Linus", lastName: "Torvalds", status: "subscribed", customData: { plan: "free", city: "Helsinki" } },
  ]
  await db.contacts.bulkAdd(
    people.map((person) => ({
      ...person,
      subscribedAt: now,
      unsubscribed: person.status === "unsubscribed",
      consent: { source: "manual", at: now, note: "dev sample" },
    })),
  )

  await db.contactTags.bulkAdd([
    { email: "ada@example.com", tag: "vip", createdAt: now },
    { email: "grace@example.com", tag: "vip", createdAt: now },
    { email: "alan@example.com", tag: "speaker", createdAt: now },
  ])
  await db.suppressedEmails.bulkAdd([
    { email: "bounced@example.com", reason: "bounced", createdAt: now },
    { email: "blocked@example.com", reason: "manual", createdAt: now },
  ])
  await db.segments.add({
    name: "Example pro readers",
    definition: JSON.stringify({ match: "all", conditions: [{ field: "custom.plan", op: "is", value: "pro" }] }),
    createdAt: now,
  })

  const heading = createLeafNode("heading") as HeadingNode
  heading.attrs = { level: 1, align: "center" }
  heading.content = [{ type: "text", text: "The monthly note" }]
  const body = createTextNode("")
  body.attrs = { align: "left", fontFamily: "Georgia, serif" }
  body.content = [
    { type: "text", text: "Hello ", marks: [{ type: "font", attrs: { family: "Georgia, serif" } }] },
    { type: "text", text: "readers", marks: [{ type: "bold" }, { type: "color", attrs: { color: "#dc2626" } }] },
    { type: "text", text: ". This draft is here so you can try fonts, colors and the button." },
  ]
  const image = createLeafNode("image") as ImageNode
  image.attrs = { src: TINY_PNG, alt: "Sample", align: "center", widthPx: 160, filename: "pixel.png", size: 70 }
  const button = createLeafNode("button") as ButtonNode
  button.attrs = { ...button.attrs, text: "Read the notes", href: "https://example.com/notes", align: "center" }
  const contentJson = serializeStoredContent(
    storedContentFrom({ type: "doc", content: [heading, body, image, button] }, [
      createStoredAttachment({
        filename: "notes.txt",
        mimeType: "text/plain",
        size: 11,
        dataUrl: "data:text/plain;base64,U2FtcGxlIG5vdGU=",
      }),
    ]),
  )

  await db.newsletters.add({
    name: "Example draft",
    subject: "Hello {{firstName}}",
    preheader: "A sample you can edit",
    htmlContent: "",
    contentJson,
    senderId,
    listIds: [readersId],
    segmentId: null,
    utmEnabled: false,
    status: "draft",
    run: 0,
    sentAt: null,
    createdAt: now,
    templateMode: "document",
  })

  const sentId = await inserted(db.newsletters.add({
    name: "Example sent",
    subject: "Last month",
    preheader: "",
    htmlContent: "",
    contentJson: serializeStoredContent(storedContentFrom({ type: "doc", content: [createTextNode("Already sent.")] })),
    senderId,
    listIds: [readersId],
    segmentId: null,
    utmEnabled: true,
    status: "sent_with_errors",
    run: 0,
    sentAt: now,
    createdAt: now,
    templateMode: "document",
  }))

  await db.sendLogs.bulkAdd([
    { newsletterId: sentId, run: 0, contactEmail: "ada@example.com", contactName: "Ada Lovelace", status: "sent", attempt: 1, sentAt: now, providerMessageId: "sample-1" },
    { newsletterId: sentId, run: 0, contactEmail: "grace@example.com", contactName: "Grace Hopper", status: "sent", attempt: 1, sentAt: now, providerMessageId: "sample-2" },
    { newsletterId: sentId, run: 0, contactEmail: "alan@example.com", contactName: "Alan Turing", status: "failed", attempt: 2, error: "Mailbox full", sentAt: null },
  ])

  await db.templates.add({
    name: "Example template",
    subject: "Template {{firstName}}",
    preheader: "Saved layout",
    htmlContent: "",
    contentJson: serializeStoredContent(storedContentFrom({ type: "doc", content: [createTextNode("Start from this template.")] })),
    createdAt: now,
  })
}
