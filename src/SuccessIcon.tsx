import type { ReactNode } from "react";
import { Check } from "lucide-react";

/** Keep both glyphs in the same cell so the control and its label stay put. */
export function SuccessIcon({ done, size, color, children }: {
  done: boolean; size: number; color?: string; children: ReactNode;
}) {
  return <span className="gk-success-icon" data-done={done || undefined} aria-hidden="true">
    <span>{children}</span>
    <Check size={size} strokeWidth={2.4} style={{ color }} />
  </span>;
}
