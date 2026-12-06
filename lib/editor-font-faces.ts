import {
  DM_Sans,
  Inter,
  JetBrains_Mono,
  Literata,
  Lora,
  Outfit,
  Source_Code_Pro,
  Source_Serif_4,
  Space_Grotesk,
} from "next/font/google"

/** Self-hosted OFL faces for compose preview (Fraunces / Plex already on the shell). */
export const editorInter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-editor-inter",
  display: "swap",
})

export const editorDmSans = DM_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-editor-dm-sans",
  display: "swap",
})

export const editorOutfit = Outfit({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-editor-outfit",
  display: "swap",
})

export const editorSpaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-editor-space-grotesk",
  display: "swap",
})

export const editorSourceSerif = Source_Serif_4({
  subsets: ["latin"],
  weight: ["400", "600"],
  style: ["normal", "italic"],
  variable: "--font-editor-source-serif",
  display: "swap",
})

export const editorLora = Lora({
  subsets: ["latin"],
  weight: ["400", "600"],
  style: ["normal", "italic"],
  variable: "--font-editor-lora",
  display: "swap",
})

export const editorLiterata = Literata({
  subsets: ["latin"],
  weight: ["400", "600"],
  style: ["normal", "italic"],
  variable: "--font-editor-literata",
  display: "swap",
})

export const editorJetbrains = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "600"],
  variable: "--font-editor-jetbrains",
  display: "swap",
})

export const editorSourceCode = Source_Code_Pro({
  subsets: ["latin"],
  weight: ["400", "600"],
  variable: "--font-editor-source-code",
  display: "swap",
})

export const editorFontVariableClassName = [
  editorInter.variable,
  editorDmSans.variable,
  editorOutfit.variable,
  editorSpaceGrotesk.variable,
  editorSourceSerif.variable,
  editorLora.variable,
  editorLiterata.variable,
  editorJetbrains.variable,
  editorSourceCode.variable,
].join(" ")
