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

export default function LoginPage() {
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const formData = new FormData(event.currentTarget);
    startTransition(async () => {
      const res = await login(formData);
      if (res?.error) setError("Could not sign in. Check your details and try again.");
    });
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <Card className="w-full max-w-md rounded-2xl border-slate-200/80 bg-white shadow-sm">
        <CardHeader className="space-y-2 px-6 pt-8 sm:px-8">
          <Link href="/" className="text-sm font-semibold text-slate-500 hover:text-slate-900">
            TrackMe
          </Link>
          <h1 className="pt-2 text-2xl font-semibold tracking-tight text-slate-900">
            Sign in
          </h1>
        </CardHeader>
        <form onSubmit={handleSubmit}>
          <CardContent className="space-y-5 px-6 sm:px-8">
            {error && (
              <div className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800">
                {error}
              </div>
            )}
            <div className="space-y-1.5">
              <label
                htmlFor="username"
                className="text-sm font-medium text-slate-700"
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
                  className="h-11 rounded-xl border-slate-200 px-3"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="password"
                className="text-sm font-medium text-slate-700"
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
                  className="h-11 rounded-xl border-slate-200 px-3"
                />
              </div>
            </div>
          </CardContent>
          <CardFooter className="flex flex-col gap-5 rounded-b-2xl border-t-0 bg-white px-6 pb-8 pt-4 sm:px-8">
            <Button
              type="submit"
              className="h-12 w-full rounded-xl text-base font-semibold"
              disabled={isPending}
            >
              {isPending ? "Signing in..." : "Sign in"}
            </Button>

            <div className="space-y-3 text-center text-sm text-slate-500">
              <p>
                Invited to a team?{" "}
                <Link
                  href="/register"
                  className="font-medium text-slate-800 underline-offset-4 hover:underline"
                >
                  Join with Team Code or Link
                </Link>
              </p>
              <p>
                <Link
                  href="/register"
                  className="font-medium text-slate-800 underline-offset-4 hover:underline"
                >
                  New manager? Register for an account
                </Link>
              </p>
              <p>
                <Link
                  href="/"
                  className="text-slate-500 underline-offset-4 hover:text-slate-900 hover:underline"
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
