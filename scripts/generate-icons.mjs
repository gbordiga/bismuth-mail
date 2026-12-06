import { writeFileSync } from "node:fs"
import pngToIco from "png-to-ico"

const ico = await pngToIco("build/icon.png")
writeFileSync("build/icon.ico", ico)
