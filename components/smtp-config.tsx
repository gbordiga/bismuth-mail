"use client"

import { useState, useEffect, useCallback } from "react"
import { useRouter } from "@/components/router-compat"
import { db, type SmtpConfig } from "@/lib/db"
import { RESEND_LEGACY_HOST, inferDeliveryKind } from "@/lib/delivery-channel"
import { copyName } from "@/lib/operator"
import { useDbTable } from "@/hooks/use-db-table"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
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
  Plus,
  Pencil,
  Trash2,
  Server,
  ShieldCheck,
  Copy,
  ChevronDown,
  MoreHorizontal,
  KeyRound,
  Unplug,
} from "lucide-react"
import { clearResendSession, ensureResendAccessToken, readResendSession, startResendConnect } from "@/lib/resend-auth"
import { Page, PageEmpty, PageHeader, PageList, PageListHeader, PageRow } from "@/components/page-layout"
import { SettingsNav } from "@/components/settings-nav"
import { cn } from "@/lib/utils"
import { toast } from "sonner"
import { desktopFetch } from "@/lib/desktop"

const emptyConfig: Omit<SmtpConfig, "id" | "createdAt"> = {
  kind: "smtp",
  name: "",
  host: "",
  port: 587,
  secure: false,
  username: "",
  password: "",
  delayMs: 0,
  maxConnections: 5,
}

const resendPreset: Omit<SmtpConfig, "id" | "createdAt"> = {
  kind: "resend",
  name: "Resend",
  host: RESEND_LEGACY_HOST,
  port: 465,
  secure: true,
  username: "resend",
  password: "",
  delayMs: 0,
  maxConnections: 1,
}

function isResendConfig(config: { kind?: unknown; host?: unknown }) {
  return inferDeliveryKind(config) === "resend"
}

export function SmtpConfigSection() {
  const router = useRouter()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null)
  const [form, setForm] = useState(emptyConfig)
  const [testing, setTesting] = useState(false)
  const [connectingResend, setConnectingResend] = useState(false)
  const [resendConnected, setResendConnected] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)

  async function refreshResendConnected() {
    try {
      setResendConnected((await readResendSession()) != null)
    } catch {
      setResendConnected(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    void readResendSession()
      .then((session) => {
        if (!cancelled) setResendConnected(session != null)
      })
      .catch(() => {
        if (!cancelled) setResendConnected(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const loadConfigsQuery = useCallback(async () => {
    return db.smtpConfigs.orderBy("createdAt").reverse().toArray()
  }, [])

  const { data: configs, loading, error, reload: loadConfigs } = useDbTable<SmtpConfig>(loadConfigsQuery)

  useEffect(() => {
    if (error) {
      toast.error(`Could not load SMTP configurations: ${error}`)
    }
  }, [error])

  const resendForm = isResendConfig(form)

  function openCreateSmtp() {
    setEditingId(null)
    setForm(emptyConfig)
    setShowAdvanced(false)
    refreshResendConnected()
    setDialogOpen(true)
  }

  function openResend(config?: SmtpConfig) {
    if (config) {
      openEdit(config)
      return
    }
    const existing = configs.find((item) => isResendConfig(item))
    if (existing) {
      openEdit(existing)
      return
    }
    setEditingId(null)
    setForm(resendPreset)
    setShowAdvanced(false)
    refreshResendConnected()
    setDialogOpen(true)
  }

  function openEdit(config: SmtpConfig) {
    setEditingId(config.id!)
    setForm({
      kind: inferDeliveryKind(config),
      name: config.name,
      host: config.host,
      port: config.port,
      secure: config.secure,
      username: config.username,
      password: config.password,
      delayMs: config.delayMs ?? 0,
      maxConnections: config.maxConnections ?? 5,
    })
    setShowAdvanced((config.delayMs ?? 0) > 0 || (config.maxConnections ?? 5) !== 5)
    refreshResendConnected()
    setDialogOpen(true)
  }

  async function handleSave() {
    if (!form.name.trim()) {
      toast.error("Give this connection a name")
      return
    }
    if (resendForm) {
      const hasKey = form.password.trim().length > 0
      if (!hasKey && !resendConnected) {
        toast.error("Connect Resend or paste an API key")
        return
      }
    } else if (!form.host.trim() || !form.username.trim()) {
      toast.error("Host and username are required")
      return
    }

    const payload = resendForm
      ? { ...resendPreset, name: form.name.trim(), password: form.password.trim() }
      : { ...form, name: form.name.trim() }

    if (editingId) {
      await db.smtpConfigs.update(editingId, payload)
      toast.success("Connection updated")
    } else {
      await db.smtpConfigs.add({ ...payload, createdAt: new Date() })
      toast.success("Connection saved", {
        action: { label: "Add a sender", onClick: () => router.push("/senders") },
      })
    }
    setDialogOpen(false)
    loadConfigs()
  }

  async function handleDelete(id: number) {
    const senders = await db.senders.where("smtpConfigId").equals(id).count()
    if (senders > 0) {
      toast.error("Cannot delete: this config is used by one or more senders")
      return
    }
    setPendingDeleteId(id)
  }

  async function confirmDelete() {
    if (!pendingDeleteId) return
    await db.smtpConfigs.delete(pendingDeleteId)
    setPendingDeleteId(null)
    toast.success("Connection deleted")
    loadConfigs()
  }

  async function handleDuplicate(config: SmtpConfig) {
    const { id: _id, ...rest } = config
    await db.smtpConfigs.add({ ...rest, name: copyName(config.name), createdAt: new Date() })
    toast.success(`Duplicated "${config.name}"`)
    loadConfigs()
  }

  async function handleConnectResend() {
    setConnectingResend(true)
    try {
      const saved = await startResendConnect()
      await refreshResendConnected()
      loadConfigs()
      if (!saved.persisted) {
        toast.warning("Resend is connected until you quit. This system has no keychain, so the login was not saved.")
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Could not connect Resend")
    } finally {
      setConnectingResend(false)
    }
  }

  async function handleDisconnectResend() {
    await clearResendSession()
    setResendConnected(false)
    toast.success("Resend disconnected")
  }

  async function handleTest() {
    setTesting(true)
    try {
      if (resendForm) {
        const typedKey = form.password.trim()
        const token = typedKey || (await ensureResendAccessToken()) || ""
        if (!token) {
          toast.error("Connect Resend or paste an API key first")
          return
        }
        const res = await desktopFetch("/api/resend/test", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        })
        const data = await res.json()
        if (data.success) toast.success("Resend connection successful")
        else toast.error(data.message || "Resend connection failed")
        return
      }

      const res = await desktopFetch("/api/smtp/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      })
      const data = await res.json()
      if (data.success) toast.success("Connection successful")
      else toast.error(`Connection failed: ${data.message ?? data.error ?? "Unknown SMTP error"}`)
    } catch {
      toast.error("Could not test connection")
    } finally {
      setTesting(false)
    }
  }

  function setTlsMode(secure: boolean) {
    setForm((current) => ({ ...current, secure, port: secure ? 465 : 587 }))
  }

  return (
    <Page>
      <PageHeader
        title="Settings"
        tabs={<SettingsNav />}
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button>
                <Plus className="size-4" />
                Add
                <ChevronDown className="size-3.5 opacity-70" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={openCreateSmtp}>
                <Server className="size-4" />
                SMTP server
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => openResend()}>
                <KeyRound className="size-4" />
                Resend
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />

      {loading ? (
        <p className="inline-hint">Loading connections…</p>
      ) : configs.length === 0 ? (
        <PageEmpty
          title="No delivery connections"
          description="Add an SMTP server, or set up Resend, before you send."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button onClick={openCreateSmtp}>
                <Server className="size-4" />
                SMTP server
              </Button>
              <Button variant="outline" onClick={() => openResend()}>
                <KeyRound className="size-4" />
                Resend
              </Button>
            </div>
          }
        />
      ) : (
        <PageList>
          <PageListHeader>
            <span className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">Name</span>
            <span className="hidden w-[11rem] shrink-0 sm:block">Provider</span>
            <span className="hidden w-[9rem] shrink-0 sm:block">Status</span>
            <span className="size-9 shrink-0" />
          </PageListHeader>
          {configs.map((config) => {
            const resend = isResendConfig(config)
            return (
              <PageRow key={config.id}>
                {resend ? (
                  <KeyRound className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                ) : (
                  <Server className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                )}
                <button
                  type="button"
                  className="list-row-button"
                  aria-label={`Edit ${config.name}`}
                  onClick={() => openEdit(config)}
                >
                  <span className="block truncate text-sm font-medium">{config.name}</span>
                  <span className="block truncate text-sm text-muted-foreground sm:hidden">
                    {resend ? "Resend" : `${config.host}:${config.port}`}
                    {" · "}
                    {resend
                      ? resendConnected
                        ? "Connected"
                        : config.password
                          ? "Ready"
                          : "Needs key"
                      : config.username && !config.password
                        ? "Needs password"
                        : config.secure
                          ? "TLS"
                          : "STARTTLS"}
                  </span>
                </button>
                <span className="hidden w-[11rem] shrink-0 truncate text-sm text-muted-foreground sm:block">
                  {resend ? "Resend" : (
                    <span className="font-mono text-xs">
                      {config.host}:{config.port}
                    </span>
                  )}
                </span>
                <span className="hidden w-[9rem] shrink-0 sm:block">
                  {resend ? (
                    <Badge variant="secondary">
                      {resendConnected ? "Resend connected" : config.password ? "Ready" : "Needs key"}
                    </Badge>
                  ) : config.username && !config.password ? (
                    <Badge variant="outline" className="border-warning/40 text-warning-foreground">
                      Needs password
                    </Badge>
                  ) : config.secure ? (
                    <Badge className="bg-success text-success-foreground">
                      <ShieldCheck className="mr-1 size-3" />
                      TLS
                    </Badge>
                  ) : (
                    <Badge variant="secondary">STARTTLS</Badge>
                  )}
                </span>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label={`Actions for ${config.name}`}>
                      <MoreHorizontal className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => openEdit(config)}>
                      <Pencil className="size-4" />
                      Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => void handleDuplicate(config)}>
                      <Copy className="size-4" />
                      Duplicate
                    </DropdownMenuItem>
                    {resend && resendConnected ? (
                      <DropdownMenuItem onClick={handleDisconnectResend}>
                        <Unplug className="size-4" />
                        Disconnect
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => void handleDelete(config.id!)}>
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
        <DialogContent className="sm:max-w-lg">
          {resendForm ? (
            <>
              <DialogHeader>
                <DialogTitle>{editingId ? "Edit Resend" : "Add Resend"}</DialogTitle>
                <DialogDescription>
                  Connect your Resend account, or paste an API key. The From address must use a domain verified in
                  Resend.
                </DialogDescription>
              </DialogHeader>
              <div className="grid gap-4 py-2">
                <div className="grid gap-2">
                  <Label htmlFor="smtp-name">Name</Label>
                  <Input
                    id="smtp-name"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="Resend"
                  />
                </div>

                {resendConnected ? (
                  <div className="flex items-center justify-between gap-3 rounded-sm border bg-muted/30 px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">Account connected</p>
                      <p className="text-xs text-muted-foreground">Ready to send without pasting a key.</p>
                    </div>
                    <Button type="button" variant="ghost" size="sm" onClick={handleDisconnectResend}>
                      <Unplug className="size-3.5" />
                      Disconnect
                    </Button>
                  </div>
                ) : (
                  <Button type="button" onClick={() => void handleConnectResend()} disabled={connectingResend}>
                    {connectingResend ? "Redirecting…" : "Connect with Resend"}
                  </Button>
                )}

                <div className="relative py-1 text-center text-xs text-muted-foreground">
                  <span className="bg-background px-2">or paste an API key</span>
                  <span className="absolute inset-x-0 top-1/2 -z-10 border-t" />
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="smtp-pass">API key</Label>
                  <Input
                    id="smtp-pass"
                    type="password"
                    placeholder={resendConnected ? "Optional override (re_…)" : "re_…"}
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    autoComplete="off"
                  />
                </div>
              </div>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>{editingId ? "Edit SMTP server" : "Add SMTP server"}</DialogTitle>
                <DialogDescription>Host, credentials, and how aggressive sending should be.</DialogDescription>
              </DialogHeader>
              <div className="grid gap-4 py-2">
                <div className="grid gap-2">
                  <Label htmlFor="smtp-name">Name</Label>
                  <Input
                    id="smtp-name"
                    placeholder="Production mail"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_6.5rem]">
                  <div className="grid gap-2">
                    <Label htmlFor="smtp-host">Host</Label>
                    <Input
                      id="smtp-host"
                      placeholder="smtp.example.com"
                      value={form.host}
                      onChange={(e) => setForm({ ...form, host: e.target.value })}
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="smtp-port">Port</Label>
                    <Input
                      id="smtp-port"
                      type="number"
                      value={form.port}
                      onChange={(e) => setForm({ ...form, port: parseInt(e.target.value) || 587 })}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    className={cn(
                      "rounded-sm border px-3 py-2 text-left text-sm transition-colors",
                      !form.secure ? "border-foreground bg-muted/40" : "hover:bg-muted/30",
                    )}
                    onClick={() => setTlsMode(false)}
                  >
                    <span className="block font-medium">STARTTLS</span>
                    <span className="text-xs text-muted-foreground">Port 587</span>
                  </button>
                  <button
                    type="button"
                    className={cn(
                      "rounded-sm border px-3 py-2 text-left text-sm transition-colors",
                      form.secure ? "border-foreground bg-muted/40" : "hover:bg-muted/30",
                    )}
                    onClick={() => setTlsMode(true)}
                  >
                    <span className="block font-medium">TLS</span>
                    <span className="text-xs text-muted-foreground">Port 465</span>
                  </button>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="smtp-user">Username</Label>
                  <Input
                    id="smtp-user"
                    placeholder="user@example.com"
                    value={form.username}
                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="smtp-pass">Password</Label>
                  <Input
                    id="smtp-pass"
                    type="password"
                    placeholder="App password or SMTP password"
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    autoComplete="off"
                  />
                </div>

                <button
                  type="button"
                  className="w-fit text-left text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                  onClick={() => setShowAdvanced((open) => !open)}
                >
                  {showAdvanced ? "Hide sending rate" : "Sending rate options"}
                </button>
                {showAdvanced && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="grid gap-2">
                      <Label htmlFor="smtp-connections">Connections</Label>
                      <Input
                        id="smtp-connections"
                        type="number"
                        min={1}
                        max={20}
                        value={form.maxConnections}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            maxConnections: Math.min(20, Math.max(1, parseInt(e.target.value) || 5)),
                          })
                        }
                      />
                      <p className="text-xs text-muted-foreground">Parallel SMTP connections (usually 2–10).</p>
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="smtp-delay">Delay (ms)</Label>
                      <Input
                        id="smtp-delay"
                        type="number"
                        min={0}
                        max={10000}
                        value={form.delayMs}
                        onChange={(e) => setForm({ ...form, delayMs: parseInt(e.target.value) || 0 })}
                      />
                      <p className="text-xs text-muted-foreground">Pause between starts if you hit rate limits.</p>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button variant="outline" onClick={() => void handleTest()} disabled={testing}>
              {testing ? "Testing…" : "Test"}
            </Button>
            <Button onClick={() => void handleSave()}>{editingId ? "Save" : "Add"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={pendingDeleteId !== null} onOpenChange={(open) => !open && setPendingDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this connection?</AlertDialogTitle>
            <AlertDialogDescription>
              Senders that use it must be reassigned first. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => void confirmDelete()}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  )
}
