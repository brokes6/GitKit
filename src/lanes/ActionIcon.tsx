import { RefreshCw } from "lucide-react";

const shapes = {
  switch: <>
    <path className="lk-icon-right" d="M3 7h16m-4-4 4 4-4 4" />
    <path className="lk-icon-left" d="M21 17H5m4-4-4 4 4 4" />
  </>,
  branch: <>
    <path d="M6 3v12" /><circle cx="6" cy="18" r="2.5" />
    <path className="lk-icon-trace" pathLength="1" d="M6 15c0-5 5-4 9-8" />
    <circle cx="17" cy="5" r="2.5" />
    <path className="lk-icon-plus" d="M18 13v8m-4-4h8" />
  </>,
  request: <>
    <circle cx="5" cy="5" r="2.5" /><path d="M5 8v13" />
    <circle cx="19" cy="19" r="2.5" />
    <path className="lk-icon-trace" pathLength="1" d="M19 16v-5q0-5-5-5h-3" />
    <path className="lk-icon-left" d="m14 3-3 3 3 3" />
  </>,
  pull: <>
    <path d="M3 16v3q0 2 2 2h14q2 0 2-2v-3" />
    <path className="lk-icon-down" d="M12 3v12m-5-5 5 5 5-5" />
  </>,
  push: <>
    <path d="M3 16v3q0 2 2 2h14q2 0 2-2v-3" />
    <path className="lk-icon-up" d="M12 15V3m-5 5 5-5 5 5" />
  </>,
};

export function ActionIcon({ action }: { action: keyof typeof shapes | "fetch" }) {
  if (action === "fetch") return <RefreshCw size={17} className="lk-icon-turn" aria-hidden="true" />;
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {shapes[action]}
  </svg>;
}
