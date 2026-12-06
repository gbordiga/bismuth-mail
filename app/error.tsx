"use client"

import { useEffect } from "react"
import { AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("Unhandled application error:", error)
  }, [error])

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-6">
      <div className="w-full max-w-xl rounded-sm border bg-card p-6 text-card-foreground">
        <div className="mb-4 flex items-center gap-2">
          <AlertTriangle className="size-5" aria-hidden="true" />
          <h2 className="page-title text-[1.65rem]">This page did not load</h2>
        </div>
        <p className="mb-5 text-sm text-muted-foreground">
          Try again. If it still fails, reload the page.
        </p>
        <div className="flex gap-3">
          <Button onClick={reset}>Try again</Button>
          <Button type="button" variant="outline" onClick={() => window.location.reload()}>
            Reload page
          </Button>
        </div>
      </div>
    </div>
  )
}
