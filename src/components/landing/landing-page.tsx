"use client";

import React, { useState } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import {
  ArrowRight,
  BellRing,
  BookOpenCheck,
  CalendarDays,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  Lock,
  Mail,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ThemeToggle } from "@/components/layout/theme-toggle";

const PREVIEW_SESSIONS = [
  {
    id: "math",
    time: "9:00 AM – 10:00 AM",
    subject: "Mathematics",
    topics: ["Percentages", "Averages", "Number System"],
    reminderAt: "9:00 AM IST",
  },
  {
    id: "physics",
    time: "11:00 AM – 12:00 PM",
    subject: "Physics",
    topics: ["Sound", "Waves"],
    reminderAt: "11:00 AM IST",
  },
  {
    id: "chem",
    time: "3:00 PM – 4:00 PM",
    subject: "Chemistry",
    topics: ["Atomic Structure"],
    reminderAt: "3:00 PM IST",
  },
];

const FAQS = [
  {
    q: "Do email reminders still fire when my browser or laptop is closed?",
    a: "Yes. All scheduled reminders are persisted to the private GitHub storage repository and executed by a continuously running backend worker process—never by browser timers.",
  },
  {
    q: "Which study plan file formats can I upload?",
    a: "You can upload PDF, Excel (.xlsx), or CSV schedules. Every extracted row appears in an editable preview table so you can inspect duplicates, overlaps, or missing fields before confirming.",
  },
  {
    q: "How is my personal study data stored and protected?",
    a: "Each user gets an isolated encrypted storage directory inside a private GitHub repository. Email lookup indexes use keyed HMAC-SHA256 hashes, sensitive records use AES-256-GCM authenticated encryption with per-user keys, and passwords are hashed with Argon2id.",
  },
  {
    q: "Can I customize my morning email time and time zone?",
    a: "Yes. StudyGo defaults to 7:00 AM in Asia/Kolkata, and you can switch to any IANA time zone or preferred morning digest time in Settings at any time.",
  },
];

export function LandingPageClient({ isAuthenticated }: { isAuthenticated: boolean }) {
  const [completedIds, setCompletedIds] = useState<string[]>(["math"]);
  const [emailTab, setEmailTab] = useState<"morning" | "subject">("morning");

  const togglePreviewSession = (id: string) => {
    setCompletedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const previewCompletion = Math.round((completedIds.length / PREVIEW_SESSIONS.length) * 100);

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      {/* Navigation */}
      <header className="sticky top-0 z-30 border-b border-border bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5 font-semibold tracking-tight">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <BookOpenCheck className="h-4 w-4" />
            </div>
            <span>StudyGo</span>
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm text-muted-foreground">
            <a href="#features" className="hover:text-foreground transition-colors">
              Features
            </a>
            <a href="#how-it-works" className="hover:text-foreground transition-colors">
              How it works
            </a>
            <a href="#reminders" className="hover:text-foreground transition-colors">
              Reminders
            </a>
            <a href="#faq" className="hover:text-foreground transition-colors">
              FAQ
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <ThemeToggle />
            {isAuthenticated ? (
              <Button asChild size="sm">
                <Link href="/dashboard">
                  Open Dashboard <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </Button>
            ) : (
              <>
                <Button asChild variant="ghost" size="sm">
                  <Link href="/login">Sign in</Link>
                </Button>
                <Button asChild size="sm">
                  <Link href="/register">Get started</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="mx-auto max-w-6xl px-4 pt-16 pb-12 sm:px-6 lg:pt-24">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="mx-auto max-w-3xl text-center"
        >
          <Badge variant="accent" className="mb-4">
            Automated Study Scheduling & Persistent Email Reminders
          </Badge>
          <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl lg:text-6xl">
            Turn your syllabus into a{" "}
            <span className="text-accent">disciplined daily routine</span>
          </h1>
          <p className="mt-5 text-base sm:text-lg text-muted-foreground leading-relaxed">
            Upload your PDF, Excel, or CSV study plan, organize daily targets on an interactive
            calendar, track topic-level mastery, and receive punctual morning and subject-start
            emails even when your devices are off.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Button asChild size="lg" variant="accent">
              <Link href={isAuthenticated ? "/dashboard" : "/register"}>
                {isAuthenticated ? "Go to Dashboard" : "Create free account"}
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/login">Sign in to workspace</Link>
            </Button>
          </div>
        </motion.div>

        {/* Interactive Dashboard Preview */}
        <div className="mt-14 rounded-2xl border border-border bg-card p-4 sm:p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4 mb-5">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold">Interactive Workspace Preview</span>
                <Badge>Sample Day: Dec 10, 2026</Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Click any session below to see how completion percentage and progress update live.
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs">
              <span className="font-mono text-muted-foreground">Asia/Kolkata (IST)</span>
              <Badge variant="success">{previewCompletion}% completed</Badge>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-3">
            <div className="lg:col-span-2 space-y-3">
              {PREVIEW_SESSIONS.map((item) => {
                const done = completedIds.includes(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => togglePreviewSession(item.id)}
                    className="w-full text-left rounded-xl border border-border p-4 transition-colors hover:bg-muted/60 flex items-start justify-between gap-4 cursor-pointer"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-mono text-muted-foreground">{item.time}</span>
                        <Badge variant={done ? "success" : "accent"}>
                          {done ? "Completed" : `Email @ ${item.reminderAt}`}
                        </Badge>
                      </div>
                      <p className="text-sm font-semibold">{item.subject}</p>
                      <p className="text-xs text-muted-foreground">
                        Topics: {item.topics.join(", ")}
                      </p>
                    </div>
                    <CheckCircle2
                      className={`h-5 w-5 shrink-0 mt-1 ${
                        done ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground/40"
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            <div className="rounded-xl border border-border bg-muted/40 p-4 flex flex-col justify-between space-y-4">
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  Progress Demonstration
                </p>
                <div className="mt-3 flex items-baseline justify-between">
                  <span className="text-3xl font-semibold tracking-tight">
                    {previewCompletion}%
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {completedIds.length} / {PREVIEW_SESSIONS.length} sessions
                  </span>
                </div>
                <div className="mt-2 h-2 w-full rounded-full bg-border overflow-hidden">
                  <div
                    className="h-full bg-accent transition-all duration-300"
                    style={{ width: `${previewCompletion}%` }}
                  />
                </div>
              </div>

              <div className="space-y-2 text-xs text-muted-foreground border-t border-border pt-3">
                <div className="flex items-center justify-between">
                  <span>Morning syllabus digest</span>
                  <span className="font-mono text-foreground">07:00 AM</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Subject start triggers</span>
                  <span className="font-mono text-foreground">9 AM · 11 AM · 3 PM</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Storage engine</span>
                  <span className="font-mono text-foreground">Encrypted GitHub JSON</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Feature Highlights */}
      <section id="features" className="border-t border-border bg-card/50 py-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Engineered for reliability, privacy, and focus
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Every module is built to keep your preparation organized without distracting clutter.
            </p>
          </div>

          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {[
              {
                icon: FileSpreadsheet,
                title: "PDF, Excel & CSV Extraction",
                desc: "Drag-and-drop your schedule, review detected rows in an editable grid, and catch duplicate or overlapping sessions before saving.",
              },
              {
                icon: CalendarDays,
                title: "Interactive Calendar",
                desc: "Switch across month, week, and day views. Drag to reschedule, filter by subject, and complete individual topics in one click.",
              },
              {
                icon: BellRing,
                title: "Persistent Email Worker",
                desc: "Durable job leasing and exponential backoff retries ensure 7:00 AM digests and exact start-time reminders fire reliably.",
              },
              {
                icon: TrendingUp,
                title: "Dynamic Progress Analytics",
                desc: "Monitor daily completion, scheduled vs. completed hours, subject-wise mastery, missed sessions, and consecutive study streaks.",
              },
              {
                icon: ShieldCheck,
                title: "Private Encrypted Storage",
                desc: "Your records are AES-256-GCM encrypted with per-user keys and persisted in a private GitHub repository using optimistic concurrency.",
              },
              {
                icon: Lock,
                title: "Security by Design",
                desc: "Argon2id password hashing, HttpOnly signed sessions, CSRF origin checks, rate limiting, and crypto-shredding account deletion.",
              },
            ].map((feat) => {
              const Icon = feat.icon;
              return (
                <Card key={feat.title}>
                  <CardHeader>
                    <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-muted">
                      <Icon className="h-4 w-4 text-accent" />
                    </div>
                    <CardTitle>{feat.title}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm text-muted-foreground leading-relaxed">{feat.desc}</p>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl text-center">
          How StudyGo works
        </h2>
        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {[
            {
              step: "01",
              title: "Upload or craft your schedule",
              body: "Drop a PDF, XLSX, or CSV file—or download our template—and verify extracted dates, topics, and timings.",
            },
            {
              step: "02",
              title: "Automatic job scheduling",
              body: "StudyGo converts your local IANA timings to UTC and persists morning and subject reminder jobs with idempotency keys.",
            },
            {
              step: "03",
              title: "Prepare & track progress",
              body: "Receive your 7:00 AM digest and session-start alerts, check off topics in the calendar, and watch your streak grow.",
            },
          ].map((item) => (
            <div key={item.step} className="rounded-xl border border-border bg-card p-6">
              <span className="font-mono text-xs font-semibold text-accent">STEP {item.step}</span>
              <h3 className="mt-2 text-base font-semibold">{item.title}</h3>
              <p className="mt-2 text-sm text-muted-foreground leading-relaxed">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Email Reminder Demonstration */}
      <section id="reminders" className="border-t border-border bg-card/50 py-16">
        <div className="mx-auto max-w-5xl px-4 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                Automated Email Reminder Previews
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Structured HTML & plain-text emails tailored to your verified schedule.
              </p>
            </div>
            <div className="flex rounded-lg border border-border bg-card p-1">
              <button
                type="button"
                onClick={() => setEmailTab("morning")}
                className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
                  emailTab === "morning"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                7:00 AM Daily Syllabus
              </button>
              <button
                type="button"
                onClick={() => setEmailTab("subject")}
                className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
                  emailTab === "subject"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                9:00 AM Subject Alert
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-6 shadow-xs">
            <div className="flex items-center gap-2 border-b border-border pb-3 mb-4 text-xs text-muted-foreground">
              <Mail className="h-4 w-4 text-accent" />
              <span className="font-medium text-foreground">
                {emailTab === "morning"
                  ? "Subject: Your study plan for today — December 10"
                  : "Subject: It's time to start Mathematics!"}
              </span>
            </div>

            {emailTab === "morning" ? (
              <div className="space-y-4 text-sm">
                <p>Good morning, Learner!</p>
                <p className="text-muted-foreground">Here is your study schedule for today:</p>
                <div className="grid gap-2.5 sm:grid-cols-3">
                  {PREVIEW_SESSIONS.map((s) => (
                    <div key={s.id} className="rounded-lg border border-border bg-muted/40 p-3">
                      <p className="text-xs font-mono text-muted-foreground">{s.time}</p>
                      <p className="mt-1 font-semibold">{s.subject}</p>
                      <p className="text-xs text-muted-foreground">{s.topics.join(", ")}</p>
                    </div>
                  ))}
                </div>
                <p className="text-muted-foreground">
                  Stay focused and complete your targets for today!
                </p>
              </div>
            ) : (
              <div className="space-y-3 text-sm">
                <p>Hello, Learner!</p>
                <p className="text-muted-foreground">
                  Your <strong>Mathematics</strong> study session is starting now.
                </p>
                <div className="inline-flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-1.5 text-xs font-mono">
                  <Clock className="h-3.5 w-3.5 text-accent" />
                  9:00 AM – 10:00 AM
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Topics to complete
                  </p>
                  <ul className="mt-1.5 list-disc pl-5 text-sm space-y-1">
                    <li>Percentages</li>
                    <li>Averages</li>
                    <li>Number System</li>
                  </ul>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="mx-auto max-w-3xl w-full px-4 py-16 sm:px-6">
        <h2 className="text-2xl font-semibold tracking-tight text-center mb-8">
          Frequently asked questions
        </h2>
        <Accordion type="single" collapsible className="w-full">
          {FAQS.map((faq, idx) => (
            <AccordionItem key={faq.q} value={`faq-${idx}`}>
              <AccordionTrigger>{faq.q}</AccordionTrigger>
              <AccordionContent>{faq.a}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </section>

      {/* Footer */}
      <footer className="mt-auto border-t border-border bg-card py-8">
        <div className="mx-auto flex max-w-6xl flex-col sm:flex-row items-center justify-between gap-4 px-4 sm:px-6 text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <BookOpenCheck className="h-4 w-4 text-accent" />
            <span className="font-medium text-foreground">StudyGo</span>
            <span>· Intelligent Study Planner & Persistent Email Reminders</span>
          </div>
          <div className="flex items-center gap-4">
            <Link href="/login" className="hover:text-foreground">
              Sign in
            </Link>
            <Link href="/register" className="hover:text-foreground">
              Register
            </Link>
            <Link href="/forgot-password" className="hover:text-foreground">
              Reset password
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
