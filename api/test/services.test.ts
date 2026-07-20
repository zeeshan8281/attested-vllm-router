import { describe, expect, it } from "bun:test";
import { makeS3OverlayStore } from "../src/services/s3";
import { makeSqsJobQueue } from "../src/services/sqs";

describe("overlay store", () => {
  it("puts instruction, each skill, and each agent under the content hash", async () => {
    const puts: { Key?: string }[] = [];
    const fakeS3 = { send: async (cmd: { input: { Key?: string } }) => { puts.push(cmd.input); } };
    const store = makeS3OverlayStore(fakeS3 as never, "bucket");
    await store.putOverlay("hash1", "inst", { alpha: "a", beta: "b" }, { reviewer: "r" });
    const keys = puts.map((p) => p.Key).sort();
    expect(keys).toEqual([
      "overlays/hash1/agents/reviewer.md",
      "overlays/hash1/instruction.md",
      "overlays/hash1/skills/alpha.md",
      "overlays/hash1/skills/beta.md",
    ]);
  });
});

describe("job queue", () => {
  it("enqueues to the per-benchmark queue URL", async () => {
    const sent: { QueueUrl?: string; MessageBody?: string }[] = [];
    const fakeSqs = { send: async (cmd: { input: { QueueUrl?: string; MessageBody?: string } }) => { sent.push(cmd.input); } };
    const q = makeSqsJobQueue(fakeSqs as never, "https://sqs/arena-");
    await q.enqueue("terminal_bench", { submissionId: "s1", runId: "r1" });
    expect(sent[0].QueueUrl).toBe("https://sqs/arena-terminal_bench");
    expect(JSON.parse(sent[0].MessageBody!)).toEqual({ submissionId: "s1", runId: "r1" });
  });
});
