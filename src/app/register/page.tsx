"use client";

import { useState, useTransition, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { register } from "@/app/auth/actions";
import { ArrowRight, KeyRound, Mail, User } from "lucide-react";

function RegisterContent() {
  const searchParams = useSearchParams();
  const initialCode =
    searchParams.get("code") || searchParams.get("team_code") || "";

  const [registrationRole, setRegistrationRole] = useState<
    "member" | "manager"
  >("member");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const formData = new FormData(event.currentTarget);
    startTransition(async () => {
      const res = await register(formData);
      if (res?.error) setError(res.error);
    });
  }

  return (
    <>
      <style jsx>{`
        .role-transition-panel {
          grid-template-rows: 1fr;
          opacity: 1;
          transition:
            grid-template-rows 240ms cubic-bezier(0.23, 1, 0.32, 1),
            opacity 180ms ease-out;
        }
        .role-transition-panel[data-collapsed="true"] {
          grid-template-rows: 0fr;
          opacity: 0;
        }
        @media (prefers-reduced-motion: reduce) {
          .role-transition-panel {
            transition: none;
          }
        }
      `}</style>
      <Card className="w-full max-w-lg shadow-xl border-border/60 backdrop-blur-sm bg-card/95">
        <CardHeader className="space-y-2">
          <div className="flex items-center justify-between">
            <Link href="/" className="flex items-center gap-2 group">
              <div className="h-8 w-8 rounded-lg bg-primary text-primary-foreground flex items-center justify-center font-bold text-sm shadow-sm group-hover:scale-105 transition-transform duration-300">
                T
              </div>
              <span className="font-semibold text-lg tracking-tight">
                TrackMe
              </span>
            </Link>
            <span className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase bg-muted px-2.5 py-1 rounded-full border">
              Registration
            </span>
          </div>
          <CardTitle className="text-2xl font-bold tracking-tight pt-2">
            Create Account
          </CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            Choose how you will use TrackMe, then enter your account details.
          </CardDescription>
        </CardHeader>

        <form onSubmit={handleSubmit}>
          <CardContent className="space-y-4">
            <input type="hidden" name="role" value={registrationRole} />

            {error && (
              <div className="text-sm font-medium text-destructive bg-destructive/10 p-3 rounded-lg border border-destructive/20 animate-in fade-in">
                {error}
              </div>
            )}

            <div className="space-y-3">
              <div
                role="group"
                aria-label="Choose an account type"
                className="relative grid grid-cols-2 rounded-xl border-2 border-slate-950 bg-muted p-1 dark:border-slate-600"
              >
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-lg border-2 border-slate-950 shadow-[2px_2px_0px_#0f172a] transition-[transform,background-color] duration-200 ease-out motion-reduce:transition-none dark:border-slate-500 dark:shadow-[2px_2px_0px_#334155] ${registrationRole === "manager" ? "translate-x-full bg-sky-300 dark:bg-sky-800" : "translate-x-0 bg-emerald-300 dark:bg-emerald-800"}`}
                />
                <button
                  type="button"
                  aria-pressed={registrationRole === "member"}
                  onClick={() => setRegistrationRole("member")}
                  className={`relative z-10 min-h-11 rounded-lg border-2 border-transparent px-3 text-sm font-extrabold transition-colors duration-200 active:translate-x-[2px] active:translate-y-[2px] ${registrationRole === "member" ? "text-slate-950 dark:text-white" : "text-foreground hover:bg-emerald-100 hover:text-emerald-900 dark:hover:bg-emerald-950 dark:hover:text-emerald-200"}`}
                >
                  Employee
                </button>
                <button
                  type="button"
                  aria-pressed={registrationRole === "manager"}
                  onClick={() => setRegistrationRole("manager")}
                  className={`relative z-10 min-h-11 rounded-lg border-2 border-transparent px-3 text-sm font-extrabold transition-colors duration-200 active:translate-x-[2px] active:translate-y-[2px] ${registrationRole === "manager" ? "text-slate-950 dark:text-white" : "text-foreground hover:bg-sky-100 hover:text-sky-900 dark:hover:bg-sky-950 dark:hover:text-sky-200"}`}
                >
                  Manager
                </button>
              </div>
              <p
                className="text-sm leading-5 text-muted-foreground"
                aria-live="polite"
              >
                {registrationRole === "member"
                  ? "Employees join a team to clock in and track work."
                  : "Managers oversee a team after admin approval."}
              </p>
            </div>

            <div
              aria-hidden={registrationRole !== "member"}
              data-collapsed={registrationRole !== "member"}
              className={`role-transition-panel grid overflow-hidden ${registrationRole !== "member" ? "pointer-events-none" : ""}`}
            >
              <div className="min-h-0 overflow-hidden">
                <div className="space-y-1.5">
                  <label
                    htmlFor="teamCode"
                    className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center justify-between"
                  >
                    <span>Secret Team Code</span>
                    <span className="text-[10px] text-muted-foreground font-normal">
                      Required for employees
                    </span>
                  </label>
                  <div className="relative">
                    <Input
                      id="teamCode"
                      name="teamCode"
                      placeholder="e.g. TRACK-8821"
                      defaultValue={initialCode}
                      className="pl-9 h-11 font-mono tracking-wider uppercase font-semibold transition-colors duration-150 hover:border-emerald-400 focus-visible:border-emerald-500 dark:hover:border-emerald-500"
                      required={registrationRole === "member"}
                      disabled={registrationRole !== "member"}
                    />
                    <KeyRound className="w-4 h-4 text-muted-foreground absolute left-3 top-3.5 pointer-events-none" />
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Ask your manager for the team code.
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="firstName"
                  className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  First Name
                </label>
                <Input
                  id="firstName"
                  name="firstName"
                  placeholder="Alex"
                  required
                  className="h-11 transition-colors duration-150 hover:border-emerald-400 focus-visible:border-emerald-500 dark:hover:border-emerald-500"
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="lastName"
                  className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  Last Name
                </label>
                <Input
                  id="lastName"
                  name="lastName"
                  placeholder="Chen"
                  required
                  className="h-11 transition-colors duration-150 hover:border-emerald-400 focus-visible:border-emerald-500 dark:hover:border-emerald-500"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="email"
                className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
              >
                Work Email
              </label>
              <div className="relative">
                <Input
                  id="email"
                  name="email"
                  type="email"
                  placeholder="alex.chen@company.com"
                  required
                  className="pl-9 h-11 transition-colors duration-150 hover:border-emerald-400 focus-visible:border-emerald-500 dark:hover:border-emerald-500"
                />
                <Mail className="w-4 h-4 text-muted-foreground absolute left-3 top-3.5 pointer-events-none" />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="username"
                className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
              >
                Username
              </label>
              <div className="relative">
                <Input
                  id="username"
                  name="username"
                  type="text"
                  autoCapitalize="none"
                  autoCorrect="off"
                  placeholder="alex.chen"
                  required
                  className="pl-9 h-11 transition-colors duration-150 hover:border-emerald-400 focus-visible:border-emerald-500 dark:hover:border-emerald-500"
                />
                <User className="w-4 h-4 text-muted-foreground absolute left-3 top-3.5 pointer-events-none" />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="password"
                className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
              >
                Password (min. 6 characters)
              </label>
              <div className="relative">
                <Input
                  id="password"
                  name="password"
                  type="password"
                  placeholder="••••••••"
                  required
                  minLength={6}
                  className="pl-9 h-11 transition-colors duration-150 hover:border-emerald-400 focus-visible:border-emerald-500 dark:hover:border-emerald-500"
                />
                <KeyRound className="w-4 h-4 text-muted-foreground absolute left-3 top-3.5 pointer-events-none" />
              </div>
            </div>
          </CardContent>

          <CardFooter className="flex flex-col gap-4 pt-2">
            <Button
              type="submit"
              className="w-full h-11 border-2 border-slate-950 bg-emerald-400 font-extrabold text-sm text-slate-950 shadow-[3px_3px_0px_#0f172a] transition-[background-color,transform] duration-200 delay-300 ease-out hover:scale-[1.02] hover:bg-emerald-300 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none motion-reduce:hover:scale-100 dark:border-slate-500 dark:bg-emerald-700 dark:text-white dark:shadow-[3px_3px_0px_#334155] dark:hover:bg-emerald-600"
              disabled={isPending}
            >
              {isPending ? "Creating Account..." : "Create Account"}
              {!isPending && <ArrowRight className="w-4 h-4 ml-2" />}
            </Button>

            <div className="text-xs text-muted-foreground text-center space-y-2">
              <p>
                Already registered?{" "}
                <Link
                  href="/login"
                  className="font-medium text-primary underline-offset-4 transition-colors duration-150 hover:text-emerald-600 hover:underline dark:hover:text-emerald-300"
                >
                  Sign in
                </Link>
              </p>
              <p>
                <Link
                  href="/"
                  className="text-muted-foreground transition-colors duration-150 hover:text-indigo-600 dark:hover:text-indigo-300"
                >
                  Back to Home
                </Link>
              </p>
            </div>
          </CardFooter>
        </form>
      </Card>
    </>
  );
}

export default function RegisterPage() {
  return (
    <div className="flex min-h-screen items-start justify-center overflow-x-hidden bg-muted/20 p-4 py-8 sm:items-center sm:py-4">
      <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_60%_50%_at_50%_0%,rgba(120,119,198,0.12),rgba(255,255,255,0))]" />
      <Suspense
        fallback={
          <div className="text-sm text-muted-foreground">
            Loading registration form...
          </div>
        }
      >
        <RegisterContent />
      </Suspense>
    </div>
  );
}
