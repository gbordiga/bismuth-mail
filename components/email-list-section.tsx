"use client"

import { useState, useEffect, useCallback } from "react"
import { SegmentManager } from "@/components/segment-manager"
import { db, type EmailList, type Contact, type CustomField, type SuppressedEmail } from "@/lib/db"
import { downloadCsv, parseCSV } from "@/lib/csv"
import { isValidEmail, normalizeEmail } from "@/lib/email"
import { planContactImport } from "@/lib/import-contacts"
import { formatTagsCell, normalizeTag } from "@/lib/tags"
import { addTagsToEmails, addTagToEmails, countOtherLists, listTagsByEmail, removeTagFromEmails } from "@/lib/repositories/tag-repository"
import { copyName, filterByQuery, filterContacts } from "@/lib/operator"
import {
  getSuppressedEmailSet,
  listSuppressedEmails,
  setEmailSubscription,
  suppressEmail,
  unsuppressEmail,
} from "@/lib/repositories/suppression-repository"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardDescription, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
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
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { Plus, Pencil, Trash2, Users, Upload, ArrowLeft, X, Download, UserPlus, Sparkles, UserMinus, UserCheck, Ban, Copy } from "lucide-react"
import { toast } from "sonner"

// --- List Management Component ---
export function EmailListSection() {
  const [lists, setLists] = useState<(EmailList & { contactCount: number })[]>([])
  const [selectedList, setSelectedList] = useState<EmailList | null>(null)
  const [contacts, setContacts] = useState<Contact[]>([])
  const [listDialogOpen, setListDialogOpen] = useState(false)
  const [contactDialogOpen, setContactDialogOpen] = useState(false)
  const [importDialogOpen, setImportDialogOpen] = useState(false)
  const [pendingDeleteListId, setPendingDeleteListId] = useState<number | null>(null)
  const [pendingDeleteContactId, setPendingDeleteContactId] = useState<number | null>(null)
  const [editingListId, setEditingListId] = useState<number | null>(null)
  const [editingContactId, setEditingContactId] = useState<number | null>(null)

  const [listForm, setListForm] = useState({ name: "", description: "" })
  const [customFields, setCustomFields] = useState<CustomField[]>([])
  const [newFieldName, setNewFieldName] = useState("")
  const [newFieldType, setNewFieldType] = useState<CustomField["type"]>("text")

  const [contactForm, setContactForm] = useState({
    email: "",
    firstName: "",
    lastName: "",
    customData: {} as Record<string, string>,
  })

  // CSV Import state
  const [csvData, setCsvData] = useState<string[][]>([])
  const [csvMapping, setCsvMapping] = useState<Record<string, number>>({})
  const [searchQuery, setSearchQuery] = useState("")
  const [listQuery, setListQuery] = useState("")
  const [lastCleanupResult, setLastCleanupResult] = useState<{
    removed: number
    invalidRemoved: number
    duplicatesRemoved: number
    at: Date
  } | null>(null)
  const [lastImportReport, setLastImportReport] = useState<{
    imported: number
    skipped: number
    invalid: number
    duplicatesInImport: number
    existingSkipped: number
    suppressedSkipped: number
    at: Date
  } | null>(null)
  const [contactPage, setContactPage] = useState(1)
  const [subscriptionFilter, setSubscriptionFilter] = useState<"all" | "subscribed" | "unsubscribed">("all")
  const [tagFilter, setTagFilter] = useState("all")
  const [tagsByEmail, setTagsByEmail] = useState<Map<string, string[]>>(new Map())
  const [otherListCounts, setOtherListCounts] = useState<Map<string, number>>(new Map())
  const [selectedContactIds, setSelectedContactIds] = useState<number[]>([])
  const [tagDialog, setTagDialog] = useState<"add" | "remove" | null>(null)
  const [tagTargets, setTagTargets] = useState<string[]>([])
  const [tagInput, setTagInput] = useState("")
  const [copyDialogOpen, setCopyDialogOpen] = useState(false)
  const [copyTargetListId, setCopyTargetListId] = useState("")
  const [pendingBulkDelete, setPendingBulkDelete] = useState(false)
  const [suppressed, setSuppressed] = useState<SuppressedEmail[]>([])
  const [suppressEmailInput, setSuppressEmailInput] = useState("")

  const loadLists = useCallback(async () => {
    const all = await db.emailLists.orderBy("createdAt").reverse().toArray()
    const withCounts = await Promise.all(
      all.map(async (list) => ({
        ...list,
        contactCount: await db.contacts.where("listId").equals(list.id!).count(),
      })),
    )
    setLists(withCounts)
    setSuppressed(await listSuppressedEmails())
  }, [])

  const loadContacts = useCallback(async (listId: number) => {
    const all = await db.contacts.where("listId").equals(listId).toArray()
    setContacts(all)
    const emails = all.map((contact) => contact.email)
    const [tags, others] = await Promise.all([listTagsByEmail(emails), countOtherLists(listId, emails)])
    setTagsByEmail(tags)
    setOtherListCounts(others)
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial data load from IndexedDB
    void loadLists()
  }, [loadLists])

  useEffect(() => {
    if (selectedList) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reload contacts when list changes
      void loadContacts(selectedList.id!)
      setLastCleanupResult(null)
      setLastImportReport(null)
      setSelectedContactIds([])
      setTagFilter("all")
      setContactPage(1)
    }
  }, [selectedList, loadContacts])

  // --- List CRUD ---
  function openCreateList() {
    setEditingListId(null)
    setListForm({ name: "", description: "" })
    setCustomFields([])
    setListDialogOpen(true)
  }

  function openEditList(list: EmailList) {
    setEditingListId(list.id!)
    setListForm({ name: list.name, description: list.description })
    setCustomFields([...list.customFields])
    setListDialogOpen(true)
  }

  function addCustomField() {
    if (!newFieldName.trim()) return
    if (customFields.some((f) => f.name === newFieldName.trim())) {
      toast.error("Field already exists")
      return
    }
    setCustomFields([...customFields, { name: newFieldName.trim(), type: newFieldType }])
    setNewFieldName("")
  }

  function removeCustomField(name: string) {
    setCustomFields(customFields.filter((f) => f.name !== name))
  }

  async function handleSaveList() {
    if (!listForm.name) {
      toast.error("List name is required")
      return
    }
    if (editingListId) {
      await db.emailLists.update(editingListId, {
        name: listForm.name,
        description: listForm.description,
        customFields,
      })
      if (selectedList?.id === editingListId) {
        setSelectedList({ ...selectedList!, name: listForm.name, description: listForm.description, customFields })
      }
      toast.success("List updated")
    } else {
      await db.emailLists.add({
        name: listForm.name,
        description: listForm.description,
        customFields,
        createdAt: new Date(),
      })
      toast.success("List created")
    }
    setListDialogOpen(false)
    loadLists()
  }

  async function handleDeleteList(id: number) {
    setPendingDeleteListId(id)
  }

  async function confirmDeleteList() {
    if (!pendingDeleteListId) return
    const id = pendingDeleteListId
    setPendingDeleteListId(null)
    await db.contacts.where("listId").equals(id).delete()
    // Clean up newsletter listIds references
    const referencingNls = await db.newsletters.filter((nl) => nl.listIds.includes(id)).toArray()
    for (const nl of referencingNls) {
      await db.newsletters.update(nl.id!, { listIds: nl.listIds.filter((lid) => lid !== id) })
    }
    const segments = await db.segments.filter((segment) => segment.listIds.includes(id)).toArray()
    for (const segment of segments) {
      if (segment.id == null) continue
      await db.segments.update(segment.id, { listIds: segment.listIds.filter((listId) => listId !== id) })
    }
    await db.emailLists.delete(id)
    if (selectedList?.id === id) setSelectedList(null)
    toast.success("List and all contacts deleted")
    loadLists()
  }

  async function handleDuplicateList(list: EmailList) {
    const newListId = await db.emailLists.add({
      name: copyName(list.name),
      description: list.description,
      customFields: list.customFields,
      createdAt: new Date(),
    })
    const sourceContacts = await db.contacts.where("listId").equals(list.id!).toArray()
    if (sourceContacts.length > 0) {
      await db.contacts.bulkAdd(
        sourceContacts.map(({ id: _id, ...contact }) => ({
          ...contact,
          listId: Number(newListId),
        })),
      )
    }
    toast.success(`Duplicated "${list.name}" with ${sourceContacts.length} contacts`)
    loadLists()
  }

  function openCreateContact() {
    setEditingContactId(null)
    setContactForm({ email: "", firstName: "", lastName: "", customData: {} })
    setContactDialogOpen(true)
  }

  function openEditContact(contact: Contact) {
    setEditingContactId(contact.id!)
    setContactForm({
      email: contact.email,
      firstName: contact.firstName,
      lastName: contact.lastName,
      customData: { ...contact.customData },
    })
    setContactDialogOpen(true)
  }

  async function handleSaveContact() {
    if (!contactForm.email) {
      toast.error("Email is required")
      return
    }
    const normalizedEmail = normalizeEmail(contactForm.email)
    if (!isValidEmail(normalizedEmail)) {
      toast.error("Please enter a valid email address")
      return
    }

    if (editingContactId) {
      const existing = await db.contacts
        .where("listId")
        .equals(selectedList!.id!)
        .filter((c) => c.email === normalizedEmail && c.id !== editingContactId)
        .first()
      if (existing) {
        toast.error("This email already exists in this list")
        return
      }
      await db.contacts.update(editingContactId, { ...contactForm, email: normalizedEmail })
      toast.success("Contact updated")
    } else {
      const existing = await db.contacts
        .where("listId")
        .equals(selectedList!.id!)
        .filter((c) => c.email === normalizedEmail)
        .first()
      if (existing) {
        toast.error("This email already exists in this list")
        return
      }
      await db.contacts.add({
        ...contactForm,
        email: normalizedEmail,
        listId: selectedList!.id!,
        subscribedAt: new Date(),
        unsubscribed: false,
      })
      toast.success("Contact added")
    }
    setContactDialogOpen(false)
    loadContacts(selectedList!.id!)
    loadLists()
  }

  async function handleToggleUnsubscribe(contact: Contact) {
    await setEmailSubscription(contact.email, !contact.unsubscribed)
    toast.success(contact.unsubscribed ? "Contact re-subscribed across lists" : "Contact unsubscribed and suppressed")
    loadContacts(selectedList!.id!)
    loadLists()
  }

  function handleExportCsv() {
    if (!selectedList) return
    const headers = [
      "email",
      "firstName",
      "lastName",
      "unsubscribed",
      "tags",
      ...selectedList.customFields.map((field) => field.name),
    ]
    const rows = [
      headers,
      ...filteredContacts.map((contact) => [
        contact.email,
        contact.firstName,
        contact.lastName,
        contact.unsubscribed ? "yes" : "no",
        formatTagsCell(tagsByEmail.get(normalizeEmail(contact.email)) ?? []),
        ...selectedList.customFields.map((field) => contact.customData[field.name] ?? ""),
      ]),
    ]
    downloadCsv(`${selectedList.name.replace(/\s+/g, "-").toLowerCase()}-contacts.csv`, rows)
    toast.success(`Exported ${filteredContacts.length} contacts`)
  }

  async function handleAddSuppressed() {
    if (!isValidEmail(suppressEmailInput)) {
      toast.error("Please enter a valid email address")
      return
    }
    await suppressEmail(suppressEmailInput, "manual")
    await setEmailSubscription(suppressEmailInput, true)
    setSuppressEmailInput("")
    toast.success("Email added to the global suppression list")
    loadLists()
    if (selectedList) loadContacts(selectedList.id!)
  }

  async function handleRemoveSuppressed(email: string) {
    await unsuppressEmail(email)
    await setEmailSubscription(email, false)
    toast.success("Email removed from suppression")
    loadLists()
    if (selectedList) loadContacts(selectedList.id!)
  }

  function handleExportSuppressed() {
    if (suppressed.length === 0) {
      toast.error("The suppression list is empty")
      return
    }
    downloadCsv("suppressed-emails.csv", [
      ["email", "reason", "createdAt"],
      ...suppressed.map((row) => [row.email, row.reason, row.createdAt ? new Date(row.createdAt).toISOString() : ""]),
    ])
    toast.success(`Exported ${suppressed.length} suppressed emails`)
  }

  async function handleDeleteContact(id: number) {
    setPendingDeleteContactId(id)
  }

  async function confirmDeleteContact() {
    if (!pendingDeleteContactId || !selectedList) return
    const id = pendingDeleteContactId
    setPendingDeleteContactId(null)
    await db.contacts.delete(id)
    toast.success("Contact removed")
    loadContacts(selectedList!.id!)
    loadLists()
  }

  // --- CSV Import ---
  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      const text = ev.target?.result as string
      const rows = parseCSV(text)
      if (rows.length < 2) {
        toast.error("File must have at least a header row and one data row")
        return
      }
      setCsvData(rows)
      // Auto-map common column names
      const headers = rows[0].map((h) => h.toLowerCase())
      const mapping: Record<string, number> = {}
      headers.forEach((h, i) => {
        if (h.includes("email") || h.includes("mail")) mapping.email = i
        if (h.includes("first") || h.includes("nome")) mapping.firstName = i
        if (h.includes("last") || h.includes("cognome") || h.includes("surname")) mapping.lastName = i
        if (h.includes("unsub") || h === "status") mapping.unsubscribed = i
        if (h === "tag" || h === "tags") mapping.tags = i
      })
      // Map custom fields
      if (selectedList?.customFields) {
        selectedList.customFields.forEach((cf) => {
          const idx = headers.findIndex((h) => h === cf.name.toLowerCase())
          if (idx !== -1) mapping[`custom_${cf.name}`] = idx
        })
      }
      setCsvMapping(mapping)
      setImportDialogOpen(true)
    }
    reader.readAsText(file)
    e.target.value = ""
  }

  async function handleImport() {
    if (csvMapping.email === undefined) {
      toast.error("Please map the email column")
      return
    }
    const dataRows = csvData.slice(1)

    const existingContacts = await db.contacts.where("listId").equals(selectedList!.id!).toArray()
    const suppressedEmails = await getSuppressedEmailSet()
    const custom: Record<string, number> = {}
    if (selectedList?.customFields) {
      for (const cf of selectedList.customFields) {
        const idx = csvMapping[`custom_${cf.name}`]
        if (idx !== undefined) custom[cf.name] = idx
      }
    }

    const plan = planContactImport({
      dataRows,
      mapping: {
        email: csvMapping.email,
        firstName: csvMapping.firstName,
        lastName: csvMapping.lastName,
        unsubscribed: csvMapping.unsubscribed,
        tags: csvMapping.tags,
        custom,
      },
      existingEmails: existingContacts.map((c) => c.email),
      suppressedEmails,
    })

    const toAdd: Omit<Contact, "id">[] = plan.toAdd.map((row) => ({
      listId: selectedList!.id!,
      email: row.email,
      firstName: row.firstName,
      lastName: row.lastName,
      customData: row.customData,
      subscribedAt: new Date(),
      unsubscribed: row.unsubscribed,
    }))
    const skipped = plan.invalid + plan.duplicatesInFile + plan.alreadyInList + plan.suppressedSkipped

    if (toAdd.length > 0) {
      await db.contacts.bulkAdd(toAdd)
    }
    for (const assignment of plan.tagsByEmail) {
      await addTagsToEmails([assignment.email], assignment.tags)
    }

    setLastImportReport({
      imported: toAdd.length,
      skipped,
      invalid: plan.invalid,
      duplicatesInImport: plan.duplicatesInFile,
      existingSkipped: plan.alreadyInList,
      suppressedSkipped: plan.suppressedSkipped,
      at: new Date(),
    })

    const tagged = plan.tagsByEmail.length
    toast.success(
      `Imported ${toAdd.length}. Skipped ${skipped} (invalid: ${plan.invalid}, duplicates in file: ${plan.duplicatesInFile}, already in list: ${plan.alreadyInList}, suppressed: ${plan.suppressedSkipped})${tagged > 0 ? ` Tags updated for ${tagged} emails.` : ""}`,
    )
    setImportDialogOpen(false)
    setCsvData([])
    loadContacts(selectedList!.id!)
    loadLists()
  }

  async function handleCleanList() {
    if (!selectedList) return

    const allContacts = await db.contacts.where("listId").equals(selectedList.id!).toArray()
    const seenEmails = new Set<string>()
    const idsToDelete: number[] = []
    let invalidRemoved = 0
    let duplicatesRemoved = 0

    for (const contact of allContacts) {
      const normalizedEmail = normalizeEmail(contact.email)
      const isValid = isValidEmail(normalizedEmail)

      if (!isValid) {
        idsToDelete.push(contact.id!)
        invalidRemoved++
        continue
      }

      if (seenEmails.has(normalizedEmail)) {
        idsToDelete.push(contact.id!)
        duplicatesRemoved++
        continue
      }

      seenEmails.add(normalizedEmail)
    }

    if (idsToDelete.length > 0) {
      await db.contacts.bulkDelete(idsToDelete)
    }

    setLastCleanupResult({
      removed: idsToDelete.length,
      invalidRemoved,
      duplicatesRemoved,
      at: new Date(),
    })

    if (idsToDelete.length === 0) {
      toast.info("No invalid or duplicate emails found")
    } else {
      toast.success(
        `Cleanup completed: ${idsToDelete.length} removed (${invalidRemoved} invalid, ${duplicatesRemoved} duplicates)`
      )
    }

    loadContacts(selectedList.id!)
    loadLists()
  }

  // Filter contacts
  const availableTags = Array.from(
    new Set(contacts.flatMap((contact) => tagsByEmail.get(normalizeEmail(contact.email)) ?? [])),
  ).sort((a, b) => a.localeCompare(b))
  const activeTagFilter = availableTags.some((tag) => tag.toLowerCase() === tagFilter.toLowerCase()) ? tagFilter : "all"
  const searchedContacts = filterContacts(contacts, searchQuery, subscriptionFilter)
  const filteredContacts =
    activeTagFilter === "all"
      ? searchedContacts
      : searchedContacts.filter((contact) =>
          (tagsByEmail.get(normalizeEmail(contact.email)) ?? []).some(
            (tag) => tag.toLowerCase() === activeTagFilter.toLowerCase(),
          ),
        )
  const selectedContacts = contacts.filter((contact) => contact.id != null && selectedContactIds.includes(contact.id))
  const filteredIds = filteredContacts.flatMap((contact) => (contact.id == null ? [] : [contact.id]))
  const selectedFilteredCount = filteredIds.filter((id) => selectedContactIds.includes(id)).length
  const allFilteredSelected = filteredIds.length > 0 && selectedFilteredCount === filteredIds.length
  const someFilteredSelected = selectedFilteredCount > 0 && !allFilteredSelected

  function toggleSelectAll(checked: boolean) {
    setSelectedContactIds((current) => {
      if (checked) return Array.from(new Set([...current, ...filteredIds]))
      const hidden = new Set(filteredIds)
      return current.filter((id) => !hidden.has(id))
    })
  }

  function toggleContactSelection(id: number, checked: boolean) {
    setSelectedContactIds((current) => {
      if (checked) return current.includes(id) ? current : [...current, id]
      return current.filter((item) => item !== id)
    })
  }

  function openTagDialog(mode: "add" | "remove", emails: string[]) {
    setTagDialog(mode)
    setTagTargets(emails)
    setTagInput("")
  }

  async function removeOneTag(email: string, tag: string) {
    await removeTagFromEmails([email], tag)
    if (selectedList) await loadContacts(selectedList.id!)
  }

  async function handleApplyTag() {
    const mode = tagDialog
    if (!mode || !normalizeTag(tagInput)) {
      toast.error("Enter a tag")
      return
    }
    if (mode === "add") await addTagToEmails(tagTargets, tagInput)
    else await removeTagFromEmails(tagTargets, tagInput)
    setTagDialog(null)
    setTagInput("")
    toast.success(mode === "add" ? "Tag added" : "Tag removed")
    if (selectedList) await loadContacts(selectedList.id!)
  }

  async function handleBulkUnsubscribe() {
    if (!selectedList) return
    const emails = [...new Set(selectedContacts.map((contact) => normalizeEmail(contact.email)))]
    for (const email of emails) {
      await setEmailSubscription(email, true)
    }
    setSelectedContactIds([])
    toast.success(`Unsubscribed ${emails.length} ${emails.length === 1 ? "contact" : "contacts"}`)
    await loadContacts(selectedList.id!)
    await loadLists()
  }

  async function confirmBulkDelete() {
    if (!selectedList) return
    const ids = selectedContacts.flatMap((contact) => (contact.id == null ? [] : [contact.id]))
    setPendingBulkDelete(false)
    if (ids.length > 0) await db.contacts.bulkDelete(ids)
    setSelectedContactIds([])
    toast.success(`Removed ${ids.length} ${ids.length === 1 ? "contact" : "contacts"}`)
    await loadContacts(selectedList.id!)
    await loadLists()
  }

  async function handleCopySelected() {
    const targetId = Number(copyTargetListId)
    if (!selectedList || !targetId) {
      toast.error("Choose a list")
      return
    }
    const existing = await db.contacts.where("listId").equals(targetId).toArray()
    const existingEmails = new Set(existing.map((contact) => normalizeEmail(contact.email)))
    const seen = new Set<string>()
    const toCopy: Omit<Contact, "id">[] = []
    let skipped = 0
    for (const contact of selectedContacts) {
      const email = normalizeEmail(contact.email)
      if (seen.has(email) || existingEmails.has(email)) {
        skipped++
        continue
      }
      seen.add(email)
      toCopy.push({
        listId: targetId,
        email,
        firstName: contact.firstName,
        lastName: contact.lastName,
        customData: { ...contact.customData },
        subscribedAt: new Date(),
        unsubscribed: contact.unsubscribed,
      })
    }
    if (toCopy.length > 0) await db.contacts.bulkAdd(toCopy)
    setCopyDialogOpen(false)
    toast.success(`Copied ${toCopy.length}. Skipped ${skipped} already on that list.`)
    await loadLists()
  }

  const visibleLists = filterByQuery(lists, listQuery, (list) => [list.name, list.description])
  const CONTACT_PAGE_SIZE = 50
  const contactPageCount = Math.max(1, Math.ceil(filteredContacts.length / CONTACT_PAGE_SIZE))
  const pagedContacts = filteredContacts.slice((contactPage - 1) * CONTACT_PAGE_SIZE, contactPage * CONTACT_PAGE_SIZE)

  // --- Render: List View ---
  if (!selectedList) {
    return (
      <div className="content-area">
        <div className="section-header">
          <div>
            <h2 className="section-title">Email Lists</h2>
            <p className="section-description">Manage your contact lists and custom fields</p>
          </div>
          <Button onClick={openCreateList}>
            <Plus className="mr-2 size-4" />
            Create List
          </Button>
        </div>

        {lists.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12">
              <Users className="mb-4 size-12 text-muted-foreground/40" />
              <CardTitle className="mb-2 text-base">No email lists yet</CardTitle>
              <CardDescription>Create your first list to start collecting contacts</CardDescription>
            </CardContent>
          </Card>
        ) : (
          <>
            {lists.length > 1 && (
              <Input
                value={listQuery}
                onChange={(e) => setListQuery(e.target.value)}
                placeholder="Search lists by name or description"
                className="max-w-md"
                aria-label="Search lists"
              />
            )}
            {visibleLists.length === 0 ? (
              <p className="text-sm text-muted-foreground">No lists match that search.</p>
            ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {visibleLists.map((list) => (
              <Card
                key={list.id}
                className="cursor-pointer transition-shadow hover:shadow-md focus-within:ring-2 focus-within:ring-primary/30"
                role="button"
                tabIndex={0}
                aria-label={`Open list ${list.name}`}
                onClick={() => setSelectedList(list)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault()
                    setSelectedList(list)
                  }
                }}
              >
                <CardContent className="p-5">
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <h3 className="font-semibold text-foreground">{list.name}</h3>
                      <p className="mt-1 text-sm text-muted-foreground line-clamp-2">
                        {list.description || "No description"}
                      </p>
                    </div>
                    <TooltipProvider>
                      <div className="ml-3 flex items-center gap-1">
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Edit list ${list.name}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                openEditList(list)
                              }}
                            >
                              <Pencil className="size-4" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>Edit list</TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Duplicate list ${list.name}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                void handleDuplicateList(list)
                              }}
                            >
                              <Copy className="size-4" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>Duplicate list</TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Delete list ${list.name}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                handleDeleteList(list.id!)
                              }}
                            >
                              <Trash2 className="size-4 text-destructive" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>Delete list</TooltipContent>
                        </Tooltip>
                      </div>
                    </TooltipProvider>
                  </div>
                  <div className="mt-4 flex items-center gap-3">
                    <Badge variant="secondary">
                      <Users className="mr-1 size-3" />
                      {list.contactCount} contacts
                    </Badge>
                    {list.customFields.length > 0 && (
                      <Badge variant="outline">
                        {list.customFields.length} custom field{list.customFields.length > 1 ? "s" : ""}
                      </Badge>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
            )}
          </>
        )}

        <SegmentManager lists={lists} />

        <Card>
          <CardContent className="grid gap-4 p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <CardTitle className="text-base">Global suppression list</CardTitle>
                <CardDescription>
                  Suppressed addresses are skipped on every campaign, across all lists. Data stays in this browser.
                </CardDescription>
              </div>
              <Ban className="size-5 text-muted-foreground" />
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                type="email"
                placeholder="email@example.com"
                value={suppressEmailInput}
                onChange={(e) => setSuppressEmailInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleAddSuppressed()
                }}
              />
              <Button variant="outline" onClick={() => void handleAddSuppressed()}>
                Suppress
              </Button>
              <Button variant="outline" onClick={handleExportSuppressed} disabled={suppressed.length === 0}>
                Export CSV
              </Button>
            </div>
            {suppressed.length === 0 ? (
              <p className="text-sm text-muted-foreground">No suppressed emails yet.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {suppressed.map((row) => (
                  <Badge key={row.email} variant="secondary" className="gap-1 pr-1">
                    {row.email}
                    <button
                      onClick={() => void handleRemoveSuppressed(row.email)}
                      aria-label={`Remove ${row.email} from suppression`}
                      className="ml-1 rounded-full p-0.5 hover:bg-muted"
                    >
                      <X className="size-3" />
                    </button>
                  </Badge>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Create/Edit List Dialog */}
        <Dialog open={listDialogOpen} onOpenChange={setListDialogOpen}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{editingListId ? "Edit" : "New"} List</DialogTitle>
              <DialogDescription>Define the list name and any custom fields for contacts</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-2">
              <div className="grid gap-2">
                <Label htmlFor="list-name">List Name *</Label>
                <Input
                  id="list-name"
                  placeholder="e.g. Subscribers"
                  value={listForm.name}
                  onChange={(e) => setListForm({ ...listForm, name: e.target.value })}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="list-desc">Description</Label>
                <Textarea
                  id="list-desc"
                  placeholder="Brief description of this list"
                  rows={2}
                  value={listForm.description}
                  onChange={(e) => setListForm({ ...listForm, description: e.target.value })}
                />
              </div>
              <div className="grid gap-2">
                <Label>Custom Fields</Label>
                <div className="flex flex-wrap gap-2">
                  {customFields.map((f) => (
                    <Badge key={f.name} variant="secondary" className="gap-1 pr-1">
                      {f.name} ({f.type})
                      <button
                        onClick={() => removeCustomField(f.name)}
                        aria-label={`Remove custom field ${f.name}`}
                        className="ml-1 rounded-full p-0.5 hover:bg-muted"
                      >
                        <X className="size-3" />
                      </button>
                    </Badge>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    placeholder="Field name"
                    value={newFieldName}
                    onChange={(e) => setNewFieldName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && addCustomField()}
                    className="flex-1"
                  />
                  <Select value={newFieldType} onValueChange={(v) => setNewFieldType(v as CustomField["type"])}>
                    <SelectTrigger className="w-28">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="text">Text</SelectItem>
                      <SelectItem value="number">Number</SelectItem>
                      <SelectItem value="date">Date</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button variant="outline" size="sm" onClick={addCustomField}>
                    Add
                  </Button>
                </div>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setListDialogOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSaveList}>{editingListId ? "Update" : "Create"}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <AlertDialog open={pendingDeleteListId !== null} onOpenChange={(open) => !open && setPendingDeleteListId(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete list and contacts?</AlertDialogTitle>
              <AlertDialogDescription>
                This permanently removes the selected list and all contacts inside it. Campaign references to this list
                will also be removed.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                onClick={confirmDeleteList}
              >
                Delete list
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    )
  }

  // --- Render: Contact Detail View ---
  return (
    <div className="content-area">
      <div className="section-header">
        <div className="flex items-center gap-3">
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" onClick={() => setSelectedList(null)} aria-label="Back to lists">
                <ArrowLeft className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Back to lists</TooltipContent>
          </Tooltip>
        </TooltipProvider>
        <div className="flex-1">
          <h2 className="section-title">{selectedList.name}</h2>
          <p className="section-description">
            {selectedList.description || "No description"} &middot; {contacts.length} contacts
          </p>
        </div>
        </div>
        <div className="action-cluster">
          <Button variant="outline" onClick={handleCleanList}>
            <Sparkles className="mr-2 size-4" />
            Clean List
          </Button>
          <label htmlFor="csv-upload" className="cursor-pointer">
            <Button variant="outline" asChild>
              <span>
                <Upload className="mr-2 size-4" />
                Import CSV
              </span>
            </Button>
          </label>
          <input id="csv-upload" type="file" accept=".csv,.txt" className="hidden" onChange={handleFileUpload} />
          <Button variant="outline" onClick={handleExportCsv} disabled={filteredContacts.length === 0}>
            <Download className="mr-2 size-4" />
            Export CSV
          </Button>
          <Button onClick={openCreateContact}>
            <UserPlus className="mr-2 size-4" />
            Add Contact
          </Button>
        </div>
      </div>

      {/* Search */}
      <Input
        placeholder="Search contacts by email, first name, or last name..."
        value={searchQuery}
        onChange={(e) => {
          setSearchQuery(e.target.value)
          setContactPage(1)
        }}
        className="max-w-md"
      />
      <Select
        value={subscriptionFilter}
        onValueChange={(v) => {
          setSubscriptionFilter(v as "all" | "subscribed" | "unsubscribed")
          setContactPage(1)
        }}
      >
        <SelectTrigger className="w-[180px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All contacts</SelectItem>
          <SelectItem value="subscribed">Subscribed</SelectItem>
          <SelectItem value="unsubscribed">Unsubscribed</SelectItem>
        </SelectContent>
      </Select>
      <Select
        value={activeTagFilter}
        onValueChange={(value) => {
          setTagFilter(value)
          setContactPage(1)
        }}
      >
        <SelectTrigger className="w-[180px]" aria-label="Filter by tag">
          <SelectValue placeholder="All tags" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All tags</SelectItem>
          {availableTags.map((tag) => (
            <SelectItem key={tag} value={tag}>
              {tag}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {selectedContacts.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2">
          <span className="text-sm font-medium">{selectedContacts.length} selected</span>
          <Button size="sm" variant="outline" onClick={() => openTagDialog("add", selectedContacts.map((contact) => contact.email))}>
            Add tag
          </Button>
          <Button size="sm" variant="outline" onClick={() => openTagDialog("remove", selectedContacts.map((contact) => contact.email))}>
            Remove tag
          </Button>
          <Button size="sm" variant="outline" onClick={() => void handleBulkUnsubscribe()}>
            Unsubscribe
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setCopyTargetListId("")
              setCopyDialogOpen(true)
            }}
            disabled={lists.filter((list) => list.id !== selectedList.id).length === 0}
          >
            Copy to list
          </Button>
          <Button size="sm" variant="outline" onClick={() => setPendingBulkDelete(true)}>
            Delete
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelectedContactIds([])}>
            Clear
          </Button>
        </div>
      )}

      {/* Validation Summary Cards */}
      {(lastCleanupResult || lastImportReport) && (
        <div className="grid gap-3 md:grid-cols-2">
          {lastCleanupResult && (
            <Card className="border-amber-300/60 bg-amber-50/40 dark:bg-amber-950/10">
              <CardContent className="flex flex-col gap-2 p-4">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm">Last Cleanup Result</CardTitle>
                  <Badge variant="outline">{lastCleanupResult.at.toLocaleTimeString()}</Badge>
                </div>
                <div className="text-2xl font-semibold">{lastCleanupResult.removed} removed</div>
                <p className="text-sm text-muted-foreground">
                  Duplicate emails removed: {lastCleanupResult.duplicatesRemoved}
                </p>
                <p className="text-sm text-muted-foreground">
                  Invalid email format removed: {lastCleanupResult.invalidRemoved}
                </p>
              </CardContent>
            </Card>
          )}
          {lastImportReport && (
            <Card className="border-blue-300/60 bg-blue-50/40 dark:bg-blue-950/10">
              <CardContent className="flex flex-col gap-2 p-4">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm">Last Import Validation</CardTitle>
                  <Badge variant="outline">{lastImportReport.at.toLocaleTimeString()}</Badge>
                </div>
                <p className="text-sm">
                  Imported: <span className="font-semibold">{lastImportReport.imported}</span>
                </p>
                <p className="text-sm">
                  Skipped duplicates in file: <span className="font-semibold">{lastImportReport.duplicatesInImport}</span>
                </p>
                <p className="text-sm">
                  Skipped invalid format: <span className="font-semibold">{lastImportReport.invalid}</span>
                </p>
                <p className="text-sm">
                  Skipped already in list: <span className="font-semibold">{lastImportReport.existingSkipped}</span>
                </p>
                <p className="text-sm">
                  Skipped suppressed: <span className="font-semibold">{lastImportReport.suppressedSkipped}</span>
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {contacts.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Download className="mb-4 size-12 text-muted-foreground/40" />
            <CardTitle className="mb-2 text-base">No contacts yet</CardTitle>
            <CardDescription>Add contacts manually or import from a CSV file</CardDescription>
          </CardContent>
        </Card>
      ) : filteredContacts.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <CardTitle className="mb-2 text-base">No matching contacts</CardTitle>
            <CardDescription>Try a different search or subscription filter.</CardDescription>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <Checkbox
                      checked={allFilteredSelected ? true : someFilteredSelected ? "indeterminate" : false}
                      onCheckedChange={(checked) => toggleSelectAll(checked === true)}
                      aria-label="Select all contacts"
                    />
                  </TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>First Name</TableHead>
                  <TableHead>Last Name</TableHead>
                  <TableHead>Tags</TableHead>
                  {selectedList.customFields.map((f) => (
                    <TableHead key={f.name}>{f.name}</TableHead>
                  ))}
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pagedContacts.map((contact) => {
                  const contactTags = tagsByEmail.get(normalizeEmail(contact.email)) ?? []
                  const otherLists = otherListCounts.get(normalizeEmail(contact.email)) ?? 0
                  return (
                  <TableRow key={contact.id}>
                    <TableCell>
                      <Checkbox
                        checked={contact.id != null && selectedContactIds.includes(contact.id)}
                        onCheckedChange={(checked) => contact.id != null && toggleContactSelection(contact.id, checked === true)}
                        aria-label={`Select ${contact.email}`}
                      />
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span>{contact.email}</span>
                        {otherLists > 0 && (
                          <Badge variant="outline" className="text-xs font-sans">
                            Also in {otherLists} {otherLists === 1 ? "list" : "lists"}
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>{contact.firstName}</TableCell>
                    <TableCell>{contact.lastName}</TableCell>
                    <TableCell>
                      <div className="flex max-w-xs flex-wrap items-center gap-1">
                        {contactTags.map((tag) => (
                          <Badge key={tag} variant="outline" className="gap-1 pr-1 text-xs">
                            {tag}
                            <button
                              type="button"
                              aria-label={`Remove tag ${tag} from ${contact.email}`}
                              className="rounded-full p-0.5 hover:bg-muted"
                              onClick={() => void removeOneTag(contact.email, tag)}
                            >
                              <X className="size-3" />
                            </button>
                          </Badge>
                        ))}
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 px-2 text-xs"
                          onClick={() => openTagDialog("add", [contact.email])}
                        >
                          Add tag
                        </Button>
                      </div>
                    </TableCell>
                    {selectedList.customFields.map((f) => (
                      <TableCell key={f.name} className="text-xs">
                        {contact.customData[f.name] || "-"}
                      </TableCell>
                    ))}
                    <TableCell>
                      {contact.unsubscribed ? (
                        <Badge variant="destructive" className="text-xs">
                          Unsubscribed
                        </Badge>
                      ) : (
                        <Badge variant="secondary" className="bg-success/10 text-success text-xs">
                          Active
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <TooltipProvider>
                        <div className="flex items-center justify-end gap-1">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={contact.unsubscribed ? "Re-subscribe contact" : "Unsubscribe contact"}
                                onClick={() => handleToggleUnsubscribe(contact)}
                              >
                                {contact.unsubscribed ? (
                                  <UserCheck className="size-4" />
                                ) : (
                                  <UserMinus className="size-4" />
                                )}
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>
                              {contact.unsubscribed ? "Re-subscribe" : "Unsubscribe"}
                            </TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label="Edit contact"
                                onClick={() => openEditContact(contact)}
                              >
                                <Pencil className="size-4" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>Edit contact</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label="Delete contact"
                                onClick={() => handleDeleteContact(contact.id!)}
                              >
                                <Trash2 className="size-4 text-destructive" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>Delete contact</TooltipContent>
                          </Tooltip>
                        </div>
                      </TooltipProvider>
                    </TableCell>
                  </TableRow>
                  )
                })}
              </TableBody>
            </Table>
            {filteredContacts.length > CONTACT_PAGE_SIZE && (
              <div className="flex items-center justify-between border-t px-4 py-3 text-sm">
                <span className="text-muted-foreground">
                  Page {contactPage} of {contactPageCount} · {filteredContacts.length} contacts
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={contactPage === 1}
                    onClick={() => setContactPage((page) => Math.max(1, page - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={contactPage >= contactPageCount}
                    onClick={() => setContactPage((page) => Math.min(contactPageCount, page + 1))}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Add/Edit Contact Dialog */}
      <Dialog open={contactDialogOpen} onOpenChange={setContactDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingContactId ? "Edit" : "Add"} Contact</DialogTitle>
            <DialogDescription>Enter the contact details</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="contact-email">Email *</Label>
              <Input
                id="contact-email"
                type="email"
                placeholder="user@example.com"
                value={contactForm.email}
                onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="contact-first">First Name</Label>
                <Input
                  id="contact-first"
                  value={contactForm.firstName}
                  onChange={(e) => setContactForm({ ...contactForm, firstName: e.target.value })}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="contact-last">Last Name</Label>
                <Input
                  id="contact-last"
                  value={contactForm.lastName}
                  onChange={(e) => setContactForm({ ...contactForm, lastName: e.target.value })}
                />
              </div>
            </div>
            {selectedList.customFields.map((f) => (
              <div key={f.name} className="grid gap-2">
                <Label>{f.name}</Label>
                <Input
                  type={f.type === "number" ? "number" : f.type === "date" ? "date" : "text"}
                  value={contactForm.customData[f.name] || ""}
                  onChange={(e) =>
                    setContactForm({
                      ...contactForm,
                      customData: { ...contactForm.customData, [f.name]: e.target.value },
                    })
                  }
                />
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setContactDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSaveContact}>{editingContactId ? "Update" : "Add"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* CSV Import Dialog */}
      <Dialog open={importDialogOpen} onOpenChange={setImportDialogOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Import CSV</DialogTitle>
            <DialogDescription>
              Map your CSV columns to contact fields. {csvData.length > 0 && `Found ${csvData.length - 1} rows.`}
            </DialogDescription>
          </DialogHeader>
          {csvData.length > 0 && (
            <div className="grid gap-4 py-2">
              <p className="text-xs text-muted-foreground">
                During import, invalid emails and duplicates are automatically skipped. You will get a detailed report.
              </p>
              <p className="text-xs text-muted-foreground">CSV Headers: {csvData[0].join(", ")}</p>
              <div className="grid gap-3">
                <div className="grid grid-cols-2 items-center gap-4">
                  <Label>Email Column *</Label>
                  <Select
                    value={csvMapping.email !== undefined ? String(csvMapping.email) : ""}
                    onValueChange={(v) => setCsvMapping({ ...csvMapping, email: parseInt(v) })}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select column" />
                    </SelectTrigger>
                    <SelectContent>
                      {csvData[0].map((h, i) => (
                        <SelectItem key={i} value={String(i)}>
                          {h || `Column ${i + 1}`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid grid-cols-2 items-center gap-4">
                  <Label>First Name Column</Label>
                  <Select
                    value={csvMapping.firstName !== undefined ? String(csvMapping.firstName) : "none"}
                    onValueChange={(v) => {
                      if (v === "none") {
                        const m = { ...csvMapping }
                        delete m.firstName
                        setCsvMapping(m)
                      } else {
                        setCsvMapping({ ...csvMapping, firstName: parseInt(v) })
                      }
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select column" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Skip</SelectItem>
                      {csvData[0].map((h, i) => (
                        <SelectItem key={i} value={String(i)}>
                          {h || `Column ${i + 1}`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid grid-cols-2 items-center gap-4">
                  <Label>Last Name Column</Label>
                  <Select
                    value={csvMapping.lastName !== undefined ? String(csvMapping.lastName) : "none"}
                    onValueChange={(v) => {
                      if (v === "none") {
                        const m = { ...csvMapping }
                        delete m.lastName
                        setCsvMapping(m)
                      } else {
                        setCsvMapping({ ...csvMapping, lastName: parseInt(v) })
                      }
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select column" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Skip</SelectItem>
                      {csvData[0].map((h, i) => (
                        <SelectItem key={i} value={String(i)}>
                          {h || `Column ${i + 1}`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid grid-cols-2 items-center gap-4">
                  <Label>Unsubscribed Column</Label>
                  <Select
                    value={csvMapping.unsubscribed !== undefined ? String(csvMapping.unsubscribed) : "none"}
                    onValueChange={(v) => {
                      if (v === "none") {
                        const m = { ...csvMapping }
                        delete m.unsubscribed
                        setCsvMapping(m)
                      } else {
                        setCsvMapping({ ...csvMapping, unsubscribed: parseInt(v) })
                      }
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select column" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Skip</SelectItem>
                      {csvData[0].map((h, i) => (
                        <SelectItem key={i} value={String(i)}>
                          {h || `Column ${i + 1}`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid grid-cols-2 items-center gap-4">
                  <Label>Tags Column</Label>
                  <Select
                    value={csvMapping.tags !== undefined ? String(csvMapping.tags) : "none"}
                    onValueChange={(v) => {
                      if (v === "none") {
                        const m = { ...csvMapping }
                        delete m.tags
                        setCsvMapping(m)
                      } else {
                        setCsvMapping({ ...csvMapping, tags: parseInt(v) })
                      }
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select column" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Skip</SelectItem>
                      {csvData[0].map((h, i) => (
                        <SelectItem key={i} value={String(i)}>
                          {h || `Column ${i + 1}`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {selectedList.customFields.map((cf) => (
                  <div key={cf.name} className="grid grid-cols-2 items-center gap-4">
                    <Label>{cf.name}</Label>
                    <Select
                      value={
                        csvMapping[`custom_${cf.name}`] !== undefined ? String(csvMapping[`custom_${cf.name}`]) : "none"
                      }
                      onValueChange={(v) => {
                        if (v === "none") {
                          const m = { ...csvMapping }
                          delete m[`custom_${cf.name}`]
                          setCsvMapping(m)
                        } else {
                          setCsvMapping({ ...csvMapping, [`custom_${cf.name}`]: parseInt(v) })
                        }
                      }}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select column" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Skip</SelectItem>
                        {csvData[0].map((h, i) => (
                          <SelectItem key={i} value={String(i)}>
                            {h || `Column ${i + 1}`}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ))}
              </div>

              {/* Preview */}
              {csvData.length > 1 && (
                <div className="rounded-lg border p-3">
                  <p className="mb-2 text-xs font-medium text-muted-foreground">Preview (first 3 rows)</p>
                  <div className="overflow-x-auto text-xs">
                    <table className="w-full">
                      <thead>
                        <tr>
                          {csvData[0].map((h, i) => (
                            <th key={i} className="px-2 py-1 text-left font-medium text-muted-foreground">
                              {h || `Col ${i + 1}`}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {csvData.slice(1, 4).map((row, ri) => (
                          <tr key={ri}>
                            {row.map((cell, ci) => (
                              <td key={ci} className="px-2 py-1 text-foreground">
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setImportDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleImport}>Import {csvData.length > 1 ? csvData.length - 1 : 0} Contacts</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={pendingDeleteContactId !== null}
        onOpenChange={(open) => !open && setPendingDeleteContactId(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove contact?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the contact from the current list. Tags stay on the email for other lists.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={confirmDeleteContact}
            >
            Remove contact
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

      <Dialog open={tagDialog !== null} onOpenChange={(open) => !open && setTagDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tagDialog === "remove" ? "Remove tag" : "Add tag"}</DialogTitle>
            <DialogDescription>
              Tags are stored on the email address, so they apply on every list.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="contact-tag">Tag</Label>
            <Input
              id="contact-tag"
              value={tagInput}
              onChange={(event) => setTagInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void handleApplyTag()
              }}
              placeholder="vip"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTagDialog(null)}>
              Cancel
            </Button>
            <Button onClick={() => void handleApplyTag()}>{tagDialog === "remove" ? "Remove" : "Add"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={copyDialogOpen} onOpenChange={setCopyDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Copy to another list</DialogTitle>
            <DialogDescription>
              Emails already on the target list are skipped. Tags stay with the email.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label>Target list</Label>
            <Select value={copyTargetListId} onValueChange={setCopyTargetListId}>
              <SelectTrigger>
                <SelectValue placeholder="Choose a list" />
              </SelectTrigger>
              <SelectContent>
                {lists
                  .filter((list) => list.id !== selectedList.id)
                  .map((list) => (
                    <SelectItem key={list.id} value={String(list.id)}>
                      {list.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCopyDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void handleCopySelected()} disabled={!copyTargetListId}>
              Copy
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={pendingBulkDelete} onOpenChange={setPendingBulkDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove selected contacts?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes {selectedContacts.length} {selectedContacts.length === 1 ? "contact" : "contacts"} from this
              list. Tags stay on the email for other lists.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => void confirmBulkDelete()}
            >
              Remove contacts
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
