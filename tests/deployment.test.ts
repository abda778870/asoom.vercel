import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { triggerDeployment } from "../scripts/trigger-deployment.mjs";

const hook =
  "https://api.vercel.com/v1/integrations/deploy/projectId/secretHookId";
test("deployment is optional and never makes a request without configuration", async () => {
  let called = false;
  assert.deepEqual(
    await triggerDeployment({}, (async () => {
      called = true;
      throw new Error();
    }) as typeof fetch),
    { skipped: true },
  );
  assert.equal(called, false);
});
test("deployment validates hook origin/path before sending a private POST without redirects", async () => {
  let calls = 0;
  const request = (async (url, options) => {
    calls++;
    assert.equal(url, hook);
    assert.equal(options?.method, "POST");
    assert.equal(options?.redirect, "error");
    return Response.json({ job: { id: "test-job" } });
  }) as typeof fetch;
  for (const url of [
    "http://api.vercel.com/v1/integrations/deploy/x/y",
    "https://evil.example/",
    hook + "?secret=x",
    "https://api.vercel.com.evil.example/v1/integrations/deploy/x/y",
    "https://user:pass@api.vercel.com/v1/integrations/deploy/x/y",
  ]) {
    await assert.rejects(() =>
      triggerDeployment({ VERCEL_DEPLOY_HOOK_URL: url }, request),
    );
  }
  assert.equal(calls, 0);
  assert.deepEqual(
    await triggerDeployment({ VERCEL_DEPLOY_HOOK_URL: hook }, request),
    { skipped: false },
  );
  assert.equal(calls, 1);
});
test("deployment failures are honest and never echo server responses or hook secrets", async () => {
  for (const response of [
    new Response("private upstream error", { status: 500 }),
    Response.json({}),
    Response.json({ job: {} }),
  ]) {
    await assert.rejects(
      () =>
        triggerDeployment(
          { VERCEL_DEPLOY_HOOK_URL: hook },
          (async () => response) as typeof fetch,
        ),
      (error) => {
        assert.ok(error instanceof Error);
        assert.doesNotMatch(error.message, /secretHookId|private upstream/);
        return true;
      },
    );
  }
});
test("deployment automation gates migrations and deployment on trusted main validation", () => {
  const source = readFileSync(".github/workflows/deploy.yml", "utf8");
  const workflow = parse(source);
  assert.deepEqual(workflow.on.workflow_run.branches, ["main"]);
  assert.deepEqual(workflow.on.workflow_run.workflows, [
    "Validate application",
  ]);
  assert.match(workflow.jobs.deploy.if, /conclusion == 'success'/);
  assert.match(workflow.jobs.deploy.if, /event == 'push'/);
  assert.match(
    workflow.jobs.deploy.if,
    /head_repository.full_name == github.repository/,
  );
  assert.doesNotMatch(source, /setup:owner|pull_request_target/);
  const steps = workflow.jobs.deploy.steps;
  const migration = steps.findIndex(
    (step: { run?: string }) => step.run === "npm run db:migrate",
  );
  const deploy = steps.findIndex(
    (step: { run?: string }) =>
      step.run === "node scripts/trigger-deployment.mjs",
  );
  assert.ok(migration > 0 && deploy > migration);
  assert.equal(steps[migration].if, "vars.AUTO_DATABASE_MIGRATIONS == 'true'");
  assert.deepEqual(workflow.permissions, { contents: "read" });
  assert.equal(workflow.concurrency["cancel-in-progress"], false);
});
