import { readFileSync } from "node:fs"
import { parseChangelog, type ChangelogData } from "@/lib/changelog-parser"

export function readChangelogFile(filePath: string): ChangelogData {
  return parseChangelog(readFileSync(filePath, "utf-8"))
}
