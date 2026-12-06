"use client"

import { usePathname } from "@/components/router-compat"
import { HardDrive, Mail, Server } from "lucide-react"
import { PageTab, PageTabs } from "@/components/page-layout"

const items = [
  { href: "/smtp", label: "SMTP", icon: Server },
  { href: "/senders", label: "Senders", icon: Mail },
  { href: "/backup", label: "Data", icon: HardDrive },
] as const

export function SettingsNav() {
  const pathname = usePathname()

  return (
    <PageTabs label="Settings">
      {items.map((item) => {
        const Icon = item.icon
        return (
          <PageTab key={item.href} href={item.href} active={pathname === item.href}>
            <Icon className="size-4" />
            {item.label}
          </PageTab>
        )
      })}
    </PageTabs>
  )
}
