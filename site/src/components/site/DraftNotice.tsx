import { IconRefresh } from "@tabler/icons-react";

/** "We kept what you filled in last time" line, with a way to start over. */
export default function DraftNotice({ what, onStartOver }: { what: string; onStartOver: () => void }) {
  return (
    <div role="status" className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-md border border-gold-ink/30 bg-white px-4 py-3 text-[0.92rem] text-ink-soft">
      <span>We kept the {what} you started earlier on this device.</span>
      <button type="button" onClick={onStartOver} className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-ink underline underline-offset-[3px] hover:text-gold-ink">
        <IconRefresh size={15} stroke={1.75} aria-hidden="true" /> Start over
      </button>
    </div>
  );
}
