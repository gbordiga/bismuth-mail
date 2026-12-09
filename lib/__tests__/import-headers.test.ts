import { describe, expect, it } from "vitest"
import {
  IMPORT_HEADER_ALIASES,
  customFieldNameForColumn,
  guessImportMapping,
  headerTokens,
  matchImportRole,
  unmappedImportColumns,
} from "@/lib/import-headers"

describe("headerTokens", () => {
  it("drops punctuation and case so a header has one spelling", () => {
    expect(headerTokens("E-Mail Address (work)")).toEqual(["e", "mail", "address", "work"])
    expect(headerTokens("  First   Name ")).toEqual(["first", "name"])
    expect(headerTokens("")).toEqual([])
  })
})

describe("matchImportRole — the two false positives the old guess had", () => {
  it("does not read 'Mailing Address' as the email column", () => {
    // `h.includes("mail")` matched this, so a physical address became the address to mail.
    expect(headerTokens("Mailing Address")).toEqual(["mailing", "address"])
    expect(matchImportRole("Mailing Address")).toBeNull()
  })

  it("does not read 'First Purchase Date' as the first name", () => {
    // `h.includes("first")` matched this, so a date became "Ada".
    expect(matchImportRole("First Purchase Date")).toBeNull()
    expect(matchImportRole("First Name")).toBe("firstName")
    expect(matchImportRole("First")).toBe("firstName")
  })

  it("still recognises the headers a real export writes", () => {
    expect(matchImportRole("Email Address")).toBe("email")
    expect(matchImportRole("E-mail")).toBe("email")
    expect(matchImportRole("Last Name")).toBe("lastName")
    expect(matchImportRole("Surname")).toBe("lastName")
    expect(matchImportRole("Cognome")).toBe("lastName")
    expect(matchImportRole("Unsubscribed")).toBe("unsubscribed")
    expect(matchImportRole("Tags")).toBe("tags")
    // A generic export's status column is the subscribe state; the flag parser decides the rest.
    expect(matchImportRole("Status")).toBe("unsubscribed")
    expect(matchImportRole("Order Status")).toBeNull()
  })

  it("matches a multi-word alias inside a longer header, but a one-word alias only exactly", () => {
    // "Email Address" is specific enough to survive a qualifier.
    expect(matchImportRole("Email Address (primary)")).toBe("email")
    // "Mail" alone is not: "Mailing Address" must not claim the role.
    expect(IMPORT_HEADER_ALIASES.email).toContain("mail")
    expect(matchImportRole("Mailing Address")).toBeNull()
  })
})

describe("guessImportMapping", () => {
  it("assigns one role per column and leaves the ambiguous column unmapped", () => {
    const mapping = guessImportMapping(["Email", "Email Address", "First Name", "Mailing Address", "Tags"])
    // The exact "Email" wins the role; the second email-like column is not silently used.
    expect(mapping.email).toBe(0)
    expect(mapping.firstName).toBe(2)
    expect(mapping.tags).toBe(4)
    expect(Object.values(mapping)).not.toContain(1)
    expect(Object.values(mapping)).not.toContain(3)
  })

  it("maps the two false-positive columns as unmapped rather than to a wrong field", () => {
    const headers = ["Mailing Address", "First Purchase Date", "Email"]
    const mapping = guessImportMapping(headers)
    expect(mapping.email).toBe(2)
    expect(mapping.firstName).toBeUndefined()
    expect(unmappedImportColumns(headers, Object.values(mapping) as number[])).toEqual([0, 1])
  })

  it("prefers an exact header over a substring match", () => {
    const mapping = guessImportMapping(["Email Address (primary)", "Email"])
    // The qualified header only matches a run; the bare one is the alias itself, so it wins.
    expect(mapping.email).toBe(1)
  })
})

describe("unmappedImportColumns", () => {
  it("lists columns with a header that nothing reads, and skips blank headers", () => {
    expect(unmappedImportColumns(["Email", "", "Company", "Notes"], [0])).toEqual([2, 3])
    expect(unmappedImportColumns(["Email"], [0])).toEqual([])
  })

  it("does not report a column that became a custom field", () => {
    const headers = ["Email", "Company"]
    expect(unmappedImportColumns(headers, [0, 1])).toEqual([])
  })
})

describe("customFieldNameForColumn", () => {
  it("uses the header as the field name, collapsing whitespace", () => {
    expect(customFieldNameForColumn("  Company  Name ")).toBe("Company Name")
  })
})
