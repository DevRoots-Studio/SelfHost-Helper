import { CornerDownLeftIcon, SearchIcon, XIcon, type LucideIcon } from "lucide-react";
import { useEffect, type RefObject } from "react";
import { isMobileApp } from "../../lib/device/phone";
import type { SearchEntry } from "../../lib/settings-search";

/**
 * Scrolls to the `data-setting` row named by `target` inside `box` and flashes it, once it
 * renders. Pass `token` (any value that changes on every jump) to repeat a jump to the same row.
 */
export function useSettingFlash(
  box: RefObject<HTMLElement | null>,
  target: string | null,
  token?: unknown,
) {
  useEffect(() => {
    if (!target || !box.current) return;
    let tries = 0;
    const timer = setInterval(() => {
      const el = box.current?.querySelector<HTMLElement>(`[data-setting="${CSS.escape(target)}"]`);
      if (el || ++tries > 30) clearInterval(timer);
      if (!el) return;
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
      el.animate(
        [
          { backgroundColor: "color-mix(in srgb, var(--primary) 14%, transparent)" },
          { backgroundColor: "transparent" },
        ],
        { duration: 1600, easing: "ease-out" },
      );
    }, 50);
    return () => clearInterval(timer);
  }, [box, target, token]);
}

/** The search box: Enter opens the first result, Escape clears the query. */
export function SettingsSearchInput({
  query,
  onQueryChange,
  onSubmit,
  placeholder,
  label,
}: {
  query: string;
  onQueryChange(query: string): void;
  /** Enter was pressed. */
  onSubmit(): void;
  placeholder: string;
  label: string;
}) {
  return (
    <label className="flex h-8 shrink-0 items-center gap-2 rounded-lg touch:h-12 touch:rounded-xl touch:px-3.5 touch:text-base border border-input bg-background px-2.5 text-sm shadow-xs/5 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/24">
      <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
      <input
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onSubmit();
          if (e.key === "Escape" && query) {
            e.stopPropagation();
            onQueryChange("");
          }
        }}
        placeholder={placeholder}
        aria-label={label}
        className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
      />
      {query.trim() !== "" && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => onQueryChange("")}
          className="rounded p-0.5 text-muted-foreground hover:text-foreground touch:p-2 touch:[&_svg]:size-4"
        >
          <XIcon className="size-3" />
        </button>
      )}
    </label>
  );
}

/** Search results, each with its section; the first is the one Enter opens. */
export function SettingsSearchResults<S extends string>({
  query,
  results,
  sections,
  onPick,
  onClear,
}: {
  query: string;
  results: readonly SearchEntry<S>[];
  sections: ReadonlyMap<S, { label: string; icon: LucideIcon }>;
  onPick(entry: SearchEntry<S>): void;
  /** Shows a "Clear search" button in the empty state. */
  onClear?: () => void;
}) {
  if (results.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 px-2 py-6 text-center">
        <p className="text-xs text-muted-foreground">No settings match “{query.trim()}”.</p>
        {onClear && (
          <button
            type="button"
            onClick={onClear}
            className="rounded text-xs font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            Clear search
          </button>
        )}
      </div>
    );
  }
  return (
    <ul className="flex flex-col gap-0.5">
      {results.map((item, i) => {
        const section = sections.get(item.section)!;
        const Icon = section.icon;
        return (
          <li key={item.id}>
            <button
              type="button"
              onClick={() => onPick(item)}
              className="group flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 touch:rounded-xl touch:px-3 touch:py-2.5 text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium">{item.title}</span>
                <span className="truncate text-xs text-muted-foreground">{section.label}</span>
              </span>
              {i === 0 && !isMobileApp() && (
                <CornerDownLeftIcon className="mt-1 size-3 text-muted-foreground opacity-60" />
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
