import { describe, expect, it } from "vitest"
import { parseCSV, serializeCSV } from "@/lib/csv"
import { formatTagsCell, parseTagsCell } from "@/lib/tags"

describe("CSV tags", () => {
  it("parses a semicolon-separated tags cell and ignores duplicates", () => {
    expect(parseTagsCell(" vip ; VIP ; beta ;; ")).toEqual(["vip", "beta"])
    expect(formatTagsCell(["vip", "beta"])).toBe("vip; beta")
  })

  it("round-trips a tags column through CSV quoting", () => {
    const csv = serializeCSV([
      ["email", "tags"],
      ["a@b.com", "vip; beta"],
    ])
    const rows = parseCSV(csv)
    expect(rows[1][1]).toBe("vip; beta")
    expect(parseTagsCell(rows[1][1])).toEqual(["vip", "beta"])
  })
})
