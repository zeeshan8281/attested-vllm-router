import { z } from "zod";

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  GITHUB_CLIENT_ID: z.string().min(1),
  GITHUB_CLIENT_SECRET: z.string().min(1),
  INTERNAL_API_SECRET: z.string().min(1),
  AWS_REGION: z.string().min(1),
  OVERLAY_BUCKET: z.string().min(1),
  TRACES_RAW_BUCKET: z.string().min(1),
  QUEUE_URL_PREFIX: z.string().min(1),
  ANTHROPIC_API_KEY: z.string().min(1),
  TEMPLATE_REVISION: z.string().optional(),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  return EnvSchema.parse(source);
}
