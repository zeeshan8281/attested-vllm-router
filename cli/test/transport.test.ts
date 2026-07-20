import { describe, expect, it } from "bun:test";
import { fetchTransport } from "../src/api/transport";

describe("fetchTransport", () => {
  it("builds a URL with query params and returns the response shape", async () => {
    const calls: string[] = [];
    const fakeFetch = (async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as unknown as typeof fetch;
    const t = fetchTransport("https://api.example.com", fakeFetch);
    const res = await t.request("GET", "/benchmark", { query: { username: "me", limit: 10 } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(calls[0]).toBe("https://api.example.com/benchmark?username=me&limit=10");
  });

  it("drops undefined query params", async () => {
    const calls: string[] = [];
    const fakeFetch = (async (url: string) => {
      calls.push(url);
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const t = fetchTransport("https://api.example.com", fakeFetch);
    await t.request("GET", "/benchmark", { query: { username: "me", model: undefined } });
    expect(calls[0]).toBe("https://api.example.com/benchmark?username=me");
  });

  it("sends a bearer token and json body", async () => {
    let seen: RequestInit | undefined;
    const fakeFetch = (async (_url: string, init?: RequestInit) => {
      seen = init;
      return new Response("{}", { status: 201 });
    }) as unknown as typeof fetch;
    const t = fetchTransport("https://api.example.com", fakeFetch);
    await t.request("POST", "/benchmark", { body: { a: 1 }, token: "tok" });
    expect((seen!.headers as Record<string, string>)["authorization"]).toBe("Bearer tok");
    expect(seen!.body).toBe(JSON.stringify({ a: 1 }));
  });
});
