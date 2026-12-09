"use client";

import React, { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import interactionPlugin, { type DateClickArg } from "@fullcalendar/interaction";
import timeGridPlugin from "@fullcalendar/timegrid";
import type { EventClickArg, EventDropArg } from "@fullcalendar/core";
import { CalendarDays, CheckCircle2, Edit3, Palmtree, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { formatTime12h } from "@/lib/email/templates";
import { useSessionsData } from "@/lib/hooks/use-planner-data";
import { formatIsoToDdmmyyyy } from "@/lib/utils";
import type { SessionStatus, StudySession } from "@/types/domain";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";

const STATUS_COLORS: Record<SessionStatus, string> = {
  upcoming: "#4f46e5",
  ongoing: "#0284c7",
  completed: "#059669",
  missed: "#e11d48",
};

function CalendarInner() {
  const searchParams = useSearchParams();
  const initialDateParam = searchParams.get("date");
  const queryClient = useQueryClient();

  const { data, isLoading } = useSessionsData();
  const sessions = useMemo(() => data?.sessions ?? [], [data?.sessions]);
  const todayIso = data?.stats?.todayDate ?? new Date().toISOString().slice(0, 10);

  const [subjectFilter, setSubjectFilter] = useState<string>("all");
  const [selectedDate, setSelectedDate] = useState<string>(initialDateParam ?? todayIso);
  const [editingSession, setEditingSession] = useState<StudySession | null>(null);
  const [addingForDate, setAddingForDate] = useState(false);

  const [formState, setFormState] = useState({
    subject: "",
    topicsText: "",
    startTime: "09:00",
    endTime: "10:00",
  });

  const subjects = useMemo(
    () => Array.from(new Set(sessions.map((s) => s.subject))).sort(),
    [sessions]
  );

  const filteredSessions = useMemo(
    () =>
      subjectFilter === "all"
        ? sessions
        : sessions.filter((s) => s.subject === subjectFilter),
    [sessions, subjectFilter]
  );

  const calendarEvents = useMemo(
    () =>
      filteredSessions.map((s) => ({
        id: s.sessionId,
        title: `${s.subject}: ${s.topics.map((t) => t.title).join(", ") || "Study"}`,
        start: `${s.date}T${s.startTime}:00`,
        end: `${s.date}T${s.endTime}:00`,
        backgroundColor: STATUS_COLORS[s.status],
        borderColor: STATUS_COLORS[s.status],
        extendedProps: { session: s },
      })),
    [filteredSessions]
  );

  const daySessions = useMemo(
    () =>
      filteredSessions
        .filter((s) => s.date === selectedDate)
        .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [filteredSessions, selectedDate]
  );

  const patchMutation = useMutation({
    mutationFn: async (input: { sessionId: string; payload: Record<string, unknown> }) => {
      const res = await fetch(`/api/sessions/${input.sessionId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(input.payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Update failed");
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sessions"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      toast.success("Schedule updated");
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Update failed"),
  });

  const deleteMutation = useMutation({
    mutationFn: async (sessionId: string) => {
      const res = await fetch(`/api/sessions/${sessionId}`, {
        method: "DELETE",
        credentials: "include",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Delete failed");
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sessions"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      toast.success("Session deleted");
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Delete failed"),
  });

  const createMutation = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      const res = await fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Create failed");
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sessions"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      setAddingForDate(false);
      toast.success("Session added");
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Create failed"),
  });

  function handleDateClick(arg: DateClickArg) {
    setSelectedDate(arg.dateStr.slice(0, 10));
    setEditingSession(null);
    setAddingForDate(false);
  }

  function handleEventClick(arg: EventClickArg) {
    const sess = arg.event.extendedProps.session as StudySession | undefined;
    if (sess) {
      setSelectedDate(sess.date);
      setEditingSession(null);
      setAddingForDate(false);
    }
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

    patchMutation.mutate(
      {
        sessionId: arg.event.id,
        payload: { date: newDate, startTime: newStart, endTime: newEnd },
      },
      { onError: () => arg.revert() }
    );
  }

  function startEdit(s: StudySession) {
    setEditingSession(s);
    setAddingForDate(false);
    setFormState({
      subject: s.subject,
      topicsText: s.topics.map((t) => t.title).join(", "),
      startTime: s.startTime,
      endTime: s.endTime,
    });
  }

  function startAdd() {
    setAddingForDate(true);
    setEditingSession(null);
    setFormState({
      subject: "",
      topicsText: "",
      startTime: "09:00",
      endTime: "10:00",
    });
  }

  function submitForm(e: React.FormEvent) {
    e.preventDefault();
    const topics = formState.topicsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!formState.subject.trim() || topics.length === 0) {
      toast.error("Subject and at least one topic are required.");
      return;
    }

    if (editingSession) {
      patchMutation.mutate(
        {
          sessionId: editingSession.sessionId,
          payload: {
            subject: formState.subject,
            startTime: formState.startTime,
            endTime: formState.endTime,
            topics: topics.map((title) => ({ title, subtopics: [], completed: false })),
          },
        },
        { onSuccess: () => setEditingSession(null) }
      );
    } else {
      createMutation.mutate({
        date: selectedDate,
        subject: formState.subject,
        topics,
        startTime: formState.startTime,
        endTime: formState.endTime,
      });
    }
  }

  if (isLoading) {
    return <Skeleton className="h-[620px] w-full rounded-xl" />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Calendar & Daily Topics</h1>
          <p className="text-sm text-muted-foreground">
            Click a date on the calendar to display its topic names and timings on the right. Empty dates are marked as Holidays.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant={subjectFilter === "all" ? "default" : "outline"}
            onClick={() => setSubjectFilter("all")}
          >
            All ({sessions.length})
          </Button>
          {subjects.map((subj) => (
            <Button
              key={subj}
              type="button"
              size="sm"
              variant={subjectFilter === subj ? "default" : "outline"}
              onClick={() => setSubjectFilter(subj)}
            >
              {subj}
            </Button>
          ))}
        </div>
      </div>

      {/* Split View: Calendar Left, Day Topics + Timings Right */}
      <div className="grid gap-6 lg:grid-cols-12 items-start">
        <Card className="lg:col-span-7">
          <CardContent className="pt-5">
            <FullCalendar
              plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
              initialView="dayGridMonth"
              initialDate={initialDateParam || undefined}
              headerToolbar={{
                left: "prev,next today",
                center: "title",
                right: "dayGridMonth,timeGridWeek,timeGridDay",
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

        <Card className="lg:col-span-5">
          <CardHeader className="border-b border-border pb-4 flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <CalendarDays className="h-4 w-4 text-accent" />
                {formatIsoToDdmmyyyy(selectedDate)}
              </CardTitle>
              <CardDescription>
                {daySessions.length > 0
                  ? "Topics & timings for this day"
                  : "Holiday"}
              </CardDescription>
            </div>
            <Button type="button" size="sm" variant="outline" onClick={startAdd}>
              <Plus className="h-3.5 w-3.5" /> Add
            </Button>
          </CardHeader>

          <CardContent className="pt-5 space-y-4">
            {(editingSession || addingForDate) && (
              <form
                onSubmit={submitForm}
                className="rounded-xl border border-border bg-muted/40 p-4 space-y-3"
              >
                <p className="text-sm font-semibold">
                  {editingSession
                    ? `Edit ${editingSession.subject}`
                    : `Add session on ${formatIsoToDdmmyyyy(selectedDate)}`}
                </p>
                <div className="space-y-1">
                  <Label>Subject</Label>
                  <Input
                    required
                    value={formState.subject}
                    onChange={(e) => setFormState({ ...formState, subject: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Topics (comma-separated)</Label>
                  <Input
                    required
                    value={formState.topicsText}
                    onChange={(e) => setFormState({ ...formState, topicsText: e.target.value })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label>Start time</Label>
                    <Input
                      type="time"
                      required
                      value={formState.startTime}
                      onChange={(e) => setFormState({ ...formState, startTime: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>End time</Label>
                    <Input
                      type="time"
                      required
                      value={formState.endTime}
                      onChange={(e) => setFormState({ ...formState, endTime: e.target.value })}
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setEditingSession(null);
                      setAddingForDate(false);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" variant="accent">
                    Save
                  </Button>
                </div>
              </form>
            )}

            {daySessions.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-8 text-center space-y-2">
                <Palmtree className="h-8 w-8 text-emerald-500 mx-auto" />
                <p className="text-base font-semibold">Holiday</p>
                <p className="text-xs text-muted-foreground">
                  No study sessions scheduled for {formatIsoToDdmmyyyy(selectedDate)}.
                </p>
              </div>
            ) : (
              daySessions.map((session) => (
                <div key={session.sessionId} className="rounded-xl border border-border p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-medium text-accent">
                        {formatTime12h(session.startTime)} – {formatTime12h(session.endTime)}
                      </span>
                      <Badge variant={session.status === "completed" ? "success" : "default"}>
                        {session.status}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant={session.status === "completed" ? "accent" : "outline"}
                        onClick={() =>
                          patchMutation.mutate({
                            sessionId: session.sessionId,
                            payload: { markCompleted: session.status !== "completed" },
                          })
                        }
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {session.status === "completed" ? "Completed" : "Mark completed"}
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label={`Edit ${session.subject}`}
                        onClick={() => startEdit(session)}
                      >
                        <Edit3 className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label={`Delete ${session.subject}`}
                        onClick={() => deleteMutation.mutate(session.sessionId)}
                      >
                        <Trash2 className="h-4 w-4 text-rose-500" />
                      </Button>
                    </div>
                  </div>

                  <p className="text-sm font-semibold">{session.subject}</p>

                  {/* Strictly topic names for the day and timings */}
                  <ul className="space-y-1.5">
                    {session.topics.map((topic) => (
                      <li key={topic.topicId} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={topic.completed}
                          onChange={() =>
                            patchMutation.mutate({
                              sessionId: session.sessionId,
                              payload: { toggleTopicId: topic.topicId },
                            })
                          }
                          className="h-4 w-4 rounded border-border accent-accent"
                        />
                        <span className={topic.completed ? "line-through text-muted-foreground" : ""}>
                          {topic.title}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function CalendarPage() {
  return (
    <Suspense fallback={<Skeleton className="h-[600px] w-full rounded-xl" />}>
      <CalendarInner />
    </Suspense>
  );
}
