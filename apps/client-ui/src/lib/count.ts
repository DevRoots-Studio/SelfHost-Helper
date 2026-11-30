const rules = new Intl.PluralRules(undefined);

/** "1 change", "3 changes": the form comes from `Intl.PluralRules`, never `n === 1`. */
export function count(n: number, one: string, other: string): string {
  return `${n.toLocaleString()} ${rules.select(n) === "one" ? one : other}`;
}
