import { parse as parseToml } from "@iarna/toml";
import { z } from "zod";

export class ManifestError extends Error {}

const ManifestSchema = z.object({
  target: z.object({
    benchmark: z.string().min(1),
    variant: z.string().min(1),
    harness: z.string().min(1),
    harness_version: z.string().min(1),
    provider: z.string().min(1),
    model: z.string().min(1),
  }),
  entry: z.object({
    name: z.string().min(1),
    description: z.string().min(1),
  }),
});

export type Manifest = z.infer<typeof ManifestSchema>;

export interface Catalog {
  benchmarks: string[];
  variants: Record<string, string[]>;
  models: string[];
  harnesses: string[];
}

export function parseManifest(toml: string): Manifest {
  let raw: unknown;
  try {
    raw = parseToml(toml);
  } catch (e) {
    throw new ManifestError(`arena.toml is not valid TOML: ${(e as Error).message}`);
  }
  const parsed = ManifestSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new ManifestError(`arena.toml invalid at ${first.path.join(".")}: ${first.message}`);
  }
  return parsed.data;
}

export function validateAgainstCatalog(m: Manifest, c: Catalog): string[] {
  const errs: string[] = [];
  if (!c.benchmarks.includes(m.target.benchmark)) {
    errs.push(`unknown benchmark: ${m.target.benchmark}`);
  } else {
    const variants = c.variants[m.target.benchmark] ?? [];
    if (!variants.includes(m.target.variant)) {
      errs.push(`variant not offered by ${m.target.benchmark}: ${m.target.variant}`);
    }
  }
  if (!c.models.includes(m.target.model)) errs.push(`unknown model: ${m.target.model}`);
  if (!c.harnesses.includes(m.target.harness)) errs.push(`unknown harness: ${m.target.harness}`);
  return errs;
}
