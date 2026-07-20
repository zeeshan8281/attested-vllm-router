import { PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";

export interface OverlayStore {
  putOverlay(
    contentHash: string,
    instruction: string,
    skills: Record<string, string>,
    agents: Record<string, string>,
  ): Promise<void>;
}

export function makeS3OverlayStore(client: S3Client, bucket: string): OverlayStore {
  return {
    async putOverlay(contentHash, instruction, skills, agents) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: `overlays/${contentHash}/instruction.md`,
          Body: instruction,
        }),
      );
      for (const [name, body] of Object.entries(skills)) {
        await client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: `overlays/${contentHash}/skills/${name}.md`,
            Body: body,
          }),
        );
      }
      for (const [name, body] of Object.entries(agents)) {
        await client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: `overlays/${contentHash}/agents/${name}.md`,
            Body: body,
          }),
        );
      }
    },
  };
}
