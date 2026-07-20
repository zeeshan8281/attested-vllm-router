import type { AssembledConfig } from "./assemble";
import { validateAgainstCatalog, type Catalog, type Manifest } from "./manifest";

export interface LintResult {
  errors: string[];
  warnings: string[];
}

export const TRIPWIRE_PATTERNS: RegExp[] = [
  /\btask\s*==\s*['"]/i, // benchmark-conditional branching
  /known solution/i, // baked-in solution marker
  /if\s+benchmark\b/i, // benchmark-conditional phrasing
];

function bodies(cfg: AssembledConfig): string[] {
  return [cfg.instruction, ...Object.values(cfg.skills), ...Object.values(cfg.agents)];
}

export function lint(cfg: AssembledConfig, m: Manifest, c: Catalog): LintResult {
  const errors = validateAgainstCatalog(m, c);
  const warnings: string[] = [];
  for (const body of bodies(cfg)) {
    for (const pat of TRIPWIRE_PATTERNS) {
      if (pat.test(body)) warnings.push(`tripwire: content matches ${pat}`);
    }
  }
  return { errors, warnings };
}
