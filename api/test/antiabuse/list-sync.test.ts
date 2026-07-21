import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "..", "..");
for (const f of ["task-ids.txt", "solution-strings.txt"]) {
  test(`vendored ${f} matches competition/anti-abuse/${f}`, () => {
    const vendored = readFileSync(join(root, "api", "src", "antiabuse", "data", f), "utf8");
    const source = readFileSync(join(root, "competition", "anti-abuse", f), "utf8");
    expect(vendored).toBe(source);
  });
}
