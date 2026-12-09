"use client";

import { useQuery } from "@tanstack/react-query";
import type { DashboardStatistics } from "@/lib/planner/stats";
import type { NotificationJob, StudyPlan, StudySession, UserProfile } from "@/types/domain";

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || "Request failed");
  }
  return res.json() as Promise<T>;
}

async function fetchOrBootstrapUser(): Promise<{ user: UserProfile }> {
  const meRes = await fetch("/api/auth/me", { credentials: "include" });
  if (meRes.ok) {
    return meRes.json() as Promise<{ user: UserProfile }>;
  }
  if (meRes.status === 401) {
    const bootRes = await fetch("/api/auth/bootstrap", {
      method: "POST",
      credentials: "include",
    });
    if (bootRes.ok) {
      return bootRes.json() as Promise<{ user: UserProfile }>;
    }
    const bootErr = await bootRes.json().catch(() => ({ error: bootRes.statusText }));
    throw new Error(bootErr.error || "Unable to initialize workspace");
  }
  const err = await meRes.json().catch(() => ({ error: meRes.statusText }));
  throw new Error(err.error || "Unable to initialize workspace");
}

export function useCurrentUser() {
  return useQuery<{ user: UserProfile }>({
    queryKey: ["auth", "me"],
    queryFn: fetchOrBootstrapUser,
    retry: false,
  });
}

export interface SessionsResponse {
  sessions: StudySession[];
  plans: StudyPlan[];
  stats: DashboardStatistics;
}

export function useSessionsData(subject?: string, enabled = true) {
  const qs = subject ? `?subject=${encodeURIComponent(subject)}` : "";
  return useQuery<SessionsResponse>({
    queryKey: ["sessions", subject ?? "all"],
    queryFn: () => fetchJson(`/api/sessions${qs}`),
    enabled,
  });
}

export function useNotificationsData(status = "all", date = "") {
  const params = new URLSearchParams();
  if (status && status !== "all") params.set("status", status);
  if (date) params.set("date", date);
  const qs = params.toString() ? `?${params.toString()}` : "";
  return useQuery<{ notifications: NotificationJob[] }>({
    queryKey: ["notifications", status, date],
    queryFn: () => fetchJson(`/api/notifications${qs}`),
  });
}
