/** Small common port: engines do not depend on an embedded database or a provider SDK. */
export interface OperationsQuery {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<unknown>;
}
export interface OperationsDatabase extends OperationsQuery {
  close(): Promise<void>;
  transaction<T>(work: (tx: OperationsQuery) => Promise<T>): Promise<T>;
}
