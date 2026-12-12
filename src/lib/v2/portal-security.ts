/** P03 scoped server services. No production adapter, env reads, HTTP client or automatic sender. */
import {
  randomBytes,
  randomUUID,
  createHash,
  createHmac,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { assertUuid } from "./order-line";
import {
  IntakeDraftService,
  type IsolatedDatabase,
  type SqlQuery,
  type DraftPrincipal,
} from "./intake-drafts";

export type PortalCapability =
  "read" | "edit" | "submit" | "media" | "proof-upload";
export type PortalPolicy = {
  origin: string;
  grantMaxAgeMs: number;
  sessionAgeMs: number;
  attemptWindowMs: number;
  maxAttempts: number;
  requestMaxAttempts: number;
  requestWindowMs: number;
  maxBodyBytes: number;
};
export type PortalManager = {
  id: string;
  active: boolean;
  capabilities: "portal:manage"[];
};
export type PortalContext = {
  requestId: string;
  ownerId: string;
  sessionId: string;
  grantId: string;
  capabilities: PortalCapability[];
};
export class PortalError extends Error {
  constructor(
    public code:
      | "DENIED"
      | "INVALID"
      | "LIMITED"
      | "NOT_FOUND"
      | "MINT_RETRY_ROTATE_REQUIRED",
    public retryAfterMs?: number,
  ) {
    super(code);
  }
}
const deny = (): never => {
  throw new PortalError("DENIED");
};
const invalid = (): never => {
  throw new PortalError("INVALID");
};
export const tokenHash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const secret = () => randomBytes(32).toString("base64url");
const validSecret = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
const equal = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const uid = (value: unknown) => {
  try {
    assertUuid(value);
  } catch {
    invalid();
  }
};
type GrantRow = {
  id: string;
  request_id: string;
  revision: number;
  token_hash: string;
  expires_at: number;
  revoked: boolean;
  capabilities: PortalCapability[];
  pin_salt: string | null;
  pin_hash: string | null;
};
type SessionRow = {
  id: string;
  grant_id: string;
  grant_revision: number;
  token_hash: string;
  csrf_hash: string;
  expires_at: number;
  revoked: boolean;
};
export class PortalSecurity {
  readonly policy: Readonly<PortalPolicy>;
  private readonly rateSecret: Buffer;
  constructor(
    readonly db: IsolatedDatabase,
    policy: PortalPolicy,
    private readonly clock: () => number = Date.now,
    rateSecret: Uint8Array = randomBytes(32),
  ) {
    const origin = new URL(policy.origin);
    if (
      origin.origin !== policy.origin ||
      origin.protocol !== "https:" ||
      origin.username ||
      origin.password
    )
      invalid();
    for (const key of [
      "grantMaxAgeMs",
      "sessionAgeMs",
      "attemptWindowMs",
      "maxAttempts",
      "requestMaxAttempts",
      "requestWindowMs",
      "maxBodyBytes",
    ] as const)
      if (!Number.isSafeInteger(policy[key]) || policy[key] < 1) invalid();
    if (rateSecret.length < 32) invalid();
    this.policy = Object.freeze({ ...policy });
    this.rateSecret = Buffer.from(rateSecret);
  }
  private now() {
    const now = this.clock();
    if (!Number.isSafeInteger(now) || now < 0) invalid();
    return now;
  }
  serverNow() {
    return this.now();
  }
  private manager(actor: PortalManager) {
    uid(actor.id);
    if (!actor.active || !actor.capabilities.includes("portal:manage")) deny();
  }
  private async audit(
    tx: SqlQuery,
    requestId: string,
    kind: string,
    actorId: string | null,
  ) {
    await tx.query(
      "insert into v2_isolated.portal_audit(id,request_id,kind,actor_id,occurred_at) values($1,$2,$3,$4,$5)",
      [randomUUID(), requestId, kind, actorId, this.now()],
    );
  }
  async mint(
    actor: PortalManager,
    requestId: string,
    input: {
      expiresAt: number;
      capabilities: PortalCapability[];
      pin: string | null;
      operationId: string;
    },
  ) {
    this.manager(actor);
    uid(requestId);
    uid(input.operationId);
    const caps = [...new Set(input.capabilities)];
    if (
      !caps.length ||
      caps.length !== input.capabilities.length ||
      caps.some(
        (c) => !["read", "edit", "submit", "media", "proof-upload"].includes(c),
      ) ||
      !caps.includes("read")
    )
      invalid();
    if (
      !Number.isSafeInteger(input.expiresAt) ||
      input.expiresAt <= this.now() ||
      input.expiresAt - this.now() > this.policy.grantMaxAgeMs
    )
      invalid();
    if (input.pin !== null && !/^\d{6,12}$/.test(input.pin)) invalid();
    return this.db.transaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
        actor.id.toLowerCase() + ":" + input.operationId.toLowerCase(),
      ]);
      if (
        (
          await tx.query(
            "select id from v2_isolated.portal_grants where issued_by=$1 and operation_id=$2",
            [actor.id, input.operationId],
          )
        ).rows.length
      )
        throw new PortalError("MINT_RETRY_ROTATE_REQUIRED");
      if (
        !(
          await tx.query("select id from v2_isolated.requests where id=$1", [
            requestId,
          ])
        ).rows.length
      )
        throw new PortalError("NOT_FOUND");
      const token = secret(),
        id = randomUUID(),
        salt = input.pin === null ? null : randomBytes(16).toString("hex");
      const pinHash =
        input.pin === null
          ? null
          : scryptSync(input.pin, salt!, 32).toString("hex");
      await tx.query(
        "insert into v2_isolated.portal_grants(id,request_id,revision,token_hash,expires_at,revoked,capabilities,pin_salt,pin_hash,issued_by,operation_id) values($1,$2,1,$3,$4,false,$5,$6,$7,$8,$9)",
        [
          id,
          requestId,
          tokenHash(token),
          input.expiresAt,
          JSON.stringify(caps),
          salt,
          pinHash,
          actor.id,
          input.operationId,
        ],
      );
      await this.audit(tx, requestId, "grant.minted", actor.id);
      // Plain token is returned once, never persisted in an operation result or audit.
      return { id, requestId, token, expiresAt: input.expiresAt };
    });
  }
  async revoke(actor: PortalManager, grantId: string) {
    this.manager(actor);
    uid(grantId);
    await this.db.transaction(async (tx) => {
      const grant = (
        await tx.query<GrantRow>(
          "select * from v2_isolated.portal_grants where id=$1 for update",
          [grantId],
        )
      ).rows[0];
      if (!grant) throw new PortalError("NOT_FOUND");
      if (!grant.revoked) {
        await tx.query(
          "update v2_isolated.portal_grants set revoked=true,revision=revision+1 where id=$1",
          [grantId],
        );
        await this.audit(tx, grant.request_id, "grant.revoked", actor.id);
      }
    });
  }
  async rotate(
    actor: PortalManager,
    grantId: string,
    input: {
      expiresAt: number;
      capabilities: PortalCapability[];
      pin: string | null;
      operationId: string;
    },
  ) {
    this.manager(actor);
    uid(grantId);
    return this.db.transaction(async (tx) => {
      const old = (
        await tx.query<GrantRow>(
          "select * from v2_isolated.portal_grants where id=$1 for update",
          [grantId],
        )
      ).rows[0];
      if (!old || old.revoked) deny();
      const local: IsolatedDatabase = {
        query: tx.query.bind(tx),
        transaction: async (work) => work(tx),
      };
      const replacement = await new PortalSecurity(
        local,
        this.policy,
        this.clock,
        this.rateSecret,
      ).mint(actor, old.request_id, input);
      await tx.query(
        "update v2_isolated.portal_grants set revoked=true,revision=revision+1 where id=$1",
        [grantId],
      );
      await this.audit(tx, old.request_id, "grant.rotated", actor.id);
      return replacement;
    });
  }
  private async attempt(
    tx: SqlQuery,
    key: string,
    limit = this.policy.maxAttempts,
    windowMs = this.policy.attemptWindowMs,
  ): Promise<boolean> {
    const bucket = createHmac("sha256", this.rateSecret)
      .update(key)
      .digest("hex");
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
      bucket,
    ]);
    const previous = (
      await tx.query<{ attempts: number; reset_at: number }>(
        "select attempts,reset_at from v2_isolated.portal_attempts where bucket=$1",
        [bucket],
      )
    ).rows[0];
    const now = this.now(),
      reset = !previous || previous.reset_at <= now;
    const attempts = reset ? 1 : previous.attempts + 1,
      resetAt = reset ? now + windowMs : previous.reset_at;
    await tx.query(
      "insert into v2_isolated.portal_attempts(bucket,attempts,reset_at) values($1,$2,$3) on conflict(bucket) do update set attempts=excluded.attempts,reset_at=excluded.reset_at",
      [bucket, attempts, resetAt],
    );
    return attempts <= limit;
  }
  async limitRequest(clientIdentity: string, session: string | null) {
    if (
      typeof clientIdentity !== "string" ||
      !clientIdentity ||
      clientIdentity.length > 200
    )
      deny();
    const allowed = await this.db.transaction(async (tx) => {
      const limit = this.policy.requestMaxAttempts,
        window = this.policy.requestWindowMs;
      const peer = await this.attempt(
        tx,
        "http-peer:" + clientIdentity,
        limit,
        window,
      );
      if (!peer) return false;
      if (!validSecret(session)) return true;
      const scope = (
        await tx.query<{ grant_id: string; request_id: string }>(
          "select s.grant_id,g.request_id from v2_isolated.portal_sessions s join v2_isolated.portal_grants g on g.id=s.grant_id where s.token_hash=$1",
          [tokenHash(session)],
        )
      ).rows[0];
      if (!scope) return true;
      const request = await this.attempt(
        tx,
        "http-request:" + scope.request_id,
        limit,
        window,
      );
      const grant = await this.attempt(
        tx,
        "http-grant:" + scope.grant_id,
        limit,
        window,
      );
      return request && grant;
    });
    if (!allowed) throw new PortalError("LIMITED", this.policy.requestWindowMs);
  }
  async exchange(token: string, pin: string | null, clientIdentity: string) {
    if (
      !validSecret(token) ||
      typeof clientIdentity !== "string" ||
      !clientIdentity ||
      clientIdentity.length > 200 ||
      (pin !== null && (typeof pin !== "string" || pin.length > 12))
    )
      deny();
    const outcome = await this.db.transaction(async (tx) => {
      // Do not throw after counters change: failed authentications must commit their limits.
      const clientAllowed = await this.attempt(tx, "client:" + clientIdentity);
      const tokenAllowed = await this.attempt(tx, "grant:" + tokenHash(token));
      if (!clientAllowed || !tokenAllowed) return { error: "LIMITED" as const };
      const grant = (
        await tx.query<GrantRow>(
          "select * from v2_isolated.portal_grants where token_hash=$1 for update",
          [tokenHash(token)],
        )
      ).rows[0];
      if (!grant || grant.revoked || grant.expires_at <= this.now())
        return { error: "DENIED" as const };
      if (
        grant.pin_hash &&
        (pin === null ||
          !equal(
            scryptSync(pin, grant.pin_salt!, 32).toString("hex"),
            grant.pin_hash,
          ))
      )
        return { error: "DENIED" as const };
      const session = secret(),
        csrf = secret(),
        id = randomUUID(),
        expiresAt = Math.min(
          this.now() + this.policy.sessionAgeMs,
          grant.expires_at,
        );
      await tx.query(
        "insert into v2_isolated.portal_sessions(id,grant_id,grant_revision,token_hash,csrf_hash,expires_at,revoked) values($1,$2,$3,$4,$5,$6,false)",
        [
          id,
          grant.id,
          grant.revision,
          tokenHash(session),
          tokenHash(csrf),
          expiresAt,
        ],
      );
      await this.audit(tx, grant.request_id, "session.created", null);
      return { session, csrf, expiresAt, requestId: grant.request_id };
    });
    if ("error" in outcome)
      throw new PortalError(outcome.error!, this.policy.attemptWindowMs);
    return outcome;
  }
  async withSession<T>(
    session: string,
    capabilities: PortalCapability[],
    csrf: string | null,
    write: boolean,
    work: (tx: SqlQuery, context: PortalContext) => Promise<T>,
  ): Promise<T> {
    if (!validSecret(session)) deny();
    return this.db.transaction(async (tx) => {
      // Lock the grant first everywhere. Revocation and mutations cannot cross each other.
      const initial = (
        await tx.query<{ grant_id: string }>(
          "select grant_id from v2_isolated.portal_sessions where token_hash=$1",
          [tokenHash(session)],
        )
      ).rows[0];
      if (!initial) deny();
      const grant = (
        await tx.query<GrantRow>(
          "select * from v2_isolated.portal_grants where id=$1 for update",
          [initial.grant_id],
        )
      ).rows[0];
      const row = (
        await tx.query<SessionRow>(
          "select * from v2_isolated.portal_sessions where token_hash=$1 for update",
          [tokenHash(session)],
        )
      ).rows[0];
      if (
        !row ||
        !grant ||
        row.revoked ||
        grant.revoked ||
        row.grant_revision !== grant.revision ||
        row.expires_at <= this.now() ||
        grant.expires_at <= this.now() ||
        capabilities.some((c) => !grant.capabilities.includes(c))
      )
        deny();
      if (
        write &&
        (!validSecret(csrf) || !equal(tokenHash(csrf), row.csrf_hash))
      )
        deny();
      const owner = (
        await tx.query<{ owner_id: string }>(
          "select owner_id from v2_isolated.requests where id=$1",
          [grant.request_id],
        )
      ).rows[0];
      if (!owner) deny();
      return work(tx, {
        requestId: grant.request_id,
        ownerId: owner.owner_id,
        sessionId: row.id,
        grantId: grant.id,
        capabilities: grant.capabilities,
      });
    });
  }
  draftService(tx: SqlQuery, context: PortalContext) {
    const db: IsolatedDatabase = {
      query: tx.query.bind(tx),
      transaction: async (work) => work(tx),
    };
    const principal: DraftPrincipal = {
      id: context.sessionId,
      active: true,
      kind: "customer",
      customerId: context.ownerId,
      capabilities: [],
    };
    return new IntakeDraftService(db, principal, this.clock);
  }
  async resume(session: string) {
    return this.withSession(
      session,
      ["read"],
      null,
      false,
      async (tx, context) => {
        const csrf = secret();
        await tx.query(
          "update v2_isolated.portal_sessions set csrf_hash=$2 where id=$1",
          [context.sessionId, tokenHash(csrf)],
        );
        return { csrf, requestId: context.requestId };
      },
    );
  }
  async logout(session: string, csrf: string) {
    return this.withSession(
      session,
      ["read"],
      csrf,
      true,
      async (tx, context) => {
        await tx.query(
          "update v2_isolated.portal_sessions set revoked=true where id=$1",
          [context.sessionId],
        );
        await this.audit(tx, context.requestId, "session.revoked", null);
        return { ok: true };
      },
    );
  }
}
