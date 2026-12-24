"use client";
import { BrandLogo } from "@/components/ui/brand-mark";

import { useState, useTransition } from "react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import {
  Card,
  CardHeader,
  CardContent,
  CardFooter,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { login } from "@/app/auth/actions";
import { AuthAside } from "@/components/ui/auth-aside";
import { ThemeToggle } from "@/components/dashboard/theme-toggle";

export default function LoginPage() {
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const formData = new FormData(event.currentTarget);
    // Set when the extension sent the person here to sign in; the server checks it again.
    const next = new URLSearchParams(window.location.search).get("next");
    if (next) formData.set("next", next);
    startTransition(async () => {
      let res: Awaited<ReturnType<typeof login>> | undefined;
      try {
        res = await login(formData);
      } catch (err) {
        // A successful sign-in redirects, which rejects this promise: let the router handle it.
        unstable_rethrow(err);
        setError("Could not reach the server. Check your connection and try again.");
        return;
      }
      if (res?.error)
        setError(
          "safe" in res && res.safe
            ? res.error
            : "Could not sign in. Check your details and try again.",
        );
    });
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <AuthAside title="Clock in and get on with your day" />
      <div className="relative flex items-center justify-center bg-slate-50 p-4">
      <Card className="animate-rise relative w-full max-w-md rounded-lg border-slate-200 bg-card  ">
        <CardHeader className="space-y-2 px-6 pt-8 sm:px-8">
          <div className="flex items-center justify-between">
            <Link
              href="/"
              className="group flex items-center rounded-lg lg:invisible"
            >
              <BrandLogo markClassName="size-7" />
            </Link>
            <ThemeToggle />
          </div>
          <h1 className="pt-2 text-2xl font-semibold tracking-tight text-slate-900 ">
            Welcome back
          </h1>
          <p className="text-sm text-slate-500">
            Use your TrackMe account.
          </p>
        </CardHeader>
        <form onSubmit={handleSubmit}>
          <CardContent className="space-y-5 px-6 sm:px-8">
            {error && (
              <div
                role="alert"
                className="animate-rise rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200"
              >
                {error}
              </div>
            )}
            <div className="space-y-1.5">
              <label
                htmlFor="username"
                className="text-sm font-medium text-slate-700 "
              >
                Username or work email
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
                  className=""
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="password"
                className="text-sm font-medium text-slate-700 "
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
                  className=""
                />
              </div>
            </div>
          </CardContent>
          <CardFooter className="flex flex-col gap-5 rounded-b-2xl border-t-0 bg-card px-6 pb-8 pt-4 sm:px-8 ">
            <Button
              type="submit"
              className="h-10 w-full rounded-lg text-sm font-semibold"
              loading={isPending}
            >
              {isPending ? "Signing in..." : "Sign in"}
            </Button>

            <div className="space-y-3 text-center text-sm text-slate-500 ">
              <p>
                Invited to a team?{" "}
                <Link
                  href="/register"
                  className="font-medium text-slate-800 underline-offset-4 transition-colors duration-150 hover:text-accent-foreground hover:underline dark:hover:text-accent-foreground"
                >
                  Join with a Team Code
                </Link>
              </p>
              <p>
                <Link
                  href="/register"
                  className="font-medium text-slate-800 underline-offset-4 transition-colors duration-150 hover:text-accent-foreground hover:underline dark:hover:text-accent-foreground"
                >
                  New manager? Register for an account
                </Link>
              </p>
              <p>
                <Link
                  href="/"
                  className="text-slate-500 underline-offset-4 transition-colors duration-150 hover:text-slate-900 hover:underline "
                >
                  Back to home
                </Link>
              </p>
            </div>
          </CardFooter>
        </form>
      </Card>
      </div>
    </div>
  );
}
