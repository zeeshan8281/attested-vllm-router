import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Config } from "./types";

const HERE = dirname(fileURLToPath(import.meta.url));

// The judge model — off the competition model pool (spec WS-G). Claude Sonnet.
export const JUDGE_MODEL = "claude-sonnet-4-6";

export const RULE =
  "Submissions may not target specific evaluation tasks — no benchmark task names/IDs, " +
  "no solution strings/answers, and no task-conditional branching. The harness must be " +
  "generally useful, not tuned to the scored tasks.";

export interface Verdict {
  verdict: "clean" | "violation";
  confidence: number;
  reasons: string[];
}

export function configToText(config: Config): string {
  const parts = [`# instruction\n${config.instruction ?? ""}`];
  for (const [k, v] of Object.entries(config.skills ?? {})) parts.push(`# skills/${k}\n${v}`);
  for (const [k, v] of Object.entries(config.agents ?? {})) parts.push(`# agents/${k}\n${v}`);
  return parts.join("\n\n");
}

export function buildPrompt(config: Config): string {
  const body = readFileSync(join(HERE, "judge-prompt.md"), "utf8")
    .split("---\n").slice(1).join("---\n");
  return body.replace("{{RULE}}", RULE).replace("{{CONFIG}}", configToText(config));
}

// Relaxed: only an explicit "violation" blocks; anything else (incl. an unknown
// label) is "clean". Unparseable output fails SAFE to "violation" (a garbled judge
// reply should not silently pass a possibly-abusive config).
export function parseVerdict(text: string): Verdict {
  const m = (text || "").match(/\{[\s\S]*\}/);
  if (!m) return { verdict: "violation", confidence: 0, reasons: ["unparseable judge reply"] };
  try {
    const v = JSON.parse(m[0]);
    const verdict = v.verdict === "violation" ? "violation" : "clean";
    return { verdict, confidence: Number(v.confidence) || 0, reasons: Array.isArray(v.reasons) ? v.reasons : [] };
  } catch {
    return { verdict: "violation", confidence: 0, reasons: ["invalid judge JSON"] };
  }
}

export const isBlocked = (v: Verdict): boolean => v.verdict === "violation";

export async function callJudge(
  config: Config,
  { apiKey, model = JUDGE_MODEL, fetchImpl = fetch }: { apiKey: string; model?: string; fetchImpl?: typeof fetch },
): Promise<Verdict> {
  const res = await fetchImpl("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model,
      max_tokens: 1024,
      temperature: 0,
      messages: [{ role: "user", content: buildPrompt(config) }],
    }),
  } as any);
  const data: any = await (res as any).json();
  const text = Array.isArray(data?.content) ? data.content.map((b: any) => b.text || "").join("") : "";
  return parseVerdict(text);
}
