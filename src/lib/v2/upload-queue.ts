import { UUID_ANY } from "./order-line";
/** Browser-only P04 persistence. Never put tokens, PINs, cookies or private archive references here. */
export type LocalFile = {
  id: string;
  requestId: string;
  batchId: string;
  batchSize: number;
  lineId: string;
  role: "customer-original" | "thumbnail";
  parentId: string | null;
  mime: "image/png" | "image/jpeg";
  bytes: number;
  sha256: string;
  blob: Blob | null;
  state: "local" | "uploading" | "confirmed" | "failed";
  mediaId: string | null;
  error?: string;
};
export type LocalDraft = {
  requestId: string;
  revision: number;
  rawText: string;
  lines: {
    id: string;
    name?: string | null;
    details?: string | null;
    size?: string | null;
    color?: string | null;
    sku?: string | null;
    quantity?: number | null;
    imageIds: string[];
  }[];
};
export class QueueError extends Error {}
const result = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(new QueueError("LOCAL_STORAGE"));
  });
const complete = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(new QueueError("LOCAL_STORAGE"));
    tx.onerror = () => reject(new QueueError("LOCAL_STORAGE"));
  });
export class UploadQueue {
  constructor(private db: IDBDatabase) {}
  static async open() {
    if (!globalThis.indexedDB) throw new QueueError("UNSUPPORTED");
    const req = indexedDB.open("asoom-v2-private-drafts", 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("files"))
        db.createObjectStore("files", { keyPath: "id" }).createIndex(
          "requestId",
          "requestId",
        );
      if (!db.objectStoreNames.contains("drafts"))
        db.createObjectStore("drafts", { keyPath: "requestId" });
      if (!db.objectStoreNames.contains("scratch"))
        db.createObjectStore("scratch", { keyPath: "requestId" });
    };
    const db = await result(req);
    db.onversionchange = () => db.close();
    return new UploadQueue(db);
  }
  close() {
    this.db.close();
  }
  async files(requestId: string) {
    const tx = this.db.transaction("files", "readonly");
    return result(
      tx.objectStore("files").index("requestId").getAll(requestId),
    ) as Promise<LocalFile[]>;
  }
  async add(files: LocalFile[]) {
    if (!files.length) return;
    const requestId = files[0].requestId;
    if (
      files.some((f) => f.requestId !== requestId || f.blob?.size !== f.bytes)
    )
      throw new QueueError("INVALID");
    const tx = this.db.transaction("files", "readwrite"),
      done = complete(tx),
      store = tx.objectStore("files");
    const existing = (await result(
      store.index("requestId").getAll(requestId),
    )) as LocalFile[];
    const all = [...existing, ...files];
    if (
      all.filter((f) => f.role === "customer-original").length > 100 ||
      all.reduce((n, f) => n + (f.blob?.size ?? 0), 0) > 100 * 1024 * 1024
    ) {
      tx.abort();
      await done.catch(() => {});
      throw new QueueError("LOCAL_LIMIT");
    }
    try {
      for (const f of files) store.add(f);
    } catch {
      tx.abort();
      await done.catch(() => {});
      throw new QueueError("LOCAL_STORAGE");
    }
    await done;
  }
  async update(
    id: string,
    patch: Pick<LocalFile, "state"> &
      Partial<Pick<LocalFile, "mediaId" | "error" | "blob">>,
  ) {
    const tx = this.db.transaction("files", "readwrite"),
      done = complete(tx),
      store = tx.objectStore("files");
    const file = (await result(store.get(id))) as LocalFile | undefined;
    // Multiple tabs must not downgrade a confirmed file after a lost response in another tab.
    if (file && !(file.state === "confirmed" && patch.state !== "confirmed"))
      store.put({ ...file, ...patch });
    await done;
  }
  async draft(requestId: string) {
    const tx = this.db.transaction("drafts", "readonly");
    return result(tx.objectStore("drafts").get(requestId)) as Promise<
      LocalDraft | undefined
    >;
  }
  async saveDraft(draft: LocalDraft) {
    const safe: LocalDraft = {
      requestId: draft.requestId,
      revision: draft.revision,
      rawText: draft.rawText,
      lines: draft.lines.map((l) => ({
        id: l.id,
        name: l.name,
        details: l.details,
        size: l.size,
        color: l.color,
        sku: l.sku,
        quantity: l.quantity,
        imageIds: [...l.imageIds],
      })),
    };
    const tx = this.db.transaction("drafts", "readwrite"),
      done = complete(tx);
    tx.objectStore("drafts").put(safe);
    await done;
  }
  async scratch(requestId: string) {
    const tx = this.db.transaction("scratch", "readonly");
    return result(tx.objectStore("scratch").get(requestId)) as Promise<
      { requestId: string; text: string } | undefined
    >;
  }
  async saveScratch(requestId: string, text: string) {
    if (text.length > 20000) throw new QueueError("TEXT_LIMIT");
    const tx = this.db.transaction("scratch", "readwrite"),
      done = complete(tx);
    tx.objectStore("scratch").put({ requestId, text });
    await done;
  }
  async clear(requestId: string) {
    const tx = this.db.transaction(["files", "drafts", "scratch"], "readwrite"),
      done = complete(tx);
    const store = tx.objectStore("files");
    const keys = await result(store.index("requestId").getAllKeys(requestId));
    for (const id of keys) store.delete(id);
    tx.objectStore("drafts").delete(requestId);
    tx.objectStore("scratch").delete(requestId);
    await done;
  }
}
export async function browserHash(blob: Blob) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    await blob.arrayBuffer(),
  );
  return Array.from(new Uint8Array(digest), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
export async function queueFiles(
  queue: UploadQueue,
  requestId: string,
  lineId: string,
  files: File[],
) {
  if (!files.length || files.length > 100) throw new QueueError("COUNT");
  const batchId = crypto.randomUUID(),
    records: LocalFile[] = [];
  // Sequential hashing, no Base64, no hidden conversion, no full 100-image React payload.
  for (const f of files) {
    if (
      !["image/png", "image/jpeg"].includes(f.type) ||
      f.size < 1 ||
      f.size > 2097152
    )
      throw new QueueError("FILE_POLICY");
    records.push({
      id: crypto.randomUUID(),
      requestId,
      batchId,
      batchSize: files.length,
      lineId,
      role: "customer-original",
      parentId: null,
      mime: f.type as LocalFile["mime"],
      bytes: f.size,
      sha256: await browserHash(f),
      blob: f,
      state: "local",
      mediaId: null,
    });
  }
  await queue.add(records);
  return records;
}
export interface QueueTransport {
  begin(file: LocalFile): Promise<unknown>;
  content(file: LocalFile): Promise<unknown>;
  summary(batchId: string): Promise<unknown>;
}
function verify(file: LocalFile, value: unknown) {
  const r = value as {
    id?: string;
    sha256?: string;
    bytes?: number;
    state?: string;
    mediaId?: string;
  };
  if (
    !r ||
    r.id !== file.id ||
    r.sha256 !== file.sha256 ||
    r.bytes !== file.bytes ||
    r.state !== "confirmed" ||
    typeof r.mediaId !== "string" ||
    !UUID_ANY.test(r.mediaId)
  )
    throw new QueueError("UNCONFIRMED");
  return r.mediaId;
}
export async function resumeQueue(
  queue: UploadQueue,
  requestId: string,
  transport: QueueTransport,
  signal: AbortSignal,
  changed: () => void = () => {},
) {
  const list = await queue.files(requestId);
  let failed = false;
  for (const role of ["customer-original", "thumbnail"]) {
    const pending = list.filter(
      (f) => f.state !== "confirmed" && f.role === role,
    );
    let index = 0;
    async function worker() {
      while (!signal.aborted) {
        const file = pending[index++];
        if (!file) return;
        await queue.update(file.id, { state: "uploading", error: "" });
        changed();
        try {
          const begun = (await transport.begin(file)) as { state?: string };
          const reply =
            begun?.state === "confirmed"
              ? begun
              : await transport.content(file);
          const mediaId = verify(file, reply);
          await queue.update(file.id, {
            state: "confirmed",
            mediaId,
            error: "",
            blob: null,
          });
          changed();
        } catch {
          failed = true;
          await queue.update(file.id, {
            state: "failed",
            error: "لم يؤكد الخادم الحفظ؛ الملف المحلي باقٍ.",
          });
          changed();
        }
      }
    }
    await Promise.all([worker(), worker()]);
  }
  const after = await queue.files(requestId);
  if (!signal.aborted) {
    for (const batchId of new Set(after.map((f) => f.batchId))) {
      const batch = after.filter((f) => f.batchId === batchId);
      if (
        batch.every((f) => f.state === "confirmed") &&
        batch.length === batch[0].batchSize
      ) {
        try {
          await transport.summary(batchId);
        } catch {
          failed = true;
        }
      }
    }
  }
  return {
    stopped: signal.aborted,
    failed,
    confirmed: after.filter((f) => f.state === "confirmed").length,
    total: after.length,
  };
}
