import { describe, expect, it } from "bun:test";
import { makeS3TraceStore } from "../src/services/trace";

describe("makeS3TraceStore", () => {
  it("puts each trace at traces-raw/cli/<userId>/<hash>/<name>", async () => {
    const sent: { Bucket: string; Key: string; Body: unknown }[] = [];
    const fakeClient = { send: async (cmd: any) => { sent.push(cmd.input); } } as any;
    const store = makeS3TraceStore(fakeClient, "arena-traces-raw");
    await store.putTrace("user-1", "hashA", "trial-0.json", Buffer.from("hello"));
    expect(sent).toHaveLength(1);
    expect(sent[0].Bucket).toBe("arena-traces-raw");
    expect(sent[0].Key).toBe("traces-raw/cli/user-1/hashA/trial-0.json");
  });
});
