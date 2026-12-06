/**
 * A button label that changes (Save → Saving…, Copy → Copied) without changing the button's
 * width: every label it can show sits in the same grid cell and only `show` is visible, so the
 * button is always as wide as its longest label and the buttons beside it never move. Hidden
 * labels are `visibility: hidden`, so they stay out of the accessible name.
 */
export function SwapLabel({ show, all }: { show: string; all: readonly (string | undefined)[] }) {
  const labels = [...new Set([show, ...all.filter((l): l is string => !!l)])];
  return (
    <span className="inline-grid">
      {labels.map((label) => (
        <span
          key={label}
          aria-hidden={label === show ? undefined : true}
          className={
            label === show ? "col-start-1 row-start-1" : "invisible col-start-1 row-start-1"
          }
        >
          {label}
        </span>
      ))}
    </span>
  );
}
