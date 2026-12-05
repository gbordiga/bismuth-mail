"use client"

import { useCallback, useEffect, useState } from "react"
import { Pencil, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { countPeopleInSegment, type SegmentCriteria } from "@/lib/audience"
import { db, type EmailList, type Segment } from "@/lib/db"
import { parseTagList } from "@/lib/tags"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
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

interface SegmentFormState {
  name: string
  listIds: number[]
  tagsText: string
  tagMatch: "any" | "all"
  subscription: "subscribed" | "any"
  useField: boolean
  fieldName: string
  fieldOp: "equals" | "contains"
  fieldValue: string
}

const emptyForm: SegmentFormState = {
  name: "",
  listIds: [],
  tagsText: "",
  tagMatch: "any",
  subscription: "subscribed",
  useField: false,
  fieldName: "",
  fieldOp: "equals",
  fieldValue: "",
}

function formFromSegment(segment: Segment): SegmentFormState {
  return {
    name: segment.name,
    listIds: [...segment.listIds],
    tagsText: segment.tags.join(", "),
    tagMatch: segment.tagMatch,
    subscription: segment.subscription,
    useField: Boolean(segment.fieldCondition?.name),
    fieldName: segment.fieldCondition?.name ?? "",
    fieldOp: segment.fieldCondition?.op ?? "equals",
    fieldValue: segment.fieldCondition?.value ?? "",
  }
}

function criteriaFromForm(form: SegmentFormState): SegmentCriteria {
  return {
    listIds: form.listIds,
    tags: parseTagList(form.tagsText),
    tagMatch: form.tagMatch,
    subscription: form.subscription,
    fieldCondition:
      form.useField && form.fieldName.trim()
        ? { name: form.fieldName.trim(), op: form.fieldOp, value: form.fieldValue }
        : undefined,
  }
}

export function SegmentManager({ lists }: { lists: EmailList[] }) {
  const [segments, setSegments] = useState<Segment[]>([])
  const [counts, setCounts] = useState<Record<number, number>>({})
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [form, setForm] = useState<SegmentFormState>(emptyForm)
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null)

  const load = useCallback(async () => {
    const [stored, contacts, tagRows] = await Promise.all([
      db.segments.orderBy("createdAt").reverse().toArray(),
      db.contacts.toArray(),
      db.contactTags.toArray(),
    ])
    const tagsByEmail = new Map<string, string[]>()
    for (const row of tagRows) {
      const tags = tagsByEmail.get(row.email) ?? []
      tags.push(row.tag)
      tagsByEmail.set(row.email, tags)
    }
    const nextCounts: Record<number, number> = {}
    for (const segment of stored) {
      if (segment.id == null) continue
      nextCounts[segment.id] = countPeopleInSegment(contacts, tagsByEmail, {
        listIds: segment.listIds ?? [],
        tags: segment.tags ?? [],
        tagMatch: segment.tagMatch === "all" ? "all" : "any",
        subscription: segment.subscription === "any" ? "any" : "subscribed",
        fieldCondition: segment.fieldCondition,
      })
    }
    setSegments(stored)
    setCounts(nextCounts)
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load segments from IndexedDB
    void load()
  }, [load, lists])

  function openCreate() {
    setEditingId(null)
    setForm(emptyForm)
    setDialogOpen(true)
  }

  function openEdit(segment: Segment) {
    setEditingId(segment.id!)
    setForm(formFromSegment(segment))
    setDialogOpen(true)
  }

  async function handleSave() {
    if (!form.name.trim()) {
      toast.error("Segment name is required")
      return
    }
    if (form.useField && !form.fieldName.trim()) {
      toast.error("Enter the custom field name or turn the field filter off")
      return
    }
    const criteria = criteriaFromForm(form)
    const payload = {
      name: form.name.trim(),
      listIds: criteria.listIds,
      tags: criteria.tags,
      tagMatch: criteria.tagMatch,
      subscription: criteria.subscription,
      fieldCondition: criteria.fieldCondition,
    }
    if (editingId) {
      const existing = await db.segments.get(editingId)
      if (!existing) {
        toast.error("Segment not found")
        return
      }
      const next: Segment = { ...existing, ...payload, id: editingId }
      if (!payload.fieldCondition) delete next.fieldCondition
      await db.segments.put(next)
      toast.success("Segment updated")
    } else {
      await db.segments.add({ ...payload, createdAt: new Date() })
      toast.success("Segment saved")
    }
    setDialogOpen(false)
    await load()
  }

  async function confirmDelete() {
    if (pendingDeleteId == null) return
    const id = pendingDeleteId
    setPendingDeleteId(null)
    const campaigns = await db.newsletters.filter((newsletter) => newsletter.segmentId === id).toArray()
    for (const campaign of campaigns) {
      if (campaign.id != null) await db.newsletters.update(campaign.id, { segmentId: null })
    }
    await db.segments.delete(id)
    toast.success("Segment deleted")
    await load()
  }

  function toggleList(listId: number, checked: boolean) {
    setForm((current) => ({
      ...current,
      listIds: checked ? [...current.listIds, listId] : current.listIds.filter((id) => id !== listId),
    }))
  }

  return (
    <Card>
      <CardContent className="grid gap-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">Segments</CardTitle>
            <CardDescription>
              Saved filters run again at preview and send. A campaign still uses its lists as the audience, then applies
              the segment.
            </CardDescription>
          </div>
          <Button variant="outline" onClick={openCreate}>
            <Plus className="mr-2 size-4" />
            New segment
          </Button>
        </div>
        {segments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No segments yet.</p>
        ) : (
          <div className="grid gap-2">
            {segments.map((segment) => (
              <div key={segment.id} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{segment.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {segment.listIds.length === 0 ? "All lists" : `${segment.listIds.length} lists`}
                    {segment.tags.length > 0
                      ? ` · ${segment.tagMatch === "all" ? "All tags" : "Any tag"}: ${segment.tags.join(", ")}`
                      : ""}
                    {segment.subscription === "subscribed" ? " · Subscribed" : " · Any subscription"}
                    {segment.id != null
                      ? ` · ${counts[segment.id] ?? 0} ${counts[segment.id] === 1 ? "person" : "people"}`
                      : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button variant="ghost" size="icon" aria-label={`Edit segment ${segment.name}`} onClick={() => openEdit(segment)}>
                    <Pencil className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete segment ${segment.name}`}
                    onClick={() => setPendingDeleteId(segment.id!)}
                  >
                    <Trash2 className="size-4 text-destructive" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingId ? "Edit" : "New"} segment</DialogTitle>
            <DialogDescription>
              Leave lists empty to include every list. Tags belong to the person, not a single list row.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="segment-name">Name *</Label>
              <Input
                id="segment-name"
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                placeholder="e.g. VIP subscribers"
              />
            </div>
            <div className="grid gap-2">
              <Label>Lists</Label>
              {lists.length === 0 ? (
                <p className="text-sm text-muted-foreground">No lists yet. An empty selection includes every list.</p>
              ) : (
                <div className="grid max-h-36 gap-2 overflow-y-auto rounded-md border p-3">
                  {lists.map((list) => (
                    <label key={list.id} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={form.listIds.includes(list.id!)}
                        onCheckedChange={(checked) => toggleList(list.id!, checked === true)}
                      />
                      {list.name}
                    </label>
                  ))}
                </div>
              )}
              <p className="text-xs text-muted-foreground">No lists selected means all lists.</p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="segment-tags">Tags</Label>
              <Input
                id="segment-tags"
                value={form.tagsText}
                onChange={(event) => setForm({ ...form, tagsText: event.target.value })}
                placeholder="vip, press"
              />
              <Select
                value={form.tagMatch}
                onValueChange={(value) => setForm({ ...form, tagMatch: value as SegmentFormState["tagMatch"] })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">Match any tag</SelectItem>
                  <SelectItem value="all">Match all tags</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Subscription</Label>
              <Select
                value={form.subscription}
                onValueChange={(value) => setForm({ ...form, subscription: value as SegmentFormState["subscription"] })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="subscribed">Subscribed only</SelectItem>
                  <SelectItem value="any">Subscribed or unsubscribed</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={form.useField}
                  onCheckedChange={(checked) => setForm({ ...form, useField: checked === true })}
                />
                Match a custom field
              </label>
              {form.useField && (
                <div className="grid gap-2 sm:grid-cols-3">
                  <Input
                    value={form.fieldName}
                    onChange={(event) => setForm({ ...form, fieldName: event.target.value })}
                    placeholder="Field name"
                    aria-label="Custom field name"
                  />
                  <Select
                    value={form.fieldOp}
                    onValueChange={(value) => setForm({ ...form, fieldOp: value as SegmentFormState["fieldOp"] })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="equals">Equals</SelectItem>
                      <SelectItem value="contains">Contains</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    value={form.fieldValue}
                    onChange={(event) => setForm({ ...form, fieldValue: event.target.value })}
                    placeholder="Value"
                    aria-label="Custom field value"
                  />
                </div>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void handleSave()}>{editingId ? "Update" : "Save"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={pendingDeleteId !== null} onOpenChange={(open) => !open && setPendingDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete segment?</AlertDialogTitle>
            <AlertDialogDescription>
              Campaigns using this segment will go back to sending everyone in their selected lists.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => void confirmDelete()}
            >
              Delete segment
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
