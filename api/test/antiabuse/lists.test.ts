import { expect, test } from "bun:test";
import { loadLists } from "../../src/antiabuse/lists";

test("loadLists reads and trims the curated lists", () => {
  const { taskIds, solutionStrings } = loadLists();

  expect(taskIds.length).toBeGreaterThan(0);
  expect(taskIds.every((s) => s === s.trim() && !s.startsWith("#"))).toBe(true);

  // Strengthened (A4(6)): assert solutionStrings actually loaded content,
  // not merely that it is an array. The vendored solution-strings.txt has
  // 8 non-comment entries, so length>0 proves the list parsed correctly.
  expect(solutionStrings.length).toBeGreaterThan(0);
  expect(solutionStrings.every((s) => s === s.trim() && !s.startsWith("#"))).toBe(true);
});
