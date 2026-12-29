"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { WALKTHROUGH_VIDEO_ID } from "@/lib/walkthrough-video";

export const LOAD_TIMEOUT_MS = 20_000;

/** Neither the browser nor our server contacts YouTube until the visitor presses
 * Play: the thumbnail is a file in public/walkthrough. "ready" means the player
 * page loaded, not that the video is playing. */
function Player({ id }: { id: string }) {
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "slow" | "offline">("idle");
  const [attempt, setAttempt] = useState(0);
  const [hasThumbnail, setHasThumbnail] = useState(true);
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (status !== "loading") return;
    const timer = setTimeout(() => setStatus("slow"), LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [status, attempt]);

  function play() {
    // The pressed button is about to disappear: keep keyboard focus on the player.
    frame.current?.focus();
    setAttempt((n) => n + 1);
    // An offline iframe still fires "load" (for the browser's error page), so do not create one.
    setStatus(navigator.onLine ? "loading" : "offline");
  }

  const failed = status === "slow" || status === "offline";

  return (
    <div ref={frame} tabIndex={-1} className="relative size-full rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {status === "idle" ? (
        <button
          type="button"
          onClick={play}
          aria-label="Play video: TrackMe product walkthrough"
          className="group relative flex size-full cursor-pointer items-center justify-center rounded-[inherit] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {hasThumbnail && (
            <Image
              src={`/walkthrough/${id}.jpg`}
              alt=""
              fill
              sizes="(min-width: 960px) 896px, calc(100vw - 40px)"
              className="rounded-[inherit] object-cover"
              onError={() => setHasThumbnail(false)}
            />
          )}
          <span aria-hidden="true" className="relative flex size-16 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xl ring-4 ring-white/80 transition-transform group-hover:scale-110 sm:size-20">
            <Play className="size-7 fill-current sm:size-8" />
          </span>
        </button>
      ) : (
        status !== "offline" && (
          <iframe
            key={attempt}
            src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1`}
            title="TrackMe product walkthrough video"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            className="size-full rounded-[inherit] bg-black"
            // A slow player that arrives after the timeout still clears the message.
            onLoad={() => setStatus("ready")}
          />
        )
      )}
      {/* Always mounted, so screen readers announce the text when it appears. */}
      <div
        role="status"
        className={`pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-[inherit] p-4 text-sm font-medium text-white ${status === "loading" || failed ? "bg-black/70" : ""}`}
      >
        {status === "loading" && (
          <>
            <Spinner className="size-10 motion-reduce:animate-none" />
            <span>Loading video...</span>
          </>
        )}
        {failed && (
          <>
            <span>{status === "offline" ? "You appear to be offline." : "The video is taking longer than expected."}</span>
            <button
              type="button"
              onClick={play}
              className="pointer-events-auto cursor-pointer rounded-lg bg-primary px-4 py-2 text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              Retry
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export function WalkthroughVideo({ videoId = WALKTHROUGH_VIDEO_ID }: { videoId?: string }) {
  // Anything that is not a video ID (a pasted URL, a typo) keeps the placeholder.
  const id = /^[\w-]{11}$/.test(videoId) ? videoId : null;

  return (
    <section id="walkthrough" aria-labelledby="walkthrough-title" className="border-t border-slate-200 px-5 py-20 sm:px-8 lg:py-28">
      <div className="mx-auto max-w-4xl text-center">
        <p className="text-sm font-semibold tracking-widest text-accent-foreground">GETTING STARTED</p>
        <h2 id="walkthrough-title" className="mt-3 text-balance text-3xl font-semibold tracking-tight text-slate-950 sm:text-5xl">
          See TrackMe in Action.
        </h2>
        <p className="mx-auto mt-4 max-w-xl text-balance text-lg leading-8 text-slate-600">
          Discover how TrackMe simplifies employee attendance, work schedules, and activity monitoring.
        </p>
        <div className="mt-12 aspect-video overflow-hidden rounded-2xl border border-slate-200 bg-card">
          {id ? (
            <Player id={id} />
          ) : (
            <div className="flex size-full flex-col items-center justify-center gap-4 p-4">
              <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground sm:size-16">
                <Play className="size-6" />
              </span>
              <p className="text-sm font-medium text-slate-600 sm:text-base">Product walkthrough coming soon</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
