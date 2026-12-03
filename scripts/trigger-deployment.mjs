// Optional CI-gated Vercel hook. Does not access or modify financial records.
import { pathToFileURL } from "node:url";

/** @param {Record<string,string|undefined>} env
 * @param {typeof fetch} request */
export async function triggerDeployment(env = process.env, request = fetch) {
  const hook = env.VERCEL_DEPLOY_HOOK_URL?.trim();
  if (!hook) return { skipped: true };
  try {
    const url = new URL(hook);
    if (
      url.protocol !== "https:" ||
      url.hostname !== "api.vercel.com" ||
      url.port ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !/^\/v1\/integrations\/deploy\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(
        url.pathname,
      )
    )
      throw new Error();
  } catch {
    throw new Error(
      "Invalid Vercel deploy hook configuration. Secret value was not logged.",
    );
  }
  try {
    const response = await request(hook, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error();
    const result = await response.json();
    if (typeof result?.job?.id !== "string" || !result.job.id)
      throw new Error();
    return { skipped: false };
  } catch {
    throw new Error(
      "Vercel did not confirm deployment acceptance. Check the Vercel deployment dashboard; no secret or response body was logged.",
    );
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  triggerDeployment()
    .then(({ skipped }) =>
      console.log(
        skipped
          ? "Automatic deployment skipped: configure Vercel Git integration or VERCEL_DEPLOY_HOOK_URL once."
          : "Vercel accepted the deployment request. This is not confirmation of a successful build; check Vercel.",
      ),
    )
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
