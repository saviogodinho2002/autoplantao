export function LogoIcon({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="var(--c-lavender)" />
      <rect x="7" y="9" width="18" height="16" rx="4" fill="#fff" />
      <path d="M7 14h18V13a4 4 0 0 0-4-4H11a4 4 0 0 0-4 4z" fill="var(--c-mint)" />
      <path d="m12 19 3 3 5-6" fill="none" stroke="#43348a" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const p = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" } as const;

export function TabIcon({ name }: { name: "agenda" | "objetivos" | "whatsapp" | "ia" }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...p}>
      {name === "agenda" && (
        <>
          <rect x="4" y="5" width="16" height="15" rx="3" />
          <path d="M4 10h16M9 3v4M15 3v4" />
        </>
      )}
      {name === "objetivos" && (
        <>
          <circle cx="12" cy="12" r="8" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="12" cy="12" r="0.8" />
        </>
      )}
      {name === "whatsapp" && (
        <path d="M5 19l1.2-3.6A8 8 0 1 1 9 18z" />
      )}
      {name === "ia" && (
        <>
          <rect x="6" y="6" width="12" height="12" rx="3" />
          <path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" />
        </>
      )}
    </svg>
  );
}
