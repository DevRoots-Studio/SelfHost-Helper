/** One searchable setting; `id` matches a `data-setting` attribute on its row. */
export interface SearchEntry<S extends string = string> {
  id: string;
  title: string;
  section: S;
  terms: readonly string[];
}

const normalize = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").trim();

/** Entries matching a query: every word must appear in the title, section label or terms. */
export function searchIndex<S extends string, E extends SearchEntry<S>>(
  index: readonly E[],
  sectionLabel: (section: S) => string,
  query: string,
): E[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return index.filter((item) => {
    const haystack = normalize([item.title, sectionLabel(item.section), ...item.terms].join(" "));
    return words.every((w) => haystack.includes(w));
  });
}
