export type EmployeeAlias = { name: string; alias: string };

function inflections(word: string): string[] {
  const lower = word.toLocaleLowerCase("sr-Latn");
  if (lower.endsWith("a")) {
    const stem = word.slice(0, -1);
    return ["a", "e", "i", "u", "o", "om"].map(ending => stem + ending);
  }
  if (lower.endsWith("ć")) {
    const stem = word.slice(0, -1);
    return ["ć", "ća", "ću", "ćem", "će"].map(ending => stem + ending);
  }
  return [word, `${word}a`, `${word}u`, `${word}om`, `${word}e`, `${word}i`];
}

function nameForms(name: string): string[] {
  const parts = name.trim().split(/\s+/).filter(Boolean).map(inflections);
  if (parts.length < 2) return parts.flat();
  return parts.reduce<string[]>((forms, partForms) =>
    forms.flatMap(prefix => partForms.map(part => prefix ? `${prefix} ${part}` : part)),
  [""]);
}

export function anonymizeEmployeeNames(text: string, names: EmployeeAlias[]) {
  return [...names]
    .filter(item => item.name.length > 0)
    .flatMap(item => nameForms(item.name).map(name => ({ name, alias: item.alias })))
    .sort((a, b) => b.name.length - a.name.length)
    .reduce((value, item) => {
      const escaped = item.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return value.replace(
        new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu"),
        item.alias,
      );
    }, text);
}

export function restoreEmployeeAliases(text: string, namesByAlias: Map<string, string>) {
  return [...namesByAlias.entries()]
    .sort((a, b) => b[0].length - a[0].length)
    .reduce((value, [alias, name]) => value.replace(new RegExp(alias, "giu"), name), text);
}
