import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { config, isS3Enabled } from './config.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const UPLOADS_DIR = path.join(__dirname, 'uploads');

let s3Client = null;
let bucketEnsured = false;

function getS3() {
  if (!s3Client) {
    s3Client = new S3Client({
      region: config.s3.region,
      ...(config.s3.endpoint ? { endpoint: config.s3.endpoint } : {}),
      forcePathStyle: config.s3.forcePathStyle,
      credentials: {
        accessKeyId: config.s3.accessKeyId,
        secretAccessKey: config.s3.secretAccessKey,
      },
    });
  }
  return s3Client;
}

export async function ensureS3Bucket() {
  if (!isS3Enabled() || bucketEnsured) return;
  const client = getS3();
  try {
    await client.send(new HeadBucketCommand({ Bucket: config.s3.bucket }));
    bucketEnsured = true;
  } catch {
    try {
      await client.send(new CreateBucketCommand({ Bucket: config.s3.bucket }));
      bucketEnsured = true;
    } catch (err) {
      if (err?.name === 'BucketAlreadyOwnedByYou' || err?.name === 'BucketAlreadyExists') {
        bucketEnsured = true;
      } else {
        throw err;
      }
    }
  }
}

/**
 * Dual-mode Object Storage:
 *  - S3 / RustFS / Cloudflare R2 / MinIO when S3_BUCKET + credentials are configured
 *  - Local disk (/uploads/...) for zero-config local dev
 */
export async function saveFloorPlanImage(buildingId, floorNum, dataUrl) {
  const match = /^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,(.+)$/i.exec(dataUrl || '');
  if (!match) {
    throw new Error('Invalid image payload. Please upload a PNG, JPG, WEBP, or SVG file.');
  }
  const rawMime = match[1].toLowerCase();
  const ext = rawMime === 'jpeg' ? 'jpg' : rawMime.replace('+xml', '');
  const contentType = `image/${rawMime}`;
  const buffer = Buffer.from(match[2], 'base64');
  const filename = `${buildingId}_f${floorNum}_${Date.now()}.${ext}`;

  if (isS3Enabled()) {
    await ensureS3Bucket();
    const key = `floors/${buildingId}/${filename}`;
    await getS3().send(
      new PutObjectCommand({
        Bucket: config.s3.bucket,
        Key: key,
        Body: buffer,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000',
      })
    );
    if (config.s3.publicUrl) {
      return `${config.s3.publicUrl}/${key}`;
    }
    return `/api/objects/${key}`;
  }

  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const filePath = path.join(UPLOADS_DIR, filename);
  fs.writeFileSync(filePath, buffer);
  return `/uploads/${filename}`;
}

export async function getStoredObject(key) {
  if (!isS3Enabled()) return null;
  const resp = await getS3().send(
    new GetObjectCommand({
      Bucket: config.s3.bucket,
      Key: key,
    })
  );
  return resp;
}

export async function publishMapSnapshot(buildingId, version, mapDoc) {
  if (!isS3Enabled()) return null;
  await ensureS3Bucket();
  const key = `maps/${buildingId}/v${version}.json`;
  await getS3().send(
    new PutObjectCommand({
      Bucket: config.s3.bucket,
      Key: key,
      Body: JSON.stringify(mapDoc),
      ContentType: 'application/json',
      CacheControl: 'public, max-age=60',
    })
  );
  if (config.s3.publicUrl) return `${config.s3.publicUrl}/${key}`;
  return `/api/objects/${key}`;
}
