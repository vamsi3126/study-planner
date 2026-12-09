"use client";

import React, { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import interactionPlugin, { type DateClickArg } from "@fullcalendar/interaction";
import timeGridPlugin from "@fullcalendar/timegrid";
import type { EventClickArg, EventDropArg } from "@fullcalendar/core";
import {
  CalendarDays,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Mail,
  Palmtree,
  PlayCircle,
  Plus,
  Send,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { toast } from "sonner";
import { formatTime12h } from "@/lib/email/templates";
import { useCurrentUser, useSessionsData } from "@/lib/hooks/use-planner-data";
import { formatIsoToDdmmyyyy } from "@/lib/utils";
import type {
  ExtractionResult,
  ParsedSessionDraft,
  SessionStatus,
  StudyPlan,
  StudySession,
} from "@/types/domain";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";

const STATUS_COLORS: Record<SessionStatus, string> = {
  upcoming: "#4f46e5",
  ongoing: "#0284c7",
  completed: "#059669",
  missed: "#e11d48",
};

function createBlankDraft(): ParsedSessionDraft {
  return {
    tempId: crypto.randomUUID(),
    date: "",
    subject: "",
    chapter: "",
    topics: [],
    subtopics: [],
    startTime: "09:00",
    endTime: "10:00",
    notes: "",
    issues: [],
  };
}

export default function DashboardPage() {
  const queryClient = useQueryClient();
  const { data: userData, isLoading: userLoading, error: userError } = useCurrentUser();
  const user = userData?.user;
  // Wait for automatic guest/user session before fetching user sessions
  const { data: sessionsData, isLoading: sessionsLoading } = useSessionsData(
    undefined,
    Boolean(user)
  );

  const stats = sessionsData?.stats;
  const sessions = useMemo(() => sessionsData?.sessions ?? [], [sessionsData?.sessions]);
  const plans = useMemo(() => sessionsData?.plans ?? [], [sessionsData?.plans]);
  const isFreshUser = plans.length === 0 && sessions.length === 0;

  // Section 1 state: Upload & Email
  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [planTitle, setPlanTitle] = useState("My Study Plan");
  const [sourceType, setSourceType] = useState<"pdf" | "xlsx" | "csv" | "manual">("manual");
  const [fileName, setFileName] = useState<string | undefined>(undefined);
  const [drafts, setDrafts] = useState<ParsedSessionDraft[]>([]);
  const [uploadWarnings, setUploadWarnings] = useState<string[]>([]);
  const [emailInput, setEmailInput] = useState<string | null>(null);
  const [savingEmail, setSavingEmail] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);

  // Section 2 state: Calendar + Right-hand Day View
  const todayIso = stats?.todayDate ?? new Date().toISOString().slice(0, 10);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const effectiveSelectedDate = selectedDate ?? todayIso;

  // Section 3 state: Resume date inputs (DD-MM-YYYY) per plan
  const [resumeDates, setResumeDates] = useState<Record<string, string>>({});
  const [shiftFlags, setShiftFlags] = useState<Record<string, boolean>>({});

  const hasPlaceholderEmail = Boolean(user?.email.endsWith("@pending.studygo.local"));
  const effectiveEmail =
    emailInput !== null ? emailInput : hasPlaceholderEmail ? "" : user?.email ?? "";

  const calendarEvents = useMemo(
    () =>
      sessions.map((s) => ({
        id: s.sessionId,
        title: `${s.subject}: ${s.topics.map((t) => t.title).join(", ") || "Study"}`,
        start: `${s.date}T${s.startTime}:00`,
        end: `${s.date}T${s.endTime}:00`,
        backgroundColor: STATUS_COLORS[s.status],
        borderColor: STATUS_COLORS[s.status],
        extendedProps: { session: s },
      })),
    [sessions]
  );

  const daySessions = useMemo(
    () =>
      sessions
        .filter((s) => s.date === effectiveSelectedDate)
        .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [sessions, effectiveSelectedDate]
  );

  const patchSessionMutation = useMutation({
    mutationFn: async (input: { sessionId: string; payload: Record<string, unknown> }) => {
      const res = await fetch(`/api/sessions/${input.sessionId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(input.payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to update session");
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sessions"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      toast.success("Updated");
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Update failed"),
  });

  const patchPlanMutation = useMutation({
    mutationFn: async (input: {
      planId: string;
      payload: { isActive?: boolean; continueFromDate?: string; shiftIncomplete?: boolean };
    }) => {
      const res = await fetch(`/api/study-plans/${input.planId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(input.payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to update study plan");
      return json as { plan: StudyPlan; sessions: StudySession[] };
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["sessions"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      toast.success(
        res.plan.isActive
          ? res.plan.resumedFromDate
            ? `Study plan resumed from ${formatIsoToDdmmyyyy(res.plan.resumedFromDate)}`
            : "Study plan activated"
          : "Study plan paused — pending reminders cancelled"
      );
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to update plan"),
  });

  const deletePlanMutation = useMutation({
    mutationFn: async (planId: string) => {
      const res = await fetch(`/api/study-plans/${planId}`, {
        method: "DELETE",
        credentials: "include",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to remove study plan");
      return json as { deleted: boolean; planId: string; deletedSessionCount: number };
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["sessions"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      toast.success(
        `Study plan removed (${res.deletedSessionCount} session${res.deletedSessionCount === 1 ? "" : "s"} cleared).`
      );
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to remove study plan"),
  });

  async function handleFileUpload(file: File) {
    setParsing(true);
    setUploadWarnings([]);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/upload", {
        method: "POST",
        credentials: "include",
        body: formData,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Upload failed");
      const ext = json.extraction as ExtractionResult;
      setSourceType(ext.sourceType);
      setFileName(ext.fileName);
      setPlanTitle(ext.fileName.replace(/\.[^.]+$/, ""));
      setUploadWarnings(ext.warnings);
      setDrafts(
        ext.drafts.length > 0
          ? ext.drafts.map((d) => ({ ...d, date: formatIsoToDdmmyyyy(d.date) }))
          : [createBlankDraft()]
      );
      toast.success(`Extracted ${ext.drafts.length} row(s) from ${ext.fileName}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to parse file");
    } finally {
      setParsing(false);
    }
  }

  async function handleConfirmPlan() {
    if (drafts.length === 0) {
      toast.error("Add or upload at least one study session row first.");
      return;
    }
    setConfirming(true);
    try {
      const res = await fetch("/api/study-plans/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          title: planTitle,
          sourceType,
          fileName,
          sessions: drafts.map((d) => ({
            date: d.date,
            subject: d.subject,
            chapter: d.chapter,
            topics: d.topics,
            subtopics: d.subtopics,
            startTime: d.startTime,
            endTime: d.endTime,
            notes: d.notes,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        const detailMsg = json.details?.[0]?.message;
        throw new Error(detailMsg ? `${json.error}: ${detailMsg}` : json.error || "Failed to save study plan");
      }
      setDrafts([]);
      setFileName(undefined);
      await queryClient.invalidateQueries({ queryKey: ["sessions"] });
      await queryClient.invalidateQueries({ queryKey: ["notifications"] });
      if (json.sessions?.[0]?.date) {
        setSelectedDate(json.sessions[0].date);
      }
      toast.success(`Saved ${json.sessions.length} session(s) and scheduled reminders.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save study plan");
    } finally {
      setConfirming(false);
    }
  }

  async function handleSaveEmail(e: React.FormEvent) {
    e.preventDefault();
    if (!effectiveEmail.trim()) return;
    setSavingEmail(true);
    try {
      const res = await fetch("/api/settings/email", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email: effectiveEmail.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not update email");
      setEmailInput(json.profile.email);
      await queryClient.invalidateQueries({ queryKey: ["auth", "me"] });
      toast.success(
        json.profile.emailVerified
          ? "Notification email confirmed"
          : "Email saved — check your inbox to verify"
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save email");
    } finally {
      setSavingEmail(false);
    }
  }

  async function handleSendTestEmail() {
    setSendingTest(true);
    try {
      const res = await fetch("/api/notifications/test", {
        method: "POST",
        credentials: "include",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Test email failed");
      toast.success(`Test email sent to ${user?.email}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Test email failed");
    } finally {
      setSendingTest(false);
    }
  }

  function handleDateClick(arg: DateClickArg) {
    setSelectedDate(arg.dateStr.slice(0, 10));
  }

  function handleEventClick(arg: EventClickArg) {
    const sess = arg.event.extendedProps.session as StudySession | undefined;
    if (sess) setSelectedDate(sess.date);
  }

  function handleEventDrop(arg: EventDropArg) {
    const start = arg.event.start;
    const end = arg.event.end;
    if (!start) {
      arg.revert();
      return;
    }
    const pad = (n: number) => String(n).padStart(2, "0");
    const newDate = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
    const newStart = `${pad(start.getHours())}:${pad(start.getMinutes())}`;
    const newEnd = end
      ? `${pad(end.getHours())}:${pad(end.getMinutes())}`
      : `${pad(Math.min(23, start.getHours() + 1))}:${pad(start.getMinutes())}`;

    patchSessionMutation.mutate(
      {
        sessionId: arg.event.id,
        payload: { date: newDate, startTime: newStart, endTime: newEnd },
      },
      { onError: () => arg.revert() }
    );
  }

  if (userLoading || sessionsLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-96 w-full" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }

  if (userError || !user) {
    return (
      <Card className="border-rose-500/40 max-w-2xl mx-auto mt-8">
        <CardHeader>
          <CardTitle className="text-rose-600 dark:text-rose-400">
            Workspace Storage Configuration Required
          </CardTitle>
          <CardDescription>
            {userError instanceof Error
              ? userError.message
              : "Could not connect to the private GitHub storage repository."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>
            Make sure your deployment environment variables (<code>GITHUB_OWNER</code>,{" "}
            <code>GITHUB_STORAGE_REPO</code>, <code>GITHUB_TOKEN</code>,{" "}
            <code>SESSION_SECRET</code>, <code>DATA_ENCRYPTION_KEY</code>,{" "}
            <code>EMAIL_INDEX_SECRET</code>, and <code>SMTP_*</code>) are configured, then reload
            this page.
          </p>
          <Button type="button" variant="outline" onClick={() => window.location.reload()}>
            Retry connection
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-8">
      {/* SECTION 1: Upload Study Plan Document + Notification Email */}
      <section aria-labelledby="section-1-heading" className="space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <Badge variant="accent">Section 1</Badge>
            <h1 id="section-1-heading" className="mt-1 text-lg font-semibold tracking-tight">
              Upload Study Plan & Notification Email
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <a href="/api/templates/sample?format=csv" download>
                <Download className="h-3.5 w-3.5" /> Sample CSV
              </a>
            </Button>
            <Button asChild variant="outline" size="sm">
              <a href="/api/templates/sample?format=xlsx" download>
                <FileSpreadsheet className="h-3.5 w-3.5" /> Sample XLSX
              </a>
            </Button>
          </div>
        </div>

        <Card className={isFreshUser ? "border-accent/50" : ""}>
          <CardHeader>
            <CardTitle>
              {isFreshUser
                ? "Upload documents for your study plan"
                : "Upload study plan document"}
            </CardTitle>
            <CardDescription>
              Upload PDF, Excel (.xlsx), or CSV files (dates supported in DD-MM-YYYY or YYYY-MM-DD), and enter your email below to receive reminders.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <label
              htmlFor="dashboard-upload-input"
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) handleFileUpload(file);
              }}
              className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center transition-colors cursor-pointer ${
                dragging
                  ? "border-accent bg-accent/5"
                  : "border-border hover:border-muted-foreground/50"
              }`}
            >
              {parsing ? (
                <Loader2 className="h-7 w-7 animate-spin text-accent mb-2" />
              ) : (
                <UploadCloud className="h-7 w-7 text-accent mb-2" />
              )}
              <p className="text-sm font-medium">
                {parsing
                  ? "Extracting study plan..."
                  : "Drop PDF, XLSX, or CSV document here, or click to upload"}
              </p>
              <input
                id="dashboard-upload-input"
                type="file"
                accept=".pdf,.xlsx,.csv"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFileUpload(file);
                }}
              />
            </label>

            {uploadWarnings.length > 0 && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300 space-y-1">
                {uploadWarnings.map((w, i) => (
                  <p key={i}>{w}</p>
                ))}
              </div>
            )}

            {drafts.length > 0 && (
              <div className="space-y-3 rounded-xl border border-border p-4 bg-muted/20">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Input
                      value={planTitle}
                      onChange={(e) => setPlanTitle(e.target.value)}
                      className="w-64"
                      aria-label="Study plan title"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setDrafts((p) => [...p, createBlankDraft()])}
                    >
                      <Plus className="h-3.5 w-3.5" /> Add row
                    </Button>
                  </div>
                  <Button
                    type="button"
                    variant="accent"
                    size="sm"
                    disabled={confirming}
                    onClick={handleConfirmPlan}
                  >
                    {confirming ? "Saving..." : "Confirm & Save Study Plan"}
                  </Button>
                </div>

                <div className="space-y-2">
                  {drafts.some((d) => !d.subject.trim() || !d.startTime || !d.endTime) && (
                    <p className="text-xs text-muted-foreground">
                      Blank subject or timings default to &ldquo;Study Session&rdquo; and 09:00 AM–10:00 AM on save, or edit them inline.
                    </p>
                  )}
                  {drafts.map((row, idx) => (
                    <div
                      key={row.tempId}
                      className="grid gap-2 sm:grid-cols-12 items-center rounded-lg border border-border bg-card p-2.5"
                    >
                      <Input
                        type="text"
                        placeholder="DD-MM-YYYY"
                        aria-label={`Row ${idx + 1} date`}
                        className="sm:col-span-2"
                        value={row.date}
                        onChange={(e) =>
                          setDrafts((prev) =>
                            prev.map((d) =>
                              d.tempId === row.tempId ? { ...d, date: e.target.value } : d
                            )
                          )
                        }
                      />
                      <Input
                        placeholder="Subject (optional)"
                        className="sm:col-span-2"
                        value={row.subject}
                        onChange={(e) =>
                          setDrafts((prev) =>
                            prev.map((d) =>
                              d.tempId === row.tempId ? { ...d, subject: e.target.value } : d
                            )
                          )
                        }
                      />
                      <Input
                        className="sm:col-span-4"
                        placeholder="Topics (comma-separated)"
                        value={row.topics.join(", ")}
                        onChange={(e) =>
                          setDrafts((prev) =>
                            prev.map((d) =>
                              d.tempId === row.tempId
                                ? {
                                    ...d,
                                    topics: e.target.value
                                      .split(",")
                                      .map((s) => s.trim())
                                      .filter(Boolean),
                                  }
                                : d
                            )
                          )
                        }
                      />
                      <div className="sm:col-span-3 grid grid-cols-2 gap-1.5">
                        <Input
                          type="time"
                          aria-label={`Row ${idx + 1} start time`}
                          value={row.startTime}
                          onChange={(e) =>
                            setDrafts((prev) =>
                              prev.map((d) =>
                                d.tempId === row.tempId ? { ...d, startTime: e.target.value } : d
                              )
                            )
                          }
                        />
                        <Input
                          type="time"
                          aria-label={`Row ${idx + 1} end time`}
                          value={row.endTime}
                          onChange={(e) =>
                            setDrafts((prev) =>
                              prev.map((d) =>
                                d.tempId === row.tempId ? { ...d, endTime: e.target.value } : d
                              )
                            )
                          }
                        />
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="sm:col-span-1 justify-self-end"
                        aria-label={`Delete draft ${idx + 1}`}
                        onClick={() =>
                          setDrafts((prev) => prev.filter((d) => d.tempId !== row.tempId))
                        }
                      >
                        <Trash2 className="h-4 w-4 text-rose-500" />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Email input directly below document upload */}
            <form
              onSubmit={handleSaveEmail}
              className="border-t border-border pt-5 flex flex-wrap items-end gap-3"
            >
              <div className="flex-1 min-w-[240px] space-y-1.5">
                <Label htmlFor="section1-email" className="flex items-center gap-2">
                  <Mail className="h-3.5 w-3.5 text-accent" />
                  Email address for study plan reminders
                  {!hasPlaceholderEmail && (
                    <Badge variant={user?.emailVerified ? "success" : "warning"}>
                      {user?.emailVerified ? "Verified" : "Verification pending"}
                    </Badge>
                  )}
                </Label>
                <Input
                  id="section1-email"
                  type="email"
                  required
                  value={effectiveEmail}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="Enter your email to receive study reminders"
                />
              </div>
              <Button type="submit" variant="outline" disabled={savingEmail}>
                {savingEmail ? "Saving..." : "Save Email"}
              </Button>
              {!hasPlaceholderEmail && user?.emailVerified && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={sendingTest}
                  onClick={handleSendTestEmail}
                >
                  <Send className="h-3.5 w-3.5" />
                  {sendingTest ? "Sending..." : "Send Test Email"}
                </Button>
              )}
            </form>
          </CardContent>
        </Card>
      </section>

      {/* SECTION 2: Calendar (Left) + Day Topics & Timings / Holiday (Right) */}
      <section aria-labelledby="section-2-heading" className="space-y-4">
        <div>
          <Badge variant="accent">Section 2</Badge>
          <h2 id="section-2-heading" className="mt-1 text-lg font-semibold tracking-tight">
            Calendar & Daily Study Plan
          </h2>
        </div>

        <div className="grid gap-6 lg:grid-cols-12 items-start">
          {/* Left: Calendar */}
          <Card className="lg:col-span-7">
            <CardContent className="pt-5">
              <FullCalendar
                plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
                initialView="dayGridMonth"
                headerToolbar={{
                  left: "prev,next today",
                  center: "title",
                  right: "dayGridMonth,timeGridWeek",
                }}
                events={calendarEvents}
                editable={true}
                selectable={true}
                height="auto"
                dateClick={handleDateClick}
                eventClick={handleEventClick}
                eventDrop={handleEventDrop}
              />
            </CardContent>
          </Card>

          {/* Right: Topics & Timings ONLY (or Holiday) */}
          <Card className="lg:col-span-5">
            <CardHeader className="border-b border-border pb-4">
              <CardTitle className="flex items-center gap-2">
                <CalendarDays className="h-4 w-4 text-accent" />
                {formatIsoToDdmmyyyy(effectiveSelectedDate)}
              </CardTitle>
              <CardDescription>
                {daySessions.length > 0
                  ? `${daySessions.length} scheduled study session${daySessions.length > 1 ? "s" : ""}`
                  : "Holiday"}
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-5">
              {daySessions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border p-8 text-center space-y-2">
                  <Palmtree className="h-8 w-8 text-emerald-500 mx-auto" />
                  <p className="text-base font-semibold">Holiday</p>
                  <p className="text-xs text-muted-foreground">
                    No study topics scheduled for {formatIsoToDdmmyyyy(effectiveSelectedDate)}.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {daySessions.map((session) => (
                    <div
                      key={session.sessionId}
                      className="rounded-xl border border-border p-4 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-medium text-accent">
                          {formatTime12h(session.startTime)} – {formatTime12h(session.endTime)}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant={session.status === "completed" ? "accent" : "outline"}
                          onClick={() =>
                            patchSessionMutation.mutate({
                              sessionId: session.sessionId,
                              payload: { markCompleted: session.status !== "completed" },
                            })
                          }
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {session.status === "completed" ? "Completed" : "Done"}
                        </Button>
                      </div>

                      <p className="text-sm font-semibold">{session.subject}</p>

                      {/* Strictly topic names for the day — no extra generated/internet text */}
                      <ul className="space-y-1.5 pt-1">
                        {session.topics.map((topic) => (
                          <li key={topic.topicId} className="flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              checked={topic.completed}
                              onChange={() =>
                                patchSessionMutation.mutate({
                                  sessionId: session.sessionId,
                                  payload: { toggleTopicId: topic.topicId },
                                })
                              }
                              className="h-4 w-4 rounded border-border accent-accent"
                            />
                            <span
                              className={
                                topic.completed ? "line-through text-muted-foreground" : ""
                              }
                            >
                              {topic.title}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </section>

      {/* SECTION 3: Study Plans Toggle & Continue From Date (DD-MM-YYYY) — NO Timer */}
      <section aria-labelledby="section-3-heading" className="space-y-4">
        <div>
          <Badge variant="accent">Section 3</Badge>
          <h2 id="section-3-heading" className="mt-1 text-lg font-semibold tracking-tight">
            Study Plans — Active Toggle & Continue From Date
          </h2>
        </div>

        {plans.length === 0 ? (
          <Card>
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              No study plans yet. Upload a document in Section 1 to create your first plan.
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {plans.map((plan) => {
              const defaultDmy = formatIsoToDdmmyyyy(todayIso);
              const dmyValue = resumeDates[plan.planId] ?? defaultDmy;
              const shiftIncomplete = shiftFlags[plan.planId] ?? true;

              return (
                <Card key={plan.planId}>
                  <CardHeader className="flex flex-row items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <CardTitle>{plan.title}</CardTitle>
                        <Badge variant={plan.isActive ? "success" : "warning"}>
                          {plan.isActive ? "Active" : "Paused"}
                        </Badge>
                      </div>
                      <CardDescription className="mt-1">
                        {plan.sessionCount} session{plan.sessionCount === 1 ? "" : "s"} ·{" "}
                        {plan.subjects.join(", ")}
                      </CardDescription>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">
                        {plan.isActive ? "On" : "Stopped"}
                      </span>
                      <Switch
                        aria-label={`Toggle ${plan.title}`}
                        checked={plan.isActive}
                        disabled={patchPlanMutation.isPending}
                        onCheckedChange={(checked) =>
                          patchPlanMutation.mutate({
                            planId: plan.planId,
                            payload: { isActive: checked },
                          })
                        }
                      />
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-3 border-t border-border pt-4">
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="flex-1 min-w-[160px] space-y-1">
                        <Label htmlFor={`resume-${plan.planId}`}>
                          Continue from date (DD-MM-YYYY)
                        </Label>
                        <Input
                          id={`resume-${plan.planId}`}
                          placeholder="DD-MM-YYYY"
                          value={dmyValue}
                          onChange={(e) =>
                            setResumeDates((prev) => ({
                              ...prev,
                              [plan.planId]: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="accent"
                        disabled={patchPlanMutation.isPending}
                        onClick={() =>
                          patchPlanMutation.mutate({
                            planId: plan.planId,
                            payload: {
                              isActive: true,
                              continueFromDate: dmyValue,
                              shiftIncomplete,
                            },
                          })
                        }
                      >
                        <PlayCircle className="h-3.5 w-3.5" />
                        Continue Plan
                      </Button>
                    </div>

                    <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        checked={shiftIncomplete}
                        onChange={(e) =>
                          setShiftFlags((prev) => ({
                            ...prev,
                            [plan.planId]: e.target.checked,
                          }))
                        }
                        className="h-3.5 w-3.5 rounded border-border accent-accent"
                      />
                      <span>
                        Shift uncompleted sessions to start from {dmyValue} (leave stopped days as Holidays)
                      </span>
                    </label>

                    <div className="flex justify-end border-t border-border/60 pt-3">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={`Remove ${plan.title}`}
                        disabled={deletePlanMutation.isPending}
                        onClick={() => deletePlanMutation.mutate(plan.planId)}
                        className="border-rose-500/30 text-rose-600 hover:bg-rose-500/10 hover:text-rose-600 dark:text-rose-400 dark:hover:text-rose-300"
                      >
                        {deletePlanMutation.isPending &&
                        deletePlanMutation.variables === plan.planId ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                        Remove Plan
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
