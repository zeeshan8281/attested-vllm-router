import { readFileSync } from "node:fs";
import { basename } from "node:path";
import type { ArenaClient } from "../api/client";
import type { Io } from "../index";

export function packageTrace(files: string[]): { name: string; content_base64: string }[] {
  return files.map((f) => ({ name: basename(f), content_base64: readFileSync(f).toString("base64") }));
}

export async function maybeUploadTrace(deps: {
  consentShare: boolean;
  client: ArenaClient;
  content_hash: string;
  benchmark: string;
  variant: string;
  files: string[];
  io: Io;
}): Promise<void> {
  if (!deps.consentShare) return;
  try {
    await deps.client.uploadTrace({
      content_hash: deps.content_hash,
      benchmark: deps.benchmark,
      variant: deps.variant,
      files: packageTrace(deps.files),
    });
  } catch (e) {
    deps.io.error(`warning: trace upload failed (${(e as Error).message}); continuing`);
  }
}
