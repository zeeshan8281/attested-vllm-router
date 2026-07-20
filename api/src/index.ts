import { S3Client } from "@aws-sdk/client-s3";
import { SQSClient } from "@aws-sdk/client-sqs";
import { buildApp } from "./app";
import { loadEnv } from "./env";
import { createDb } from "./db";
import { makeS3OverlayStore } from "./services/s3";
import { makeS3TraceStore } from "./services/trace";
import { makeSqsJobQueue } from "./services/sqs";

const env = loadEnv();
const { db } = createDb(env.DATABASE_URL);
const s3 = new S3Client({ region: env.AWS_REGION });
const sqs = new SQSClient({ region: env.AWS_REGION });

const app = buildApp({
  db,
  env,
  overlays: makeS3OverlayStore(s3, env.OVERLAY_BUCKET),
  traces: makeS3TraceStore(s3, env.TRACES_RAW_BUCKET),
  queue: makeSqsJobQueue(sqs, env.QUEUE_URL_PREFIX),
});

const port = Number(process.env.PORT ?? 8080);
Bun.serve({ port, fetch: app.fetch });
console.log(`arena api listening on :${port}`);
