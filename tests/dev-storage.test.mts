import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStorageServer } from "../scripts/dev/storage-server.mjs";

const KEY = "local-test-key";

test("the development storage stand-in uploads, signs, downloads and deletes", async () => {
  const root = mkdtempSync(join(tmpdir(), "worktrack-storage-"));
  const server = createStorageServer({ root, key: KEY });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/storage/v1`;
  const auth = { apikey: KEY };
  const object = `${base}/object/worktrack-evidence/person/file.txt`;
  try {
    assert.equal((await fetch(object, { method: "POST", headers: { ...auth, "Content-Type": "text/plain" }, body: "hello" })).status, 200);
    assert.equal((await fetch(object, { method: "POST", headers: { ...auth, "x-upsert": "false" }, body: "again" })).status, 409);
    assert.equal(await (await fetch(object, { headers: auth })).text(), "hello");
    assert.equal((await fetch(object)).status, 401);

    const signed = await fetch(`${base}/object/sign/worktrack-evidence/person/file.txt`, { method: "POST", headers: auth, body: JSON.stringify({ expiresIn: 60 }) });
    const { signedURL } = (await signed.json()) as { signedURL: string };
    const download = await fetch(`${base}${signedURL}`);
    assert.equal(await download.text(), "hello");
    assert.equal(download.headers.get("content-type"), "text/plain");
    assert.equal((await fetch(`${base}${signedURL.replace(/token=../, "token=00")}`)).status, 403);
    assert.equal((await fetch(`${base}${signedURL.replace(/expires=\d+/, "expires=9999999999999")}`)).status, 403);

    // Names that try to leave the storage folder are rejected.
    for (const bad of ["..%2F..%2Foutside.txt", "worktrack-evidence%2F..%2F..%2Foutside.txt"]) {
      const response = await fetch(`${base}/object/${bad}`, { method: "POST", headers: auth, body: "x" });
      assert.equal(response.status, 400, bad);
    }

    assert.equal((await fetch(object, { method: "DELETE", headers: auth })).status, 200);
    assert.equal((await fetch(object, { headers: auth })).status, 404);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
