import { SendMessageCommand, type SQSClient } from "@aws-sdk/client-sqs";

export interface JobMessage {
  submissionId: string;
  runId: string;
}

export interface JobQueue {
  enqueue(benchmarkName: string, job: JobMessage): Promise<void>;
}

export function makeSqsJobQueue(client: SQSClient, urlPrefix: string): JobQueue {
  return {
    async enqueue(benchmarkName, job) {
      await client.send(
        new SendMessageCommand({
          QueueUrl: `${urlPrefix}${benchmarkName}`,
          MessageBody: JSON.stringify(job),
        }),
      );
    },
  };
}
