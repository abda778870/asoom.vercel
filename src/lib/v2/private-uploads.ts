/** P04: explicitly injected private archive, decoder and limits. No provider/env/network construction. */
import { createHash, randomUUID } from "node:crypto";
import { canonicalJson } from "./legacy-line-preview";
import {
  DraftError,
  intakeState,
  type Intake,
  type SqlQuery,
} from "./intake-drafts";
import {
  PortalError,
  type PortalContext,
  type PortalSecurity,
} from "./portal-security";
import { UUID_ANY } from "./order-line";
export type UploadIntent = {
  fileId: string;
  batchId: string;
  batchSize: number;
  lineId: string;
  role: "customer-original" | "thumbnail";
  parentId: string | null;
  mime: "image/png" | "image/jpeg";
  bytes: number;
  sha256: string;
  expectedRevision: number;
};
export type UploadReceipt = {
  id: string;
  batchId: string;
  lineId: string;
  role: UploadIntent["role"];
  parentId: string | null;
  mime: string;
  bytes: number;
  sha256: string;
  state: "pending" | "confirmed";
  mediaId: string | null;
};
export interface PrivateUploadArchive {
  /** Must preserve bytes and be idempotent for a server-generated key; never overwrite different bytes. */
  putIfAbsent(
    key: string,
    bytes: Uint8Array,
    mime: string,
  ): Promise<{ reference: string }>;
  read(reference: string): Promise<Uint8Array>;
}
export type ImageInspector = (
  bytes: Uint8Array,
  mime: string,
  maxPixels: number,
) => Promise<{ width: number; height: number }>;
export type UploadPolicy = {
  maxFileBytes: number;
  maxRequestBytes: number;
  maxFiles: number;
  maxPixels: number;
};
type Job = {
  id: string;
  batch_id: string;
  line_id: string;
  role: UploadIntent["role"];
  parent_id: string | null;
  mime: string;
  bytes: number;
  sha256: string;
  input_hash: string;
  state: "pending" | "confirmed";
  media_id: string | null;
  request_id: string;
};
export const sha256 = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex");
const invalid = (): never => {
  throw new PortalError("INVALID");
};
function uuid(value: unknown): string {
  if (typeof value !== "string" || !UUID_ANY.test(value)) return invalid();
  return value.toLowerCase();
}
function receipt(j: Job): UploadReceipt {
  return {
    id: j.id,
    batchId: j.batch_id,
    lineId: j.line_id,
    role: j.role,
    parentId: j.parent_id,
    mime: j.mime,
    bytes: j.bytes,
    sha256: j.sha256,
    state: j.state,
    mediaId: j.media_id,
  };
}
export class PrivateUploads {
  readonly policy: Readonly<UploadPolicy>;
  constructor(
    readonly security: PortalSecurity,
    private archive: PrivateUploadArchive,
    private inspect: ImageInspector,
    policy: UploadPolicy,
  ) {
    for (const n of [
      policy.maxFileBytes,
      policy.maxRequestBytes,
      policy.maxFiles,
      policy.maxPixels,
    ])
      if (!Number.isSafeInteger(n) || n < 1) invalid();
    // Fixed isolated HTTP/storage proposal ceiling; larger originals require a separately authorized transport.
    if (policy.maxFileBytes > 2097152 || policy.maxFiles > 200) invalid();
    this.policy = Object.freeze({ ...policy });
  }
  private normalize(input: unknown): UploadIntent {
    if (!input || typeof input !== "object" || Array.isArray(input))
      return invalid();
    const keys = [
      "fileId",
      "batchId",
      "batchSize",
      "lineId",
      "role",
      "parentId",
      "mime",
      "bytes",
      "sha256",
      "expectedRevision",
    ];
    if (
      Object.keys(input).length !== keys.length ||
      Object.keys(input).some((k) => !keys.includes(k))
    )
      return invalid();
    const v = input as UploadIntent;
    if (
      !Number.isSafeInteger(v.batchSize) ||
      v.batchSize < 1 ||
      v.batchSize > this.policy.maxFiles ||
      !Number.isSafeInteger(v.expectedRevision) ||
      v.expectedRevision < 1 ||
      !Number.isSafeInteger(v.bytes) ||
      v.bytes < 1 ||
      v.bytes > this.policy.maxFileBytes ||
      !["image/png", "image/jpeg"].includes(v.mime) ||
      typeof v.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(v.sha256) ||
      !["customer-original", "thumbnail"].includes(v.role) ||
      (v.role === "customer-original"
        ? v.parentId !== null
        : v.parentId === null)
    )
      return invalid();
    return {
      ...v,
      fileId: uuid(v.fileId),
      batchId: uuid(v.batchId),
      lineId: uuid(v.lineId),
      parentId: v.parentId === null ? null : uuid(v.parentId),
    };
  }
  private async writable(
    tx: SqlQuery,
    c: PortalContext,
    expectedRevision: number,
    lineId?: string,
  ) {
    // Serialize upload reservations, then readDraft takes the same request row lock as P02.
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
      c.requestId,
    ]);
    const d = await this.security.draftService(tx, c).readDraft(c.requestId);
    if (d.revision !== expectedRevision) throw new DraftError("CONFLICT");
    if (!["draft", "needs-info"].includes(d.status))
      throw new DraftError("STATE");
    const row = (
      await tx.query<{ payload: Intake }>(
        "select payload from v2_isolated.intakes where id=$1 for share",
        [d.intakeId],
      )
    ).rows[0];
    if (!row || intakeState(row.payload, this.security.serverNow()) !== "open")
      throw new DraftError("CLOSED");
    if (lineId && !d.lines.some((l) => l.id.toLowerCase() === lineId))
      throw new PortalError("NOT_FOUND");
    return d;
  }
  async begin(tx: SqlQuery, c: PortalContext, input: unknown) {
    const v = this.normalize(input),
      { expectedRevision, ...identity } = v,
      inputHash = sha256(canonicalJson(identity));
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
      c.requestId,
    ]);
    const old = (
      await tx.query<Job>("select * from v2_isolated.upload_jobs where id=$1", [
        v.fileId,
      ])
    ).rows[0];
    if (old) {
      if (old.request_id !== c.requestId) throw new PortalError("NOT_FOUND");
      if (old.input_hash !== inputHash)
        throw new DraftError("OPERATION_REUSED");
      return receipt(old);
    }
    await this.writable(tx, c, expectedRevision, v.lineId);
    const total = (
      await tx.query<{ count: number; bytes: number }>(
        "select count(*)::integer as count,coalesce(sum(bytes),0)::float8 as bytes from v2_isolated.upload_jobs where request_id=$1",
        [c.requestId],
      )
    ).rows[0];
    if (
      total.count >= this.policy.maxFiles ||
      total.bytes + v.bytes > this.policy.maxRequestBytes
    )
      throw new PortalError("LIMITED");
    if (v.parentId) {
      const p = (
        await tx.query<Job>(
          "select * from v2_isolated.upload_jobs where id=$1 and request_id=$2 and line_id=$3 and role=$4",
          [v.parentId, c.requestId, v.lineId, "customer-original"],
        )
      ).rows[0];
      if (!p) throw new PortalError("NOT_FOUND");
    }
    const batch = (
      await tx.query<{ request_id: string; expected_files: number }>(
        "select request_id,expected_files from v2_isolated.upload_batches where id=$1",
        [v.batchId],
      )
    ).rows[0];
    if (
      batch &&
      (batch.request_id !== c.requestId || batch.expected_files !== v.batchSize)
    )
      throw new DraftError("OPERATION_REUSED");
    if (!batch)
      await tx.query(
        "insert into v2_isolated.upload_batches(id,request_id,expected_files,created_at) values($1,$2,$3,$4)",
        [v.batchId, c.requestId, v.batchSize, this.security.serverNow()],
      );
    if (
      (
        await tx.query(
          "select id from v2_isolated.media_batch_summaries where id=$1",
          [v.batchId],
        )
      ).rows.length
    )
      throw new DraftError("STATE");
    const n = (
      await tx.query<{ n: number }>(
        "select count(*)::integer as n from v2_isolated.upload_jobs where batch_id=$1",
        [v.batchId],
      )
    ).rows[0].n;
    if (n >= v.batchSize) throw new PortalError("INVALID");
    const j = (
      await tx.query<Job>(
        "insert into v2_isolated.upload_jobs(id,request_id,batch_id,line_id,role,parent_id,mime,bytes,sha256,input_hash,created_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *",
        [
          v.fileId,
          c.requestId,
          v.batchId,
          v.lineId,
          v.role,
          v.parentId,
          v.mime,
          v.bytes,
          v.sha256,
          inputHash,
          this.security.serverNow(),
        ],
      )
    ).rows[0];
    return receipt(j);
  }
  async assertReady(tx: SqlQuery, c: PortalContext) {
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
      c.requestId,
    ]);
    await this.security.draftService(tx, c).readDraft(c.requestId);
    const pending = await tx.query(
      "select j.id from v2_isolated.upload_jobs j left join v2_isolated.media_batch_summaries s on s.id=j.batch_id where j.request_id=$1 and (j.state<>'confirmed' or s.id is null) limit 1",
      [c.requestId],
    );
    if (pending.rows.length) throw new DraftError("STATE");
  }
  async verifyRead(
    tx: SqlQuery,
    c: PortalContext,
    mediaId: string,
    content: Uint8Array,
  ) {
    const row = (
      await tx.query<{ sha256: string; bytes: number }>(
        "select sha256,bytes from v2_isolated.upload_jobs where media_id=$1 and request_id=$2 and state='confirmed'",
        [mediaId, c.requestId],
      )
    ).rows[0];
    if (
      row &&
      (content.byteLength !== row.bytes || sha256(content) !== row.sha256)
    )
      throw new PortalError("NOT_FOUND");
  }
  async list(tx: SqlQuery, c: PortalContext) {
    return (
      await tx.query<Job>(
        "select * from v2_isolated.upload_jobs where request_id=$1 order by created_at,id",
        [c.requestId],
      )
    ).rows.map(receipt);
  }
  async confirm(
    tx: SqlQuery,
    c: PortalContext,
    id: string,
    expectedRevision: number,
    content: Uint8Array,
    mime: string,
  ) {
    id = uuid(id);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1)
      invalid();
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
      c.requestId,
    ]);
    const job = (
      await tx.query<Job>(
        "select * from v2_isolated.upload_jobs where id=$1 and request_id=$2 for update",
        [id, c.requestId],
      )
    ).rows[0];
    if (!job) throw new PortalError("NOT_FOUND");
    if (content.byteLength !== job.bytes || sha256(content) !== job.sha256)
      invalid();
    if (job.state === "confirmed") return receipt(job);
    await this.writable(tx, c, expectedRevision, job.line_id);
    if (
      job.parent_id &&
      !(
        await tx.query(
          "select id from v2_isolated.upload_jobs where id=$1 and state='confirmed'",
          [job.parent_id],
        )
      ).rows.length
    )
      throw new DraftError("STATE");
    // Decoder fully validates within explicit pixel limit. No recompression/replacement of originals.
    const dimensions = await this.inspect(
      content,
      job.mime,
      this.policy.maxPixels,
    ).catch(() => {
      throw new PortalError("INVALID");
    });
    if (
      !Number.isSafeInteger(dimensions.width) ||
      !Number.isSafeInteger(dimensions.height) ||
      dimensions.width < 1 ||
      dimensions.height < 1 ||
      dimensions.width * dimensions.height > this.policy.maxPixels
    )
      invalid();
    const stored = await this.archive.putIfAbsent(
      "v2-private/" + c.requestId + "/" + id,
      content,
      job.mime,
    );
    if (
      typeof stored.reference !== "string" ||
      !stored.reference ||
      stored.reference.length > 20000
    )
      invalid();
    // Provider acknowledgement is NOT proof: independently read and verify exact original bytes.
    const verified = await this.archive.read(stored.reference);
    if (verified.byteLength !== job.bytes || sha256(verified) !== job.sha256)
      invalid();
    await this.writable(tx, c, expectedRevision, job.line_id);
    const mediaId = randomUUID(),
      now = this.security.serverNow();
    await tx.query(
      "insert into v2_isolated.portal_media(id,request_id,line_id,private_reference,mime,bytes) values($1,$2,$3,$4,$5,$6)",
      [
        mediaId,
        c.requestId,
        job.line_id,
        stored.reference,
        job.mime,
        job.bytes,
      ],
    );
    await tx.query(
      "update v2_isolated.upload_jobs set state='confirmed',media_id=$2,confirmed_at=$3 where id=$1",
      [id, mediaId, now],
    );
    await tx.query(
      "insert into v2_isolated.media_events(id,request_id,file_id,actor_id,occurred_at,kind) values($1,$2,$3,$4,$5,'media.confirmed')",
      [randomUUID(), c.requestId, id, c.ownerId, now],
    );
    return receipt({ ...job, state: "confirmed", media_id: mediaId });
  }
  async summary(tx: SqlQuery, c: PortalContext, batchId: string) {
    batchId = uuid(batchId);
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
      c.requestId,
    ]);
    const batch = (
      await tx.query<{ expected_files: number }>(
        "select expected_files from v2_isolated.upload_batches where id=$1 and request_id=$2",
        [batchId, c.requestId],
      )
    ).rows[0];
    if (!batch) throw new PortalError("NOT_FOUND");
    const old = (
      await tx.query<{ files: number }>(
        "select files from v2_isolated.media_batch_summaries where id=$1",
        [batchId],
      )
    ).rows[0];
    if (old) return { batchId, files: old.files, state: "confirmed" };
    const n = (
      await tx.query<{ n: number }>(
        "select count(*)::integer as n from v2_isolated.upload_jobs where batch_id=$1 and state='confirmed'",
        [batchId],
      )
    ).rows[0].n;
    if (n !== batch.expected_files) throw new DraftError("STATE");
    await tx.query(
      "insert into v2_isolated.media_batch_summaries(id,request_id,files,occurred_at) values($1,$2,$3,$4)",
      [batchId, c.requestId, n, this.security.serverNow()],
    );
    await tx.query(
      "insert into v2_isolated.outbox(id,media_summary_id,request_id,payload) values($1,$2,$3,$4)",
      [
        randomUUID(),
        batchId,
        c.requestId,
        JSON.stringify({
          type: "media.batch-confirmed",
          requestId: c.requestId,
          batchId,
          files: n,
        }),
      ],
    );
    return { batchId, files: n, state: "confirmed" };
  }
}
