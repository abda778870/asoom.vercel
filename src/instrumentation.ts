/** Local opt-in worker, not a production cron or a provider sender. */
export async function register() {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.ASOOM_INTEGRATION_PREVIEW === "1" &&
    !process.env.VERCEL
  ) {
    const { startScheduler } = await import("./lib/operations/scheduler");
    startScheduler();
  }
}
