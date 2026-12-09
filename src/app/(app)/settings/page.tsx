"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Download, Loader2, MailCheck, Send, ShieldAlert, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useTheme } from "@/components/providers";
import { useCurrentUser } from "@/lib/hooks/use-planner-data";
import type { ThemePreference, UserProfile } from "@/types/domain";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";

const TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Paris",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

function SettingsForm({ user }: { user: UserProfile }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { setTheme } = useTheme();

  const [name, setName] = useState(user.name);
  const [timezone, setTimezone] = useState(user.timezone);
  const [morningReminderTime, setMorningReminderTime] = useState(user.morningReminderTime);
  const [subjectRemindersEnabled, setSubjectRemindersEnabled] = useState(
    user.subjectRemindersEnabled
  );
  const [dailyMorningEnabled, setDailyMorningEnabled] = useState(
    user.emailPreferences.dailyMorningEnabled
  );
  const [themePref, setThemePref] = useState<ThemePreference>(user.theme);

  const [saving, setSaving] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [updatingPw, setUpdatingPw] = useState(false);

  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);

  async function savePreferences(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name,
          timezone,
          morningReminderTime,
          subjectRemindersEnabled,
          emailPreferences: {
            dailyMorningEnabled,
            subjectRemindersEnabled,
            missedSessionAlerts: user.emailPreferences.missedSessionAlerts,
          },
          theme: themePref,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to save settings");
      setTheme(themePref);
      await queryClient.invalidateQueries({ queryKey: ["auth", "me"] });
      await queryClient.invalidateQueries({ queryKey: ["notifications"] });
      toast.success("Settings saved and future reminders synchronized");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function handleTestEmail() {
    setSendingTest(true);
    try {
      const res = await fetch("/api/notifications/test", {
        method: "POST",
        credentials: "include",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Test email failed");
      toast.success(`Test email accepted (${json.provider}: ${json.messageId})`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Test email failed");
    } finally {
      setSendingTest(false);
    }
  }

  async function handlePasswordChange(e: React.FormEvent) {
    e.preventDefault();
    setUpdatingPw(true);
    try {
      const res = await fetch("/api/settings/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Password update failed");
      setCurrentPassword("");
      setNewPassword("");
      toast.success("Password updated");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Password update failed");
    } finally {
      setUpdatingPw(false);
    }
  }

  async function handleDeleteAccount(e: React.FormEvent) {
    e.preventDefault();
    if (deleteConfirm !== "DELETE") {
      toast.error('Type "DELETE" to confirm permanent account deletion.');
      return;
    }
    setDeleting(true);
    try {
      const res = await fetch("/api/settings/account", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ password: deletePassword, confirmation: "DELETE" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Deletion failed");
      toast.success("Account deleted and encryption keys destroyed");
      router.push("/");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Deletion failed");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Account & Reminder Settings</h1>
        <p className="text-sm text-muted-foreground">
          Configure your time zone, daily morning digest time, email verification, and privacy controls.
        </p>
      </div>

      {/* Profile & Scheduling Preferences */}
      <Card>
        <CardHeader>
          <CardTitle>Profile & Notification Schedule</CardTitle>
          <CardDescription>
            Preferences are encrypted and stored in the private storage repository.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={savePreferences} className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="settings-name">Full name</Label>
                <Input
                  id="settings-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label>Email address</Label>
                <div className="flex items-center gap-2 h-9">
                  <span className="text-sm font-mono truncate">{user.email}</span>
                  <Badge variant={user.emailVerified ? "success" : "warning"}>
                    {user.emailVerified ? "Verified" : "Unverified"}
                  </Badge>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="settings-tz">IANA Time Zone</Label>
                <select
                  id="settings-tz"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="flex h-9 w-full rounded-lg border border-input bg-card px-3 text-sm"
                >
                  {TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="settings-morning">Morning reminder time</Label>
                <Input
                  id="settings-morning"
                  type="time"
                  value={morningReminderTime}
                  onChange={(e) => setMorningReminderTime(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="space-y-3 border-t border-border pt-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">Daily Morning Study Plan Email</p>
                  <p className="text-xs text-muted-foreground">
                    Receive your complete day&apos;s syllabus at {morningReminderTime} ({timezone}).
                  </p>
                </div>
                <Switch
                  checked={dailyMorningEnabled}
                  onCheckedChange={setDailyMorningEnabled}
                  aria-label="Toggle daily morning email"
                />
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">Subject-Specific Start Reminders</p>
                  <p className="text-xs text-muted-foreground">
                    Receive an email at the exact start time of each study session.
                  </p>
                </div>
                <Switch
                  checked={subjectRemindersEnabled}
                  onCheckedChange={setSubjectRemindersEnabled}
                  aria-label="Toggle subject-specific reminders"
                />
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">Color Theme</p>
                  <p className="text-xs text-muted-foreground">Light, dark, or match system theme.</p>
                </div>
                <select
                  aria-label="Theme preference"
                  value={themePref}
                  onChange={(e) => setThemePref(e.target.value as ThemePreference)}
                  className="h-9 rounded-lg border border-input bg-card px-3 text-sm"
                >
                  <option value="system">System</option>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <Button
                type="button"
                variant="outline"
                disabled={sendingTest || !user.emailVerified}
                onClick={handleTestEmail}
              >
                {sendingTest ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                Send Test Email
              </Button>
              <Button type="submit" variant="accent" disabled={saving}>
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Saving...
                  </>
                ) : (
                  <>
                    <MailCheck className="h-4 w-4" /> Save Preferences
                  </>
                )}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Password Management */}
      <Card>
        <CardHeader>
          <CardTitle>Change Password</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handlePasswordChange} className="grid gap-4 sm:grid-cols-3 items-end">
            <div className="space-y-1.5">
              <Label htmlFor="curr-pw">Current password</Label>
              <Input
                id="curr-pw"
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-pw">New password (min 8 chars)</Label>
              <Input
                id="new-pw"
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
            <Button type="submit" variant="outline" disabled={updatingPw}>
              {updatingPw ? "Updating..." : "Update password"}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Data Export & Account Deletion */}
      <div className="grid gap-6 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Export Your Data</CardTitle>
            <CardDescription>
              Download your profile, study plans, sessions, and notification records as JSON.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline">
              <a href="/api/settings/export" download>
                <Download className="h-4 w-4" /> Export JSON Archive
              </a>
            </Button>
          </CardContent>
        </Card>

        <Card className="border-rose-500/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
              <ShieldAlert className="h-4 w-4" /> Delete Account
            </CardTitle>
            <CardDescription>
              Destroys your per-user encryption key (crypto-shredding) and removes all live records.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleDeleteAccount} className="space-y-3">
              <Input
                type="password"
                required
                placeholder="Confirm password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
              />
              <Input
                required
                placeholder='Type "DELETE" to confirm'
                value={deleteConfirm}
                onChange={(e) => setDeleteConfirm(e.target.value)}
              />
              <Button type="submit" variant="destructive" className="w-full" disabled={deleting}>
                <Trash2 className="h-4 w-4" />
                {deleting ? "Deleting account..." : "Permanently Delete Account"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  const { data, isLoading } = useCurrentUser();
  if (isLoading || !data?.user) {
    return <Skeleton className="h-96 w-full rounded-xl" />;
  }
  return <SettingsForm key={data.user.updatedAt} user={data.user} />;
}
