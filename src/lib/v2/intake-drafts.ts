/** P02 domain. Explicit database/clock/principal injection; no environment or network access. */
import { createHash, randomUUID } from "node:crypto";
import { assertOrderLine, assertUuid, type ImageReference } from "./order-line";
import { canonicalJson } from "./legacy-line-preview";

export interface SqlQuery {
  query<T = Record<string, unknown>>(
    sql: string,
    parameters?: unknown[],
  ): Promise<{ rows: T[] }>;
}
export interface IsolatedDatabase extends SqlQuery {
  transaction<T>(operation: (transaction: SqlQuery) => Promise<T>): Promise<T>;
}
export type DraftPrincipal = {
  id: string;
  active: boolean;
  kind: "staff" | "customer";
  customerId?: string;
  capabilities: ("intake:manage" | "draft:manage" | "draft:review")[];
};
export type CommandMeta = { operationId: string; reason: string };
export type Intake = {
  id: string;
  revision: number;
  name: string;
  opensAt: string;
  closesAt: string;
  manuallyClosed: boolean;
  region: string | null;
  supplier: string | null;
  currency: string | null;
};
export type DraftStatus =
  "draft" | "submitted" | "in-review" | "needs-info" | "cancelled";
export type DraftLine = {
  id: string;
  orderId: string;
  ownerId: string;
  revision: number;
  source: "customer-draft";
  name?: string | null;
  details?: string | null;
  size?: string | null;
  color?: string | null;
  sku?: string | null;
  quantity?: number | null;
  images: ImageReference[];
};
export type SalesDraft = {
  id: string;
  customerId: string;
  intakeId: string;
  revision: number;
  status: DraftStatus;
  rawText: string;
  createdAt: string;
  updatedAt: string;
  lines: DraftLine[];
  financialEffect: "none";
};
export class DraftError extends Error {
  constructor(
    public code:
      | "INVALID"
      | "FORBIDDEN"
      | "NOT_FOUND"
      | "CONFLICT"
      | "CLOSED"
      | "STATE"
      | "OPERATION_REUSED",
  ) {
    super(code);
  }
}
const fail = (code: DraftError["code"]): never => {
  throw new DraftError(code);
};
function uuid(value: unknown): asserts value is string {
  try {
    assertUuid(value);
  } catch {
    fail("INVALID");
  }
}
function bounded(
  value: unknown,
  max: number,
  required = false,
): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length > max ||
    (required && !value.trim())
  )
    fail("INVALID");
}
function exactKeys(value: object, keys: string[]) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    fail("INVALID");
}
function timestamp(value: string): string {
  const parts =
    typeof value === "string"
      ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.exec(
          value,
        )
      : null;
  if (!parts || !Number.isFinite(Date.parse(value))) return fail("INVALID");
  const [year, month, day, hour, minute, second] = parts.slice(1).map(Number);
  const calendar = new Date(0);
  calendar.setUTCFullYear(year, month - 1, day);
  if (
    year < 1 ||
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    return fail("INVALID");
  return new Date(value).toISOString();
}
export function intakeState(
  intake: Intake,
  now: number,
): "scheduled" | "open" | "closed" {
  if (!Number.isFinite(now)) return fail("INVALID");
  if (intake.manuallyClosed || now >= Date.parse(intake.closesAt))
    return "closed";
  return now < Date.parse(intake.opensAt) ? "scheduled" : "open";
}
const lineKeys = [
  "id",
  "orderId",
  "ownerId",
  "revision",
  "source",
  "name",
  "details",
  "size",
  "color",
  "sku",
  "quantity",
  "images",
];
export function assertDraftLines(
  lines: DraftLine[],
  requestId: string,
  ownerId: string,
): void {
  if (!Array.isArray(lines) || lines.length > 100) fail("INVALID");
  const ids = new Set<string>();
  for (const line of lines) {
    exactKeys(line, lineKeys);
    if (
      line.source !== "customer-draft" ||
      line.orderId !== requestId ||
      line.ownerId !== ownerId
    )
      fail("INVALID");
    // Reuse P01 field validation only. No fixture marker or financial field is persisted.
    try {
      assertOrderLine({ ...line, source: "v2-fixture" });
    } catch {
      fail("INVALID");
    }
    for (const image of line.images)
      exactKeys(image, ["reference", "role", "source", "fidelity"]);
    const key = line.id.toLowerCase();
    if (ids.has(key)) fail("INVALID");
    ids.add(key);
  }
}
export function createDraftLine(
  requestId: string,
  ownerId: string,
  fields: Pick<
    DraftLine,
    "name" | "details" | "size" | "color" | "sku" | "quantity" | "images"
  >,
): DraftLine {
  exactKeys(fields, [
    "name",
    "details",
    "size",
    "color",
    "sku",
    "quantity",
    "images",
  ]);
  const result: DraftLine = {
    ...structuredClone(fields),
    id: randomUUID(),
    orderId: requestId,
    ownerId,
    revision: 1,
    source: "customer-draft",
  };
  assertDraftLines([result], requestId, ownerId);
  return result;
}
type RequestRow = {
  id: string;
  owner_id: string;
  intake_id: string;
  revision: number;
  status: DraftStatus;
  raw_text: string;
  created_at: string;
  updated_at: string;
};

/** Caller must supply a freshly authorized principal; HTTP/session validation is P03. */
export class IntakeDraftService {
  private readonly actor: DraftPrincipal;
  constructor(
    private readonly db: IsolatedDatabase,
    actor: DraftPrincipal,
    private readonly clock: () => number = Date.now,
  ) {
    uuid(actor.id);
    if (
      !["staff", "customer"].includes(actor.kind) ||
      !Array.isArray(actor.capabilities) ||
      !actor.active
    )
      fail("FORBIDDEN");
    if (actor.kind === "customer") uuid(actor.customerId);
    this.actor = structuredClone(actor);
    this.actor.id = this.actor.id.toLowerCase();
    if (this.actor.customerId)
      this.actor.customerId = this.actor.customerId.toLowerCase();
  }
  private staff(capability: DraftPrincipal["capabilities"][number]) {
    if (
      this.actor.kind !== "staff" ||
      !this.actor.capabilities.includes(capability)
    )
      fail("FORBIDDEN");
  }
  private owner(customerId: string) {
    uuid(customerId);
    if (this.actor.kind === "customer") {
      if (customerId.toLowerCase() !== this.actor.customerId) fail("NOT_FOUND");
    } else this.staff("draft:manage");
  }
  private now() {
    const value = this.clock();
    if (!Number.isFinite(value)) fail("INVALID");
    return new Date(value).toISOString();
  }
  private async scopedRequest(
    id: string,
    tx: SqlQuery = this.db,
    lock = false,
  ): Promise<RequestRow> {
    uuid(id);
    const row = (
      await tx.query<RequestRow>(
        `select * from v2_isolated.requests where id=$1${lock ? " for update" : ""}`,
        [id],
      )
    ).rows[0];
    if (!row) return fail("NOT_FOUND");
    if (this.actor.kind === "customer") {
      if (row.owner_id !== this.actor.customerId?.toLowerCase())
        return fail("NOT_FOUND");
    } else if (
      !this.actor.capabilities.some(
        (c) => c === "draft:manage" || c === "draft:review",
      )
    )
      return fail("FORBIDDEN");
    return row;
  }
  private async load(tx: SqlQuery, row: RequestRow): Promise<SalesDraft> {
    const lines = (
      await tx.query<{ payload: DraftLine }>(
        "select payload from v2_isolated.request_lines where request_id=$1 and active order by display_order",
        [row.id],
      )
    ).rows.map((r) => r.payload);
    return {
      id: row.id,
      customerId: row.owner_id,
      intakeId: row.intake_id,
      revision: row.revision,
      status: row.status,
      rawText: row.raw_text,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lines,
      financialEffect: "none",
    };
  }
  private async intake(
    tx: SqlQuery,
    id: string,
    lock = false,
  ): Promise<Intake> {
    uuid(id);
    const row = (
      await tx.query<{ payload: Intake }>(
        `select payload from v2_isolated.intakes where id=$1${lock ? " for update" : ""}`,
        [id],
      )
    ).rows[0];
    if (!row) return fail("NOT_FOUND");
    return row.payload;
  }
  private open(intake: Intake) {
    if (intakeState(intake, Date.parse(this.now())) !== "open") fail("CLOSED");
  }
  private async operation<T>(
    action: string,
    body: unknown,
    meta: CommandMeta,
    work: (tx: SqlQuery) => Promise<T>,
  ): Promise<T> {
    exactKeys(meta, ["operationId", "reason"]);
    uuid(meta.operationId);
    bounded(meta.reason, 1000, true);
    let serialized: string;
    try {
      serialized = canonicalJson({ action, body, reason: meta.reason });
    } catch {
      return fail("INVALID");
    }
    if (Buffer.byteLength(serialized) > 2 * 1024 * 1024) return fail("INVALID");
    const hash = createHash("sha256").update(serialized).digest("hex");
    return this.db.transaction(async (tx) => {
      // Serialize same-key retries even when the operation record does not exist yet.
      await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
        this.actor.id + ":" + meta.operationId.toLowerCase(),
      ]);
      const previous = (
        await tx.query<{ input_hash: string; result: T }>(
          "select input_hash,result from v2_isolated.operations where actor_id=$1 and operation_id=$2",
          [this.actor.id, meta.operationId],
        )
      ).rows[0];
      if (previous) {
        if (previous.input_hash !== hash) return fail("OPERATION_REUSED");
        return previous.result;
      }
      const result = await work(tx);
      await tx.query(
        "insert into v2_isolated.operations(actor_id,operation_id,input_hash,result) values($1,$2,$3,$4)",
        [this.actor.id, meta.operationId, hash, JSON.stringify(result)],
      );
      return result;
    });
  }
  private async event(
    tx: SqlQuery,
    aggregateId: string,
    action: string,
    revision: number,
    meta: CommandMeta,
  ) {
    await tx.query(
      "insert into v2_isolated.events(id,aggregate_id,actor_id,operation_id,action,revision,reason,occurred_at) values($1,$2,$3,$4,$5,$6,$7,$8)",
      [
        randomUUID(),
        aggregateId,
        this.actor.id,
        meta.operationId,
        action,
        revision,
        meta.reason,
        this.now(),
      ],
    );
  }
  async createIntake(
    input: Pick<
      Intake,
      "name" | "opensAt" | "closesAt" | "region" | "supplier" | "currency"
    >,
    meta: CommandMeta,
  ): Promise<Intake> {
    this.staff("intake:manage");
    exactKeys(input, [
      "name",
      "opensAt",
      "closesAt",
      "region",
      "supplier",
      "currency",
    ]);
    return this.operation("intake.create", input, meta, async (tx) => {
      bounded(input.name, 160, true);
      for (const key of ["region", "supplier", "currency"] as const)
        if (input[key] !== null) bounded(input[key], 160, true);
      const opensAt = timestamp(input.opensAt),
        closesAt = timestamp(input.closesAt);
      if (Date.parse(opensAt) >= Date.parse(closesAt)) return fail("INVALID");
      const result: Intake = {
        ...input,
        opensAt,
        closesAt,
        id: randomUUID(),
        revision: 1,
        manuallyClosed: false,
      };
      await tx.query(
        "insert into v2_isolated.intakes(id,revision,payload) values($1,1,$2)",
        [result.id, JSON.stringify(result)],
      );
      await this.event(tx, result.id, "intake.create", 1, meta);
      return result;
    });
  }
  async changeIntake(
    id: string,
    expectedRevision: number,
    patch: Partial<
      Pick<Intake, "name" | "opensAt" | "closesAt" | "manuallyClosed">
    >,
    meta: CommandMeta,
  ): Promise<Intake> {
    this.staff("intake:manage");
    uuid(id);
    exactKeys(patch, ["name", "opensAt", "closesAt", "manuallyClosed"]);
    return this.operation(
      "intake.change",
      { id, expectedRevision, patch },
      meta,
      async (tx) => {
        const old = await this.intake(tx, id, true);
        if (old.revision !== expectedRevision) return fail("CONFLICT");
        if (!Object.keys(patch).length) return fail("INVALID");
        if (
          patch.opensAt !== undefined &&
          Date.parse(this.now()) >= Date.parse(old.opensAt)
        )
          return fail("STATE");
        const result: Intake = { ...old, ...patch, revision: old.revision + 1 };
        bounded(result.name, 160, true);
        result.opensAt = timestamp(result.opensAt);
        result.closesAt = timestamp(result.closesAt);
        if (
          typeof result.manuallyClosed !== "boolean" ||
          Date.parse(result.opensAt) >= Date.parse(result.closesAt)
        )
          return fail("INVALID");
        await tx.query(
          "update v2_isolated.intakes set revision=$2,payload=$3 where id=$1",
          [id, result.revision, JSON.stringify(result)],
        );
        await this.event(tx, id, "intake.change", result.revision, meta);
        return result;
      },
    );
  }
  async readIntake(id: string): Promise<Intake> {
    // P03 exposes its own allowlisted public intake DTO, never this staff contract.
    this.staff("intake:manage");
    return this.intake(this.db, id);
  }
  async createDraft(
    input: { intakeId: string; customerId: string; rawText: string },
    meta: CommandMeta,
  ): Promise<SalesDraft> {
    exactKeys(input, ["intakeId", "customerId", "rawText"]);
    this.owner(input.customerId);
    uuid(input.intakeId);
    bounded(input.rawText, 20000);
    return this.operation("draft.create", input, meta, async (tx) => {
      this.open(await this.intake(tx, input.intakeId, true));
      const id = randomUUID(),
        now = this.now();
      const row = (
        await tx.query<RequestRow>(
          "insert into v2_isolated.requests(id,owner_id,intake_id,revision,status,raw_text,created_at,updated_at) values($1,$2,$3,1,'draft',$4,$5,$5) returning *",
          [id, input.customerId, input.intakeId, input.rawText, now],
        )
      ).rows[0];
      await this.event(tx, id, "draft.create", 1, meta);
      return this.load(tx, row);
    });
  }
  async readDraft(id: string): Promise<SalesDraft> {
    return this.db.transaction(async (tx) =>
      this.load(tx, await this.scopedRequest(id, tx, true)),
    );
  }
  async saveDraft(
    id: string,
    expectedRevision: number,
    content: { rawText: string; lines: DraftLine[] },
    meta: CommandMeta,
  ): Promise<SalesDraft> {
    exactKeys(content, ["rawText", "lines"]);
    const scope = await this.scopedRequest(id);
    this.owner(scope.owner_id);
    bounded(content.rawText, 20000);
    assertDraftLines(content.lines, scope.id, scope.owner_id);
    return this.operation(
      "draft.save",
      { id, expectedRevision, content },
      meta,
      async (tx) => {
        const row = await this.scopedRequest(id, tx, true);
        if (row.revision !== expectedRevision) return fail("CONFLICT");
        if (!["draft", "needs-info"].includes(row.status)) return fail("STATE");
        this.open(await this.intake(tx, row.intake_id, true));
        await tx.query(
          "update v2_isolated.request_lines set active=false where request_id=$1",
          [id],
        );
        for (const [index, line] of content.lines.entries()) {
          const previous = (
            await tx.query<{ request_id: string; payload: DraftLine }>(
              "select request_id,payload from v2_isolated.request_lines where id=$1",
              [line.id],
            )
          ).rows[0];
          if (previous && previous.request_id !== id.toLowerCase())
            return fail("INVALID");
          const payload = {
            ...line,
            revision: previous ? previous.payload.revision + 1 : 1,
          };
          await tx.query(
            "insert into v2_isolated.request_lines(id,request_id,owner_id,display_order,active,payload) values($1,$2,$3,$4,true,$5) on conflict(id) do update set display_order=excluded.display_order,active=true,payload=excluded.payload",
            [line.id, id, scope.owner_id, index, JSON.stringify(payload)],
          );
        }
        const updated = (
          await tx.query<RequestRow>(
            "update v2_isolated.requests set revision=revision+1,raw_text=$2,updated_at=$3 where id=$1 returning *",
            [id, content.rawText, this.now()],
          )
        ).rows[0];
        await this.event(tx, id, "draft.save", updated.revision, meta);
        return this.load(tx, updated);
      },
    );
  }
  async transition(
    id: string,
    expectedRevision: number,
    target: "submitted" | "in-review" | "needs-info" | "cancelled",
    meta: CommandMeta,
  ): Promise<SalesDraft> {
    const scope = await this.scopedRequest(id);
    if (target === "in-review" || target === "needs-info")
      this.staff("draft:review");
    else this.owner(scope.owner_id);
    return this.operation(
      "draft.transition",
      { id, expectedRevision, target },
      meta,
      async (tx) => {
        const row = await this.scopedRequest(id, tx, true);
        if (row.revision !== expectedRevision) return fail("CONFLICT");
        const allowed: Record<string, string[]> = {
          submitted: ["draft", "needs-info"],
          "in-review": ["submitted"],
          "needs-info": ["in-review"],
          cancelled: ["draft", "submitted", "needs-info"],
        };
        if (!allowed[target]?.includes(row.status)) return fail("STATE");
        if (target === "submitted") {
          this.open(await this.intake(tx, row.intake_id, true));
          const draft = await this.load(tx, row);
          if (
            !draft.lines.length ||
            draft.lines.some(
              (line) =>
                !(
                  line.name?.trim() ||
                  line.details?.trim() ||
                  line.images.length
                ),
            )
          )
            return fail("INVALID");
        }
        const updated = (
          await tx.query<RequestRow>(
            "update v2_isolated.requests set revision=revision+1,status=$2,updated_at=$3 where id=$1 returning *",
            [id, target, this.now()],
          )
        ).rows[0];
        await this.event(tx, id, "draft." + target, updated.revision, meta);
        return this.load(tx, updated);
      },
    );
  }
}
