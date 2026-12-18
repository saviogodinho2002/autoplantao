import type { ReactNode } from "react";
import type { Tone } from "../format";

export default function Chip({ tone = "sand", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span className={`chip chip-${tone}`} title={title}>
      {children}
    </span>
  );
}
