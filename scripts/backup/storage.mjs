import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  GetBucketOwnershipControlsCommand,
  GetBucketVersioningCommand,
  GetPublicAccessBlockCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, rm, stat } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";

export function createS3Client(config) {
  return new S3Client({
    region: config.awsRegion,
    ...(config.accessKeyId && config.secretAccessKey
      ? {
          credentials: {
            accessKeyId: config.accessKeyId,
            secretAccessKey: config.secretAccessKey,
          },
        }
      : {}),
    ...(config.endpoint
      ? { endpoint: config.endpoint, forcePathStyle: true }
      : {}),
    maxAttempts: config.retries + 1,
  });
}

export class BackupStorage {
  constructor(
    config,
    client = config.storageProvider === "s3"
      ? createS3Client(config)
      : undefined,
  ) {
    this.config = config;
    this.client = client;
    this.bucketChecked = false;
  }

  objectKey(backupId, filename) {
    return `${this.config.prefix}/${this.config.environmentId}/${backupId}/${filename}`;
  }

  async putFile(key, path, { backupId, sha256 }) {
    if (this.config.storageProvider === "local") {
      const target = this.localPath(key);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await copyFile(path, target, 1);
      return { objectKey: key, size: (await stat(target)).size, sha256 };
    }

    await this.assertProductionBucket();
    await this.assertAbsent(key);
    const size = (await stat(path)).size;
    if (size < this.config.partSizeBytes) {
      const body = createReadStream(path);
      try {
        await this.client.send(
          new PutObjectCommand({
            ...this.bucketArgs(),
            Key: key,
            Body: body,
            ContentLength: size,
            ContentType: "application/octet-stream",
            IfNoneMatch: "*",
            Metadata: { "backup-id": backupId, sha256 },
          }),
          { abortSignal: AbortSignal.timeout(this.config.uploadTimeoutMs) },
        );
      } finally {
        body.destroy();
      }
    } else {
      await this.putMultipart(key, path, size, { backupId, sha256 });
    }
    return { objectKey: key, size, sha256 };
  }

  async putJson(key, value, { backupId, sha256 }) {
    const body = Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
    if (this.config.storageProvider === "local") {
      const target = this.localPath(key);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      const { open } = await import("node:fs/promises");
      const handle = await open(target, "wx", 0o600);
      try {
        await handle.writeFile(body);
      } finally {
        await handle.close();
      }
      return { objectKey: key, size: body.length, sha256 };
    }
    await this.assertProductionBucket();
    await this.assertAbsent(key);
    await this.client.send(
      new PutObjectCommand({
        ...this.bucketArgs(),
        Key: key,
        Body: body,
        ContentLength: body.length,
        ContentType: "application/json",
        IfNoneMatch: "*",
        Metadata: { "backup-id": backupId, sha256 },
      }),
      { abortSignal: AbortSignal.timeout(this.config.uploadTimeoutMs) },
    );
    return { objectKey: key, size: body.length, sha256 };
  }

  async getJson(key) {
    if (this.config.storageProvider === "local")
      return JSON.parse(
        await (
          await import("node:fs/promises")
        ).readFile(this.localPath(key), "utf8"),
      );
    await this.assertProductionBucket();
    const response = await this.client.send(
      new GetObjectCommand(this.bucketArgs({ Key: key })),
      {
        abortSignal: AbortSignal.timeout(this.config.uploadTimeoutMs),
      },
    );
    return JSON.parse(await response.Body.transformToString());
  }

  async getFile(key, targetPath) {
    const target =
      this.config.storageProvider === "local" ? this.localPath(key) : undefined;
    if (target) {
      await mkdir(dirname(targetPath), { recursive: true, mode: 0o700 });
      await copyFile(target, targetPath, 1);
      return;
    }
    await this.assertProductionBucket();
    await mkdir(dirname(targetPath), { recursive: true, mode: 0o700 });
    const response = await this.client.send(
      new GetObjectCommand(this.bucketArgs({ Key: key })),
      {
        abortSignal: AbortSignal.timeout(this.config.uploadTimeoutMs),
      },
    );
    try {
      await pipeline(
        response.Body,
        createWriteStream(targetPath, { flags: "wx", mode: 0o600 }),
      );
    } catch (error) {
      await rm(targetPath, { force: true });
      throw error;
    }
  }

  async verifyFile(key, expected) {
    if (this.config.storageProvider === "local") {
      const path = this.localPath(key);
      const details = {
        ContentLength: (await stat(path)).size,
        Metadata: { "backup-id": expected.backupId, sha256: expected.sha256 },
      };
      return this.verifyDownloaded(path, details, expected);
    }
    await this.assertProductionBucket();
    const head = await this.client.send(
      new HeadObjectCommand(this.bucketArgs({ Key: key })),
      {
        abortSignal: AbortSignal.timeout(this.config.uploadTimeoutMs),
      },
    );
    if (
      head.ContentLength !== expected.size ||
      head.Metadata?.["backup-id"] !== expected.backupId ||
      head.Metadata?.sha256 !== expected.sha256
    ) {
      throw new Error("Remote backup object metadata verification failed");
    }
    const response = await this.client.send(
      new GetObjectCommand(this.bucketArgs({ Key: key })),
      {
        abortSignal: AbortSignal.timeout(this.config.uploadTimeoutMs),
      },
    );
    const hash = createHash("sha256");
    for await (const chunk of response.Body) hash.update(chunk);
    if (hash.digest("hex") !== expected.sha256)
      throw new Error("Remote backup object checksum verification failed");
    return { size: expected.size, sha256: expected.sha256 };
  }

  async list(prefix) {
    if (this.config.storageProvider === "local") {
      const { readdir } = await import("node:fs/promises");
      const base = this.localPath(prefix);
      try {
        const entries = await readdir(base, { withFileTypes: true });
        return entries
          .filter((entry) => entry.isDirectory())
          .map((entry) => `${prefix}/${entry.name}/manifest.json`);
      } catch {
        return [];
      }
    }
    await this.assertProductionBucket();
    const output = [];
    let continuationToken;
    do {
      const response = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.config.bucket,
          ...(this.config.expectedBucketOwner
            ? { ExpectedBucketOwner: this.config.expectedBucketOwner }
            : {}),
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
      );
      output.push(...(response.Contents || []).map((item) => item.Key));
      continuationToken = response.IsTruncated
        ? response.NextContinuationToken
        : undefined;
    } while (continuationToken);
    return output.filter((key) => key?.endsWith("/manifest.json"));
  }

  async putMultipart(key, path, size, { backupId, sha256 }) {
    await this.assertProductionBucket();
    const created = await this.client.send(
      new CreateMultipartUploadCommand({
        ...this.bucketArgs(),
        Key: key,
        ContentType: "application/octet-stream",
        Metadata: { "backup-id": backupId, sha256 },
      }),
      { abortSignal: AbortSignal.timeout(this.config.uploadTimeoutMs) },
    );
    const parts = [];
    try {
      const handle = await import("node:fs/promises").then(({ open }) =>
        open(path, "r"),
      );
      try {
        const count = Math.ceil(size / this.config.partSizeBytes);
        for (let index = 0; index < count; index += 1) {
          const length = Math.min(
            this.config.partSizeBytes,
            size - index * this.config.partSizeBytes,
          );
          const buffer = Buffer.allocUnsafe(length);
          const { bytesRead } = await handle.read(
            buffer,
            0,
            length,
            index * this.config.partSizeBytes,
          );
          if (bytesRead !== length)
            throw new Error("Backup artifact changed during upload");
          let response;
          for (let attempt = 0; attempt <= this.config.retries; attempt += 1) {
            try {
              response = await this.client.send(
                new UploadPartCommand({
                  ...this.bucketArgs(),
                  Key: key,
                  UploadId: created.UploadId,
                  PartNumber: index + 1,
                  Body: buffer,
                  ContentLength: length,
                }),
                {
                  abortSignal: AbortSignal.timeout(this.config.uploadTimeoutMs),
                },
              );
              break;
            } catch (error) {
              if (attempt === this.config.retries) throw error;
            }
          }
          parts.push({ PartNumber: index + 1, ETag: response.ETag });
          buffer.fill(0);
        }
      } finally {
        await handle.close();
      }
      await this.client.send(
        new CompleteMultipartUploadCommand({
          ...this.bucketArgs(),
          Key: key,
          UploadId: created.UploadId,
          MultipartUpload: { Parts: parts },
        }),
        { abortSignal: AbortSignal.timeout(this.config.uploadTimeoutMs) },
      );
    } catch (error) {
      try {
        await this.client.send(
          new AbortMultipartUploadCommand(
            this.bucketArgs({ Key: key, UploadId: created.UploadId }),
          ),
        );
      } catch {
        /* Preserve the original upload error; incomplete-upload lifecycle cleanup is an operator safeguard. */
      }
      throw error;
    }
  }

  async assertAbsent(key) {
    try {
      await this.client.send(
        new HeadObjectCommand(this.bucketArgs({ Key: key })),
      );
      throw new Error("Refusing to overwrite an existing backup object");
    } catch (error) {
      if (error.message === "Refusing to overwrite an existing backup object")
        throw error;
      if (
        error?.$metadata?.httpStatusCode !== 404 &&
        error?.name !== "NotFound" &&
        error?.name !== "NoSuchKey"
      )
        throw error;
    }
  }

  async verifyDownloaded(path, details, expected) {
    if (
      details.ContentLength !== expected.size ||
      details.Metadata["backup-id"] !== expected.backupId ||
      details.Metadata.sha256 !== expected.sha256
    ) {
      throw new Error("Backup object metadata verification failed");
    }
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    if (hash.digest("hex") !== expected.sha256)
      throw new Error("Backup object checksum verification failed");
    return { size: expected.size, sha256: expected.sha256 };
  }

  localPath(key) {
    const root = resolve(this.config.localDir);
    const target = resolve(root, key);
    const relativePath = relative(root, target);
    if (
      !relativePath ||
      relativePath === ".." ||
      relativePath.startsWith(`..${sep}`)
    )
      throw new Error("Backup local path escaped its configured directory");
    return target;
  }

  bucketArgs(extra = {}) {
    return {
      Bucket: this.config.bucket,
      ...(this.config.expectedBucketOwner
        ? { ExpectedBucketOwner: this.config.expectedBucketOwner }
        : {}),
      ...extra,
    };
  }

  async assertProductionBucket() {
    if (!this.config.production || this.bucketChecked) return;
    const access = await this.client.send(
      new GetPublicAccessBlockCommand(this.bucketArgs()),
    );
    const block = access.PublicAccessBlockConfiguration;
    if (
      !block?.BlockPublicAcls ||
      !block.IgnorePublicAcls ||
      !block.BlockPublicPolicy ||
      !block.RestrictPublicBuckets
    ) {
      throw new Error(
        "Recovery bucket public access block is not fully enabled",
      );
    }
    const versioning = await this.client.send(
      new GetBucketVersioningCommand(this.bucketArgs()),
    );
    if (versioning.Status !== "Enabled")
      throw new Error("Recovery bucket versioning is not enabled");
    const ownership = await this.client.send(
      new GetBucketOwnershipControlsCommand(this.bucketArgs()),
    );
    if (
      !ownership.OwnershipControls?.Rules?.some(
        (rule) => rule.ObjectOwnership === "BucketOwnerEnforced",
      )
    ) {
      throw new Error("Recovery bucket ownership controls are not enforced");
    }
    this.bucketChecked = true;
  }

  destroy() {
    this.client?.destroy();
  }
}
