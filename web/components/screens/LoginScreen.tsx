"use client";

import { useState } from "react";
import { BriefcaseBusiness, Lock } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { Button } from "../ui";

/** Only same-site paths are accepted as ?next= targets. */
function nextPath(): string {
  const next = new URLSearchParams(window.location.search).get("next") ?? "/";
  return next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/login") ? next : "/";
}

export function LoginScreen() {
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!passcode) return;
    setBusy(true);
    setError(null);
    try {
      await api.login(passcode);
      // Full load so every screen starts with the new session.
      window.location.replace(nextPath());
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && err.status === 401) setError("Wrong passcode. Try again.");
      else if (err instanceof ApiError && err.status === 429) setError("Too many attempts. Wait a few minutes, then try again.");
      else setError(errorMessage(err));
      setPasscode("");
    }
  }

  return (
    <main className="pt-safe pb-safe flex min-h-dvh items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <span className="mb-4 flex size-16 items-center justify-center rounded-2xl bg-accent text-accent-fg shadow-card">
            <BriefcaseBusiness size={32} aria-hidden />
          </span>
          <h1 className="text-2xl font-semibold tracking-tight">JobHunter</h1>
          <p className="mt-1 text-sm text-muted">Enter your passcode to continue.</p>
        </div>
        <form onSubmit={submit} className="space-y-3" noValidate>
          <label htmlFor="passcode" className="sr-only">
            Passcode
          </label>
          <div className="relative">
            <Lock size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
            <input
              id="passcode"
              name="passcode"
              type="password"
              autoComplete="current-password"
              autoFocus
              required
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              aria-invalid={!!error}
              aria-describedby={error ? "login-error" : undefined}
              placeholder="Passcode"
              className="min-h-12 w-full rounded-xl border border-line bg-surface pl-11 pr-4 text-base shadow-card outline-none placeholder:text-muted focus:border-accent aria-invalid:border-bad"
            />
          </div>
          {error && (
            <p id="login-error" role="alert" className="text-sm text-bad">
              {error}
            </p>
          )}
          <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy} disabled={!passcode}>
            Unlock
          </Button>
        </form>
      </div>
    </main>
  );
}
