import { Play } from "lucide-react";
import { WALKTHROUGH_VIDEO_ID } from "@/lib/walkthrough-video";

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
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${id}`}
              title="TrackMe product walkthrough video"
              loading="lazy"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              className="size-full"
            />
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
