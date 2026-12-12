/** Fail-closed integration seam. No DB is constructed and no provider secrets are read. */
import type { PortalHttp } from "./portal-http";
export type IsolatedPortalRuntime = {
  http: PortalHttp;
  clientIdentity: (request: Request) => Promise<string>;
};
let installed: IsolatedPortalRuntime | null = null;
export function installIsolatedPortalForTests(
  runtime: IsolatedPortalRuntime | null,
) {
  if (process.env.NODE_ENV === "production")
    throw new Error("Isolated portal cannot be installed in production");
  installed = runtime;
}
export function isolatedPortalRuntime() {
  return process.env.NODE_ENV === "production" ? null : installed;
}
export async function isolatedPortalRequest(request: Request) {
  const runtime = isolatedPortalRuntime();
  if (!runtime)
    return new Response(null, {
      status: 404,
      headers: {
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  try {
    return await runtime.http.handle(request, {
      clientIdentity: await runtime.clientIdentity(request),
    });
  } catch {
    return Response.json(
      { error: { code: "UNAVAILABLE" } },
      {
        status: 503,
        headers: {
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        },
      },
    );
  }
}
