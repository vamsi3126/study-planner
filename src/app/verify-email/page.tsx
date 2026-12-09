"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

function VerifyEmailInner() {
  const searchParams = useSearchParams();
  const uid = searchParams.get("uid") ?? "";
  const token = searchParams.get("token") ?? "";
  const hasParams = Boolean(uid && token);

  const [status, setStatus] = useState<"loading" | "success" | "error">(
    hasParams ? "loading" : "error"
  );
  const [message, setMessage] = useState(
    hasParams
      ? "Verifying your email address..."
      : "Verification parameters are missing or invalid."
  );

  useEffect(() => {
    if (!uid || !token) return;

    let cancelled = false;
    fetch("/api/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uid, token }),
    })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Verification failed");
        if (!cancelled) {
          setStatus("success");
          setMessage("Your email address is verified. Automated reminders are now active.");
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setStatus("error");
          setMessage(err instanceof Error ? err.message : "Verification failed");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [uid, token]);

  return (
    <Card className="w-full max-w-md text-center">
      <CardHeader>
        <CardTitle>Email Verification</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex justify-center">
          {status === "loading" && <Loader2 className="h-8 w-8 animate-spin text-accent" />}
          {status === "success" && <CheckCircle2 className="h-8 w-8 text-emerald-500" />}
          {status === "error" && <XCircle className="h-8 w-8 text-rose-500" />}
        </div>
        <p className="text-sm text-muted-foreground">{message}</p>
        <Button asChild className="w-full">
          <Link href="/dashboard">Continue to Dashboard</Link>
        </Button>
      </CardContent>
    </Card>
  );
}

export default function VerifyEmailPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4 py-12">
      <Suspense fallback={<div className="text-sm text-muted-foreground">Verifying...</div>}>
        <VerifyEmailInner />
      </Suspense>
    </div>
  );
}
