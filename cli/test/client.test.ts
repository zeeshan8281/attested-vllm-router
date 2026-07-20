import { describe, expect, it } from "bun:test";
import { ArenaClient } from "../src/api/client";
import { ApiError, type Transport } from "../src/api/transport";

function fakeTransport(
  handler: (method: string, path: string, opts: any) => { status: number; body: unknown },
): { transport: Transport; last: () => { method: string; path: string; opts: any } } {
  let last: any;
  return {
    transport: {
      async request(method, path, opts = {}) {
        last = { method, path, opts };
        const { status, body } = handler(method, path, opts);
        return { status, json: async () => body };
      },
    },
    last: () => last,
  };
}

describe("ArenaClient", () => {
  it("submit posts the request body and returns the id", async () => {
    const f = fakeTransport((m, p) => {
      expect(m).toBe("POST");
      expect(p).toBe("/benchmark");
      return { status: 201, body: { id: "sub_1" } };
    });
    const c = new ArenaClient(f.transport, "tok");
    const res = await c.submit({ benchmark: "tb", model: "m", harness: "h", variant: "full", instruction: "x", skills: {}, agents: {} });
    expect(res.id).toBe("sub_1");
    expect(f.last().opts.body.variant).toBe("full");
    expect(f.last().opts.token).toBe("tok");
  });

  it("throws ApiError with the server message on non-2xx", async () => {
    const f = fakeTransport(() => ({ status: 400, body: { error: "unknown model" } }));
    const c = new ArenaClient(f.transport, "tok");
    await expect(
      c.submit({ benchmark: "tb", model: "m", harness: "h", variant: "full", instruction: "x", skills: {}, agents: {} }),
    ).rejects.toMatchObject({ status: 400, message: "unknown model" });
  });

  it("list unwraps the envelope, sends limit/offset and asc as the string 'true'", async () => {
    const f = fakeTransport((_m, _p, o) => {
      expect(o.query.username).toBe("me");
      expect(o.query.limit).toBe(10);
      expect(o.query.offset).toBe(20);
      expect(o.query.asc).toBe("true");
      return { status: 200, body: { rows: [{ submissionId: "s1", username: "me" }], limit: 10, offset: 20 } };
    });
    const c = new ArenaClient(f.transport);
    const rows = await c.list({ username: "me", limit: 10, offset: 20, asc: true });
    expect(rows[0].submissionId).toBe("s1");
  });

  it("list omits asc when undefined", async () => {
    const f = fakeTransport((_m, _p, o) => {
      expect(o.query.asc).toBeUndefined();
      return { status: 200, body: { rows: [], limit: 50, offset: 0 } };
    });
    const c = new ArenaClient(f.transport);
    await c.list({});
  });

  it("pollDevice returns the device token shape", async () => {
    const f = fakeTransport(() => ({ status: 200, body: { token: "ak_x", id: "id1", prefix: "ak_" } }));
    const c = new ArenaClient(f.transport);
    const res = await c.pollDevice("dc");
    expect(res).toEqual({ token: "ak_x", id: "id1", prefix: "ak_" });
  });

  it("fetchConfig hits /benchmark/:id/config", async () => {
    const f = fakeTransport((_m, p) => {
      expect(p).toBe("/benchmark/sub_1/config");
      return { status: 200, body: { instruction: "i", skills: {}, agents: {}, harness_version: "0.80.9" } };
    });
    const c = new ArenaClient(f.transport);
    const cfg = await c.fetchConfig("sub_1");
    expect(cfg.harness_version).toBe("0.80.9");
  });
});
