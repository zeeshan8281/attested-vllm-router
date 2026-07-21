import { scanConfig, type Finding } from "./tripwire";
import { callJudge, isBlocked, type Verdict } from "./judge";
import { loadLists } from "./lists";
import type { Config } from "./types";

interface Deps {
  apiKey: string;
  lists?: ReturnType<typeof loadLists>;
  judge?: (config: Config, opts: { apiKey: string }) => Promise<Verdict>;
}

export interface Screening {
  allowed: boolean;
  reason?: string;
  findings?: Finding[];
  verdict?: Verdict;
}

export async function screenSubmission(config: Config, deps: Deps): Promise<Screening> {
  const lists = deps.lists ?? loadLists();

  // 1. Static tripwire — the bright-line task-agnosticity rule. Hard block.
  const findings = scanConfig(config, lists);
  if (findings.length) {
    const matches = [...new Set(findings.map((f) => `${f.type}:${f.match}`))].join(", ");
    return { allowed: false, reason: `task-agnosticity: ${matches}`, findings };
  }

  // 2. Relaxed LLM judge — malicious / obfuscated / eval-targeting only.
  const judge = deps.judge ?? ((c, o) => callJudge(c, o));
  const verdict = await judge(config, { apiKey: deps.apiKey });
  if (isBlocked(verdict)) {
    return { allowed: false, reason: verdict.reasons.join("; ") || "judge: violation", verdict };
  }

  return { allowed: true, verdict };
}
