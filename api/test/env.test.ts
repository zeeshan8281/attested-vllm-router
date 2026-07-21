import { describe, expect, it } from "bun:test";
import { loadEnv } from "../src/env";

const valid = {
  DATABASE_URL: "postgres://u:p@localhost:5432/arena",
  GITHUB_CLIENT_ID: "cid",
  GITHUB_CLIENT_SECRET: "secret",
  INTERNAL_API_SECRET: "internal",
  AWS_REGION: "us-east-1",
  OVERLAY_BUCKET: "arena-overlays",
  TRACES_RAW_BUCKET: "arena-traces-raw",
  QUEUE_URL_PREFIX: "https://sqs.us-east-1.amazonaws.com/123/arena-",
  ANTHROPIC_API_KEY: "sk-ant-test",
};

describe("loadEnv", () => {
  it("parses a valid environment", () => {
    const env = loadEnv(valid);
    expect(env.DATABASE_URL).toBe(valid.DATABASE_URL);
    expect(env.AWS_REGION).toBe("us-east-1");
  });

  it("throws when a required var is missing", () => {
    const { DATABASE_URL, ...missing } = valid;
    expect(() => loadEnv(missing)).toThrow();
  });
});
