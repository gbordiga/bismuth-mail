import { describe, expect, it } from "vitest"
import { isGoogleDriveExperimentalEnabled } from "@/lib/google-auth"
import { DRIVE_FOLDER_NAME, DRIVE_LATEST_NAME } from "@/lib/google-drive-backup"

describe("google drive backup constants", () => {
  it("uses a stable app folder and rolling backup filename", () => {
    expect(DRIVE_FOLDER_NAME).toBe("Bismuth Mail")
    expect(DRIVE_LATEST_NAME).toBe("bismuth-mail-latest.json")
  })

  it("exposes the experimental gate from NODE_ENV", () => {
    expect(typeof isGoogleDriveExperimentalEnabled()).toBe("boolean")
    expect(isGoogleDriveExperimentalEnabled()).toBe(process.env.NODE_ENV === "development")
  })
})
