import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { parse } from "yaml";
import { checkAutomation } from "../scripts/check-automation.mjs";

const secret = "test-only-secret-with-at-least-32-characters";
const archiveEnv = {
  APP_URL: "https://sales.example.test",
  CRON_SECRET: secret,
};
const backupEnv = {
  SUPABASE_DB_URL:
    "postgresql://postgres:test-password@example.test:5432/postgres",
  TELEGRAM_BOT_TOKEN: "test-bot-token-not-real",
  TELEGRAM_CHAT_ID: "-1000000000001",
  BACKUP_ENCRYPTION_PASSWORD: "test-only-backup-encryption-password",
};

function runCheck(kind: string, env: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "asoom-preflight-"));
  const outputPath = join(dir, "output");
  const summaryPath = join(dir, "summary");
  try {
    const result = spawnSync(
      process.execPath,
      [resolve("scripts/check-automation.mjs"), kind],
      {
        env: {
          ...env,
          NODE_ENV: "test",
          GITHUB_OUTPUT: outputPath,
          GITHUB_STEP_SUMMARY: summaryPath,
        },
        encoding: "utf8",
      },
    );
    return {
      ...result,
      output: readFileSync(outputPath, "utf8"),
      summary: readFileSync(summaryPath, "utf8"),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("unconfigured optional image archiving is explicitly skipped, not failed or marked delivered", () => {
  const check = checkAutomation("archive", {});
  assert.equal(check.state, "unconfigured");
  assert.deepEqual(check.missing, ["APP_URL", "CRON_SECRET"]);
  const result = runCheck("archive", {});
  assert.equal(result.status, 0);
  assert.match(result.output, /ready=false/);
  assert.match(result.stdout, /was NOT performed/);
  assert.match(result.summary, /skipped — setup required/);
  assert.match(result.summary, /Settings → Secrets and variables → Actions/);
});

test("missing APP_URL names only the missing setting and never leaks a provided secret", () => {
  const result = runCheck("archive", { CRON_SECRET: secret });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Missing repository secrets: APP_URL\./);
  assert.ok(
    !`${result.stdout}${result.stderr}${result.output}${result.summary}`.includes(
      secret,
    ),
  );
});

test("valid archive configuration permits execution without claiming connection or delivery success", () => {
  const result = runCheck("archive", archiveEnv);
  assert.equal(result.status, 0);
  assert.match(result.output, /ready=true/);
  assert.match(result.output, /state=ready/);
  assert.match(result.stdout, /verified by the execution step/);
  assert.ok(!`${result.stdout}${result.summary}`.includes(secret));
});

test("invalid configured URLs or secrets fail instead of silently disabling a configured job", () => {
  for (const APP_URL of [
    "not-a-url",
    "http://sales.example.test",
    "https://sales.example.test/api/cron/archive",
    "https://user:password@sales.example.test",
    "https://sales.example.test?token=value",
  ]) {
    assert.equal(
      checkAutomation("archive", { ...archiveEnv, APP_URL }).state,
      "invalid",
    );
  }
  assert.equal(
    checkAutomation("archive", { ...archiveEnv, CRON_SECRET: "short" }).state,
    "invalid",
  );
  assert.equal(
    checkAutomation("archive", { ...archiveEnv, CRON_SECRET: `${secret}\n` })
      .state,
    "invalid",
  );
  const result = runCheck("archive", {
    ...archiveEnv,
    APP_URL: "https://user:very-private-password@sales.example.test",
  });
  assert.equal(result.status, 1);
  assert.match(result.output, /ready=false/);
  assert.ok(
    !`${result.stdout}${result.stderr}${result.summary}`.includes(
      "very-private-password",
    ),
  );
});

test("backup is also skipped until all its secrets are configured, with no false backup success", () => {
  const missing = runCheck("backup", {});
  assert.equal(missing.status, 1);
  assert.match(missing.output, /ready=false/);
  for (const key of [
    "SUPABASE_DB_URL",
    "BACKUP_ENCRYPTION_PASSWORD",
    "APP_URL",
    "CRON_SECRET",
  ])
    assert.match(missing.summary, new RegExp(key));
  const configured = runCheck("backup", backupEnv);
  assert.equal(configured.status, 0);
  assert.match(configured.output, /ready=true/);
  for (const value of Object.values(backupEnv))
    assert.ok(
      !`${configured.stdout}${configured.stderr}${configured.summary}`.includes(
        value,
      ),
    );
  assert.equal(
    checkAutomation("backup", {
      ...backupEnv,
      SUPABASE_DB_URL: "https://example.test",
    }).state,
    "invalid",
  );
});

test("both workflows gate every execution/install step on the preflight result", () => {
  for (const [file, job] of [
    ["archive-retry.yml", "retry"],
    ["backup.yml", "backup"],
  ]) {
    const workflow = parse(readFileSync(`.github/workflows/${file}`, "utf8"));
    const steps = workflow.jobs[job].steps;
    const index = steps.findIndex(
      (step: { id?: string }) => step.id === "config",
    );
    assert.ok(index >= 0);
    for (const step of steps.slice(index + 1))
      assert.equal(step.if, "steps.config.outputs.ready == 'true'");
    assert.ok(
      steps.every(
        (step: Record<string, unknown>) => !step["continue-on-error"],
      ),
    );
  }
});

function runRetry(response: string, curlStatus = 0) {
  const workflow = parse(
    readFileSync(".github/workflows/archive-retry.yml", "utf8"),
  );
  const script = workflow.jobs.retry.steps.find((step: { name?: string }) =>
    step.name?.startsWith("Retry queued images"),
  ).run;
  const dir = mkdtempSync(join(tmpdir(), "asoom-retry-"));
  try {
    writeFileSync(
      join(dir, "curl"),
      '#!/bin/bash\nprintf "%s" "$MOCK_RESPONSE"\nexit "$MOCK_CURL_STATUS"\n',
      { mode: 0o700 },
    );
    return spawnSync("/bin/bash", ["-c", script], {
      env: {
        NODE_ENV: "test",
        PATH: `${dir}:/usr/bin:/bin`,
        APP_URL: archiveEnv.APP_URL,
        CRON_SECRET: secret,
        GITHUB_STEP_SUMMARY: join(dir, "summary"),
        MOCK_RESPONSE: response,
        MOCK_CURL_STATUS: String(curlStatus),
      },
      encoding: "utf8",
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("configured archive execution succeeds only for valid confirmed deliveries or an empty queue", () => {
  assert.equal(runRetry('{"queued":1,"sent":1,"removed":0}').status, 0);
  assert.equal(runRetry('{"queued":0,"sent":0,"removed":0}').status, 0);
});

test("real network/delivery/response failures remain failed, not hidden by optional setup handling", () => {
  const partial = runRetry('{"queued":2,"sent":1,"removed":0}');
  assert.equal(partial.status, 1);
  assert.match(partial.stdout, /Images remain pending/);
  assert.notEqual(runRetry('{"queued":1,"sent":0,"removed":0}').status, 0);
  assert.notEqual(runRetry("unavailable", 22).status, 0);
  assert.notEqual(runRetry("<html>login page</html>").status, 0);
  assert.notEqual(runRetry('{"queued":2,"sent":3,"removed":0}').status, 0);
  assert.notEqual(runRetry('{"queued":1.5,"sent":1,"removed":0}').status, 0);
});

test("backup checks all schemas and plaintext before accepting provider receipts", () => {
  const dir = mkdtempSync(join(tmpdir(), "asoom-local-backup-"));
  try {
    const stub = (name: string, body: string) =>
      writeFileSync(join(dir, name), "#!/bin/bash\nset -eu\n" + body, {
        mode: 0o700,
      });
    stub(
      "pg_dump",
      `for schema in public auth storage asoom_operations asoom_recovery; do
 [[ " $* " == *" --schema=$schema "* ]] || exit 1
done
for arg; do case "$arg" in --file=*) printf 'synthetic archive' > "${"$"}{arg#--file=}";; esac; done`,
    );
    stub(
      "pg_restore",
      '[[ "$1" == "--file=/dev/null" ]] && [[ "$MODE" != "corrupt" ]] || exit 1',
    );
    stub(
      "curl",
      `echo sent >> "$TRACE"
 if [[ "$MODE" = "missing" ]]; then echo '{"ok":true}'; else echo '{"ok":true,"result":{"document":{"file_id":"dummy"}}}'; fi`,
    );
    for (const mode of ["corrupt", "missing", "ready"]) {
      const trace = join(dir, mode);
      writeFileSync(trace, "");
      const run = spawnSync("bash", ["scripts/backup.sh"], {
        encoding: "utf8",
        env: {
          ...backupEnv,
          NODE_ENV: "test",
          PATH: dir + ":/usr/bin:/bin",
          MODE: mode,
          TRACE: trace,
        },
      });
      assert.equal(run.status, mode === "ready" ? 0 : 1, run.stderr);
      assert.equal(
        readFileSync(trace, "utf8"),
        mode === "corrupt"
          ? ""
          : mode === "missing"
            ? "sent\n"
            : "sent\nsent\n",
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
