import { BrandMark } from "@/components/ui/brand-mark";

/**
 * Full-page or major-section loader: the logo mark with a ring that turns
 * around it. Use it where no skeleton matches the content that is coming.
 */
export function BrandLoader({ label = "Loading" }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[40vh] flex-col items-center justify-center gap-4 text-slate-500"
    >
      <span className="relative inline-flex size-14 items-center justify-center">
        <svg aria-hidden="true" viewBox="0 0 56 56" fill="none" className="absolute inset-0 size-full animate-spin [animation-duration:1.4s]">
          <circle cx="28" cy="28" r="26" stroke="var(--color-slate-200)" strokeWidth="2" />
          <path d="M28 2a26 26 0 0 1 26 26" stroke="var(--color-indigo-500)" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <BrandMark className="size-8" />
      </span>
      <span className="text-sm">{label}</span>
    </div>
  );
}
