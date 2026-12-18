export default function Toggle({
  checked,
  onChange,
  label,
  big,
  onText,
  offText,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  big?: boolean;
  onText?: string;
  offText?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`toggle${big ? " toggle-big" : ""}${checked ? " on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-knob" />
      {onText && <span className="toggle-text">{checked ? onText : offText}</span>}
    </button>
  );
}
