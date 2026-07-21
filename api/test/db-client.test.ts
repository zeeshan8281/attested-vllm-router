import { expect, test } from "bun:test";
import pg from "pg";
import { createDb } from "../src/db/client";

test("createDb builds a node-postgres pool (Aurora-compatible, not Neon)", () => {
  const { pool } = createDb("postgres://arena:arena@localhost:5432/arena");
  // Guard against a serverless/Neon driver being reintroduced into the API.
  // A Neon serverless driver is NOT a pg.Pool; assert behavior/type, not
  // pg's internal class name.
  expect(pool).toBeInstanceOf(pg.Pool);
  expect(typeof pool.connect).toBe("function");
  expect(typeof pool.query).toBe("function");
  void pool.end();
});
