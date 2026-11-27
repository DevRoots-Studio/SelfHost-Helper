import type { InputHTMLAttributes, ReactNode } from "react";

export function Field({
  label,
  hint,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-left text-sm">
      <span className="font-medium">{label}</span>
      <input
        className="rounded-md border border-neutral-300 bg-white px-3 py-2 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 dark:border-neutral-700 dark:bg-neutral-900"
        {...input}
      />
      {hint && <span className="text-xs text-neutral-500">{hint}</span>}
    </label>
  );
}
