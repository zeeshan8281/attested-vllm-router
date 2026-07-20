import { randomBytes } from "node:crypto";
import { sha256Hex } from "@harness-arena/shared";

export function generateApiKey(): { token: string; prefix: string; hashedKey: string } {
  const prefix = randomBytes(6).toString("hex"); // 12 non-secret chars
  const secret = randomBytes(24).toString("hex");
  const token = `arena_${prefix}_${secret}`;
  return { token, prefix, hashedKey: sha256Hex(token) };
}
