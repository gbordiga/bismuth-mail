"use client"

import { useState, useEffect, useCallback } from "react"
import { db, type Sender, type SmtpConfig } from "@/lib/db"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardDescription, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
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
import { Plus, Pencil, Trash2, Mail, Copy } from "lucide-react"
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
    if (!form.name || !form.email || !form.smtpConfigId || !form.unsubscribeEmail) {
      toast.error("Please fill in name, email, unsubscribe email, and select an SMTP server")
      return
    }
    if (!isValidEmail(form.email) || !isValidEmail(form.unsubscribeEmail)) {
      toast.error("Sender email and unsubscribe email must be valid")
      return
    }
    if (form.replyTo && !isValidEmail(form.replyTo)) {
      toast.error("Reply-to email is not valid")
      return
    }
    const payload = {
      ...form,
      email: normalizeEmail(form.email),
      unsubscribeEmail: normalizeEmail(form.unsubscribeEmail),
      replyTo: form.replyTo ? normalizeEmail(form.replyTo) : "",
      postalAddress: form.postalAddress ?? "",
    }
    if (editingId) {
      await db.senders.update(editingId, payload)
      toast.success("Sender updated")
    } else {
      await db.senders.add({ ...payload, createdAt: new Date() })
      toast.success("Sender created")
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
    <div className="content-area">
      <div className="section-header">
        <div>
          <h2 className="section-title">Senders</h2>
          <p className="section-description">Create sender identities with custom signatures</p>
        </div>
        <Button onClick={openCreate} disabled={smtpConfigs.length === 0}>
          <Plus className="mr-2 size-4" />
          Add Sender
        </Button>
      </div>

      {smtpConfigs.length === 0 && (
        <Card>
          <CardContent className="py-6">
            <p className="text-center text-sm text-muted-foreground">
              Configure at least one SMTP server before creating senders.
            </p>
          </CardContent>
        </Card>
      )}

      {senders.length === 0 && smtpConfigs.length > 0 ? (
        <Card>
          <CardContent className="empty-state">
            <div className="empty-state-icon">
              <Mail className="size-7" />
            </div>
            <CardTitle className="empty-state-title">No senders configured</CardTitle>
            <CardDescription className="empty-state-description">
              Add a sender identity with name, email, and signature
            </CardDescription>
            <Button onClick={openCreate}>
              <Plus className="mr-2 size-4" />
              Add Sender
            </Button>
          </CardContent>
        </Card>
      ) : (
        senders.length > 0 && (
          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Reply-To</TableHead>
                    <TableHead>SMTP Server</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {senders.map((sender) => (
                    <TableRow key={sender.id}>
                      <TableCell className="font-medium">{sender.name}</TableCell>
                      <TableCell className="font-mono text-xs">{sender.email}</TableCell>
                      <TableCell className="font-mono text-xs">{sender.replyTo || "Same"}</TableCell>
                      <TableCell>{getSmtpName(sender.smtpConfigId)}</TableCell>
                      <TableCell className="text-right">
                        <TooltipProvider>
                          <div className="flex items-center justify-end gap-1">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label="Edit sender"
                                  onClick={() => openEdit(sender)}
                                >
                                  <Pencil className="size-4" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Edit sender</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label="Duplicate sender"
                                  onClick={() => void handleDuplicate(sender)}
                                >
                                  <Copy className="size-4" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Duplicate sender</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label="Delete sender"
                                  onClick={() => handleDelete(sender.id!)}
                                >
                                  <Trash2 className="size-4 text-destructive" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Delete sender</TooltipContent>
                            </Tooltip>
                          </div>
                        </TooltipProvider>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="flex max-h-[90vh] flex-col overflow-hidden sm:max-w-2xl">
          <DialogHeader className="shrink-0">
            <DialogTitle>{editingId ? "Edit" : "New"} Sender</DialogTitle>
            <DialogDescription>Configure the sender identity that recipients will see</DialogDescription>
          </DialogHeader>
          <div className="grid min-h-0 gap-4 overflow-y-auto py-2">
            <div className="grid gap-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Identity</p>
            </div>
            <div className="rounded-lg border bg-muted/20 p-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="sender-name">Sender Name *</Label>
                  <Input
                    id="sender-name"
                    placeholder="e.g. John from Company"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="sender-email">Sender Email *</Label>
                  <Input
                    id="sender-email"
                    type="email"
                    placeholder="john@company.com"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                  />
                </div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="sender-reply">Reply-To (optional)</Label>
                  <Input
                    id="sender-reply"
                    type="email"
                    placeholder="support@company.com"
                    value={form.replyTo}
                    onChange={(e) => setForm({ ...form, replyTo: e.target.value })}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="sender-unsub">Unsubscribe Email *</Label>
                  <Input
                    id="sender-unsub"
                    type="email"
                    placeholder="unsubscribe@company.com"
                    value={form.unsubscribeEmail}
                    onChange={(e) => setForm({ ...form, unsubscribeEmail: e.target.value })}
                  />
                  <p className="text-xs text-muted-foreground">
                    Recipients will be prompted to send an email here to unsubscribe.
                  </p>
                </div>
              </div>
              <div className="mt-4 grid gap-2">
                <Label htmlFor="sender-postal">Postal address</Label>
                <Textarea
                  id="sender-postal"
                  rows={2}
                  placeholder="Company name, street, city, postal code"
                  value={form.postalAddress}
                  onChange={(e) => setForm({ ...form, postalAddress: e.target.value })}
                />
                <p className="text-xs text-muted-foreground">
                  Shown with the unsubscribe link. Campaigns can still be sent when this is empty.
                </p>
              </div>
            </div>
            <div className="grid gap-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Configuration</p>
            </div>
            <div className="rounded-lg border bg-muted/20 p-4">
              <div className="grid gap-2">
                <Label htmlFor="sender-smtp">SMTP Server *</Label>
                <Select
                  value={String(form.smtpConfigId)}
                  onValueChange={(v) => setForm({ ...form, smtpConfigId: parseInt(v) })}
                >
                  <SelectTrigger id="sender-smtp" className="w-full">
                    <SelectValue placeholder="Select server" />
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
              <div className="mt-4 grid gap-2">
                <Label>Signature</Label>
                <RichTextEditor
                  value={form.signature}
                  onChange={(html) => setForm({ ...form, signature: html })}
                  placeholder="Write your signature..."
                  minHeight="120px"
                  maxHeight="220px"
                />
              </div>
            </div>
          </div>
          <DialogFooter className="shrink-0">
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSave}>{editingId ? "Update" : "Create"}</Button>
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
    </div>
  )
}
