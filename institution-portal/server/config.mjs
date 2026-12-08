export const config = {
  port: Number(process.env.PORT || 4000),
  jwtSecret: process.env.JWT_SECRET || 'navguide-dev-jwt-secret-change-in-production',
  jwtTtlSeconds: Number(process.env.JWT_TTL_SECONDS || 60 * 60 * 24 * 7),
  databaseUrl: process.env.DATABASE_URL || '',
  s3: {
    bucket: process.env.S3_BUCKET || '',
    region: process.env.S3_REGION || 'us-east-1',
    endpoint: process.env.S3_ENDPOINT || '',
    accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
    publicUrl: (process.env.S3_PUBLIC_URL || '').replace(/\/+$/, ''),
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
  },
  sosWebhookUrl: process.env.SOS_WEBHOOK_URL || '',
  corsOrigin: process.env.CORS_ORIGIN || '*',
};

export function isPostgresEnabled() {
  return Boolean(config.databaseUrl.trim());
}

export function isS3Enabled() {
  return Boolean(config.s3.bucket && config.s3.accessKeyId && config.s3.secretAccessKey);
}
