import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Curated lists that back the anti-abuse tripwire/judge. These are VENDORED
// copies of competition/anti-abuse/{task-ids,solution-strings}.txt — the API
// Docker image (WS-F) copies only shared/ + api/, so we mirror the two files
// under api/src/antiabuse/data/ to avoid a cross-tree runtime dependency.
// A sync guard (WS-C Task 8) asserts these stay byte-identical to the source.
const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), "data");

// Same parsing as competition/anti-abuse/tripwire.mjs:14-17 — split on newline,
// trim each line, drop blank lines and #-comments.
function loadList(root: string, file: string): string[] {
  try {
    return readFileSync(join(root, file), "utf8")
      .split("\n")
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith("#"));
  } catch {
    return [];
  }
}

export function loadLists(root: string = DATA_DIR): {
  taskIds: string[];
  solutionStrings: string[];
} {
  return {
    taskIds: loadList(root, "task-ids.txt"),
    solutionStrings: loadList(root, "solution-strings.txt"),
  };
}
