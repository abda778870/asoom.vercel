// Owner-only local decryption. Never logs plaintext, keys, credentials or driver exceptions.
import { readFile, open, mkdir, lstat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
export async function decryptPermanentBackup({
  encrypted,
  key,
  output,
  sha256,
}) {
  if (process.env.VERCEL || process.env.VERCEL_ENV === "production")
    throw Error("LOCAL_ONLY");
  const root = resolve("backups");
  const target = resolve(output);
  if (
    !target.startsWith(root + sep) ||
    !/^decrypted-[A-Za-z0-9_-]+\.json$/.test(target.slice(root.length + 1))
  )
    throw Error("LOCAL_NEW_OUTPUT_REQUIRED");
  await mkdir(root, { recursive: true, mode: 0o700 });
  if ((await lstat(root)).isSymbolicLink()) throw Error("SYMLINK_FORBIDDEN");
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw Error("EXPECTED_HASH_REQUIRED");
  const openpgp = await import("openpgp").catch(
    () =>
      import(
        pathToFileURL(
          resolve(
            ".cache/backup-tools/node_modules/openpgp/dist/node/openpgp.mjs",
          ),
        ).href
      ),
  );
  const privateKey = await openpgp.readPrivateKey({
    armoredKey: await readFile(key, "utf8"),
  });
  const message = await openpgp.readMessage({
    binaryMessage: new Uint8Array(await readFile(encrypted)),
  });
  const { data } = await openpgp.decrypt({
    message,
    decryptionKeys: privateKey,
    format: "binary",
  });
  if (createHash("sha256").update(data).digest("hex") !== sha256)
    throw Error("SERVER_PLAINTEXT_HASH_MISMATCH");
  const file = await open(target, "wx", 0o600);
  try {
    await file.writeFile(data);
  } finally {
    await file.close();
  }
  return { status: "DECRYPTED_AND_SERVER_SHA256_MATCHED", output: target };
}
if (process.argv[1]?.endsWith("decrypt-permanent-backup.mjs")) {
  const args = process.argv.slice(2);
  if (args.length !== 8)
    throw Error(
      "Usage: --encrypted FILE --key PRIVATE_KEY_FILE --output backups/decrypted-NAME.json --sha256 SHA256",
    );
  const input = {};
  for (let i = 0; i < args.length; i += 2)
    input[args[i].replace(/^--/, "")] = args[i + 1];
  decryptPermanentBackup(input)
    .then((result) => console.log(JSON.stringify(result)))
    .catch(() => {
      console.error("BACKUP_DECRYPTION_FAILED");
      process.exitCode = 1;
    });
}
