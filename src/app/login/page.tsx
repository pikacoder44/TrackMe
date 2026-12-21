"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import {
  Card,
  CardHeader,
  CardContent,
  CardFooter,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { login } from "@/app/auth/actions";
import { ThemeToggle } from "@/components/dashboard/theme-toggle";

export default function LoginPage() {
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const formData = new FormData(event.currentTarget);
    startTransition(async () => {
      const res = await login(formData);
      if (res?.error)
        setError(
          "safe" in res && res.safe
            ? res.error
            : "Could not sign in. Check your details and try again.",
        );
    });
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-slate-50 p-4 dark:bg-slate-950">
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-0 bg-[radial-gradient(ellipse_60%_40%_at_50%_0%,rgba(99,102,241,0.10),transparent)]"
      />
      <Card className="animate-rise relative w-full max-w-md rounded-2xl shadow-lg shadow-slate-900/5 border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <CardHeader className="space-y-2 px-6 pt-8 sm:px-8">
          <div className="flex items-center justify-between">
            <Link
              href="/"
              className="group flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              <span className="inline-flex size-7 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white transition-transform duration-200 group-hover:rotate-6">
                T
              </span>
              TrackMe
            </Link>
            <ThemeToggle />
          </div>
          <h1 className="pt-2 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Welcome back
          </h1>
          <p className="text-sm text-slate-500">
            Sign in to start your shift or check on your team.
          </p>
        </CardHeader>
        <form onSubmit={handleSubmit}>
          <CardContent className="space-y-5 px-6 sm:px-8">
            {error && (
              <div
                role="alert"
                className="animate-rise rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800 dark:bg-rose-950 dark:text-rose-200"
              >
                {error}
              </div>
            )}
            <div className="space-y-1.5">
              <label
                htmlFor="username"
                className="text-sm font-medium text-slate-700 dark:text-slate-300"
              >
                Username or Work Email
              </label>
              <div className="relative">
                <Input
                  id="username"
                  name="username"
                  type="text"
                  autoCapitalize="none"
                  autoCorrect="off"
                  placeholder="Username or email"
                  required
                  className="h-11 rounded-xl border-slate-200 px-3 transition-colors duration-150 hover:border-indigo-400 focus-visible:border-indigo-500 dark:hover:border-indigo-500"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="password"
                className="text-sm font-medium text-slate-700 dark:text-slate-300"
              >
                Password
              </label>
              <div className="relative">
                <Input
                  id="password"
                  name="password"
                  type="password"
                  placeholder="••••••••"
                  required
                  className="h-11 rounded-xl border-slate-200 px-3 transition-colors duration-150 hover:border-indigo-400 focus-visible:border-indigo-500 dark:hover:border-indigo-500"
                />
              </div>
            </div>
          </CardContent>
          <CardFooter className="flex flex-col gap-5 rounded-b-2xl border-t-0 bg-white px-6 pb-8 pt-4 sm:px-8 dark:bg-slate-900">
            <Button
              type="submit"
              className="h-12 w-full rounded-xl text-base font-semibold"
              disabled={isPending}
            >
              {isPending ? "Signing in..." : "Sign in"}
            </Button>

            <div className="space-y-3 text-center text-sm text-slate-500 dark:text-slate-400">
              <p>
                Invited to a team?{" "}
                <Link
                  href="/register"
                  className="font-medium text-slate-800 underline-offset-4 transition-colors duration-150 hover:text-indigo-600 hover:underline dark:text-slate-200 dark:hover:text-indigo-300"
                >
                  Join with Team Code or Link
                </Link>
              </p>
              <p>
                <Link
                  href="/register"
                  className="font-medium text-slate-800 underline-offset-4 transition-colors duration-150 hover:text-indigo-600 hover:underline dark:text-slate-200 dark:hover:text-indigo-300"
                >
                  New manager? Register for an account
                </Link>
              </p>
              <p>
                <Link
                  href="/"
                  className="text-slate-500 underline-offset-4 transition-colors duration-150 hover:text-slate-900 hover:underline dark:text-slate-400 dark:hover:text-slate-200"
                >
                  Back to Home
                </Link>
              </p>
            </div>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}
