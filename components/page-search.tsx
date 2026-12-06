"use client"

import { Search } from "lucide-react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

export function PageSearch({
  value,
  onChange,
  placeholder = "Search",
  ariaLabel = "Search",
  className,
  inputClassName,
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  ariaLabel?: string
  className?: string
  inputClassName?: string
  iconClassName?: string
}) {
  return (
    <div className={cn("search-field", className)}>
      <Search className="search-field-icon" aria-hidden />
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={cn("pl-9", inputClassName)}
        aria-label={ariaLabel}
      />
    </div>
  )
}
