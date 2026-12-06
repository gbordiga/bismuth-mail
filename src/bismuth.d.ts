import type { BismuthBridge } from "@/lib/desktop"

declare global {
  interface Window {
    bismuth?: BismuthBridge
  }
}

export {}
