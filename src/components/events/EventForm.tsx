"use client"

import { useRef, useState, useMemo } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { format, addHours } from "date-fns"
import { ChevronRight, Plus, Trash2 } from "lucide-react"
import {
  eventFormSchema,
  type EventFormValues,
  type EventFormInput,
} from "@/lib/validations/event"
import { BUSINESSES, GOLF_PURPOSES } from "@/lib/constants"
import { BUSINESS_IDS } from "@/lib/validations/client"
import {
  useCreateEvent,
  useUpdateEvent,
  useDeleteEvent,
  useUpdateRecurringSingle,
  useUpdateRecurringFollowing,
  useUpdateRecurringAll,
  type CalEvent,
} from "@/lib/hooks/useEvents"
import { useClients } from "@/lib/hooks/useClients"
import { useJobs } from "@/lib/hooks/useJobs"
import { JobPicker } from "@/components/jobs/JobPicker"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Calendar } from "@/components/ui/calendar"
import { cn } from "@/lib/utils"
import {
  type RecurrenceConfig,
  buildRRule,
  rruleToString,
  configFromRRule,
  describeRecurrence,
} from "@/lib/recurrence"
import { RecurrencePicker } from "./RecurrencePicker"
import type { RecurringScope } from "./RecurringEditDialog"
import { QuickCreateClientDialog } from "@/components/clients/QuickCreateClientDialog"
import { BIRTHDAY_RRULE, birthdayNameFromTitle, birthdayTitle } from "@/lib/birthday"

const EVENT_TYPES = [
  { value: "job", label: "Job" },
  { value: "meeting", label: "Meeting" },
  { value: "personal", label: "Personal" },
  { value: "golf", label: "Golf" },
  { value: "birthday", label: "Birthday" },
] as const

const MEETING_PURPOSES = [
  { value: "prospect_meeting", label: "Prospect" },
  { value: "existing_client", label: "Existing Client" },
  { value: "internal", label: "Internal" },
  { value: "personal", label: "Personal" },
] as const

interface FormDefaults {
  start_time?: Date
  end_time?: Date
  type?: EventFormValues["type"]
}

interface Props {
  event?: CalEvent | null
  defaults?: FormDefaults
  onSuccess: (result?: { event: CalEvent; isNew: boolean }) => void
  onCancel: () => void
  recurringEditScope?: RecurringScope
  recurringMasterId?: string
  recurringOccurrenceDate?: Date
}

function buildDefaultValues(
  event?: CalEvent | null,
  defaults?: FormDefaults,
  scope?: RecurringScope
): EventFormInput {
  if (event) {
    const isBirthday = event.type === "birthday"
    // Birthdays edit the whole series, so start from the real birth date.
    const start =
      isBirthday && scope !== "single" && event.master_start_time
        ? new Date(event.master_start_time)
        : new Date(event.start_time)
    const end = isBirthday
      ? new Date(new Date(start).setHours(23, 59, 59, 999))
      : new Date(event.end_time)
    return {
      type: event.type as EventFormValues["type"],
      title: isBirthday ? birthdayNameFromTitle(event.title) : event.title,
      business_id: (event.business_id as (typeof BUSINESS_IDS)[number] | null) ?? null,
      client_id: event.client_id ?? null,
      meeting_purpose: (event.meeting_purpose as EventFormValues["meeting_purpose"]) ?? null,
      golf_purpose: (event.golf_purpose as EventFormValues["golf_purpose"]) ?? null,
      start_time: start,
      end_time: end,
      all_day: event.all_day,
      location: event.location ?? "",
      description: event.description ?? "",
      color_override: event.color_override ?? null,
      rrule: null,
      recurrence_end_date: null,
      reminder_for_client_id: event.reminder_for_client_id ?? null,
      linked_job_id: event.type === "job" ? (event.job_id ?? null) : null,
    }
  }

  const start = defaults?.start_time ?? new Date()
  const end = defaults?.end_time ?? addHours(start, 1)

  return {
    type: defaults?.type ?? "job",
    title: "",
    business_id: null,
    client_id: null,
    meeting_purpose: null,
    golf_purpose: null,
    start_time: start,
    end_time: end,
    all_day: false,
    location: "",
    description: "",
    color_override: null,
    rrule: null,
    recurrence_end_date: null,
    reminder_for_client_id: null,
  }
}

function formatDateValue(date: Date) {
  return format(date, "MMM d, yyyy")
}

function timeToHHMM(date: Date): string {
  return format(date, "HH:mm")
}

function setTimeOnDate(base: Date, hhmm: string): Date {
  const [h, m] = hhmm.split(":").map(Number)
  const result = new Date(base)
  result.setHours(h ?? 0, m ?? 0, 0, 0)
  return result
}

export function EventForm({
  event,
  defaults,
  onSuccess,
  onCancel,
  recurringEditScope,
  recurringMasterId,
  recurringOccurrenceDate,
}: Props) {
  const createEvent = useCreateEvent()
  const updateEvent = useUpdateEvent()
  const deleteEvent = useDeleteEvent()
  const updateRecurringSingle = useUpdateRecurringSingle()
  const updateRecurringFollowing = useUpdateRecurringFollowing()
  const updateRecurringAll = useUpdateRecurringAll()
  const { data: clients = [] } = useClients()

  // Tracks whether the user manually toggled all_day during this form session
  const userToggledAllDay = useRef(false)

  const form = useForm<EventFormInput>({
    resolver: zodResolver(eventFormSchema),
    defaultValues: buildDefaultValues(event, defaults, recurringEditScope),
  })

  const watchedType = form.watch("type")
  const watchedAllDay = form.watch("all_day")
  const watchedStartTime = form.watch("start_time")
  const watchedBusinessId = form.watch("business_id")
  const watchedDate = watchedStartTime instanceof Date ? watchedStartTime : new Date(watchedStartTime)

  const { data: jobsList = [] } = useJobs(
    watchedBusinessId ? { business_id: watchedBusinessId } : undefined
  )

  const filteredClients = useMemo(() => {
    if (!watchedBusinessId) return clients
    return clients.filter((c) => c.business_ids?.includes(watchedBusinessId))
  }, [clients, watchedBusinessId])

  const [calOpen, setCalOpen] = useState(false)
  const [endCalOpen, setEndCalOpen] = useState(false)
  const [recurrenceOpen, setRecurrenceOpen] = useState(false)
  const [quickCreateOpen, setQuickCreateOpen] = useState(false)
  const [recurrence, setRecurrence] = useState<RecurrenceConfig | null>(() => {
    // Single-occurrence edits are detached overrides — no recurrence.
    if (recurringEditScope === "single") return null
    if (event?.rrule && event.type !== "birthday") {
      try {
        const dtstart = event.master_start_time
          ? new Date(event.master_start_time)
          : new Date(event.start_time)
        return configFromRRule(event.rrule, dtstart)
      } catch {
        return null
      }
    }
    return null
  })

  const isSubmitting = form.formState.isSubmitting

  function setAllDayWithTimes(allDay: boolean) {
    const start = form.getValues("start_time")
    const end = form.getValues("end_time")
    if (!(start instanceof Date) || !(end instanceof Date)) {
      form.setValue("all_day", allDay)
      return
    }
    const sameDay =
      start.getFullYear() === end.getFullYear() &&
      start.getMonth() === end.getMonth() &&
      start.getDate() === end.getDate()
    if (allDay) {
      const newStart = new Date(start); newStart.setHours(0, 0, 0, 0)
      const newEnd = new Date(end); newEnd.setHours(23, 59, 59, 999)
      form.setValue("start_time", newStart)
      form.setValue("end_time", newEnd)
    } else if (sameDay) {
      const newStart = new Date(start); newStart.setHours(9, 0, 0, 0)
      const newEnd = new Date(start); newEnd.setHours(10, 0, 0, 0)
      form.setValue("start_time", newStart)
      form.setValue("end_time", newEnd)
    } else {
      const newStart = new Date(start); newStart.setHours(9, 0, 0, 0)
      const newEnd = new Date(end); newEnd.setHours(17, 0, 0, 0)
      form.setValue("start_time", newStart)
      form.setValue("end_time", newEnd)
    }
    form.setValue("all_day", allDay)
  }

  const isBirthday = watchedType === "birthday"
  const showBusiness = watchedType === "meeting" || watchedType === "job" || isBirthday
  const showClient = watchedType === "meeting" || watchedType === "job" || isBirthday
  const showReminderClient = false
  const showPurpose = watchedType === "meeting"
  const showGolfPurpose = watchedType === "golf"
  const isJob = watchedType === "job"

  async function onSubmit(rawValues: EventFormInput) {
    const values = rawValues as EventFormValues

    if (values.type === "birthday") {
      const day = new Date(values.start_time)
      day.setHours(0, 0, 0, 0)
      const dayEnd = new Date(day)
      dayEnd.setHours(23, 59, 59, 999)
      values.start_time = day
      values.end_time = dayEnd
      values.all_day = true
      values.title = birthdayTitle(values.title)
      values.meeting_purpose = null
      values.golf_purpose = null
      values.location = ""
      values.rrule = recurringEditScope === "single" ? null : BIRTHDAY_RRULE
      values.recurrence_end_date = null
    } else if (recurrence && values.type !== "job") {
      values.rrule = rruleToString(buildRRule(recurrence, values.start_time))
      values.recurrence_end_date =
        recurrence.endType === "until" ? (recurrence.until ?? null) : null
    } else {
      values.rrule = null
      values.recurrence_end_date = null
    }

    if (recurringEditScope && recurringMasterId) {
      if (recurringEditScope === "single" && recurringOccurrenceDate) {
        updateRecurringSingle.mutate(
          { masterId: recurringMasterId, occurrenceDate: recurringOccurrenceDate, values },
          { onSuccess: () => onSuccess() }
        )
      } else if (recurringEditScope === "following" && recurringOccurrenceDate) {
        updateRecurringFollowing.mutate(
          { masterId: recurringMasterId, occurrenceDate: recurringOccurrenceDate, values },
          { onSuccess: () => onSuccess() }
        )
      } else if (recurringEditScope === "all") {
        updateRecurringAll.mutate(
          { masterId: recurringMasterId, values },
          { onSuccess: () => onSuccess() }
        )
      }
      return
    }

    if (event) {
      updateEvent.mutate(
        { id: event.id, values },
        { onSuccess: (data) => onSuccess({ event: data, isNew: false }) }
      )
    } else {
      createEvent.mutate(
        values,
        { onSuccess: (data) => onSuccess({ event: data, isNew: true }) }
      )
    }
  }

  function handleDelete() {
    if (!event) return
    deleteEvent.mutate(event.id, { onSuccess: () => onSuccess() })
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col flex-1 min-h-0">
        <div className="flex-1 overflow-y-auto overscroll-contain touch-pan-y px-4 py-4 pb-6 space-y-5">

          {/* Scope banner for recurring edits */}
          {recurringEditScope === "single" && (
            <div className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
              Editing this occurrence only. Changes will not affect other occurrences.
            </div>
          )}
          {recurringEditScope === "following" && (
            <div className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
              Changes apply to this and all following occurrences.
            </div>
          )}
          {recurringEditScope === "all" && (
            <div className="rounded-lg bg-destructive/10 border border-destructive/20 px-3 py-2 text-xs text-destructive">
              Changes apply to all occurrences, including past ones.
            </div>
          )}

          {/* Type segmented control */}
          <FormField
            control={form.control}
            name="type"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Type</FormLabel>
                <div className="flex rounded-lg border border-border overflow-hidden">
                  {EVENT_TYPES.map(({ value, label }) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => {
                        field.onChange(value)
                        if (value === "personal" || value === "golf") {
                          form.setValue("business_id", null)
                          form.setValue("client_id", null)
                          form.setValue("meeting_purpose", null)
                          form.setValue("reminder_for_client_id", null)
                        }
                        if (value !== "meeting") {
                          form.setValue("meeting_purpose", null)
                        }
                        if (value !== "golf") {
                          form.setValue("golf_purpose", null)
                        }
                        if (value === "job" || value === "birthday") {
                          setRecurrence(null)
                        }
                        if (value === "birthday") {
                          setAllDayWithTimes(true)
                        }
                      }}
                      className={cn(
                        "flex-1 py-2 text-xs font-medium transition-colors",
                        field.value === value
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <FormMessage />
              </FormItem>
            )}
          />

          {/* Title */}
          <FormField
            control={form.control}
            name="title"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{isBirthday ? "Name *" : "Title *"}</FormLabel>
                <FormControl>
                  <Input
                    placeholder={
                      isBirthday ? "Whose birthday? e.g. Jeremy" : "Event title"
                    }
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          {/* Golf purpose */}
          {showGolfPurpose && (
            <FormField
              control={form.control}
              name="golf_purpose"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Purpose</FormLabel>
                  <div className="flex flex-wrap gap-2">
                    {GOLF_PURPOSES.map((p) => {
                      const selected = field.value === p.value
                      return (
                        <button
                          key={p.value}
                          type="button"
                          onClick={() => field.onChange(selected ? null : p.value)}
                          className={cn(
                            "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors min-h-[36px]",
                            selected ? "border-transparent" : "border-border text-muted-foreground hover:text-foreground"
                          )}
                          style={selected ? { backgroundColor: p.color, color: p.textColor } : {}}
                        >
                          {p.label}
                        </button>
                      )
                    })}
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}

          {/* Business (single select chips) */}
          {showBusiness && (
            <FormField
              control={form.control}
              name="business_id"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    {isBirthday ? "Post for (optional)" : "Business"}
                  </FormLabel>
                  <div className="flex flex-wrap gap-2">
                    {BUSINESSES.map((biz) => {
                      const selected = field.value === biz.id
                      return (
                        <button
                          key={biz.id}
                          type="button"
                          onClick={() => {
                            const newBiz = selected ? null : biz.id
                            field.onChange(newBiz)
                            form.setValue("linked_job_id", null)
                            const currentClientId = form.getValues("client_id")
                            if (currentClientId && newBiz) {
                              const client = clients.find((c) => c.id === currentClientId)
                              if (!client?.business_ids?.includes(newBiz)) {
                                form.setValue("client_id", null)
                              }
                            }
                          }}
                          className={cn(
                            "flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors min-h-[36px]",
                            selected
                              ? "border-transparent"
                              : "border-border bg-transparent text-muted-foreground hover:text-foreground"
                          )}
                          style={selected ? { backgroundColor: biz.color, color: biz.textColor } : {}}
                        >
                          {biz.name}
                        </button>
                      )
                    })}
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}

          {/* Job picker — link to existing or create new */}
          {watchedType === "job" && (
            <FormField
              control={form.control}
              name="linked_job_id"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Job</FormLabel>
                  <FormControl>
                    <JobPicker
                      businessId={watchedBusinessId}
                      value={field.value ?? null}
                      onChange={(jobId) => {
                        field.onChange(jobId)
                        if (jobId) {
                          const job = jobsList.find((j) => j.id === jobId)
                          if (job) {
                            if (job.client_id) {
                              form.setValue("client_id", job.client_id)
                            }
                            if (!form.getValues("title")) {
                              form.setValue("title", job.title)
                            }
                          }
                        }
                      }}
                      disabled={!!event}
                    />
                  </FormControl>
                  <p className="text-xs text-muted-foreground">
                    Link to an existing job (e.g., a multi-day shoot)
                    or leave on &quot;Create new job&quot; for a new one.
                  </p>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}

          {/* Client (for meeting / job) */}
          {showClient && (
            <FormField
              control={form.control}
              name="client_id"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    {isBirthday ? "Client (optional)" : `Client${watchedType === "job" ? " *" : ""}`}
                  </FormLabel>
                  <div className="flex gap-2 items-stretch">
                    <div className="flex-1">
                      <Select
                        onValueChange={(v) => field.onChange(v === "__none__" ? null : v)}
                        value={field.value ?? "__none__"}
                      >
                        <FormControl>
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder="Select client…" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="__none__">None</SelectItem>
                          {filteredClients.map((c) => (
                            <SelectItem key={c.id} value={c.id}>
                              {c.name}{c.company ? ` — ${c.company}` : ""}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="shrink-0 h-9"
                      onClick={() => setQuickCreateOpen(true)}
                      aria-label="Create new client"
                    >
                      <Plus size={16} />
                    </Button>
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}

          {/* Linked client (for reminders only — saves to reminder_for_client_id) */}
          {showReminderClient && (
            <FormField
              control={form.control}
              name="reminder_for_client_id"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Linked client (optional)</FormLabel>
                  <div className="flex gap-2 items-stretch">
                    <div className="flex-1">
                      <Select
                        onValueChange={(v) => field.onChange(v === "__none__" ? null : v)}
                        value={field.value ?? "__none__"}
                      >
                        <FormControl>
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder="Select client…" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="__none__">None</SelectItem>
                          {filteredClients.map((c) => (
                            <SelectItem key={c.id} value={c.id}>
                              {c.name}{c.company ? ` — ${c.company}` : ""}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="shrink-0 h-9"
                      onClick={() => setQuickCreateOpen(true)}
                      aria-label="Create new client"
                    >
                      <Plus size={16} />
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Reminder will link to this client&apos;s detail page
                  </p>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}

          {/* Meeting purpose */}
          {showPurpose && (
            <FormField
              control={form.control}
              name="meeting_purpose"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Purpose *</FormLabel>
                  <div className="flex flex-wrap gap-2">
                    {MEETING_PURPOSES.map(({ value, label }) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => field.onChange(field.value === value ? null : value)}
                        className={cn(
                          "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors min-h-[36px]",
                          field.value === value
                            ? "bg-primary text-primary-foreground border-transparent"
                            : "border-border text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}

          {/* Birthday date — native input so past years are quick to pick */}
          {isBirthday && (
            <FormField
              control={form.control}
              name="start_time"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Birth date *</FormLabel>
                  <FormControl>
                    <Input
                      type="date"
                      className="h-9"
                      value={field.value instanceof Date ? format(field.value, "yyyy-MM-dd") : ""}
                      onChange={(e) => {
                        if (!e.target.value) return
                        const [y, m, d] = e.target.value.split("-").map(Number)
                        const day = new Date(y, m - 1, d, 0, 0, 0, 0)
                        field.onChange(day)
                        form.setValue("end_time", new Date(y, m - 1, d, 23, 59, 59, 999))
                      }}
                    />
                  </FormControl>
                  <p className="text-xs text-muted-foreground">
                    Repeats every year. Include the birth year to show their age.
                  </p>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}

          {!isBirthday && (
            <>
          {/* All-day toggle */}
            <FormField
              control={form.control}
              name="all_day"
              render={({ field }) => (
                <FormItem className="flex items-center justify-between">
                  <FormLabel className="mb-0">All day</FormLabel>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={field.value}
                    onClick={() => {
                      userToggledAllDay.current = true
                      setAllDayWithTimes(!field.value)
                    }}
                    className={cn(
                      "relative inline-flex h-6 w-11 items-center rounded-full transition-colors",
                      field.value ? "bg-primary" : "bg-muted"
                    )}
                  >
                    <span
                      className={cn(
                        "inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform",
                        field.value ? "translate-x-6" : "translate-x-1"
                      )}
                    />
                  </button>
                </FormItem>
              )}
            />
  
            {/* Starts / Ends */}
            <div className="space-y-2">
              {/* Starts row */}
              <div className="flex items-center gap-2">
                <Label className="w-14 shrink-0">Starts</Label>
                <FormField
                  control={form.control}
                  name="start_time"
                  render={({ field }) => (
                    <FormItem className="flex-1 min-w-0 space-y-0">
                      <Popover open={calOpen} onOpenChange={setCalOpen}>
                        <PopoverTrigger asChild>
                          <Button variant="outline" className="w-full justify-start font-normal h-9">
                            {field.value instanceof Date ? formatDateValue(field.value) : "Pick a date"}
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-0" align="start">
                          <Calendar
                            mode="single"
                            selected={field.value instanceof Date ? field.value : undefined}
                            onSelect={(date) => {
                              if (!date) return
                              const oldStart = field.value instanceof Date ? field.value : new Date()
                              const newStart = new Date(date)
                              newStart.setHours(oldStart.getHours(), oldStart.getMinutes(), 0, 0)
                              field.onChange(newStart)
                              const currentEnd = form.getValues("end_time")
                              if (currentEnd instanceof Date && currentEnd.getTime() < newStart.getTime()) {
                                const startDelta = newStart.getTime() - oldStart.getTime()
                                form.setValue("end_time", new Date(currentEnd.getTime() + startDelta))
                              }
                              setCalOpen(false)
                            }}
                          />
                        </PopoverContent>
                      </Popover>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                {!watchedAllDay && (
                  <FormField
                    control={form.control}
                    name="start_time"
                    render={({ field }) => (
                      <FormItem className="w-24 shrink-0 space-y-0">
                        <FormControl>
                          <Input
                            type="time"
                            className="h-9"
                            value={field.value instanceof Date ? timeToHHMM(field.value) : ""}
                            onChange={(e) => {
                              const base = field.value instanceof Date ? field.value : new Date()
                              field.onChange(setTimeOnDate(base, e.target.value))
                            }}
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                )}
              </div>
  
              {/* Ends row */}
              <div className="flex items-center gap-2">
                <Label className="w-14 shrink-0">Ends</Label>
                <FormField
                  control={form.control}
                  name="end_time"
                  render={({ field }) => (
                    <FormItem className="flex-1 min-w-0 space-y-0">
                      <Popover open={endCalOpen} onOpenChange={setEndCalOpen}>
                        <PopoverTrigger asChild>
                          <Button variant="outline" className="w-full justify-start font-normal h-9">
                            {field.value instanceof Date ? formatDateValue(field.value) : "Pick a date"}
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-0" align="start">
                          <Calendar
                            mode="single"
                            selected={field.value instanceof Date ? field.value : undefined}
                            onSelect={(date) => {
                              if (!date) return
                              const currentEnd = field.value instanceof Date ? field.value : new Date()
                              const newEnd = new Date(date)
                              newEnd.setHours(
                                currentEnd.getHours(),
                                currentEnd.getMinutes(),
                                currentEnd.getSeconds(),
                                currentEnd.getMilliseconds()
                              )
                              field.onChange(newEnd)
                              setEndCalOpen(false)
                            }}
                            disabled={(date) => {
                              const start = form.getValues("start_time")
                              if (!(start instanceof Date)) return false
                              const startDay = new Date(start); startDay.setHours(0, 0, 0, 0)
                              const checkDay = new Date(date); checkDay.setHours(0, 0, 0, 0)
                              return checkDay.getTime() < startDay.getTime()
                            }}
                          />
                        </PopoverContent>
                      </Popover>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                {!watchedAllDay && (
                  <FormField
                    control={form.control}
                    name="end_time"
                    render={({ field }) => (
                      <FormItem className="w-24 shrink-0 space-y-0">
                        <FormControl>
                          <Input
                            type="time"
                            className="h-9"
                            value={field.value instanceof Date ? timeToHHMM(field.value) : ""}
                            onChange={(e) => {
                              const base = field.value instanceof Date ? field.value : new Date()
                              field.onChange(setTimeOnDate(base, e.target.value))
                            }}
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                )}
              </div>
            </div>
  
            {/* Repeat — hidden when editing a single occurrence (override has no rrule) */}
            {recurringEditScope !== "single" && (
              <div className={cn("space-y-1", isJob && "opacity-50")}>
                <Label>Repeat</Label>
                <button
                  type="button"
                  disabled={isJob}
                  onClick={() => !isJob && setRecurrenceOpen(true)}
                  className="w-full flex items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm transition-colors hover:bg-accent disabled:cursor-not-allowed"
                >
                  <span className={cn(!recurrence && "text-muted-foreground")}>
                    {recurrence ? describeRecurrence(recurrence) : "Does not repeat"}
                  </span>
                  <ChevronRight size={16} className="text-muted-foreground shrink-0" />
                </button>
                {isJob && (
                  <p className="text-xs text-muted-foreground">
                    Jobs cannot repeat. Save the job, then use Duplicate to create a similar one.
                  </p>
                )}
              </div>
            )}
  
            {/* Location */}
            <FormField
              control={form.control}
              name="location"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Location</FormLabel>
                  <FormControl>
                    <Input placeholder="Address or place name" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            </>
          )}

          {/* Description */}
          <FormField
            control={form.control}
            name="description"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Description</FormLabel>
                <FormControl>
                  <Textarea placeholder="Notes…" rows={3} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

        </div>

        {/* Sticky footer */}
        <div
          className="shrink-0 border-t border-border bg-popover px-4 py-4"
          style={{ paddingBottom: "calc(1rem + env(safe-area-inset-bottom))" }}
        >
          <div className="flex gap-3">
            {event && !recurringEditScope && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-11 w-11 text-destructive hover:text-destructive shrink-0"
                  >
                    <Trash2 size={18} />
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete event?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This cannot be undone.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={handleDelete}
                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    >
                      Delete
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={onCancel}
              className="flex-1 h-11"
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting} className="flex-1 h-11">
              {isSubmitting ? "Saving…" : event ? "Save" : "Create"}
            </Button>
          </div>
        </div>
      </form>

      <RecurrencePicker
        open={recurrenceOpen}
        onOpenChange={setRecurrenceOpen}
        value={recurrence}
        onChange={setRecurrence}
        dtstart={watchedDate}
      />

      <QuickCreateClientDialog
        open={quickCreateOpen}
        onClose={() => setQuickCreateOpen(false)}
        defaultBusinessId={watchedBusinessId}
        onCreated={(client) => {
          form.setValue("client_id", client.id)
        }}
      />
    </Form>
  )
}
