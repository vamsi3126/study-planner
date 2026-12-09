"use client";

import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, CheckCircle2, Flame } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { formatTime12h } from "@/lib/email/templates";
import { useSessionsData } from "@/lib/hooks/use-planner-data";
import { formatIsoToDdmmyyyy } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

export default function ProgressPage() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useSessionsData();
  const [rescheduleDates, setRescheduleDates] = useState<Record<string, string>>({});

  const patchMutation = useMutation({
    mutationFn: async (input: { sessionId: string; payload: Record<string, unknown> }) => {
      const res = await fetch(`/api/sessions/${input.sessionId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(input.payload),
      });
      if (!res.ok) throw new Error("Failed to update progress");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sessions"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      toast.success("Progress synced");
    },
    onError: () => toast.error("Could not update session"),
  });

  if (isLoading) {
    return <Skeleton className="h-96 w-full rounded-xl" />;
  }

  const stats = data?.stats;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Study Progress & Consistency</h1>
        <p className="text-sm text-muted-foreground">
          Track topic mastery, subject-wise completion, streaks, and reschedule missed targets.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Topics Completed</CardDescription>
            <CardTitle className="text-2xl">
              {stats?.completedTopicsCount ?? 0} / {stats?.totalTopicsCount ?? 0}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted-foreground">
              {stats?.pendingTopicsCount ?? 0} topics remaining
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Hours Completed</CardDescription>
            <CardTitle className="text-2xl">
              {stats?.completedSessionHours ?? 0}h / {stats?.scheduledStudyHours ?? 0}h
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted-foreground">
              Overall session completion: {stats?.overallCompletionPercentage ?? 0}%
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <Flame className="h-3.5 w-3.5 text-amber-500" /> Current Study Streak
            </CardDescription>
            <CardTitle className="text-2xl">{stats?.studyStreakDays ?? 0} days</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted-foreground">
              Consecutive days with completed study sessions
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Topic completion trend */}
      <Card>
        <CardHeader>
          <CardTitle>7-Day Topic Completion Trend</CardTitle>
          <CardDescription>Completed topics vs. scheduled topics per day</CardDescription>
        </CardHeader>
        <CardContent className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={stats?.weeklyProgress ?? []}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
              <YAxis tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
              <Tooltip
                contentStyle={{
                  backgroundColor: "var(--card)",
                  borderColor: "var(--border)",
                  borderRadius: "8px",
                  fontSize: "12px",
                }}
              />
              <Line
                type="monotone"
                dataKey="totalTopics"
                name="Total Topics"
                stroke="#94a3b8"
                strokeWidth={2}
              />
              <Line
                type="monotone"
                dataKey="completedTopics"
                name="Completed Topics"
                stroke="#4f46e5"
                strokeWidth={2}
              />
            </LineChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      {/* Subject Breakdown */}
      <Card>
        <CardHeader>
          <CardTitle>Subject-wise Completion</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {!stats || stats.subjectPerformance.length === 0 ? (
            <p className="text-sm text-muted-foreground">No subjects scheduled yet.</p>
          ) : (
            stats.subjectPerformance.map((subj) => (
              <div key={subj.subject} className="space-y-1.5">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">{subj.subject}</span>
                  <span className="text-xs font-mono text-muted-foreground">
                    {subj.completedTopics}/{subj.totalTopics} topics · {subj.completionPercentage}%
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                  <div
                    className="h-full bg-accent transition-all"
                    style={{ width: `${subj.completionPercentage}%` }}
                  />
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* Missed Sessions Review & Reschedule */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-rose-500" /> Missed Sessions Review
          </CardTitle>
          <CardDescription>
            Mark completed if finished offline, or reschedule to an upcoming date.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!stats || stats.missedSessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Zero missed sessions—you are right on track.
            </p>
          ) : (
            <div className="space-y-3">
              {stats.missedSessions.map((s) => (
                <div
                  key={s.sessionId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3.5"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <Badge variant="danger">Missed</Badge>
                      <span className="text-xs font-mono text-muted-foreground">
                        {formatIsoToDdmmyyyy(s.date)} · {formatTime12h(s.startTime)}
                      </span>
                    </div>
                    <p className="mt-1 text-sm font-semibold">{s.subject}</p>
                    <p className="text-xs text-muted-foreground">
                      {s.topics.map((t) => t.title).join(", ")}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      type="text"
                      placeholder="DD-MM-YYYY"
                      className="w-40"
                      value={rescheduleDates[s.sessionId] ?? ""}
                      onChange={(e) =>
                        setRescheduleDates((prev) => ({ ...prev, [s.sessionId]: e.target.value }))
                      }
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!rescheduleDates[s.sessionId]}
                      onClick={() =>
                        patchMutation.mutate({
                          sessionId: s.sessionId,
                          payload: { date: rescheduleDates[s.sessionId] },
                        })
                      }
                    >
                      Reschedule
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="accent"
                      onClick={() =>
                        patchMutation.mutate({
                          sessionId: s.sessionId,
                          payload: { markCompleted: true },
                        })
                      }
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Mark completed
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
