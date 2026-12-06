"use client"

import { useState, useEffect, useCallback } from "react"
import { Link, useRouter } from "@/components/router-compat"
import { db, type Sender, type SmtpConfig } from "@/lib/db"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Plus, Pencil, Trash2, Mail, Copy, Server, MoreHorizontal, SlidersHorizontal } from "lucide-react"
import { Page, PageEmpty, PageHeader, PageList, PageListHeader, PageRow } from "@/components/page-layout"
import { SettingsNav } from "@/components/settings-nav"
import { toast } from "sonner"
import { RichTextEditor } from "@/components/rich-text-editor"
import { isValidEmail, normalizeEmail } from "@/lib/email"
import { copyName } from "@/lib/operator"
import { useDbQuery } from "@/hooks/use-db-table"

const emptySender: Omit<Sender, "id" | "createdAt"> = {
  name: "",
  email: "",
  replyTo: "",
  unsubscribeEmail: "",
  postalAddress: "",
  smtpConfigId: 0,
  signature: "",
}

export function SenderSection() {
  const router = useRouter()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null)
  const [form, setForm] = useState(emptySender)

  const loadSetup = useCallback(async () => {
    const [allSenders, allSmtp] = await Promise.all([
      db.senders.orderBy("createdAt").reverse().toArray(),
      db.smtpConfigs.toArray(),
    ])
    return { senders: allSenders, smtpConfigs: allSmtp }
  }, [])

  const { data, reload, error } = useDbQuery(loadSetup, { senders: [] as Sender[], smtpConfigs: [] as SmtpConfig[] })
  const senders = data.senders
  const smtpConfigs = data.smtpConfigs

  useEffect(() => {
    if (error) toast.error(`Could not load senders: ${error}`)
  }, [error])

  function openCreate() {
    setEditingId(null)
    setForm({ ...emptySender, smtpConfigId: smtpConfigs[0]?.id ?? 0 })
    setDialogOpen(true)
  }

  function openEdit(sender: Sender) {
    setEditingId(sender.id!)
    setForm({
      name: sender.name,
      email: sender.email,
      replyTo: sender.replyTo,
      unsubscribeEmail: sender.unsubscribeEmail || "",
      postalAddress: sender.postalAddress ?? "",
      smtpConfigId: sender.smtpConfigId,
      signature: sender.signature,
    })
    setDialogOpen(true)
  }

  async function handleSave() {
    if (!form.name.trim() || !form.email.trim() || !form.smtpConfigId) {
      toast.error("Name, email, and a delivery connection are required")
      return
    }
    if (!isValidEmail(form.email)) {
      toast.error("Sender email is not valid")
      return
    }
    if (form.replyTo.trim() && !isValidEmail(form.replyTo)) {
      toast.error("Reply-to email is not valid")
      return
    }
    if (form.unsubscribeEmail.trim() && !isValidEmail(form.unsubscribeEmail)) {
      toast.error("Unsubscribe email is not valid")
      return
    }
    const payload = {
      ...form,
      name: form.name.trim(),
      email: normalizeEmail(form.email),
      unsubscribeEmail: form.unsubscribeEmail.trim() ? normalizeEmail(form.unsubscribeEmail) : "",
      replyTo: form.replyTo.trim() ? normalizeEmail(form.replyTo) : "",
      postalAddress: form.postalAddress.trim(),
    }
    if (editingId) {
      await db.senders.update(editingId, payload)
      toast.success("Sender updated")
    } else {
      await db.senders.add({ ...payload, createdAt: new Date() })
      toast.success("Sender created", {
        action: { label: "Add a list", onClick: () => router.push("/lists") },
      })
    }
    setDialogOpen(false)
    void reload()
  }

  async function handleDelete(id: number) {
    const nlCount = await db.newsletters.filter((nl) => nl.senderId === id).count()
    if (nlCount > 0) {
      toast.error(`Cannot delete: this sender is used by ${nlCount} campaign(s)`)
      return
    }
    setPendingDeleteId(id)
  }

  async function confirmDelete() {
    if (!pendingDeleteId) return
    const id = pendingDeleteId
    setPendingDeleteId(null)
    await db.senders.delete(id)
    toast.success("Sender deleted")
    void reload()
  }

  async function handleDuplicate(sender: Sender) {
    const { id: _id, ...rest } = sender
    await db.senders.add({
      ...rest,
      name: copyName(sender.name),
      postalAddress: sender.postalAddress ?? "",
      createdAt: new Date(),
    })
    toast.success(`Duplicated "${sender.name}"`)
    void reload()
  }

  function getSmtpName(id: number) {
    return smtpConfigs.find((s) => s.id === id)?.name ?? "Unknown"
  }

  return (
    <Page>
      <PageHeader
        title="Settings"
        tabs={<SettingsNav />}
        actions={
          <Button onClick={openCreate} disabled={smtpConfigs.length === 0}>
            <Plus className="size-4" />
            Add Sender
          </Button>
        }
      />

      {smtpConfigs.length === 0 ? (
        <PageEmpty
          title="No delivery connection yet"
          description="Configure an SMTP server or connect Resend before creating senders."
          action={
            <Button asChild variant="outline">
              <Link href="/smtp">
                <Server className="size-4" />
                Set up SMTP
              </Link>
            </Button>
          }
        />
      ) : senders.length === 0 ? (
        <PageEmpty
          title="No senders yet"
          description="Add a From identity with name, email, and signature."
          action={
            <Button onClick={openCreate}>
              <Plus className="size-4" />
              Add Sender
            </Button>
          }
        />
      ) : (
        <PageList>
          <PageListHeader>
            <span className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">Name</span>
            <span className="hidden w-[14rem] shrink-0 sm:block">Email</span>
            <span className="hidden w-[10rem] shrink-0 sm:block">Delivery</span>
            <span className="size-9 shrink-0" />
          </PageListHeader>
          {senders.map((sender) => {
            const delivery = getSmtpName(sender.smtpConfigId)
            return (
              <PageRow key={sender.id}>
                <Mail className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <button
                  type="button"
                  className="list-row-button"
                  aria-label={`Edit ${sender.name}`}
                  onClick={() => openEdit(sender)}
                >
                  <span className="block truncate text-sm font-medium">{sender.name}</span>
                  <span className="block truncate text-sm text-muted-foreground sm:hidden">
                    {sender.email}
                    {" · "}
                    {delivery}
                  </span>
                </button>
                <span className="hidden w-[14rem] shrink-0 truncate font-mono text-xs text-muted-foreground sm:block">
                  {sender.email}
                </span>
                <span className="hidden w-[10rem] shrink-0 truncate text-sm text-muted-foreground sm:block">
                  {delivery}
                </span>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label={`Actions for ${sender.name}`}>
                      <MoreHorizontal className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => openEdit(sender)}>
                      <Pencil className="size-4" />
                      Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => void handleDuplicate(sender)}>
                      <Copy className="size-4" />
                      Duplicate
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => void handleDelete(sender.id!)}>
                      <Trash2 className="size-4" />
                      Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </PageRow>
            )
          })}
        </PageList>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
          <DialogHeader className="shrink-0 space-y-1 border-b px-5 py-4 text-left">
            <DialogTitle className="font-display text-xl tracking-[-0.02em]">
              {editingId ? "Edit sender" : "New sender"}
            </DialogTitle>
            <DialogDescription>The From identity recipients see when you send.</DialogDescription>
          </DialogHeader>

          <div className="grid min-h-0 gap-4 overflow-y-auto px-5 py-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5 sm:col-span-1">
                <Label htmlFor="sender-name">Name</Label>
                <Input
                  id="sender-name"
                  placeholder="Ada from Bismuth"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  autoFocus={!editingId}
                />
              </div>
              <div className="grid gap-1.5 sm:col-span-1">
                <Label htmlFor="sender-email">Email</Label>
                <Input
                  id="sender-email"
                  type="email"
                  placeholder="ada@company.com"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </div>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="sender-smtp">Delivery</Label>
              <Select
                value={form.smtpConfigId ? String(form.smtpConfigId) : undefined}
                onValueChange={(v) => setForm({ ...form, smtpConfigId: parseInt(v) })}
              >
                <SelectTrigger id="sender-smtp" className="w-full">
                  <SelectValue placeholder="Choose a connection" />
                </SelectTrigger>
                <SelectContent>
                  {smtpConfigs.map((c) => (
                    <SelectItem key={c.id} value={String(c.id)}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-1.5">
              <Label>Signature</Label>
              <RichTextEditor
                value={form.signature}
                onChange={(html) => setForm({ ...form, signature: html })}
                placeholder="Optional signature under each message…"
                minHeight="100px"
                maxHeight="180px"
              />
            </div>
          </div>

          <DialogFooter className="shrink-0 gap-2 border-t bg-muted/20 px-5 py-3 sm:justify-between">
            <Popover>
              <PopoverTrigger asChild>
                <Button type="button" variant="ghost" size="sm" className="mr-auto">
                  <SlidersHorizontal className="size-4" />
                  Options
                  {(form.replyTo.trim() || form.unsubscribeEmail.trim() || form.postalAddress.trim()) && (
                    <span className="size-1.5 rounded-full bg-primary" aria-hidden />
                  )}
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                className="w-80 space-y-3 p-4"
                onOpenAutoFocus={(event) => {
                  event.preventDefault()
                  document.getElementById("sender-reply")?.focus()
                }}
              >
                <div className="grid gap-1.5">
                  <Label htmlFor="sender-reply" className="text-sm font-normal text-muted-foreground">
                    Reply-To
                  </Label>
                  <Input
                    id="sender-reply"
                    type="email"
                    placeholder="Defaults to From email"
                    value={form.replyTo}
                    onChange={(e) => setForm({ ...form, replyTo: e.target.value })}
                    className="h-9"
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="sender-unsub" className="text-sm font-normal text-muted-foreground">
                    Unsubscribe email
                  </Label>
                  <Input
                    id="sender-unsub"
                    type="email"
                    placeholder="Defaults to From email"
                    value={form.unsubscribeEmail}
                    onChange={(e) => setForm({ ...form, unsubscribeEmail: e.target.value })}
                    className="h-9"
                  />
                  <p className="text-xs text-muted-foreground">Used for the mailto unsubscribe link in the footer.</p>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="sender-postal" className="text-sm font-normal text-muted-foreground">
                    Postal address
                  </Label>
                  <Textarea
                    id="sender-postal"
                    rows={2}
                    placeholder="Company, street, city"
                    value={form.postalAddress}
                    onChange={(e) => setForm({ ...form, postalAddress: e.target.value })}
                    className="min-h-[4rem] resize-none"
                  />
                </div>
              </PopoverContent>
            </Popover>
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button onClick={() => void handleSave()}>{editingId ? "Save" : "Add"}</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={pendingDeleteId !== null} onOpenChange={(open) => !open && setPendingDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete sender?</AlertDialogTitle>
            <AlertDialogDescription>
              This sender will be permanently removed. Campaigns already linked to this sender must be updated first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={confirmDelete}
            >
              Delete sender
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  )
}
