import { test } from "node:test";
import assert from "node:assert/strict";
import { makeS3FromClient } from "../src/s3.mjs";

test("makeS3FromClient.list paginates keys", async () => {
  const pages = [
    { Contents: [{ Key: "a" }], IsTruncated: true, NextContinuationToken: "t" },
    { Contents: [{ Key: "b" }], IsTruncated: false },
  ];
  let i = 0;
  const client = { send: async () => pages[i++] };
  const s3 = makeS3FromClient(client);
  const keys = await s3.list("bucket", "overlays/abc/");
  assert.deepEqual(keys, ["a", "b"]);
});
