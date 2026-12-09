"use client"

import { useEffect, useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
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
import { cn } from "@/lib/utils"
import { CONTACT_STATUSES, CONTACT_STATUS_HINTS, CONTACT_STATUS_LABELS } from "@/lib/contact-status"
import type { EmailList, Segment } from "@/lib/db"
import { toast } from "sonner"
import { deleteSegment, listSegments, parseSegmentRow, saveSegment } from "@/lib/repositories/segment-repository"
import { resolveCampaignRecipients } from "@/lib/repositories/campaign-repository"
import {
  EMPTY_SEGMENT,
  SEGMENT_OPERATOR_LABELS,
  customFieldTypeMap,
  describeSegment,
  isSegmentConditionComplete,
  operatorsForField,
  segmentConditionNeedsValue,
  segmentDefinitionProblem,
  segmentFieldValueType,
  type SegmentCondition,
  type SegmentDefinition,
  type SegmentOperator,
  type SegmentValueType,
} from "@/lib/segments"

/** Fields that exist on every contact, before any custom field the list declares. */
const BASE_FIELD_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "status", label: "Status" },
  { value: "tag", label: "Tag" },
  { value: "listId", label: "List" },
  { value: "subscribedAt", label: "Subscribed date" },
  { value: "campaignSent", label: "Sent this campaign" },
  { value: "campaignNotSent", label: "Not sent this campaign" },
]

/**
 * Fields offered for a segment. The custom fields are the ones the selected lists declare, each
 * labelled with its type, because the type is what decides which operators are honest: an
 * operator list that ignored it is how `contains` ended up on a date.
 */
function fieldOptions(lists: EmailList[], listIds: number[]): Array<{ value: string; label: string }> {
  const relevant = lists.filter((list) => list.id != null && (listIds.length === 0 || listIds.includes(list.id)))
  const seen = new Set<string>()
  const custom: Array<{ value: string; label: string }> = []
  for (const list of relevant) {
    for (const field of list.customFields) {
      const name = field.name.trim()
      const key = name.toLowerCase()
      if (!name || seen.has(key)) continue
      seen.add(key)
      custom.push({ value: `custom.${name}`, label: `${name} (${field.type})` })
    }
  }
  // A field the lists no longer declare can still be named by an older segment; it stays in the
  // picker so editing that segment does not silently rewrite its condition to something else.
  return [...BASE_FIELD_OPTIONS, ...custom]
}

function operatorsForFieldOption(
  field: string,
  type: SegmentValueType,
): Array<{ value: SegmentOperator; label: string }> {
  return operatorsForField(field, type).map((op) => ({ value: op, label: SEGMENT_OPERATOR_LABELS[op] }))
}

function ConditionValue({
  condition,
  type,
  lists,
  onChange,
}: {
  condition: SegmentCondition
  type: SegmentValueType
  lists: EmailList[]
  onChange: (value: string) => void
}) {
  if (!segmentConditionNeedsValue(condition.field, condition.op)) {
    return <span className="text-xs text-muted-foreground">—</span>
  }
  if (condition.field === "status") {
    return (
      <div className="grid gap-1">
        <Select value={condition.value} onValueChange={onChange}>
          <SelectTrigger className="h-8 w-full">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            {CONTACT_STATUSES.map((status) => (
              <SelectItem key={status} value={status}>
                {CONTACT_STATUS_LABELS[status]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {/* `pending` looks like a state the app will resolve on its own; it never can. */}
        {condition.value === "pending" ? (
          <span className="text-xs text-muted-foreground">{CONTACT_STATUS_HINTS.pending}</span>
        ) : null}
      </div>
    )
  }
  if (condition.field === "listId") {
    return (
      <Select value={condition.value} onValueChange={onChange}>
        <SelectTrigger className="h-8 w-full">
          <SelectValue placeholder="List" />
        </SelectTrigger>
        <SelectContent>
          {lists.map((list) => (
            <SelectItem key={list.id} value={String(list.id)}>
              {list.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  }
  if (condition.op === "withinLastDays") {
    return (
      <div className="flex items-center gap-1.5">
        <Input
          inputMode="numeric"
          value={condition.value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="30"
          className="h-8"
          aria-label="Number of days"
        />
        <span className="shrink-0 text-xs text-muted-foreground">days</span>
      </div>
    )
  }
  if (type === "number") {
    return (
      <Input
        inputMode="decimal"
        value={condition.value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="0"
        className="h-8"
      />
    )
  }
  if (type === "date") {
    return (
      <Input type="date" value={condition.value} onChange={(event) => onChange(event.target.value)} className="h-8" />
    )
  }
  return (
    <Input
      value={condition.value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={condition.field === "tag" ? "vip" : "Value"}
      className="h-8"
    />
  )
}

export function SegmentEditorDialog({
  open,
  onOpenChange,
  lists,
  listIds,
  newsletterId,
  run,
  selectedId,
  onSelect,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  lists: EmailList[]
  listIds: number[]
  newsletterId: number | null
  run: number
  selectedId: number | null
  onSelect: (segmentId: number | null) => void
}) {
  const [segments, setSegments] = useState<Segment[]>([])
  const [counts, setCounts] = useState<Record<number, number>>({})
  const [editing, setEditing] = useState<Segment | null>(null)
  const [draft, setDraft] = useState<{ name: string; definition: SegmentDefinition }>({
    name: "",
    definition: { ...EMPTY_SEGMENT },
  })
  const [creating, setCreating] = useState(false)

  // The declared types are read once per list set: they decide both the operator list and the
  // comparison the evaluator performs, so the form and the send read one declaration.
  const fieldTypes = customFieldTypeMap(lists)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void listSegments().then((rows) => {
      if (!cancelled) setSegments(rows)
    })
    return () => {
      cancelled = true
    }
  }, [open])

  // Counts are what makes a segment trustworthy: a filter that matches nobody should look
  // empty before it is attached to a campaign, not after a send delivers nothing.
  useEffect(() => {
    if (!open || segments.length === 0) return
    let cancelled = false
    void Promise.all(
      segments.map(async (segment) => {
        if (segment.id == null) return null
        const contacts = await resolveCampaignRecipients(listIds, {
          segmentId: segment.id,
          newsletterId,
          run,
        })
        return [segment.id, contacts.length] as const
      }),
    ).then((entries) => {
      if (cancelled) return
      setCounts(Object.fromEntries(entries.filter((entry): entry is readonly [number, number] => entry !== null)))
    })
    return () => {
      cancelled = true
    }
  }, [open, segments, listIds, newsletterId, run])

  function startCreate() {
    setEditing(null)
    setDraft({ name: "", definition: { match: "all", conditions: [] } })
    setCreating(true)
  }

  function startEdit(segment: Segment) {
    setEditing(segment)
    setDraft({ name: segment.name, definition: parseSegmentRow(segment) })
    setCreating(true)
  }

  function addCondition() {
    const field = "tag"
    setDraft((current) => ({
      ...current,
      definition: {
        ...current.definition,
        conditions: [...current.definition.conditions, { field, op: "is", value: "" }],
      },
    }))
  }

  function updateCondition(index: number, patch: Partial<SegmentCondition>) {
    setDraft((current) => {
      const conditions = current.definition.conditions.map((condition, i) => {
        if (i !== index) return condition
        const next = { ...condition, ...patch }
        // Changing the field or its type can leave an operator that no longer applies — a
        // `contains` that survived a switch to a number field would compare text again — so it
        // snaps back to the first operator the new type supports.
        if (patch.field || patch.op) {
          const type = segmentFieldValueType(next.field, fieldTypes)
          const allowed = operatorsForField(next.field, type)
          if (!allowed.includes(next.op)) next.op = allowed[0]
        }
        // A newly chosen operator may need a value the row is not holding, or need none at all.
        if (patch.op && !segmentConditionNeedsValue(next.field, next.op)) next.value = ""
        return next
      })
      return { ...current, definition: { ...current.definition, conditions } }
    })
  }

  function removeCondition(index: number) {
    setDraft((current) => ({
      ...current,
      definition: {
        ...current.definition,
        conditions: current.definition.conditions.filter((_, i) => i !== index),
      },
    }))
  }

  async function handleSave() {
    if (!draft.name.trim()) {
      toast.error("Name the segment")
      return
    }
    // Save is blocked rather than saved-with-a-hole: an unfinished "is not" widens the audience
    // instead of narrowing it, so the operator has to finish the condition or drop it.
    const problem = segmentDefinitionProblem(draft.definition, fieldTypes)
    if (problem) {
      toast.error(problem)
      return
    }
    const id = await saveSegment({ id: editing?.id, name: draft.name, definition: draft.definition })
    setSegments(await listSegments())
    setCreating(false)
    setEditing(null)
    onSelect(id)
    toast.success(editing ? "Segment updated" : "Segment saved")
  }

  async function handleDelete(segment: Segment) {
    if (segment.id == null) return
    await deleteSegment(segment.id)
    if (selectedId === segment.id) onSelect(null)
    setSegments(await listSegments())
    toast.success("Segment deleted")
  }

  const options = fieldOptions(lists, listIds)
  const draftProblem = segmentDefinitionProblem(draft.definition, fieldTypes)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Segments</DialogTitle>
          <DialogDescription>
            A segment narrows the selected lists. It is evaluated when a campaign is composed and again at send time,
            against one reading of the clock, so the audience reflects the contacts you have now.
          </DialogDescription>
        </DialogHeader>

        {creating ? (
          <div className="grid gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="segment-name">Name</Label>
              <Input
                id="segment-name"
                value={draft.name}
                onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
                placeholder="VIP customers"
              />
            </div>

            <div className="grid gap-1.5">
              <Label>Match</Label>
              <div className="flex gap-2">
                {(["all", "any"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={draft.definition.match === mode}
                    onClick={() =>
                      setDraft((current) => ({ ...current, definition: { ...current.definition, match: mode } }))
                    }
                    className={cn(
                      "rounded-sm border px-2.5 py-1 text-xs transition-colors",
                      draft.definition.match === mode
                        ? "border-foreground bg-muted/40 font-medium text-foreground"
                        : "text-muted-foreground hover:bg-muted/30",
                    )}
                  >
                    {mode === "all" ? "All conditions" : "Any condition"}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-2">
              {draft.definition.conditions.map((condition, index) => {
                const type = segmentFieldValueType(condition.field, fieldTypes)
                const incomplete = !isSegmentConditionComplete(condition, fieldTypes)
                return (
                  <div
                    key={index}
                    className={cn(
                      "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2",
                      // A condition that is missing a value, or holds one its type cannot use,
                      // would widen or narrow the audience unpredictably, so the row says so
                      // before the operator reaches the save button.
                      incomplete && "rounded-sm bg-destructive/5 p-1 outline outline-destructive/30",
                    )}
                  >
                    <Select value={condition.field} onValueChange={(value) => updateCondition(index, { field: value })}>
                      <SelectTrigger className="h-8 w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {options.some((option) => option.value === condition.field) ? null : (
                          <SelectItem value={condition.field}>
                            {condition.field.startsWith("custom.")
                              ? condition.field.slice("custom.".length)
                              : condition.field}
                          </SelectItem>
                        )}
                        {options.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Select
                      value={condition.op}
                      onValueChange={(value) => updateCondition(index, { op: value as SegmentOperator })}
                    >
                      <SelectTrigger className="h-8 w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {operatorsForFieldOption(condition.field, type).map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <ConditionValue
                      condition={condition}
                      type={type}
                      lists={lists}
                      onChange={(value) => updateCondition(index, { value })}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Remove condition"
                      onClick={() => removeCondition(index)}
                    >
                      <Trash2 className="size-4 text-destructive" />
                    </Button>
                  </div>
                )
              })}
              <Button type="button" variant="outline" size="sm" className="w-fit" onClick={addCondition}>
                <Plus className="size-4" />
                Add condition
              </Button>
              {draft.definition.conditions.length === 0 ? (
                <p className="text-xs text-muted-foreground">No conditions means everyone in the selected lists.</p>
              ) : (
                <p className="text-xs text-muted-foreground">{describeSegment(draft.definition, fieldTypes)}</p>
              )}
              {draftProblem ? <p className="text-xs text-destructive">{draftProblem}</p> : null}
            </div>

            <DialogFooter className="sm:justify-between">
              <Button type="button" variant="ghost" onClick={() => setCreating(false)}>
                Cancel
              </Button>
              <Button type="button" onClick={() => void handleSave()} disabled={draftProblem !== null}>
                {editing ? "Update segment" : "Save segment"}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="grid gap-3">
            {segments.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No segments yet. A segment is a saved filter such as “tag is vip and status is subscribed”.
              </p>
            ) : (
              <div className="grid gap-2">
                {segments.map((segment) => {
                  const count = segment.id != null ? counts[segment.id] : undefined
                  const active = selectedId === segment.id
                  const definition = parseSegmentRow(segment)
                  const problem = segmentDefinitionProblem(definition, fieldTypes)
                  return (
                    <div
                      key={segment.id}
                      className={cn(
                        "flex items-center justify-between gap-3 rounded-md border px-3 py-2",
                        active && "border-foreground bg-muted/30",
                        problem && "border-destructive/40",
                      )}
                    >
                      <button
                        type="button"
                        className="min-w-0 flex-1 text-left"
                        onClick={() => {
                          onSelect(active ? null : (segment.id ?? null))
                          onOpenChange(false)
                        }}
                      >
                        <span className="block truncate text-sm font-medium">{segment.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {describeSegment(definition, fieldTypes)}
                          {/* A broken segment matches nobody, so no count is quoted for it. */}
                          {problem
                            ? " · blocked"
                            : count !== undefined
                              ? ` · ${count} ${count === 1 ? "recipient" : "recipients"}`
                              : ""}
                        </span>
                      </button>
                      <div className="flex shrink-0 items-center gap-1">
                        <Button type="button" size="sm" variant="ghost" onClick={() => startEdit(segment)}>
                          Edit
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          aria-label={`Delete segment ${segment.name}`}
                          onClick={() => void handleDelete(segment)}
                        >
                          <Trash2 className="size-4 text-destructive" />
                        </Button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
            <DialogFooter className="sm:justify-between">
              {selectedId != null ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    onSelect(null)
                    onOpenChange(false)
                  }}
                >
                  Clear segment
                </Button>
              ) : (
                <span />
              )}
              <Button type="button" onClick={startCreate}>
                <Plus className="size-4" />
                New segment
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
