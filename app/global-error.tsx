"use client"

import { useEffect } from "react"
import { AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("Fatal root error:", error)
  }, [error])

  return (
    <html lang="en">
      <body className="bg-background text-foreground">
        <main className="flex min-h-screen items-center justify-center px-6">
          <div className="w-full max-w-xl rounded-sm border bg-card p-6 text-card-foreground">
            <div className="mb-4 flex items-center gap-2">
              <AlertTriangle className="size-5" aria-hidden="true" />
              <h1 className="text-lg font-semibold">Bismuth did not start</h1>
            </div>
            <p className="mb-5 text-sm text-muted-foreground">
              Try again, or reload the page.
            </p>
            <div className="flex gap-3">
              <Button onClick={reset}>Try again</Button>
              <Button type="button" variant="outline" onClick={() => window.location.reload()}>
                Reload page
              </Button>
            </div>
          </div>
        </main>
      </body>
    </html>
  )
}
