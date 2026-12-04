// Default no-credentials production build must fail closed, never open a local workspace.
// Uses the same protected cloud browser harness; legacy browser records remain exportable.
process.env.EXPECT_APP_MODE = "invalid";
await import("./smoke-config.mjs");
