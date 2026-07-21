import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { reconstructOverlay } from "../src/overlay.mjs";

test("reconstructOverlay writes AGENTS.md, skills/<n>/SKILL.md, agents/<n>.md", async () => {
  const keys = [
    "overlays/abc/instruction.md",
    "overlays/abc/skills/fast.md",
    "overlays/abc/agents/planner.md",
  ];
  const bodies = {
    "overlays/abc/instruction.md": "do the thing",
    "overlays/abc/skills/fast.md": "# fast skill",
    "overlays/abc/agents/planner.md": "planner agent",
  };
  const dest = mkdtempSync(join(tmpdir(), "ov-"));
  const out = await reconstructOverlay({
    s3list: async (bucket, prefix) => keys,
    s3get: async (bucket, key) => bodies[key],
    bucket: "b",
    contentHash: "abc",
    destDir: dest,
  });
  assert.equal(readFileSync(join(dest, "AGENTS.md"), "utf8"), "do the thing");
  assert.equal(readFileSync(join(dest, "skills/fast/SKILL.md"), "utf8"), "# fast skill");
  assert.equal(readFileSync(join(dest, "agents/planner.md"), "utf8"), "planner agent");
  assert.ok(out.files.includes(join(dest, "AGENTS.md")));
  assert.ok(existsSync(out.dir));
});

test("reconstructOverlay rejects path traversal in skill/agent names", async () => {
  const dest = mkdtempSync(join(tmpdir(), "ov-"));
  const escapeTarget = resolve(dest, "..", "evil-overlay-escape.md");
  const keys = ["overlays/abc/skills/../../../evil-overlay-escape.md"];
  const bodies = { "overlays/abc/skills/../../../evil-overlay-escape.md": "pwned" };
  await assert.rejects(
    () =>
      reconstructOverlay({
        s3list: async () => keys,
        s3get: async (bucket, key) => bodies[key],
        bucket: "b",
        contentHash: "abc",
        destDir: dest,
      }),
    /outside|traversal|invalid path|escapes/,
  );
  assert.ok(!existsSync(escapeTarget), "must not write outside destDir");
});
