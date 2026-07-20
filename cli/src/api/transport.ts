export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export interface Transport {
  request(
    method: string,
    path: string,
    opts?: { body?: unknown; token?: string; query?: Record<string, string | number | boolean | undefined> },
  ): Promise<{ status: number; json: () => Promise<unknown> }>;
}

export function fetchTransport(base: string, impl: typeof fetch = fetch): Transport {
  return {
    async request(method, path, opts = {}) {
      let url = `${base}${path}`;
      if (opts.query) {
        const qs = Object.entries(opts.query)
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
          .join("&");
        if (qs) url += `?${qs}`;
      }
      const headers: Record<string, string> = {};
      if (opts.token) headers["authorization"] = `Bearer ${opts.token}`;
      if (opts.body !== undefined) headers["content-type"] = "application/json";
      const res = await impl(url, {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
      return { status: res.status, json: () => res.json() };
    },
  };
}
