/** Untrusted text preview ONLY: no fetch, supplier automation, deduplication or inferred quantities. */
export type TextCandidate = {
  id: string;
  raw: string;
  urls: string[];
  name: string;
  duplicateOf: number | null;
};
export function previewBulkText(
  text: string,
  uuid = () => crypto.randomUUID(),
): TextCandidate[] {
  if (typeof text !== "string" || text.length > 20000)
    throw Error("TEXT_LIMIT");
  const rows = text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (rows.length > 100) throw Error("LINE_LIMIT");
  const seen = new Map<string, number>();
  return rows.map((raw, index) => {
    const urls = (raw.match(/https?:\/\/[^\s<>"']+/gi) || []).filter(
      (value) => {
        try {
          const u = new URL(value);
          return (
            !u.username &&
            !u.password &&
            ["https:", "http:"].includes(u.protocol)
          );
        } catch {
          return false;
        }
      },
    );
    const duplicateOf = seen.get(raw) ?? null;
    if (!seen.has(raw)) seen.set(raw, index);
    return {
      id: uuid(),
      raw,
      urls,
      name:
        raw.replace(/https?:\/\/[^\s<>"']+/gi, "").trim() ||
        "رابط منتج للمراجعة",
      duplicateOf,
    };
  });
}
export function intakeCounters(
  lines: { quantity?: number | null }[],
  images: number,
) {
  return {
    products: lines.length,
    images,
    pieces: lines.reduce((sum, l) => sum + (l.quantity ?? 0), 0),
    unknownQuantities: lines.filter((l) => l.quantity == null).length,
  };
}
