import { describe, expect, it } from "vitest"
import { LATEST_BACKUP_NAME } from "@/lib/folder-backup"

describe("folder backup", () => {
  it("writes a stable latest snapshot name", () => {
    expect(LATEST_BACKUP_NAME).toBe("bismuth-mail-latest.json")
  })
})
