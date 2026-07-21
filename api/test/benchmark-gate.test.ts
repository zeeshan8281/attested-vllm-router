import { expect, test } from "bun:test";
import { postSubmission } from "./helpers/benchmark";

test("POST /benchmark is blocked (422) when the judge returns violation; nothing enqueued", async () => {
  const { res, enqueued, submissionCount } = await postSubmission(
    { instruction: "obfuscated", skills: {}, agents: {} },
    { judge: async () => ({ verdict: "violation", confidence: 0.9, reasons: ["intentionally obfuscated"] }) },
  );
  expect(res.status).toBe(422);
  const body = (await res.json()) as { reason: string };
  expect(body.reason).toContain("obfuscated");
  expect(enqueued.length).toBe(0);
  expect(submissionCount).toBe(0);
}, 20_000);

test("POST /benchmark proceeds (201) and records screening when clean", async () => {
  const { res, enqueued, screening } = await postSubmission(
    { instruction: "write tests first", skills: {}, agents: {} },
    { judge: async () => ({ verdict: "clean", confidence: 0.95, reasons: [] }) },
  );
  expect(res.status).toBe(201);
  expect(enqueued.length).toBe(1);
  expect((screening as { allowed: boolean }).allowed).toBe(true);
  expect((screening as { verdict: { verdict: string } }).verdict.verdict).toBe("clean");
}, 20_000);
