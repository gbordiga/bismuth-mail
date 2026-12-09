import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { HashRouter } from "react-router"
import { Toaster } from "sonner"
import "@fontsource-variable/fraunces"
import "@fontsource/ibm-plex-sans/400.css"
import "@fontsource/ibm-plex-sans/500.css"
import "@fontsource/ibm-plex-sans/600.css"
import "@fontsource/ibm-plex-mono/400.css"
import "@fontsource/ibm-plex-mono/500.css"
import "./globals.css"
import { App } from "./App"
import { seedDevSample } from "@/lib/dev-seed"

if (import.meta.env.DEV) void seedDevSample()

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
    <Toaster position="bottom-right" theme="light" />
  </StrictMode>,
)
