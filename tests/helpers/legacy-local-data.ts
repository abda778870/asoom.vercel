// Historical browser-store behavior retained only for regression tests.
import { AppData, emptyData, Profile } from "../../src/lib/domain";

export const LOCAL_DATA_KEY = "asoom-sales-v2";
export const LEGACY_DATA_KEY = "asoom-demo-v1";

export const localProfile: Profile = {
  id: "local-admin",
  name: "أسوم",
  username: "asoom",
  role: "admin",
  active: true,
  permissions: { add: true, payment: true, delete: true, profit: true },
};

/** A new workspace contains configuration only, never sample business records. */
export function createInitialData(): AppData {
  return {
    ...structuredClone(emptyData),
    departments: [
      { id: "shein", name: "شي إن", kind: "fashion" },
      { id: "phone", name: "وكالة الجوالات", kind: "phone" },
    ],
    profiles: [structuredClone(localProfile)],
  };
}

function isAppData(value: unknown): value is AppData {
  if (!value || typeof value !== "object") return false;
  return [
    "orders",
    "customers",
    "departments",
    "payments",
    "expenses",
    "activities",
    "profiles",
  ].every((key) => Array.isArray((value as Record<string, unknown>)[key]));
}

type LocalStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * Starts a clean workspace once, replacing the old sample-filled local store.
 * Subsequent visits always retain the owner's own records in the new store.
 * Supabase data and authentication storage are never touched.
 */
export function loadLocalData(storage: LocalStorage): AppData {
  const saved = storage.getItem(LOCAL_DATA_KEY);
  if (saved !== null) {
    const parsed: unknown = JSON.parse(saved);
    if (!isAppData(parsed)) throw new Error("بيانات الحفظ المحلي غير صالحة");
    return parsed;
  }
  const initial = createInitialData();
  // Only remove the previous sample store after the new workspace is saved.
  storage.setItem(LOCAL_DATA_KEY, JSON.stringify(initial));
  storage.removeItem(LEGACY_DATA_KEY);
  return initial;
}

/** Commit before reporting success so quota/privacy failures cannot lose a saved operation. */
export function saveLocalData(
  storage: Pick<Storage, "setItem">,
  data: AppData,
): void {
  try {
    storage.setItem(LOCAL_DATA_KEY, JSON.stringify(data));
  } catch {
    throw new Error(
      "لم تُحفظ العملية: تخزين المتصفح غير متاح أو ممتلئ. نزّلي نسخة احتياطية من بياناتك وحاولي مجدداً.",
    );
  }
}
