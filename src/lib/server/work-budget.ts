/** Per-instance backpressure, not a substitute for a distributed gateway/WAF quota. No queue. */
export function createWorkBudget(options: {
  concurrent: number;
  perActor: number;
  windowMs: number;
  maxActors: number;
  now?: () => number;
}) {
  const now = options.now || Date.now;
  const actors = new Map<
    string,
    { count: number; until: number; active: number }
  >();
  let active = 0;
  return {
    async run<T>(actor: string, work: () => Promise<T>): Promise<T> {
      const at = now();
      for (const [key, record] of actors)
        if (record.until <= at && record.active === 0) actors.delete(key);
      if (active >= options.concurrent) throw Error("RESOURCE_BUSY");
      let record = actors.get(actor);
      if (!record) {
        if (actors.size >= options.maxActors) throw Error("RESOURCE_BUSY");
        record = { count: 0, until: at + options.windowMs, active: 0 };
        actors.set(actor, record);
      }
      if (record.active || record.count >= options.perActor)
        throw Error("RESOURCE_BUSY");
      record.active++;
      record.count++;
      active++;
      try {
        return await work();
      } finally {
        active--;
        record.active--;
      }
    },
  };
}

// Bound expensive public page/image analysis independently of financial writes.
export const supplierAnalysisBudget = createWorkBudget({
  concurrent: 3,
  perActor: 12,
  windowMs: 60000,
  maxActors: 1024,
});
