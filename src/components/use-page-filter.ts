"use client";
import { useState } from "react";
// Keep search text only in memory. The history entry contains an opaque key.
const filters = new Map<string, Map<string, unknown>>();
export function clearPageFilters() {
  filters.clear();
}
export function usePageFilter<T>(
  actor: string | undefined,
  field: string,
  initial: T,
) {
  const [value, set] = useState<T>(() =>
    typeof window === "undefined"
      ? initial
      : ((filters.get(history.state?.filterKey)?.get(actor + ":" + field) as
          T | undefined) ?? initial),
  );
  function change(next: T) {
    set(next);
    if (!actor) return;
    const key = history.state?.filterKey ?? crypto.randomUUID();
    if (!history.state?.filterKey)
      history.replaceState({ ...history.state, filterKey: key }, "");
    if (!filters.has(key)) {
      if (filters.size >= 64) filters.delete(filters.keys().next().value!);
      filters.set(key, new Map());
    }
    filters.get(key)!.set(actor + ":" + field, next);
  }
  return [value, change] as const;
}
