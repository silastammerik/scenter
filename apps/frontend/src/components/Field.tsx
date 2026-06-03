/**
 * Input estilizado com label uppercase — usado em vários dialogs/forms
 * (credenciais WHM, configurações admin, etc).
 */

export function Field({
  label,
  v,
  onChange,
  mono = false,
}: {
  label: string;
  v: string;
  onChange?: (v: string) => void;
  mono?: boolean;
}) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wider text-zinc-500 mb-1">{label}</div>
      <input
        value={v}
        onChange={(e) => onChange?.(e.target.value)}
        className={`w-full h-9 rounded-md border hairline bg-black/20 px-2.5 text-[13px] text-zinc-100 ring-accent ${mono ? 'font-mono' : ''}`}
      />
    </div>
  );
}
