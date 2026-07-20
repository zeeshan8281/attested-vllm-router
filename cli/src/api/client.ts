import { ApiError, type Transport } from "./transport";
import type {
  BenchmarkDetail,
  CatalogResponse,
  ConfigFetchResponse,
  ConsentResponse,
  DeviceStart,
  DeviceToken,
  LeaderboardQuery,
  LeaderboardResponse,
  LeaderboardRow,
  SubmitRequest,
  SubmitResponse,
  TraceUploadRequest,
  TraceUploadResponse,
} from "./types";

type Query = Record<string, string | number | boolean | undefined>;

export class ArenaClient {
  constructor(
    private transport: Transport,
    private token?: string,
  ) {}

  private async call<T>(method: string, path: string, opts: { body?: unknown; query?: Query } = {}): Promise<T> {
    const res = await this.transport.request(method, path, {
      body: opts.body,
      token: this.token,
      query: opts.query,
    });
    const payload = (await res.json().catch(() => undefined)) as unknown;
    if (res.status < 200 || res.status >= 300) {
      const msg =
        payload && typeof payload === "object" && "error" in payload
          ? String((payload as { error: unknown }).error)
          : `HTTP ${res.status}`;
      throw new ApiError(res.status, msg);
    }
    return payload as T;
  }

  startDevice() {
    return this.call<DeviceStart>("POST", "/auth/device");
  }
  pollDevice(device_code: string) {
    return this.call<DeviceToken>("POST", "/auth/device/token", { body: { device_code } });
  }
  catalog() {
    return this.call<CatalogResponse>("GET", "/benchmark/catalog");
  }
  submit(req: SubmitRequest) {
    return this.call<SubmitResponse>("POST", "/benchmark", { body: req });
  }
  detail(id: string) {
    return this.call<BenchmarkDetail>("GET", `/benchmark/${id}`);
  }
  async list(q: LeaderboardQuery): Promise<LeaderboardRow[]> {
    const query: Query = {
      username: q.username,
      model: q.model,
      uses_model: q.uses_model,
      harness: q.harness,
      harness_version: q.harness_version,
      variant: q.variant,
      instruction: q.instruction,
      agents: q.agents,
      order_by: q.order_by,
      limit: q.limit,
      offset: q.offset,
      asc: q.asc === undefined ? undefined : q.asc ? "true" : "false",
    };
    const env = await this.call<LeaderboardResponse>("GET", "/benchmark", { query });
    return env.rows;
  }
  fetchConfig(id: string) {
    return this.call<ConfigFetchResponse>("GET", `/benchmark/${id}/config`);
  }
  uploadTrace(req: TraceUploadRequest) {
    return this.call<TraceUploadResponse>("POST", "/traces", { body: req });
  }
  setConsent(share: boolean) {
    return this.call<ConsentResponse>("PATCH", "/auth/consent", { body: { share } });
  }
}
