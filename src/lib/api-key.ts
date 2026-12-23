import "server-only";
import { createHash, randomBytes } from "node:crypto";

export function generateApiKey() {
  const key = `ql_live_${randomBytes(24).toString("base64url")}`;
  return { key, hash: hashApiKey(key), prefix: key.slice(0, 14) };
}

export function hashApiKey(key: string) {
  return createHash("sha256").update(key).digest("hex");
}
