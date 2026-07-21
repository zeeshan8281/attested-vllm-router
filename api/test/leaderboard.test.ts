import { expect, test } from "bun:test";
import { qualifies, rankRows } from "../src/lib/leaderboard";

test("qualifies requires a frozen baseline and score >= baseline", () => {
  expect(qualifies(5, 4)).toBe(true);
  expect(qualifies(4, 4)).toBe(true);
  expect(qualifies(3, 4)).toBe(false);
  expect(qualifies(10, -1)).toBe(false); // unfrozen baseline qualifies nobody
});

test("rankRows ranks qualified cheapest-first and splits below-bar", () => {
  const rows = [
    { submissionId: "s1", score: 5, costUsd: "2.00" },
    { submissionId: "s2", score: 5, costUsd: "1.00" },
    { submissionId: "s3", score: 2, costUsd: "0.10" },
  ];
  const { ranked, belowBar } = rankRows(rows, 4);
  expect(ranked.map((r) => r.submissionId)).toEqual(["s2", "s1"]);
  expect(ranked[0].rank).toBe(1);
  expect(ranked[1].rank).toBe(2);
  expect(belowBar.map((r) => r.submissionId)).toEqual(["s3"]);
});

test("rankRows breaks cost ties deterministically by submissionId", () => {
  const rows = [
    { submissionId: "b", score: 5, costUsd: "1.00" },
    { submissionId: "a", score: 5, costUsd: "1.00" },
  ];
  const { ranked } = rankRows(rows, 4);
  expect(ranked.map((r) => r.submissionId)).toEqual(["a", "b"]);
});
