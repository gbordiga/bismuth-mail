"use client"

import { useState, useEffect, useCallback, useMemo } from "react"
import { Page, PageEmpty, PageHeader, PageList, PageListHeader, PageRow, PageTab, PageTabs, PageToolbar } from "@/components/page-layout"
import { db, type EmailList, type Contact, type CustomField, type SuppressedEmail } from "@/lib/db"
import { downloadCsv, parseCSV } from "@/lib/csv"
import { isValidEmail, normalizeEmail } from "@/lib/email"
import { planContactImport, buildImportOutcome, DEFAULT_IMPORT_UPSERT_MODE, IMPORT_UPSERT_MODES, IMPORT_UPSERT_MODE_HINTS, IMPORT_UPSERT_MODE_LABELS, IMPORT_REJECTION_REASON_LABELS, IMPORT_REJECTION_LIMIT, rejectionCsvRows, rejectionRowsForCsv, type ImportRejection, type ImportUpsertMode } from "@/lib/import-contacts"
import { customFieldNameForColumn, guessImportMapping, unmappedImportColumns } from "@/lib/import-headers"
import { detectMailchimpMapping, planMailchimpImport, type ImportSource, type MailchimpMapping } from "@/lib/import-mailchimp"
import { formatTagsCell, normalizeTag } from "@/lib/tags"
import {
  CONTACT_STATUSES,
  CONTACT_STATUS_HINTS,
  CONTACT_STATUS_LABELS,
  contactStatusLabel,
  effectiveContactStatus,
  type ContactStatus,
} from "@/lib/contact-status"
import { setContactStatusByIds, markContactsCleaned } from "@/lib/repositories/contact-repository"
import { applyImportOutcome, applyImportUpdates } from "@/lib/repositories/import-repository"
import { SUPPRESSION_REASON_LABELS, normalizeSuppressionReason } from "@/lib/suppression"
import { ContactTimelineDialog } from "@/components/contact-timeline"
import { loadLastContactByEmail } from "@/lib/repositories/timeline-repository"
import { lastContactMeta } from "@/lib/reports"
import { addTagToEmails, countOtherLists, listTagsByEmail, removeTagFromEmails } from "@/lib/repositories/tag-repository"
import { copyName, filterByQuery, filterContacts, type SubscriptionFilter } from "@/lib/operator"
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
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { PageSearch } from "@/components/page-search"
import { Plus, Pencil, Trash2, Upload, X, Download, UserPlus, Sparkles, UserMinus, UserCheck, UserCog, Ban, Copy, MoreHorizontal, Users, History, ChevronDown, Tag } from "lucide-react"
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
  const [importSource, setImportSource] = useState<ImportSource>("generic")
  const [mailchimpMapping, setMailchimpMapping] = useState<MailchimpMapping | null>(null)
  // Which behaviour an import applies to a contact the list already has. One choice for custom
  // data and tags together, because a row reported as skipped must not be mutated either way.
  const [importUpsert, setImportUpsert] = useState<ImportUpsertMode>(DEFAULT_IMPORT_UPSERT_MODE)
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
    updated: number
    /** Addresses already on the list. Counted as skipped only when the mode refuses to touch them. */
    existing: number
    skipped: number
    invalid: number
    duplicatesInImport: number
    suppressedSkipped: number
    /** The rows that were not imported, with the reason, so one toast is not the whole story. */
    rejected: ImportRejection[]
    rejectedTotal: number
    upsert: ImportUpsertMode
    at: Date
  } | null>(null)
  const [contactPage, setContactPage] = useState(1)
  const [subscriptionFilter, setSubscriptionFilter] = useState<SubscriptionFilter>("all")
  const [tagFilter, setTagFilter] = useState("all")
  const [tagsByEmail, setTagsByEmail] = useState<Map<string, string[]>>(new Map())
  const [otherListCounts, setOtherListCounts] = useState<Map<string, number>>(new Map())
  // "Last contact with this address", derived from sendLogs like everything else about delivery.
  // Derived rather than stored: a column would go stale the first time a send wrote a log but
  // did not update the contact, and a value computed from the log cannot.
  const [lastContactByEmail, setLastContactByEmail] = useState<Map<string, Date>>(new Map())
  const [selectedContactIds, setSelectedContactIds] = useState<number[]>([])
  const [timelineEmail, setTimelineEmail] = useState<string | null>(null)
  const [tagDialog, setTagDialog] = useState<"add" | "remove" | null>(null)
  const [tagTargets, setTagTargets] = useState<string[]>([])
  const [tagInput, setTagInput] = useState("")
  const [copyDialogOpen, setCopyDialogOpen] = useState(false)
  const [copyTargetListId, setCopyTargetListId] = useState("")
  const [pendingBulkDelete, setPendingBulkDelete] = useState(false)
  const [suppressed, setSuppressed] = useState<SuppressedEmail[]>([])
  const [suppressEmailInput, setSuppressEmailInput] = useState("")
  const [listsTab, setListsTab] = useState<"lists" | "suppression">("lists")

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
    const [tags, others, lastContact] = await Promise.all([
      listTagsByEmail(emails),
      countOtherLists(listId, emails),
      loadLastContactByEmail(emails),
    ])
    setTagsByEmail(tags)
    setOtherListCounts(others)
    setLastContactByEmail(lastContact)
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
      const createdAt = new Date()
      const id = Number(
        await db.emailLists.add({
          name: listForm.name,
          description: listForm.description,
          customFields,
          createdAt,
        }),
      )
      toast.success("List created")
      setSelectedList({
        id,
        name: listForm.name,
        description: listForm.description,
        customFields,
        createdAt,
      })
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
        status: "subscribed",
        consent: { source: "manual", at: new Date() },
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

  async function handleSetStatus(
    status: ContactStatus,
    targets = selectedContacts,
    clearSelection = true,
    reason: "manual" | "bounced" = "manual",
  ) {
    const ids = targets.flatMap((contact) => (contact.id == null ? [] : [contact.id]))
    if (ids.length === 0) return
    const emails = [...new Set(targets.map((contact) => normalizeEmail(contact.email)))]

    if (status === "cleaned") {
      // A hard bounce is a property of the address, so a manual clean has to reach every copy
      // of it; otherwise the same person stays subscribed on another list. The suppression
      // list is what the sender checks. The reason is the one chosen here, or a later SMTP bounce.
      for (const email of emails) {
        await markContactsCleaned(email)
        await suppressEmail(email, reason)
      }
    } else {
      await setContactStatusByIds(ids, status)
    }
    // Unsubscribing and cleaning are global facts about the address, so the suppression list
    // has to agree with the contact rows; archiving and re-subscribing are local states.
    if (status === "unsubscribed") {
      for (const email of emails) await setEmailSubscription(email, true)
    }
    if (status === "subscribed") {
      for (const email of emails) await unsuppressEmail(email)
    }
    if (clearSelection) setSelectedContactIds([])
    toast.success(
      `${ids.length} ${ids.length === 1 ? "contact" : "contacts"} marked ${contactStatusLabel(status).toLowerCase()}`,
    )
    await loadContacts(selectedList!.id!)
    await loadLists()
  }

  function handleExportCsv() {
    if (!selectedList) return
    const headers = [
      "email",
      "firstName",
      "lastName",
      "status",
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
        effectiveContactStatus(contact),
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
    // A manual block is a suppression and nothing else. Writing `unsubscribed` onto the contact
    // rows would record a consent statement the person never made, and removing the block later
    // would silently re-subscribe them; the suppression alone already outranks any status.
    await suppressEmail(suppressEmailInput, "manual")
    setSuppressEmailInput("")
    toast.success("Email added to the global suppression list")
    loadLists()
  }

  async function handleRemoveSuppressed(email: string) {
    // Only the block is lifted. Whatever the contact rows say is what applies again, so an
    // address removed from the block list is not granted `subscribed` by the removal.
    await unsuppressEmail(email)
    toast.success("Email removed from suppression. Its contact status applies again.")
    loadLists()
  }

  function handleExportSuppressed() {
    if (suppressed.length === 0) {
      toast.error("The suppression list is empty")
      return
    }
    downloadCsv("suppressed-emails.csv", [
      ["email", "reason", "createdAt"],
      ...suppressed.map((row) => [
        row.email,
        normalizeSuppressionReason(row.reason),
        row.createdAt ? new Date(row.createdAt).toISOString() : "",
      ]),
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
      // A Mailchimp export is recognised by its headers, so the operator does not have to map
      // a dozen columns the app already knows how to read.
      const mailchimp = detectMailchimpMapping(rows[0])
      setMailchimpMapping(mailchimp)
      setImportSource(mailchimp ? "mailchimp" : "generic")
      setImportUpsert(DEFAULT_IMPORT_UPSERT_MODE)
      const headers = rows[0]
      // The guess is token-equality against a small alias table, so "Mailing Address" does not
      // become the email column and "First Purchase Date" does not become the first name.
      const guessed = guessImportMapping(headers)
      const mapping: Record<string, number> = {}
      for (const [role, column] of Object.entries(guessed)) {
        mapping[role] = column as number
      }
      // A declared custom field is still matched by name, because that is a name the operator
      // chose and expects to round-trip.
      for (const cf of selectedList?.customFields ?? []) {
        const wanted = cf.name.trim().toLowerCase()
        const idx = headers.findIndex((h) => h.trim().toLowerCase() === wanted)
        if (idx !== -1) mapping[`custom_${cf.name}`] = idx
      }
      setCsvMapping(mapping)
      setImportDialogOpen(true)
    }
    reader.readAsText(file)
    e.target.value = ""
  }

  /** Adds an ignored column as a custom field on the list and maps it, in one click. */
  async function handleAddIgnoredColumnAsCustomField(columnIndex: number) {
    if (!selectedList) return
    const header = csvData[0]?.[columnIndex] ?? ""
    const name = customFieldNameForColumn(header)
    if (!name) return
    if (selectedList.customFields.some((field) => field.name.toLowerCase() === name.toLowerCase())) {
      setCsvMapping((current) => ({ ...current, [`custom_${name}`]: columnIndex }))
      return
    }
    // The list remembers the field so the next import maps it by name; text is the only type an
    // unknown column can honestly be given.
    const customFields = [...selectedList.customFields, { name, type: "text" as const }]
    await db.emailLists.update(selectedList.id!, { customFields })
    setSelectedList({ ...selectedList, customFields })
    setCsvMapping((current) => ({ ...current, [`custom_${name}`]: columnIndex }))
    toast.success(`Added "${name}" as a custom field`)
  }

  async function handleImport() {
    const dataRows = csvData.slice(1)
    const existingContacts = await db.contacts.where("listId").equals(selectedList!.id!).toArray()
    const suppressedEmails = await getSuppressedEmailSet()
    const existingEmails = existingContacts.map((c) => c.email)
    const importedAt = new Date()

    /**
     * One report for both file formats. The important part is that the numbers describe what
     * actually happened: in `skip` mode an existing contact is skipped; in the other two modes it
     * is either updated or left alone because it already had every value the file carries, and
     * either way it is not counted as "skipped" as though the import had refused it.
     */
    function describeOutcome(args: {
      imported: number
      updated: number
      existing: number
      invalid: number
      duplicatesInFile: number
      suppressedSkipped: number
    }): void {
      const skipped =
        args.invalid + args.duplicatesInFile + args.suppressedSkipped + (importUpsert === "skip" ? args.existing : 0)
      setLastImportReport({
        imported: args.imported,
        updated: args.updated,
        existing: args.existing,
        skipped,
        invalid: args.invalid,
        duplicatesInImport: args.duplicatesInFile,
        suppressedSkipped: args.suppressedSkipped,
        rejected: planRejected,
        rejectedTotal: planRejectedTotal,
        upsert: importUpsert,
        at: importedAt,
      })
      const parts = [`${args.imported} added`]
      if (args.updated > 0) parts.push(`${args.updated} updated`)
      if (importUpsert !== "skip" && args.existing > args.updated) {
        parts.push(`${args.existing - args.updated} already complete`)
      }
      if (skipped > 0) {
        parts.push(
          `${skipped} skipped (invalid: ${args.invalid}, duplicates in file: ${args.duplicatesInFile}, already in list: ${importUpsert === "skip" ? args.existing : 0}, suppressed: ${args.suppressedSkipped})`,
        )
      }
      toast.success(`${parts.join(", ")}.`)
    }

    let planRejected: ImportRejection[] = []
    let planRejectedTotal = 0

    if (importSource === "mailchimp" && mailchimpMapping) {
      const plan = planMailchimpImport({
        dataRows,
        mapping: mailchimpMapping,
        existingEmails,
        existingContacts,
        suppressedEmails,
        upsert: importUpsert,
      })
      planRejected = plan.rejected
      planRejectedTotal = plan.rejectedTotal
      const statusByEmail = new Map(plan.statusByEmail.map((row) => [row.email, row.status]))
      const consentByEmail = new Map(plan.consentByEmail.map((row) => [row.email, row.at]))

      // Both import paths build their rows here, so an unsubscribed or bounced row always writes
      // the contact status *and* the global suppression together.
      const outcome = buildImportOutcome({
        listId: selectedList!.id!,
        consentSource: "mailchimp-import",
        importedAt,
        rows: plan.toAdd.map((row) => ({
          email: row.email,
          firstName: row.firstName,
          lastName: row.lastName,
          customData: row.customData,
          status: statusByEmail.get(row.email) ?? "subscribed",
          at: consentByEmail.get(row.email),
        })),
        // A Mailchimp row for an address already on the list creates no contact row, but its
        // unsubscribe or bounce is still a fact the global suppression has to carry.
        suppressionRows: plan.statusByEmail,
      })
      const toAdd = outcome.contacts

      // Tags, contact rows and the global suppressions land together: Mailchimp keeps
      // unsubscribes and bounces in its own suppression list, and carrying them over means a
      // migrated audience is not mailed the people who already left, on any list.
      await applyImportOutcome(outcome, plan.tagsToAdd)
      const { updated } = await applyImportUpdates(selectedList!.id!, plan.updates)

      describeOutcome({
        imported: toAdd.length,
        updated,
        existing: plan.alreadyInList,
        invalid: plan.invalid,
        duplicatesInFile: plan.duplicatesInFile,
        suppressedSkipped: plan.suppressedSkipped,
      })
      setImportDialogOpen(false)
      setCsvData([])
      setMailchimpMapping(null)
      loadContacts(selectedList!.id!)
      loadLists()
      return
    }

    if (csvMapping.email === undefined) {
      toast.error("Please map the email column")
      return
    }
    const custom: Record<string, number> = {}
    for (const cf of selectedList?.customFields ?? []) {
      const idx = csvMapping[`custom_${cf.name}`]
      if (idx !== undefined) custom[cf.name] = idx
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
      existingEmails,
      existingContacts,
      suppressedEmails,
      upsert: importUpsert,
    })
    planRejected = plan.rejected

    // Both import paths build their rows here, so an unsubscribed row always writes the contact
    // status *and* the global suppression: without the suppression the person is still reachable
    // through every other list they are on.
    const outcome = buildImportOutcome({
      listId: selectedList!.id!,
      consentSource: "csv-import",
      importedAt,
      rows: plan.toAdd.map((row) => ({
        email: row.email,
        firstName: row.firstName,
        lastName: row.lastName,
        customData: row.customData,
        status: row.unsubscribed ? "unsubscribed" : "subscribed",
      })),
    })
    const toAdd = outcome.contacts

    // Rows, tags and the global suppressions land together: an unsubscribed row from a generic
    // CSV is a person who asked to stop, not a note about one list.
    await applyImportOutcome(outcome, plan.tagsToAdd)
    const { updated } = await applyImportUpdates(selectedList!.id!, plan.updates)

    describeOutcome({
      imported: toAdd.length,
      updated,
      existing: plan.alreadyInList,
      invalid: plan.invalid,
      duplicatesInFile: plan.duplicatesInFile,
      suppressedSkipped: plan.suppressedSkipped,
    })
    setImportDialogOpen(false)
    setCsvData([])
    setMailchimpMapping(null)
    loadContacts(selectedList!.id!)
    loadLists()
  }

  function handleExportRejectedRows() {
    if (!lastImportReport || lastImportReport.rejected.length === 0) return
    downloadCsv("rejected-import-rows.csv", rejectionRowsForCsv(rejectionCsvRows(lastImportReport.rejected)))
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
        status: effectiveContactStatus(contact),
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

  // Derived from the mapping rather than tracked alongside it: adding a column as a custom field
  // maps it, the mapping changes, and the column leaves the ignored list on the next render.
  // Mailchimp exports read every column they recognise, so nothing is "ignored" there.
  const importIgnoredColumns =
    importSource === "mailchimp"
      ? []
      : unmappedImportColumns(
          csvData[0] ?? [],
          Object.values(csvMapping).filter((index): index is number => typeof index === "number"),
        )

  /**
   * A dry run of the import while the dialog is open: the same planner, the same inputs, nothing
   * written. It is what lets the dialog name the rows it will refuse before the operator commits
   * to them, instead of one aggregate toast afterwards.
   */
  const importPreview = useMemo(() => {
    if (!selectedList || csvData.length < 2) return null
    const dataRows = csvData.slice(1)
    const existingEmails = contacts.map((contact) => contact.email)
    const existingContactRows = contacts.map((contact) => ({
      email: contact.email,
      firstName: contact.firstName,
      lastName: contact.lastName,
      customData: contact.customData,
    }))
    const suppressedEmails = suppressed.map((row) => row.email)

    if (importSource === "mailchimp" && mailchimpMapping) {
      const plan = planMailchimpImport({
        dataRows,
        mapping: mailchimpMapping,
        existingEmails,
        existingContacts: existingContactRows,
        suppressedEmails,
        upsert: importUpsert,
      })
      return {
        rejected: plan.rejected,
        rejectedTotal: plan.rejectedTotal,
        added: plan.toAdd.length,
        updated: plan.updates.length,
        existing: plan.alreadyInList,
        blockingProblem: null,
      }
    }

    if (csvMapping.email === undefined) {
      return {
        rejected: [] as ImportRejection[],
        rejectedTotal: 0,
        added: 0,
        updated: 0,
        existing: 0,
        blockingProblem: "Map the email column to continue." as string | null,
      }
    }
    const custom: Record<string, number> = {}
    for (const cf of selectedList.customFields) {
      const idx = csvMapping[`custom_${cf.name}`]
      if (idx !== undefined) custom[cf.name] = idx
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
      existingEmails,
      existingContacts: existingContactRows,
      suppressedEmails,
      upsert: importUpsert,
    })
    return {
      rejected: plan.rejected,
      rejectedTotal: plan.rejectedTotal,
      added: plan.toAdd.length,
      updated: plan.updates.length,
      existing: plan.alreadyInList,
      blockingProblem: null as string | null,
    }
  }, [selectedList, csvData, contacts, suppressed, importSource, mailchimpMapping, csvMapping, importUpsert])

  // --- Render: List View ---
  if (!selectedList) {
    return (
      <Page>
        <PageHeader
          title="Lists"
          actions={
            listsTab === "lists" ? (
              <Button onClick={openCreateList}>
                <Plus className="size-4" />
                Create List
              </Button>
            ) : null
          }
          tabs={
            <PageTabs label="Audience">
              {(
                [
                  { id: "lists" as const, label: "Lists", count: lists.length, icon: Users },
                  { id: "suppression" as const, label: "Suppression", count: suppressed.length, icon: Ban },
                ]
              ).map((item) => {
                const Icon = item.icon
                return (
                  <PageTab key={item.id} active={listsTab === item.id} onClick={() => setListsTab(item.id)}>
                    <Icon className="size-4" />
                    {item.label}
                    {"count" in item && item.count != null ? (
                      <span className="text-muted-foreground">{item.count}</span>
                    ) : null}
                  </PageTab>
                )
              })}
            </PageTabs>
          }
        />

        {listsTab === "lists" && (
        lists.length === 0 ? (
          <PageEmpty
            title="No email lists yet"
            description="Create a list, then add or import contacts."
            action={
              <Button onClick={openCreateList}>
                <Plus className="size-4" />
                Create list
              </Button>
            }
          />
        ) : (
          <>
            {lists.length > 1 && (
              <PageSearch
                value={listQuery}
                onChange={setListQuery}
                placeholder="Search lists"
                ariaLabel="Search lists"
              />
            )}
            {visibleLists.length === 0 ? (
              <p className="inline-hint">No lists match that search.</p>
            ) : (
            <PageList>
              <PageListHeader>
                <span className="size-4 shrink-0" />
                <span className="min-w-0 flex-1">Name</span>
                <span className="hidden w-28 shrink-0 text-right sm:block">Contacts</span>
                <span className="size-9 shrink-0" />
              </PageListHeader>
              {visibleLists.map((list) => (
                <PageRow key={list.id}>
                  <Users className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <button
                    type="button"
                    className="list-row-button"
                    aria-label={`Open list ${list.name}`}
                    onClick={() => setSelectedList(list)}
                  >
                    <span className="block truncate text-sm font-medium">{list.name}</span>
                    {list.description?.trim() ? (
                      <span className="block truncate text-sm text-muted-foreground">{list.description}</span>
                    ) : null}
                  </button>
                  <span className="hidden w-28 shrink-0 text-right text-xs tabular-nums text-muted-foreground sm:block">
                    {list.contactCount} {list.contactCount === 1 ? "contact" : "contacts"}
                  </span>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label={`Actions for ${list.name}`}>
                        <MoreHorizontal className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => openEditList(list)}>
                        <Pencil className="size-4" />
                        Edit
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => void handleDuplicateList(list)}>
                        <Copy className="size-4" />
                        Duplicate
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onClick={() => handleDeleteList(list.id!)}>
                        <Trash2 className="size-4" />
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </PageRow>
              ))}
            </PageList>
            )}
          </>
        )
        )}

        {listsTab === "suppression" && (
          <>
            <p className="page-description">
              These addresses are skipped on every message, across all lists. A block added here does not change the
              contact's status: remove it and whatever the contact row says applies again.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Input
                type="email"
                placeholder="email@example.com"
                value={suppressEmailInput}
                onChange={(e) => setSuppressEmailInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleAddSuppressed()
                }}
                aria-label="Email to suppress"
                className="sm:max-w-sm"
              />
              <div className="toolbar-actions">
                <Button variant="outline" onClick={() => void handleAddSuppressed()}>
                  <Ban className="size-4" />
                  Suppress
                </Button>
                <Button variant="outline" onClick={handleExportSuppressed} disabled={suppressed.length === 0}>
                  <Download className="size-4" />
                  Export
                </Button>
              </div>
            </div>
            {suppressed.length === 0 ? (
              <PageEmpty
                title="Nothing suppressed"
                description="Add an address here to keep it off every send."
              />
            ) : (
              <PageList>
                <PageListHeader>
                  <span className="min-w-0 flex-1">Email</span>
                  <span className="hidden w-56 shrink-0 text-xs sm:block">Reason</span>
                  <span className="w-20 shrink-0 text-right">Actions</span>
                </PageListHeader>
                {suppressed.map((row) => {
                  const reason = normalizeSuppressionReason(row.reason)
                  return (
                    <PageRow key={row.email}>
                      <span className="min-w-0 flex-1 truncate font-mono text-sm">{row.email}</span>
                      <span className="hidden w-56 shrink-0 truncate text-xs text-muted-foreground sm:block">
                        {SUPPRESSION_REASON_LABELS[reason]}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="w-20 justify-end"
                        onClick={() => void handleRemoveSuppressed(row.email)}
                      >
                        Remove
                      </Button>
                    </PageRow>
                  )
                })}
              </PageList>
            )}
          </>
        )}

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
      </Page>
    )
  }

  // --- Render: Contact Detail View ---
  return (
    <Page>
      <PageHeader
        title={selectedList.name}
        description={
          <>
            {contacts.length} {contacts.length === 1 ? "contact" : "contacts"}
            {selectedList.description?.trim() ? ` · ${selectedList.description}` : ""}
          </>
        }
        onBack={() => setSelectedList(null)}
        backLabel="Lists"
        actions={
          <>
          <input id="csv-upload" type="file" accept=".csv,.txt" className="hidden" onChange={handleFileUpload} />
          <Button onClick={openCreateContact}>
            <UserPlus className="size-4" />
            Add contact
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" aria-label="List actions">
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => document.getElementById("csv-upload")?.click()}>
                <Upload className="size-4" />
                Import CSV
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleExportCsv} disabled={filteredContacts.length === 0}>
                <Download className="size-4" />
                Export CSV
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleCleanList}>
                <Sparkles className="size-4" />
                Clean duplicates
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => openEditList(selectedList)}>
                <Pencil className="size-4" />
                Edit list
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          </>
        }
      />

      <PageToolbar>
        <PageSearch
          value={searchQuery}
          onChange={(value) => {
            setSearchQuery(value)
            setContactPage(1)
          }}
          placeholder="Search contacts…"
          ariaLabel="Search contacts"
          className="sm:max-w-xs"
        />
        <Select
          value={subscriptionFilter}
          onValueChange={(v) => {
            setSubscriptionFilter(v as SubscriptionFilter)
            setContactPage(1)
          }}
        >
          <SelectTrigger className="w-full sm:w-[180px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All contacts</SelectItem>
            {CONTACT_STATUSES.map((status) => (
              <SelectItem key={status} value={status}>
                {CONTACT_STATUS_LABELS[status]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={activeTagFilter}
          onValueChange={(value) => {
            setTagFilter(value)
            setContactPage(1)
          }}
        >
          <SelectTrigger className="w-full sm:w-[180px]" aria-label="Filter by tag">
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
      </PageToolbar>
      {selectedContacts.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card px-3 py-2">
          <span className="mr-1 text-sm font-medium">{selectedContacts.length} selected</span>
          <Button size="sm" variant="outline" onClick={() => openTagDialog("add", selectedContacts.map((contact) => contact.email))}>
            <Tag className="size-3.5" />
            Add tag
          </Button>
          <Button size="sm" variant="outline" onClick={() => openTagDialog("remove", selectedContacts.map((contact) => contact.email))}>
            <Tag className="size-3.5" />
            Remove tag
          </Button>
          <Button size="sm" variant="outline" onClick={() => void handleBulkUnsubscribe()}>
            Unsubscribe
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline">
                <UserCog className="size-3.5" />
                Set status
                <ChevronDown className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-72">
              {CONTACT_STATUSES.map((status) =>
                status === "cleaned" ? (
                  <span key={status}>
                    <DropdownMenuItem
                      onClick={() => void handleSetStatus(status, selectedContacts, true, "manual")}
                      className="flex flex-col items-start gap-0.5"
                    >
                      <span>Suspended · by hand</span>
                      <span className="text-xs text-muted-foreground">Records “Blocked manually” on the suppression list.</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => void handleSetStatus(status, selectedContacts, true, "bounced")}
                      className="flex flex-col items-start gap-0.5"
                    >
                      <span>Suspended · bounced</span>
                      <span className="text-xs text-muted-foreground">Records “Bounced” on the suppression list.</span>
                    </DropdownMenuItem>
                  </span>
                ) : (
                  <DropdownMenuItem
                    key={status}
                    onClick={() => void handleSetStatus(status)}
                    className="flex flex-col items-start gap-0.5"
                  >
                    <span>{CONTACT_STATUS_LABELS[status]}</span>
                    <span className="text-xs text-muted-foreground">{CONTACT_STATUS_HINTS[status]}</span>
                  </DropdownMenuItem>
                ),
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setCopyTargetListId("")
              setCopyDialogOpen(true)
            }}
            disabled={lists.filter((list) => list.id !== selectedList.id).length === 0}
          >
            Copy
          </Button>
          <Button size="sm" variant="outline" onClick={() => setPendingBulkDelete(true)}>
            Delete
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelectedContactIds([])}>
            Clear
          </Button>
        </div>
      )}

      {lastCleanupResult && (
        <p className="inline-hint">
          Cleanup: {lastCleanupResult.removed} removed ({lastCleanupResult.duplicatesRemoved} duplicates,{" "}
          {lastCleanupResult.invalidRemoved} invalid)
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setLastCleanupResult(null)}>
            Dismiss
          </Button>
        </p>
      )}
      {lastImportReport && (
        <div className="inline-hint">
          <span>
            Import ({IMPORT_UPSERT_MODE_LABELS[lastImportReport.upsert].toLowerCase()}):{" "}
            {lastImportReport.imported} added
            {lastImportReport.updated > 0 ? `, ${lastImportReport.updated} updated` : ""}
            {lastImportReport.skipped > 0 ? `, ${lastImportReport.skipped} skipped` : ""}
          </span>
          {lastImportReport.rejected.length > 0 ? (
            <Button size="sm" variant="ghost" className="ml-auto" onClick={handleExportRejectedRows}>
              <Download className="size-3.5" />
              Export {lastImportReport.rejectedTotal} rejected
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            className={lastImportReport.rejected.length > 0 ? "" : "ml-auto"}
            onClick={() => setLastImportReport(null)}
          >
            Dismiss
          </Button>
        </div>
      )}

      {contacts.length === 0 ? (
        <PageEmpty
          title="No contacts yet"
          description="Add one person, or import a CSV."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button onClick={openCreateContact}>
                <UserPlus className="size-4" />
                Add contact
              </Button>
              <Button variant="outline" onClick={() => document.getElementById("csv-upload")?.click()}>
                <Upload className="size-4" />
                Import CSV
              </Button>
            </div>
          }
        />
      ) : filteredContacts.length === 0 ? (
        <p className="inline-hint">No contacts match these filters.</p>
      ) : (
        <div className="flex flex-col">
          <div className="mb-2 flex items-center gap-3 px-1">
            <Checkbox
              checked={allFilteredSelected ? true : someFilteredSelected ? "indeterminate" : false}
              onCheckedChange={(checked) => toggleSelectAll(checked === true)}
              aria-label="Select all contacts"
            />
            <span className="text-xs text-muted-foreground">
              {filteredContacts.length} shown
              {filteredContacts.length !== contacts.length ? ` of ${contacts.length}` : ""}
            </span>
          </div>
          <PageList>
            <PageListHeader>
              <span className="size-4 shrink-0" />
              <span className="min-w-0 flex-1">Contact</span>
              <span className="hidden w-28 shrink-0 sm:block">Status</span>
              <span className="size-9 shrink-0" />
            </PageListHeader>
            {pagedContacts.map((contact) => {
              const contactTags = tagsByEmail.get(normalizeEmail(contact.email)) ?? []
              const otherLists = otherListCounts.get(normalizeEmail(contact.email)) ?? 0
              const displayName = `${contact.firstName} ${contact.lastName}`.trim()
              const customBits = selectedList.customFields
                .map((field) => {
                  const value = contact.customData[field.name]
                  return value ? `${field.name}: ${value}` : null
                })
                .filter(Boolean)
              const status = effectiveContactStatus(contact)
              const held = suppressed.find((row) => normalizeEmail(row.email) === normalizeEmail(contact.email))
              const meta = [
                otherLists > 0 ? `also in ${otherLists} ${otherLists === 1 ? "list" : "lists"}` : null,
                contact.consent ? `from ${contact.consent.source}` : null,
                lastContactMeta(lastContactByEmail.get(normalizeEmail(contact.email)) ?? null),
                status === "cleaned" && held ? SUPPRESSION_REASON_LABELS[normalizeSuppressionReason(held.reason)] : null,
                ...customBits,
              ]
                .filter(Boolean)
                .join(" · ")
              return (
                <PageRow key={contact.id}>
                  <Checkbox
                    checked={contact.id != null && selectedContactIds.includes(contact.id)}
                    onCheckedChange={(checked) =>
                      contact.id != null && toggleContactSelection(contact.id, checked === true)
                    }
                    aria-label={`Select ${contact.email}`}
                  />
                  <button type="button" className="list-row-button" onClick={() => openEditContact(contact)}>
                    <span className="block truncate text-sm font-medium">{displayName || contact.email}</span>
                    <span className="block truncate font-mono text-xs text-muted-foreground">
                      {displayName ? contact.email : "No name"}
                    </span>
                    {contactTags.length > 0 ? (
                      <span className="mt-1 flex flex-wrap gap-1">
                        {contactTags.map((tag) => (
                          <Badge key={tag} variant="secondary" className="font-sans">
                            <Tag className="size-3" aria-hidden />
                            {tag}
                          </Badge>
                        ))}
                      </span>
                    ) : null}
                    {meta ? <span className="mt-0.5 block truncate text-xs text-muted-foreground">{meta}</span> : null}
                  </button>
                  <Badge variant={status === "cleaned" || status === "unsubscribed" ? "outline" : "secondary"} className="hidden w-28 shrink-0 sm:inline-flex">
                    {contactStatusLabel(status)}
                  </Badge>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label={`Actions for ${contact.email}`}>
                        <MoreHorizontal className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => openEditContact(contact)}>
                        <Pencil className="size-4" />
                        Edit
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setTimelineEmail(contact.email)}>
                        <History className="size-4" />
                        Delivery timeline
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => openTagDialog("add", [contact.email])}>
                        <Tag className="size-4" />
                        Add tag
                      </DropdownMenuItem>
                      <DropdownMenuSub>
                        <DropdownMenuSubTrigger>
                          <UserCog className="size-4" />
                          Set status
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent className="w-72">
                          {CONTACT_STATUSES.map((next) =>
                            next === "cleaned" ? (
                              <span key={next}>
                                <DropdownMenuItem
                                  onClick={() => void handleSetStatus(next, [contact], false, "manual")}
                                  className="flex flex-col items-start gap-0.5"
                                >
                                  <span>Suspended · by hand</span>
                                  <span className="text-xs text-muted-foreground">Records “Blocked manually”.</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() => void handleSetStatus(next, [contact], false, "bounced")}
                                  className="flex flex-col items-start gap-0.5"
                                >
                                  <span>Suspended · bounced</span>
                                  <span className="text-xs text-muted-foreground">Records “Bounced”.</span>
                                </DropdownMenuItem>
                              </span>
                            ) : (
                              <DropdownMenuItem
                                key={next}
                                disabled={next === status}
                                onClick={() => void handleSetStatus(next, [contact], false)}
                                className="flex flex-col items-start gap-0.5"
                              >
                                <span>{CONTACT_STATUS_LABELS[next]}{next === status ? " · current" : ""}</span>
                                <span className="text-xs text-muted-foreground">{CONTACT_STATUS_HINTS[next]}</span>
                              </DropdownMenuItem>
                            ),
                          )}
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={() => handleToggleUnsubscribe(contact)}>
                        {contact.unsubscribed ? (
                          <>
                            <UserCheck className="size-4" />
                            Re-subscribe
                          </>
                        ) : (
                          <>
                            <UserMinus className="size-4" />
                            Unsubscribe
                          </>
                        )}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onClick={() => handleDeleteContact(contact.id!)}>
                        <Trash2 className="size-4" />
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </PageRow>
              )
            })}
          </PageList>
          {filteredContacts.length > CONTACT_PAGE_SIZE && (
            <div className="mt-3 flex items-center justify-between text-sm">
              <span className="text-muted-foreground">
                Page {contactPage} of {contactPageCount}
              </span>
              <div className="toolbar-actions">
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
        </div>
      )}

      <Dialog open={listDialogOpen} onOpenChange={setListDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingListId ? "Edit" : "New"} List</DialogTitle>
            <DialogDescription>Name, description, and optional custom fields.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="detail-list-name">List Name *</Label>
              <Input
                id="detail-list-name"
                placeholder="e.g. Subscribers"
                value={listForm.name}
                onChange={(e) => setListForm({ ...listForm, name: e.target.value })}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="detail-list-desc">Description</Label>
              <Textarea
                id="detail-list-desc"
                placeholder="Optional"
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
                Invalid addresses, repeats in the file and suppressed addresses are refused and listed below with their
                line number. A row marked as unsubscribed also joins the global suppression list, so the address stops
                receiving mail on every list.
              </p>
              <p className="text-xs text-muted-foreground">CSV Headers: {csvData[0].join(", ")}</p>
              <div className="grid grid-cols-2 items-center gap-4">
                <Label>Format</Label>
                <Select value={importSource} onValueChange={(v) => setImportSource(v as ImportSource)}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="generic">Generic CSV</SelectItem>
                    <SelectItem value="mailchimp" disabled={!mailchimpMapping}>
                      Mailchimp export
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {importSource === "mailchimp" && mailchimpMapping ? (
                <div className="grid gap-1.5 rounded-md border bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground">
                  <p className="font-medium text-foreground">Mailchimp columns recognised</p>
                  <p>
                    Email, name, Tags, Status and Timestamp of Opt-in are mapped automatically. Unsubscribed and
                    cleaned addresses are also added to the global suppression list.
                  </p>
                </div>
              ) : null}

              {/* One three-way choice, applied to custom data and tags together. There is no
                  fourth state where a row is "skipped" and still changes the contact. */}
              <div className="grid gap-2 rounded-md border px-3 py-2.5">
                <div className="grid grid-cols-2 items-center gap-4">
                  <Label>Existing contacts</Label>
                  <Select value={importUpsert} onValueChange={(v) => setImportUpsert(v as ImportUpsertMode)}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {IMPORT_UPSERT_MODES.map((mode) => (
                        <SelectItem key={mode} value={mode}>
                          {IMPORT_UPSERT_MODE_LABELS[mode]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <p className="text-xs text-muted-foreground">{IMPORT_UPSERT_MODE_HINTS[importUpsert]}</p>
              </div>

              {/* A column the guess did not map. Showing it is the difference between "the app
                  read my file" and "a column I expected silently disappeared". */}
              {importIgnoredColumns.length > 0 ? (
                <div className="grid gap-1.5 rounded-md border border-warning/30 bg-warning/5 px-3 py-2.5">
                  <p className="text-xs font-medium text-warning-foreground">
                    {importIgnoredColumns.length === 1
                      ? "1 column will not be imported"
                      : `${importIgnoredColumns.length} columns will not be imported`}
                  </p>
                  <ul className="grid gap-1">
                    {importIgnoredColumns.map((columnIndex) => (
                      <li key={columnIndex} className="flex items-center gap-2 text-xs">
                        <span className="min-w-0 flex-1 truncate font-mono">
                          {csvData[0]?.[columnIndex] || `Column ${columnIndex + 1}`}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-6 shrink-0 px-2 text-xs"
                          onClick={() => void handleAddIgnoredColumnAsCustomField(columnIndex)}
                        >
                          <Plus className="size-3" />
                          Add as custom field
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {importSource === "mailchimp" && mailchimpMapping ? null : (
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
              )}

              {/* The rows the import will refuse, previewed before it runs. A single aggregate
                  toast at the end tells the operator a number; this tells them which lines. */}
              {importPreview?.blockingProblem ? (
                <p className="text-xs text-destructive">{importPreview.blockingProblem}</p>
              ) : null}
              {importPreview ? (
                <p className="text-xs text-muted-foreground">
                  {importPreview.added} will be added
                  {importPreview.updated > 0 ? `, ${importPreview.updated} updated` : ""}
                  {importUpsert === "skip" && importPreview.existing > 0
                    ? `, ${importPreview.existing} skipped because they are already on this list`
                    : ""}
                  .
                </p>
              ) : null}
              {importPreview && importPreview.rejectedTotal > 0 ? (
                <div className="grid gap-1.5 rounded-md border px-3 py-2.5">
                  <p className="text-xs font-medium text-foreground">
                    {importPreview.rejectedTotal === 1
                      ? "1 row will be rejected"
                      : `${importPreview.rejectedTotal} rows will be rejected`}
                    {importPreview.rejectedTotal > importPreview.rejected.length
                      ? ` (showing the first ${importPreview.rejected.length})`
                      : ""}
                  </p>
                  <ul className="grid gap-0.5">
                    {importPreview.rejected.slice(0, 8).map((row) => (
                      <li key={`${row.line}-${row.email}`} className="flex items-baseline gap-2 text-xs">
                        <span className="w-10 shrink-0 text-right tabular-nums text-muted-foreground">
                          L{row.line}
                        </span>
                        <span className="min-w-0 flex-1 truncate font-mono">{row.email || "(empty)"}</span>
                        <span className="shrink-0 text-muted-foreground">
                          {IMPORT_REJECTION_REASON_LABELS[row.reason]}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {importPreview.rejectedTotal > 8 ? (
                    <p className="text-xs text-muted-foreground">
                      {importPreview.rejectedTotal > IMPORT_REJECTION_LIMIT
                        ? `The first ${IMPORT_REJECTION_LIMIT} are kept for the CSV export.`
                        : "The full list is exported as CSV once the import finishes."}
                    </p>
                  ) : null}
                </div>
              ) : null}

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
            <Button onClick={handleImport} disabled={importPreview?.blockingProblem != null}>
              Import {csvData.length > 1 ? csvData.length - 1 : 0} Contacts
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ContactTimelineDialog email={timelineEmail} onOpenChange={(open) => !open && setTimelineEmail(null)} />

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
            {availableTags.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {availableTags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className="inline-flex items-center gap-1 rounded-md border bg-white px-2 py-0.5 text-xs hover:bg-muted"
                    onClick={() => setTagInput(tag)}
                  >
                    <Tag className="size-3" aria-hidden />
                    {tag}
                  </button>
                ))}
              </div>
            ) : null}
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
    </Page>
  )
}
