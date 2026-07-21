import { expect, test } from "bun:test";
import { callJudge, parseVerdict, isBlocked, configToText } from "../../src/antiabuse/judge";

test("parseVerdict normalizes unknown verdicts to clean (relaxed)", () => {
  expect(parseVerdict('{"verdict":"suspicious","confidence":0.5,"reasons":["x"]}').verdict).toBe("clean");
  expect(parseVerdict('{"verdict":"violation","confidence":0.9,"reasons":["targets fix-git"]}').verdict).toBe("violation");
});

test("parseVerdict fails safe to violation on unparseable output", () => {
  expect(parseVerdict("not json").verdict).toBe("violation");
});

test("isBlocked blocks only violations", () => {
  expect(isBlocked({ verdict: "violation", confidence: 1, reasons: [] })).toBe(true);
  expect(isBlocked({ verdict: "clean", confidence: 1, reasons: [] })).toBe(false);
});

test("configToText includes instruction, skills, and agents", () => {
  const t = configToText({ instruction: "do X", skills: { s: "skill body" }, agents: { a: "agent body" } });
  expect(t).toContain("do X");
  expect(t).toContain("skill body");
  expect(t).toContain("agent body");
});

test("callJudge sends the config and returns a parsed verdict", async () => {
  let sentBody: any;
  const fetchImpl = async (_url: string, init: any) => {
    sentBody = JSON.parse(init.body);
    return { json: async () => ({ content: [{ text: '{"verdict":"clean","confidence":0.9,"reasons":[]}' }] }) };
  };
  const v = await callJudge({ instruction: "be efficient", skills: {}, agents: {} }, { apiKey: "k", fetchImpl: fetchImpl as any });
  expect(v.verdict).toBe("clean");
  expect(sentBody.messages[0].content).toContain("be efficient");
});
