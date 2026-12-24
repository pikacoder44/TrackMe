"use client";
import { BrandLogo } from "@/components/ui/brand-mark";

import { AuthAside } from "@/components/ui/auth-aside";
import { useState, useTransition, Suspense } from "react";
import { unstable_rethrow, useSearchParams } from "next/navigation";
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
      try {
        const res = await register(formData);
        if (res?.error) setError(res.error);
      } catch (err) {
        // A successful registration redirects, which rejects this promise: let the router handle it.
        unstable_rethrow(err);
        setError("Could not reach the server. Check your connection and try again.");
      }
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
      <Card className="w-full max-w-lg  border-slate-200 bg-card">
        <CardHeader className="space-y-2">
          <div className="flex items-center justify-between">
            <Link href="/" className="flex items-center rounded-lg group">
              <BrandLogo markClassName="size-7" />
            </Link>
          </div>
          <CardTitle className="text-xl font-semibold tracking-tight pt-2">
            Create account
          </CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            Choose how you will use TrackMe, then enter your account details.
          </CardDescription>
        </CardHeader>

        <form onSubmit={handleSubmit}>
          <CardContent className="space-y-4 pb-4">
            <input type="hidden" name="role" value={registrationRole} />

            {error && (
              <div
                role="alert"
                className="animate-rise rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200"
              >
                {error}
              </div>
            )}

            <div className="space-y-3">
              <div
                role="group"
                aria-label="Choose an account type"
                className="relative grid grid-cols-2 rounded-lg bg-slate-100 p-1 "
              >
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-lg bg-card  transition-transform duration-200 ease-out motion-reduce:transition-none ${registrationRole === "manager" ? "translate-x-full" : "translate-x-0"}`}
                />
                <button
                  type="button"
                  aria-pressed={registrationRole === "member"}
                  onClick={() => setRegistrationRole("member")}
                  className={`relative z-10 min-h-11 rounded-lg px-3 text-sm font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${registrationRole === "member" ? "text-slate-900 dark:text-white" : "text-slate-600 hover:text-slate-900"}`}
                >
                  Employee
                </button>
                <button
                  type="button"
                  aria-pressed={registrationRole === "manager"}
                  onClick={() => setRegistrationRole("manager")}
                  className={`relative z-10 min-h-11 rounded-lg px-3 text-sm font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${registrationRole === "manager" ? "text-slate-900 dark:text-white" : "text-slate-600 hover:text-slate-900"}`}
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
                    className="text-sm font-medium text-slate-700 flex items-center justify-between"
                  >
                    <span>Secret Team Code</span>
                    <span className="text-xs text-muted-foreground font-normal">
                      Required for employees
                    </span>
                  </label>
                  <div className="relative">
                    <Input
                      id="teamCode"
                      name="teamCode"
                      placeholder="e.g. TRACK-8821"
                      defaultValue={initialCode}
                      className="pl-9 h-11 font-mono uppercase font-medium hover:border-ring"
                      required={registrationRole === "member"}
                      disabled={registrationRole !== "member"}
                    />
                    <KeyRound className="size-4 text-muted-foreground absolute left-3 top-3.5 pointer-events-none" />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Ask your manager for the team code.
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="firstName"
                  className="text-sm font-medium text-slate-700 "
                >
                  First name
                </label>
                <Input
                  id="firstName"
                  name="firstName"
                  placeholder="Alex"
                  required
                  className="h-11 hover:border-ring"
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="lastName"
                  className="text-sm font-medium text-slate-700 "
                >
                  Last name
                </label>
                <Input
                  id="lastName"
                  name="lastName"
                  placeholder="Chen"
                  required
                  className="h-11 hover:border-ring"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="email"
                className="text-sm font-medium text-slate-700 "
              >
                Work email
              </label>
              <div className="relative">
                <Input
                  id="email"
                  name="email"
                  type="email"
                  placeholder="alex.chen@company.com"
                  required
                  className="pl-9 h-11 hover:border-ring"
                />
                <Mail className="size-4 text-muted-foreground absolute left-3 top-3.5 pointer-events-none" />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="username"
                className="text-sm font-medium text-slate-700 "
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
                  className="pl-9 h-11 hover:border-ring"
                />
                <User className="size-4 text-muted-foreground absolute left-3 top-3.5 pointer-events-none" />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="password"
                className="text-sm font-medium text-slate-700 "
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
                  className="pl-9 h-11 hover:border-ring"
                />
                <KeyRound className="size-4 text-muted-foreground absolute left-3 top-3.5 pointer-events-none" />
              </div>
            </div>
          </CardContent>

          <CardFooter className="flex flex-col gap-4 pt-2">
            <Button
              type="submit"
              className="h-10 w-full rounded-lg text-sm font-semibold"
              loading={isPending}
            >
              {isPending ? "Creating account..." : "Create account"}
              {!isPending && <ArrowRight className="size-4 ml-2" />}
            </Button>

            <div className="text-xs text-muted-foreground text-center space-y-2">
              <p>
                Already registered?{" "}
                <Link
                  href="/login"
                  className="font-medium text-accent-foreground underline-offset-4 transition-colors duration-150 hover:text-accent-foreground hover:underline dark:hover:text-accent-foreground"
                >
                  Sign in
                </Link>
              </p>
              <p>
                <Link
                  href="/"
                  className="text-muted-foreground transition-colors duration-150 hover:text-accent-foreground"
                >
                  Back to home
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
    <div className="grid min-h-screen overflow-x-hidden lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <AuthAside title="Set up your team in a minute" />
      <div className="flex items-start justify-center bg-slate-50 p-4 py-8 sm:items-center sm:py-4">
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
    </div>
  );
}
