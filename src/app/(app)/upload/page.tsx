"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Plus,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { toast } from "sonner";
import { formatIsoToDdmmyyyy } from "@/lib/utils";
import type { ExtractionResult, ParsedSessionDraft } from "@/types/domain";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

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

export default function UploadPlanPage() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const [planTitle, setPlanTitle] = useState("My Study Schedule");
  const [sourceType, setSourceType] = useState<"pdf" | "xlsx" | "csv" | "manual">("manual");
  const [fileName, setFileName] = useState<string | undefined>(undefined);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [scannedPdf, setScannedPdf] = useState(false);
  const [drafts, setDrafts] = useState<ParsedSessionDraft[]>([
    {
      tempId: "initial-row",
      date: "10-12-2026",
      subject: "Mathematics",
      chapter: "Arithmetic",
      topics: ["Percentages", "Averages"],
      subtopics: [],
      startTime: "09:00",
      endTime: "10:00",
      notes: "",
      issues: [],
    },
  ]);

  async function processFile(file: File) {
    setParsing(true);
    setWarnings([]);
    setScannedPdf(false);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/upload", {
        method: "POST",
        credentials: "include",
        body: formData,
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to parse uploaded file");
      }
      const ext = json.extraction as ExtractionResult;
      setSourceType(ext.sourceType);
      setFileName(ext.fileName);
      setPlanTitle(ext.fileName.replace(/\.[^.]+$/, ""));
      setWarnings(ext.warnings);
      setScannedPdf(ext.scannedPdfDetected);
      setDrafts(
        ext.drafts.length > 0
          ? ext.drafts.map((d) => ({ ...d, date: formatIsoToDdmmyyyy(d.date) }))
          : [createBlankDraft()]
      );
      toast.success(`Extracted ${ext.drafts.length} session row(s) from ${ext.fileName}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setParsing(false);
    }
  }

  function updateDraft(tempId: string, patch: Partial<ParsedSessionDraft>) {
    setDrafts((prev) =>
      prev.map((d) => (d.tempId === tempId ? { ...d, ...patch, issues: [] } : d))
    );
  }

  function removeDraft(tempId: string) {
    setDrafts((prev) => prev.filter((d) => d.tempId !== tempId));
  }

  async function handleConfirmSave() {
    if (drafts.length === 0) {
      toast.error("Add at least one study session before confirming.");
      return;
    }

    for (const [idx, d] of drafts.entries()) {
      if (!/^(\d{2}-\d{2}-\d{4}|\d{4}-\d{2}-\d{2})$/.test(d.date.trim())) {
        toast.error(`Row ${idx + 1}: enter a valid date (DD-MM-YYYY).`);
        return;
      }
      if (!d.subject.trim()) {
        toast.error(`Row ${idx + 1}: subject is required.`);
        return;
      }
      if (d.topics.length === 0) {
        toast.error(`Row ${idx + 1}: enter at least one topic.`);
        return;
      }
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
        throw new Error(json.error || "Failed to confirm study plan");
      }
      await queryClient.invalidateQueries({ queryKey: ["sessions"] });
      await queryClient.invalidateQueries({ queryKey: ["notifications"] });
      toast.success(
        `Saved ${json.sessions.length} session(s) and scheduled ${json.scheduledNotificationsCount} email reminder(s)!`
      );
      router.push("/calendar");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save schedule");
    } finally {
      setConfirming(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Upload Study Plan</h1>
          <p className="text-sm text-muted-foreground">
            Import PDF, Excel (.xlsx), or CSV schedules—or build rows manually—and review before scheduling reminders.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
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

      {/* Drag & Drop Zone */}
      <Card>
        <CardContent className="pt-6">
          <label
            htmlFor="study-file-input"
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) processFile(file);
            }}
            className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-10 text-center transition-colors cursor-pointer ${
              dragging
                ? "border-accent bg-accent/5"
                : "border-border hover:border-muted-foreground/50"
            }`}
          >
            {parsing ? (
              <Loader2 className="h-8 w-8 animate-spin text-accent mb-3" />
            ) : (
              <UploadCloud className="h-8 w-8 text-accent mb-3" />
            )}
            <p className="text-sm font-medium">
              {parsing
                ? "Extracting syllabus rows..."
                : "Drop your PDF, XLSX, or CSV file here, or click to browse"}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Max 10 MB · Temporary buffers are discarded immediately after extraction
            </p>
            <input
              id="study-file-input"
              type="file"
              accept=".pdf,.xlsx,.csv"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) processFile(file);
              }}
            />
          </label>
        </CardContent>
      </Card>

      {(scannedPdf || warnings.length > 0) && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 space-y-1.5 text-sm text-amber-800 dark:text-amber-300">
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{scannedPdf ? "Scanned PDF Detected" : "Extraction Notices"}</span>
          </div>
          {warnings.map((w, i) => (
            <p key={i} className="text-xs">
              {w}
            </p>
          ))}
        </div>
      )}

      {/* Editable Extraction Preview */}
      <Card>
        <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-4">
          <div className="space-y-1">
            <CardTitle>Editable Extraction Preview</CardTitle>
            <CardDescription>
              Verify dates, subjects, topics, and timings. Missing data is never fabricated.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setDrafts((prev) => [...prev, createBlankDraft()])}
            >
              <Plus className="h-3.5 w-3.5" /> Add Row
            </Button>
            <Button
              type="button"
              variant="accent"
              size="sm"
              disabled={confirming}
              onClick={handleConfirmSave}
            >
              {confirming ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving...
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" /> Confirm & Schedule Reminders
                </>
              )}
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="max-w-sm space-y-1.5">
            <Label htmlFor="plan-title">Plan title</Label>
            <Input
              id="plan-title"
              value={planTitle}
              onChange={(e) => setPlanTitle(e.target.value)}
            />
          </div>

          <div className="space-y-3">
            {drafts.map((row, idx) => (
              <div
                key={row.tempId}
                className="rounded-xl border border-border p-4 space-y-3 bg-muted/20"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono font-semibold text-muted-foreground">
                      ROW #{idx + 1}
                    </span>
                    {row.issues.length > 0 && (
                      <Badge variant="warning">{row.issues.join(" · ")}</Badge>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove row ${idx + 1}`}
                    onClick={() => removeDraft(row.tempId)}
                  >
                    <Trash2 className="h-4 w-4 text-rose-500" />
                  </Button>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
                  <div className="space-y-1">
                    <Label>Date (DD-MM-YYYY)</Label>
                    <Input
                      type="text"
                      placeholder="DD-MM-YYYY"
                      value={row.date}
                      onChange={(e) => updateDraft(row.tempId, { date: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Subject</Label>
                    <Input
                      value={row.subject}
                      placeholder="Mathematics"
                      onChange={(e) => updateDraft(row.tempId, { subject: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Chapter</Label>
                    <Input
                      value={row.chapter}
                      placeholder="Optional"
                      onChange={(e) => updateDraft(row.tempId, { chapter: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1 lg:col-span-2">
                    <Label>Topics (comma-separated)</Label>
                    <Input
                      value={row.topics.join(", ")}
                      placeholder="Percentages, Averages"
                      onChange={(e) =>
                        updateDraft(row.tempId, {
                          topics: e.target.value
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label>Start</Label>
                      <Input
                        type="time"
                        value={row.startTime}
                        onChange={(e) => updateDraft(row.tempId, { startTime: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>End</Label>
                      <Input
                        type="time"
                        value={row.endTime}
                        onChange={(e) => updateDraft(row.tempId, { endTime: e.target.value })}
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <Label>Notes</Label>
                  <Input
                    value={row.notes}
                    placeholder="Additional notes or practice targets..."
                    onChange={(e) => updateDraft(row.tempId, { notes: e.target.value })}
                  />
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
