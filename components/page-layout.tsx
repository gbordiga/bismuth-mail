"use client"

import { Link } from "@/components/router-compat"
import type { MouseEvent, ReactNode } from "react"
import { ArrowLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("page", className)}>{children}</div>
}

export function PageHeader({
  title,
  description,
  actions,
  meta,
  tabs,
  backHref,
  backLabel = "Back",
  onBack,
}: {
  title?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  meta?: ReactNode
  tabs?: ReactNode
  backHref?: string
  backLabel?: string
  onBack?: (event: MouseEvent<HTMLAnchorElement | HTMLButtonElement>) => void
}) {
  const backClass = "-ml-2 h-8 px-2 text-muted-foreground"
  return (
    <header className="page-header">
      {backHref ? (
        <Button variant="ghost" size="sm" className={cn(backClass, "w-fit")} asChild>
          <Link href={backHref} onClick={onBack}>
            <ArrowLeft className="size-4" />
            {backLabel}
          </Link>
        </Button>
      ) : onBack ? (
        <Button type="button" variant="ghost" size="sm" className={cn(backClass, "w-fit")} onClick={onBack}>
          <ArrowLeft className="size-4" />
          {backLabel}
        </Button>
      ) : null}
      {(title || meta || actions) && (
        <div className="page-header-row">
          <div className="page-heading">
            {title ? <h2 className="page-title">{title}</h2> : null}
            {meta}
          </div>
          {actions ? <div className="page-actions">{actions}</div> : null}
        </div>
      )}
      {description ? <p className="page-description">{description}</p> : null}
      {tabs}
    </header>
  )
}

export function PageBar({ start, actions }: { start?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-header-row">
      <div className="page-heading">{start}</div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </div>
  )
}

export function PageTabs({ label, children }: { label: string; children: ReactNode }) {
  return (
    <nav className="page-tabs" aria-label={label}>
      {children}
    </nav>
  )
}

export function PageTab({
  active,
  href,
  onClick,
  children,
  disabled,
}: {
  active?: boolean
  href?: string
  onClick?: (event: MouseEvent<HTMLAnchorElement | HTMLButtonElement>) => void
  children: ReactNode
  disabled?: boolean
}) {
  const className = cn(
    "page-tab",
    active ? "page-tab-active" : "page-tab-inactive",
    disabled && "pointer-events-none opacity-40",
  )
  if (href && !disabled) {
    return (
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        className={className}
        onClick={onClick}
      >
        {children}
      </Link>
    )
  }
  if (disabled) {
    return (
      <span aria-disabled="true" className={className}>
        {children}
      </span>
    )
  }
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      className={className}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

export function PageToolbar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("page-toolbar", className)}>{children}</div>
}

export function PageList({ children, className }: { children: ReactNode; className?: string }) {
  return <ul className={cn("list-surface", className)}>{children}</ul>
}

export function PageListHeader({
  children,
  className,
  hiddenOnMobile = false,
}: {
  children: ReactNode
  className?: string
  /** Hide column labels on small screens when rows stack vertically */
  hiddenOnMobile?: boolean
}) {
  return (
    <li
      className={cn("list-header flex", hiddenOnMobile && "hidden sm:flex", className)}
      aria-hidden="true"
    >
      {children}
    </li>
  )
}

export function PageRow({ children, className }: { children: ReactNode; className?: string }) {
  return <li className={cn("list-row", className)}>{children}</li>
}

export function PageEmpty({
  title,
  description,
  action,
}: {
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="page-panel">
      <div className="empty-state">
        <p className="empty-state-title">{title}</p>
        {description ? <p className="empty-state-description">{description}</p> : null}
        {action}
      </div>
    </div>
  )
}
