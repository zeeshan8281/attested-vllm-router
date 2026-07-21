import { test } from "node:test";
import assert from "node:assert/strict";
import { pollOnce } from "../src/queue.mjs";

test("pollOnce handles then deletes a message on success", async () => {
  const deleted = [];
  const sqs = { receive: async () => [{ ReceiptHandle: "rh1", Body: JSON.stringify({ submissionId: "s1", runId: "r1" }) }] };
  const handled = [];
  const n = await pollOnce({
    sqs,
    queueUrl: "q",
    handle: async (job) => { handled.push(job); },
    deleteMessage: async (rh) => { deleted.push(rh); },
    logger: { info() {}, error() {} },
  });
  assert.equal(n, 1);
  assert.deepEqual(handled[0], { submissionId: "s1", runId: "r1" });
  assert.deepEqual(deleted, ["rh1"]);
});

test("pollOnce does NOT delete on handler failure (lets SQS redrive)", async () => {
  const deleted = [];
  const sqs = { receive: async () => [{ ReceiptHandle: "rh1", Body: JSON.stringify({ submissionId: "s1", runId: "r1" }) }] };
  const n = await pollOnce({
    sqs,
    queueUrl: "q",
    handle: async () => { throw new Error("boom"); },
    deleteMessage: async (rh) => { deleted.push(rh); },
    logger: { info() {}, error() {} },
  });
  assert.equal(n, 0);
  assert.deepEqual(deleted, []);
});

test("pollOnce drops poison JSON: deletes, never handles, not counted", async () => {
  const deleted = [];
  const sqs = { receive: async () => [{ ReceiptHandle: "rh1", Body: "not json{" }] };
  const handled = [];
  const n = await pollOnce({
    sqs,
    queueUrl: "q",
    handle: async (job) => { handled.push(job); },
    deleteMessage: async (rh) => { deleted.push(rh); },
    logger: { info() {}, error() {} },
  });
  assert.equal(n, 0);
  assert.deepEqual(handled, []);
  assert.deepEqual(deleted, ["rh1"]);
});
