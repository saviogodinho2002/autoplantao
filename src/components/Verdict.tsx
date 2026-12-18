import type { Verdict as V } from "../types";

export default function Verdict({ v }: { v: V }) {
  return (
    <div className={`verdict verdict-${v.kind}`} role="status">
      {v.text}
    </div>
  );
}
