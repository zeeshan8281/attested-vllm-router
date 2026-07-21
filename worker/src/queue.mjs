import { SQSClient, ReceiveMessageCommand, DeleteMessageCommand } from "@aws-sdk/client-sqs";

export async function pollOnce({ sqs, queueUrl, handle, deleteMessage, logger }) {
  const messages = await sqs.receive(queueUrl);
  let processed = 0;
  for (const m of messages) {
    let job;
    try {
      job = JSON.parse(m.Body);
    } catch (e) {
      logger.error(`skip unparseable message: ${e.message}`);
      await deleteMessage(m.ReceiptHandle); // poison JSON → drop, don't loop forever
      continue;
    }
    try {
      await handle(job);
      await deleteMessage(m.ReceiptHandle);
      processed += 1;
    } catch (e) {
      // Do NOT delete: SQS visibility timeout expires → redelivery → DLQ after maxReceiveCount.
      logger.error(`job ${job.runId} failed (will redrive): ${e.message}`);
    }
  }
  return processed;
}

function sdkSqs(region) {
  const client = new SQSClient({ region });
  return {
    async receive(queueUrl) {
      const out = await client.send(new ReceiveMessageCommand({
        QueueUrl: queueUrl, MaxNumberOfMessages: 1, WaitTimeSeconds: 20, VisibilityTimeout: 3600,
      }));
      return out.Messages ?? [];
    },
    async del(queueUrl, receiptHandle) {
      await client.send(new DeleteMessageCommand({ QueueUrl: queueUrl, ReceiptHandle: receiptHandle }));
    },
  };
}

export async function runLoop(env) {
  const client = sdkSqs(env.AWS_REGION);
  const { handleJob } = await import("./handle.mjs");
  const logger = { info: (m) => console.log(`[worker] ${m}`), error: (m) => console.error(`[worker] ${m}`) };
  let stop = false;
  process.on("SIGTERM", () => { stop = true; });
  process.on("SIGINT", () => { stop = true; });
  logger.info(`polling ${env.QUEUE_URL}`);
  while (!stop) {
    await pollOnce({
      sqs: { receive: (q) => client.receive(q) },
      queueUrl: env.QUEUE_URL,
      handle: (job) => handleJob(env, job),
      deleteMessage: (rh) => client.del(env.QUEUE_URL, rh),
      logger,
    });
  }
  logger.info("stopped");
}
