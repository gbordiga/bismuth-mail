import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { HashRouter } from "react-router"
import { Toaster } from "sonner"
import { ThemeProvider } from "@/components/theme-provider"
import "@fontsource-variable/fraunces"
import "@fontsource/ibm-plex-sans/400.css"
import "@fontsource/ibm-plex-sans/500.css"
import "@fontsource/ibm-plex-sans/600.css"
import "@fontsource/ibm-plex-mono/400.css"
import "@fontsource/ibm-plex-mono/500.css"
import "@fontsource-variable/inter"
import "@fontsource-variable/dm-sans"
import "@fontsource-variable/outfit"
import "@fontsource-variable/space-grotesk"
import "@fontsource-variable/source-serif-4"
import "@fontsource-variable/lora"
import "@fontsource-variable/literata"
import "@fontsource-variable/jetbrains-mono"
import "@fontsource-variable/source-code-pro"
import "./globals.css"
import { App } from "./App"

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <HashRouter>
        <App />
      </HashRouter>
      <Toaster position="bottom-right" />
    </ThemeProvider>
  </StrictMode>,
)
