// Development stand-in for the few Supabase Storage calls WorkTrack makes.
// Listens on this computer only. Never used in production.
import { createServer } from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";

const MAX_BYTES = 11 * 1024 * 1024;

export function createStorageServer({ root, key }) {
  const base = resolve(root);
  const sign = (name, expires) => createHmac("sha256", key).update(`${name}\n${expires}`).digest("hex");

  /** Resolves "bucket/path" inside the storage folder, or null if it would escape it. */
  const locate = (name) => {
    const file = resolve(base, name);
    return name && file.startsWith(base + sep) ? file : null;
  };

  const send = (res, status, body, type = "application/json") => {
    res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(type === "application/json" ? JSON.stringify(body) : body);
  };

  return createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    let path;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      return send(res, 400, { message: "Bad path" });
    }
    const match = /^\/storage\/v1\/object\/(sign\/)?(.+)$/.exec(path);
    if (!match) return send(res, 404, { message: "Not found" });
    const signed = Boolean(match[1]);
    const name = match[2];
    const file = locate(name);
    if (!file) return send(res, 400, { message: "Bad object name" });

    // A signed link needs no key: the signature and expiry authorise it.
    if (signed && req.method === "GET") {
      const expires = Number(url.searchParams.get("expires"));
      const given = Buffer.from(url.searchParams.get("token") ?? "");
      const wanted = Buffer.from(sign(name, expires));
      if (!(expires > Date.now()) || given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
        return send(res, 403, { message: "Link is invalid or has expired" });
      }
      if (!existsSync(file)) return send(res, 404, { message: "Object not found" });
      const type = existsSync(`${file}.type`) ? readFileSync(`${file}.type`, "utf8") : "application/octet-stream";
      return send(res, 200, readFileSync(file), type);
    }

    if (req.headers.apikey !== key) return send(res, 401, { message: "Wrong storage key" });

    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size <= MAX_BYTES) chunks.push(chunk);
    });
    req.on("end", () => {
      if (size > MAX_BYTES) return send(res, 413, { message: "Too large" });
      if (signed && req.method === "POST") {
        if (!existsSync(file)) return send(res, 404, { message: "Object not found" });
        let seconds = 120;
        try {
          seconds = Number(JSON.parse(Buffer.concat(chunks).toString() || "{}").expiresIn) || 120;
        } catch {}
        const expires = Date.now() + seconds * 1000;
        const encoded = name.split("/").map(encodeURIComponent).join("/");
        return send(res, 200, { signedURL: `/object/sign/${encoded}?expires=${expires}&token=${sign(name, expires)}` });
      }
      if (req.method === "POST") {
        if (existsSync(file) && req.headers["x-upsert"] !== "true") return send(res, 409, { message: "Already exists" });
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, Buffer.concat(chunks));
        writeFileSync(`${file}.type`, req.headers["content-type"] ?? "application/octet-stream");
        return send(res, 200, { Key: name });
      }
      if (req.method === "GET") {
        return existsSync(file) ? send(res, 200, readFileSync(file), "application/octet-stream") : send(res, 404, { message: "Object not found" });
      }
      if (req.method === "DELETE") {
        rmSync(file, { force: true });
        rmSync(`${file}.type`, { force: true });
        return send(res, 200, {});
      }
      return send(res, 405, { message: "Method not allowed" });
    });
  });
}
