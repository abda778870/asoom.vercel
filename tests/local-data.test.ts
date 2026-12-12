import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createInitialData,
  LEGACY_DATA_KEY,
  loadLocalData,
  LOCAL_DATA_KEY,
  saveLocalData,
} from "./helpers/legacy-local-data";
import { totals } from "../src/lib/domain";
import { applyLocalCommand } from "./helpers/legacy-operations";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
}

const businessCollections = [
  "customers",
  "orders",
  "payments",
  "expenses",
  "activities",
] as const;

test("a fresh workspace has no business records, no staff, and zero totals in every currency", () => {
  const data = createInitialData();
  for (const key of businessCollections) assert.deepEqual(data[key], [], key);
  assert.equal(data.profiles.length, 1);
  assert.equal(data.profiles[0].role, "admin");
  assert.equal(data.profiles.filter((p) => p.role === "staff").length, 0);
  assert.deepEqual(
    data.departments.map((d) => d.name),
    ["شي إن", "وكالة الجوالات"],
  );
  for (const currency of ["SAR", "YER", "USD"] as const) {
    const value = totals(data, currency);
    assert.equal(value.sales, 0);
    assert.equal(value.paid, 0);
    assert.equal(value.due, 0);
    assert.equal(value.profit, 0);
    assert.equal(value.count, 0);
  }
});

test("existing sample storage is replaced once without touching authentication or other apps", () => {
  const storage = memoryStorage();
  storage.setItem(
    LEGACY_DATA_KEY,
    JSON.stringify({
      customers: [{ name: "اسم قديم" }],
      orders: [{ number: 1048 }],
    }),
  );
  storage.setItem("auth-session", "keep-this-session");
  const data = loadLocalData(storage);
  for (const key of businessCollections) assert.equal(data[key].length, 0);
  assert.equal(storage.getItem(LEGACY_DATA_KEY), null);
  assert.notEqual(storage.getItem(LOCAL_DATA_KEY), null);
  assert.equal(storage.getItem("auth-session"), "keep-this-session");
});

test("owner-entered records remain after reload and are never reseeded", () => {
  const storage = memoryStorage();
  const initial = loadLocalData(storage);
  const data = applyLocalCommand(
    initial,
    "customer",
    {
      name: "عميل المستخدم",
      phone: "967777111111",
      city: "عدن",
      tag: "trusted",
    },
    initial.profiles[0],
  );
  storage.setItem(LOCAL_DATA_KEY, JSON.stringify(data));
  storage.setItem(
    LEGACY_DATA_KEY,
    "old tab data must not replace owner's records",
  );
  const reloaded = loadLocalData(storage);
  assert.equal(reloaded.customers.length, 1);
  assert.equal(reloaded.customers[0].name, "عميل المستخدم");
  assert.equal(reloaded.orders.length, 0);
});

test("new workspace objects never mutate an existing owner workspace", () => {
  const old = createInitialData();
  old.customers.push({
    id: "c",
    name: "عميل المستخدم",
    phone: "967777111111",
    city: "",
    tag: "trusted",
  });
  old.departments[0].name = "اسم معدل";
  old.profiles[0].name = "اسم معدل";
  const reset = createInitialData();
  for (const key of businessCollections) assert.equal(reset[key].length, 0);
  assert.equal(reset.departments[0].name, "شي إن");
  assert.equal(reset.profiles[0].name, "أسوم");
});

test("the first user order receives number 1001, not a seeded invoice number", () => {
  const initial = createInitialData();
  const data = applyLocalCommand(
    initial,
    "customer",
    {
      name: "عميل المستخدم",
      phone: "967777111111",
      city: "عدن",
      tag: "trusted",
    },
    initial.profiles[0],
  );
  const result = applyLocalCommand(
    data,
    "order",
    {
      customerId: data.customers[0].id,
      departmentId: "shein",
      product: "منتج المستخدم",
      details: "",
      batch: "",
      quantity: 1,
      total: 200,
      cost: 120,
      currency: "SAR",
      status: "pending",
      paymentMethod: "deposit",
      initialPaid: 100,
    },
    data.profiles[0],
  );
  assert.equal(result.orders.length, 1);
  assert.equal(result.orders[0].number, 1001);
  assert.equal(result.payments.length, 1);
});

test("unreadable or invalid owner storage is never overwritten or removed", () => {
  for (const raw of ["{broken-json", JSON.stringify({ customers: [] })]) {
    const storage = memoryStorage();
    storage.setItem(LOCAL_DATA_KEY, raw);
    assert.throws(() => loadLocalData(storage));
    assert.equal(storage.getItem(LOCAL_DATA_KEY), raw);
  }
});

test("local saves fail visibly on quota errors and retain the previous stored data", () => {
  const storage = memoryStorage();
  const data = loadLocalData(storage);
  const previous = storage.getItem(LOCAL_DATA_KEY);
  assert.throws(
    () =>
      saveLocalData(
        {
          setItem: () => {
            throw new Error("quota");
          },
        },
        data,
      ),
    /لم تُحفظ العملية/,
  );
  assert.equal(storage.getItem(LOCAL_DATA_KEY), previous);
  saveLocalData(storage, data);
  assert.deepEqual(loadLocalData(storage), data);
});
