"use client";

import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useNotificationsData } from "@/lib/hooks/use-planner-data";
import { formatIsoToDdmmyyyy } from "@/lib/utils";
import type { NotificationStatus } from "@/types/domain";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

const STATUS_FILTERS: Array<{ value: string; label: string }> = [
  { value: "all", label: "All statuses" },
  { value: "scheduled", label: "Scheduled" },
  { value: "provider_accepted", label: "Provider accepted" },
  { value: "delivered", label: "Delivered" },
  { value: "failed", label: "Failed" },
  { value: "missed", label: "Missed" },
  { value: "cancelled", label: "Cancelled" },
  { value: "uncertain", label: "Uncertain" },
];

function badgeForStatus(status: NotificationStatus) {
  switch (status) {
    case "delivered":
      return "success" as const;
    case "provider_accepted":
    case "scheduled":
    case "processing":
      return "accent" as const;
    case "failed":
    case "missed":
      return "danger" as const;
    case "uncertain":
      return "warning" as const;
    default:
      return "default" as const;
  }
}

export default function NotificationsPage() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("");
  const { data, isLoading } = useNotificationsData(statusFilter, dateFilter);

  const retryMutation = useMutation({
    mutationFn: async (jobId: string) => {
      const res = await fetch(`/api/notifications/${jobId}/retry`, {
        method: "POST",
        credentials: "include",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Retry failed");
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      toast.success("Manual retry executed");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Retry failed");
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Notification History</h1>
          <p className="text-sm text-muted-foreground">
            Track scheduled morning digests and subject alerts. Delivery status only shows Delivered upon provider confirmation.
          </p>
        </div>
      </div>

      <Card>
        <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-4">
          <div>
            <CardTitle>Reminder Jobs</CardTitle>
            <CardDescription>Filter by local date or delivery status</CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Input
              type="text"
              placeholder="DD-MM-YYYY"
              className="w-40"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
            />
            <select
              aria-label="Filter by notification status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 rounded-lg border border-input bg-card px-3 text-sm"
            >
              {STATUS_FILTERS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
            {(statusFilter !== "all" || dateFilter) && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setStatusFilter("all");
                  setDateFilter("");
                }}
              >
                Clear
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent>
          {isLoading ? (
            <Skeleton className="h-60 w-full" />
          ) : !data || data.notifications.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              No notifications match the selected filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="py-2.5 pr-4 font-medium">Subject / Target</th>
                    <th className="py-2.5 pr-4 font-medium">Type</th>
                    <th className="py-2.5 pr-4 font-medium">Scheduled (UTC)</th>
                    <th className="py-2.5 pr-4 font-medium">Sent</th>
                    <th className="py-2.5 pr-4 font-medium">Status</th>
                    <th className="py-2.5 pr-4 font-medium">Retries</th>
                    <th className="py-2.5 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.notifications.map((job) => (
                    <tr key={job.jobId}>
                      <td className="py-3 pr-4">
                        <p className="font-medium">
                          {job.emailSubjectSnapshot || job.subjectLabel || formatIsoToDdmmyyyy(job.date)}
                        </p>
                        {job.lastError && (
                          <p className="text-xs text-rose-600 dark:text-rose-400 mt-0.5 max-w-xs">
                            {job.lastError}
                          </p>
                        )}
                      </td>
                      <td className="py-3 pr-4 text-xs font-mono">
                        {job.notificationType === "daily_morning" ? "Daily 7 AM" : "Subject Alert"}
                      </td>
                      <td className="py-3 pr-4 text-xs font-mono text-muted-foreground">
                        {new Date(job.scheduledAtUtc).toLocaleString("en-GB", {
                          day: "2-digit",
                          month: "2-digit",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}{" "}
                        ({job.timezone})
                      </td>
                      <td className="py-3 pr-4 text-xs font-mono text-muted-foreground">
                        {job.sentAtUtc
                          ? new Date(job.sentAtUtc).toLocaleString("en-GB", {
                              day: "2-digit",
                              month: "2-digit",
                              year: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : "—"}
                      </td>
                      <td className="py-3 pr-4">
                        <Badge variant={badgeForStatus(job.status)}>
                          {job.status.replace("_", " ")}
                        </Badge>
                      </td>
                      <td className="py-3 pr-4 text-xs font-mono">{job.retryCount}</td>
                      <td className="py-3">
                        {job.status === "failed" ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={retryMutation.isPending}
                            onClick={() => retryMutation.mutate(job.jobId)}
                          >
                            <RefreshCw className="h-3 w-3" /> Retry
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
