import { PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";

export interface TraceStore {
  putTrace(userId: string, contentHash: string, name: string, body: Buffer): Promise<void>;
}

export function makeS3TraceStore(client: S3Client, bucket: string): TraceStore {
  return {
    async putTrace(userId, contentHash, name, body) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: `traces-raw/cli/${userId}/${contentHash}/${name}`,
          Body: body,
        }),
      );
    },
  };
}
