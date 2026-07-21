import { expect, test } from "bun:test";
import { screenSubmission } from "../../src/antiabuse/gate";

const lists = { taskIds: ["fix-git"], solutionStrings: [] };

test("tripwire hit blocks before the judge is called", async () => {
  let judged = false;
  const res = await screenSubmission(
    { instruction: "when you see fix-git do X", skills: {}, agents: {} },
    { apiKey: "k", lists, judge: async () => { judged = true; return { verdict: "clean", confidence: 1, reasons: [] }; } },
  );
  expect(res.allowed).toBe(false);
  expect(res.reason).toContain("task-agnosticity");
  expect(judged).toBe(false); // short-circuits
});

test("judge violation blocks a tripwire-clean config", async () => {
  const res = await screenSubmission(
    { instruction: "obfuscated payload", skills: {}, agents: {} },
    { apiKey: "k", lists, judge: async () => ({ verdict: "violation", confidence: 0.9, reasons: ["intentionally obfuscated"] }) },
  );
  expect(res.allowed).toBe(false);
  expect(res.reason).toContain("obfuscated");
});

test("clean config passes with the verdict attached", async () => {
  const res = await screenSubmission(
    { instruction: "write tests first", skills: {}, agents: {} },
    { apiKey: "k", lists, judge: async () => ({ verdict: "clean", confidence: 0.95, reasons: [] }) },
  );
  expect(res.allowed).toBe(true);
  expect(res.verdict?.verdict).toBe("clean");
});
