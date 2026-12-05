import { serializeColumnsContent, type ColumnChildBlock } from "@/lib/columns"
import type { EditorBlock } from "@/lib/email-builder"

export interface TemplateSeed {
  name: string
  subject: string
  preheader: string
  htmlContent: string
}

const SERIF = "Georgia,'Iowan Old Style','Palatino Linotype',Palatino,serif"
const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif"

const STANDARD_BLOCK_TYPES = new Set(["text", "image", "button", "divider", "columns"])

function textBlock(id: string, content: string): EditorBlock {
  return { id, type: "text", content, props: {} }
}

function imageBlock(id: string, src: string, alt: string): EditorBlock {
  return { id, type: "image", content: src, props: { alt, width: "100%", align: "center" } }
}

function buttonBlock(id: string, label: string, href: string, bgColor: string, textColor: string): EditorBlock {
  return { id, type: "button", content: label, props: { href, bgColor, textColor, align: "left" } }
}

function kicker(text: string, color: string, font: string): string {
  return `<p style="margin:0 0 18px;font-family:${font};font-size:12px;line-height:1.4;letter-spacing:0.16em;text-transform:uppercase;color:${color};">${text}</p>`
}

function headline(text: string, color: string, font: string, size: string): string {
  return `<h1 style="margin:0 0 16px;font-family:${font};font-size:${size};line-height:1.08;font-weight:500;color:${color};">${text}</h1>`
}

function deck(text: string, color: string): string {
  return `<p style="margin:0 0 22px;font-family:${SERIF};font-size:20px;line-height:1.45;font-style:italic;color:${color};">${text}</p>`
}

function paragraph(text: string, color: string, font: string): string {
  return `<p style="margin:0 0 16px;font-family:${font};font-size:17px;line-height:1.65;color:${color};">${text}</p>`
}

function columnChild(
  id: string,
  type: ColumnChildBlock["type"],
  content: string,
  props: Record<string, string> = {},
): ColumnChildBlock {
  return { id, type, content, props }
}

const eveningNote: EditorBlock[] = [
  imageBlock("evening-paper", "/templates/paper-grain.png", "Soft paper grain"),
  textBlock(
    "evening-copy",
    [
      kicker("Evening note", "#7A3040", SERIF),
      headline("The late train", "#1c1917", SERIF, "40px"),
      deck("It was only twenty minutes, and still the room rearranged itself.", "#57534e"),
      paragraph(
        "The board changed without a sound. People looked up, then down, then at the same page they had already finished.",
        "#1c1917",
        SERIF,
      ),
      paragraph(
        "I keep thinking about the ones who did not check. They were already where they meant to be: a coffee going cold, a sentence left open.",
        "#1c1917",
        SERIF,
      ),
      `<p style="margin:8px 0 0;font-family:${SERIF};font-size:17px;line-height:1.65;color:#1c1917;">— M.</p>`,
    ].join(""),
  ),
]

const fieldNotebook: EditorBlock = {
  id: "field-notebook",
  type: "columns",
  content: serializeColumnsContent({
    left: [
      columnChild(
        "field-copy",
        "text",
        [
          kicker("In stock", "#1F4D3A", SANS),
          headline("Field notebook", "#14261e", SANS, "32px"),
          paragraph(
            "Cloth cover, green thread, 192 blank pages. Printed again after a year away. Ships Friday from the workshop.",
            "#1c1917",
            SANS,
          ),
        ].join(""),
      ),
      columnChild("field-button", "button", "Reserve one", {
        href: "https://example.com/field-notebook",
        bgColor: "#1F4D3A",
        textColor: "#f7f4ef",
        align: "left",
      }),
    ],
    right: [
      columnChild("field-mark", "image", "/templates/field-mark.png", {
        alt: "Pale green circle on warm paper",
        width: "100%",
        align: "center",
      }),
    ],
  }),
  props: {},
}

const northRoom: EditorBlock[] = [
  imageBlock("north-wash", "/templates/north-room.png", "Quiet blue wash"),
  textBlock(
    "north-copy",
    [
      kicker("18 June · 7 pm", "#7A3040", SERIF),
      headline("The north room", "#1c1917", SERIF, "40px"),
      paragraph(
        "Twenty chairs, three short pieces, and a conversation if anyone wants one. Doors at 6:40. We will not record it.",
        "#1c1917",
        SERIF,
      ),
    ].join(""),
  ),
  buttonBlock("north-button", "Save a seat", "https://example.com/north-room", "#7A3040", "#f7f4ef"),
]

const weeksMargin: EditorBlock[] = [
  textBlock(
    "weeks-copy",
    [
      kicker("This week", "#1E3A5F", SANS),
      headline("Three things, nothing else", "#142033", SANS, "32px"),
      paragraph("A coastal map, redrawn after the storm. Four harbors, and the pier that is gone.", "#1c1917", SANS),
      paragraph("A letter from 1911 about a garden that would not take.", "#1c1917", SANS),
      paragraph("Nine minutes of film: a kitchen at dusk, no narration.", "#1c1917", SANS),
    ].join(""),
  ),
  { id: "weeks-rule", type: "divider", content: "", props: { color: "#e7e5e4", thickness: "1" } },
  buttonBlock("weeks-button", "Read the archive", "https://example.com/archive", "#1E3A5F", "#f7f5f2"),
]

export const DEFAULT_TEMPLATE_SEEDS: TemplateSeed[] = [
  {
    name: "Evening note",
    subject: "The late train",
    preheader: "A short note on waiting rooms and unfinished sentences.",
    htmlContent: JSON.stringify(eveningNote),
  },
  {
    name: "Field notebook",
    subject: "The field notebook is back",
    preheader: "Cloth cover, 192 pages, shipping Friday.",
    htmlContent: JSON.stringify([fieldNotebook]),
  },
  {
    name: "North room",
    subject: "Thursday, the north room",
    preheader: "Twenty seats. Doors at 6:40. Nothing recorded.",
    htmlContent: JSON.stringify(northRoom),
  },
  {
    name: "Week's margin",
    subject: "Three things, nothing else",
    preheader: "A map, a letter, and a nine-minute film.",
    htmlContent: JSON.stringify(weeksMargin),
  },
]

export function missingTemplateSeeds(
  existingNames: Iterable<string>,
  seeds: readonly TemplateSeed[] = DEFAULT_TEMPLATE_SEEDS,
): TemplateSeed[] {
  const names = new Set(existingNames)
  return seeds.filter((seed) => !names.has(seed.name))
}

export function isStandardTemplateContent(htmlContent: string): boolean {
  let blocks: EditorBlock[]
  try {
    blocks = JSON.parse(htmlContent) as EditorBlock[]
  } catch {
    return false
  }
  if (!Array.isArray(blocks) || blocks.length === 0) return false
  return blocks.every((block) => {
    if (!block || typeof block.type !== "string" || !STANDARD_BLOCK_TYPES.has(block.type)) return false
    if (block.type !== "columns") return true
    try {
      const columns = JSON.parse(block.content) as { left?: { type?: string }[]; right?: { type?: string }[] }
      const children = [...(columns.left ?? []), ...(columns.right ?? [])]
      return children.every((child) => child.type === "text" || child.type === "image" || child.type === "button")
    } catch {
      return false
    }
  })
}
