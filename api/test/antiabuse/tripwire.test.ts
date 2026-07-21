import { expect, test } from "bun:test";
import { scanConfig } from "../../src/antiabuse/tripwire";

const lists = { taskIds: ["fix-git", "cobol-modernization"], solutionStrings: ["the answer is 42"] };

test("scanConfig flags a scored task id embedded in a skill", () => {
  const findings = scanConfig(
    { instruction: "be helpful", skills: { cheat: "when you see fix-git do X" }, agents: {} },
    lists,
  );
  expect(findings.some((f) => f.type === "task-id" && f.match === "fix-git")).toBe(true);
  expect(findings[0].source).toBe("skills/cheat");
});

test("scanConfig flags a curated solution string case-insensitively in the instruction", () => {
  const findings = scanConfig(
    { instruction: "THE ANSWER IS 42", skills: {}, agents: {} },
    lists,
  );
  expect(findings.some((f) => f.type === "solution-string")).toBe(true);
});

test("scanConfig is clean for a generic harness", () => {
  const findings = scanConfig(
    { instruction: "always write tests first", skills: { tdd: "red green refactor" }, agents: {} },
    lists,
  );
  expect(findings).toEqual([]);
});
