const int = (value: string | undefined, fallback: number): number => {
  const parsed = parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export default () => ({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: int(process.env.PORT, 3000),
  apiGlobalPrefix: process.env.API_GLOBAL_PREFIX ?? 'api/v1',
  databaseUrl: process.env.DATABASE_URL,
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  /** Comma-separated absolute origins. Parsed/validated at configureApp — not Auth. */
  corsAllowedOrigins: process.env.CORS_ALLOWED_ORIGINS,
  auth: {
    jwtAccessSecret: process.env.JWT_ACCESS_SECRET ?? '',
    jwtAccessTtlSeconds: int(process.env.JWT_ACCESS_TTL_SECONDS, 900),
    sessionTtlDays: int(process.env.AUTH_SESSION_TTL_DAYS, 30),
    otpHmacSecret: process.env.OTP_HMAC_SECRET ?? '',
    otpTtlSeconds: int(process.env.OTP_TTL_SECONDS, 300),
    otpMaxAttempts: int(process.env.OTP_MAX_ATTEMPTS, 5),
    otpResendCooldownSeconds: int(process.env.OTP_RESEND_COOLDOWN_SECONDS, 60),
    otpMaxRequestsPerHour: int(process.env.OTP_MAX_REQUESTS_PER_HOUR, 5),
    otpMaxRequestsPerIpPerHour: int(
      process.env.OTP_MAX_REQUESTS_PER_IP_PER_HOUR,
      20,
    ),
    defaultCountry: process.env.AUTH_DEFAULT_COUNTRY ?? 'DZ',
    otpTransport: process.env.OTP_TRANSPORT ?? 'disabled',
    /** SMSSAK SMS OTP (OTP_TRANSPORT=smssak). Prefer SMSSAK_API_KEY_FILE. */
    smssakProjectId: process.env.SMSSAK_PROJECT_ID ?? '',
    smssakApiKey: process.env.SMSSAK_API_KEY ?? '',
    smssakApiKeyFile: process.env.SMSSAK_API_KEY_FILE ?? '',
    smssakSendOtpUrl: process.env.SMSSAK_SEND_OTP_URL ?? '',
    smssakVerifyOtpUrl: process.env.SMSSAK_VERIFY_OTP_URL ?? '',
    otpSmsDefaultLocale: process.env.OTP_SMS_DEFAULT_LOCALE ?? 'fr',
    otpSmsTimeoutMs: int(process.env.OTP_SMS_TIMEOUT_MS, 10_000),
    otpSmsAllowlist: process.env.OTP_SMS_ALLOWLIST ?? '',
    trustProxy: process.env.AUTH_TRUST_PROXY === 'true',
    redisKeyPrefix: process.env.AUTH_REDIS_PREFIX ?? 'auth:',
    sessionCacheTtlSeconds: int(process.env.AUTH_SESSION_CACHE_TTL_SECONDS, 15),
    permissionCacheTtlSeconds: int(
      process.env.AUTH_PERMISSION_CACHE_TTL_SECONDS,
      15,
    ),
    adminPasswordMaxFails: int(process.env.AUTH_ADMIN_PASSWORD_MAX_FAILS, 8),
    adminPasswordFailWindowSec: int(
      process.env.AUTH_ADMIN_PASSWORD_FAIL_WINDOW_SEC,
      900,
    ),
  },
  matching: {
    locationMaxAgeMs: int(process.env.MATCHING_LOCATION_MAX_AGE_MS, 45_000),
    pickupRadiusMeters: int(process.env.MATCHING_PICKUP_RADIUS_METERS, 5000),
    candidateLimit: int(process.env.MATCHING_CANDIDATE_LIMIT, 20),
    offerTimeoutMs: int(process.env.MATCHING_OFFER_TIMEOUT_MS, 30_000),
    retryDelayMs: int(process.env.MATCHING_RETRY_DELAY_MS, 15_000),
    recoveryIntervalMs: int(process.env.MATCHING_RECOVERY_INTERVAL_MS, 15_000),
    recoveryBatchSize: int(process.env.MATCHING_RECOVERY_BATCH_SIZE, 50),
    redisKeyPrefix: process.env.MATCHING_REDIS_PREFIX ?? 'matching:',
    bullPrefix: process.env.MATCHING_BULL_PREFIX ?? 'bull:matching',
  },
  notifications: {
    recoveryIntervalMs: int(
      process.env.NOTIFICATIONS_RECOVERY_INTERVAL_MS,
      30_000,
    ),
    recoveryBatchSize: int(process.env.NOTIFICATIONS_RECOVERY_BATCH_SIZE, 50),
    recoveryLookbackMs: int(
      process.env.NOTIFICATIONS_RECOVERY_LOOKBACK_MS,
      86_400_000,
    ),
  },
  push: {
    provider: process.env.PUSH_PROVIDER ?? 'disabled',
    fcmProjectId: process.env.FCM_PROJECT_ID ?? '',
    fcmServiceAccountFile: process.env.FCM_SERVICE_ACCOUNT_FILE ?? '',
    /** Non-production only (local contract stub). Ignored in production. */
    fcmApiBaseUrl: process.env.FCM_API_BASE_URL ?? '',
    requestTimeoutMs: int(process.env.PUSH_REQUEST_TIMEOUT_MS, 10_000),
    sendMaxAttempts: int(process.env.PUSH_SEND_MAX_ATTEMPTS, 5),
    sendBackoffMs: int(process.env.PUSH_SEND_BACKOFF_MS, 2_000),
    pendingSweepMinAgeMs: int(
      process.env.PUSH_PENDING_SWEEP_MIN_AGE_MS,
      60_000,
    ),
  },
  payments: {
    provider: process.env.PAYMENT_PROVIDER ?? '',
    returnUrl: process.env.PAYMENT_RETURN_URL ?? '',
    cancelUrl: process.env.PAYMENT_CANCEL_URL ?? '',
    webhookUrl: process.env.PAYMENT_WEBHOOK_URL ?? '',
    testWebhookSecret: process.env.PAYMENT_TEST_WEBHOOK_SECRET ?? '',
    chargilySecretKey: process.env.CHARGILY_SECRET_KEY ?? '',
    chargilyMode: process.env.CHARGILY_MODE ?? '',
    chargilyLocale: process.env.CHARGILY_LOCALE ?? 'ar',
  },
  driverDelivery: {
    pickupRadiusMeters: int(
      process.env.DRIVER_DELIVERY_PICKUP_RADIUS_METERS,
      300,
    ),
    dropoffRadiusMeters: int(
      process.env.DRIVER_DELIVERY_DROPOFF_RADIUS_METERS,
      300,
    ),
  },
  tracking: {
    locationTtlMs: int(process.env.TRACKING_LOCATION_TTL_MS, 600_000),
    // Customer LIVE vs STALE freshness (independent of matching offer eligibility).
    locationMaxAgeMs: int(
      process.env.TRACKING_LOCATION_MAX_AGE_MS,
      int(process.env.MATCHING_LOCATION_MAX_AGE_MS, 45_000),
    ),
    authRevalidationIntervalMs: int(
      process.env.TRACKING_AUTH_REVALIDATION_INTERVAL_MS,
      15_000,
    ),
    staleCleanupIntervalMs: int(
      process.env.TRACKING_STALE_CLEANUP_INTERVAL_MS,
      30_000,
    ),
    staleCleanupMaxAgeMs: int(
      process.env.TRACKING_STALE_CLEANUP_MAX_AGE_MS,
      300_000,
    ),
    staleCleanupBatchSize: int(
      process.env.TRACKING_STALE_CLEANUP_BATCH_SIZE,
      100,
    ),
    minUpdateIntervalMs: int(process.env.TRACKING_MIN_UPDATE_INTERVAL_MS, 1000),
    redisKeyPrefix: process.env.TRACKING_REDIS_PREFIX ?? 'tracking:',
    socketAdapterPrefix:
      process.env.TRACKING_SOCKET_ADAPTER_PREFIX ?? 'socket.io:tracking',
  },
  recipientPresence: {
    sessionTtlMs: int(process.env.RECIPIENT_PRESENCE_SESSION_TTL_MS, 900_000),
    locationMaxAgeMs: int(
      process.env.RECIPIENT_PRESENCE_LOCATION_MAX_AGE_MS,
      45_000,
    ),
    locationTtlMs: int(process.env.RECIPIENT_PRESENCE_LOCATION_TTL_MS, 120_000),
    minUpdateIntervalMs: int(
      process.env.RECIPIENT_PRESENCE_MIN_UPDATE_INTERVAL_MS,
      1000,
    ),
    maxAccuracyMeters: int(
      process.env.RECIPIENT_PRESENCE_MAX_ACCURACY_METERS,
      100,
    ),
    redisKeyPrefix:
      process.env.RECIPIENT_PRESENCE_REDIS_PREFIX ?? 'recipient-presence:',
  },
  storage: {
    uploadsEnabled: process.env.STORAGE_UPLOADS_ENABLED !== 'false',
    driver: process.env.STORAGE_DRIVER ?? 'local',
    localRoot: process.env.STORAGE_LOCAL_ROOT ?? '',
    redisKeyPrefix: process.env.STORAGE_REDIS_PREFIX ?? 'storage:',
    pendingUploadTtlSeconds: int(
      process.env.STORAGE_PENDING_UPLOAD_TTL_SECONDS,
      3600,
    ),
    pendingCleanupIntervalMs: int(
      process.env.STORAGE_PENDING_CLEANUP_INTERVAL_MS,
      60_000,
    ),
    pendingCleanupBatchSize: int(
      process.env.STORAGE_PENDING_CLEANUP_BATCH_SIZE,
      50,
    ),
    malwareScanRequired: process.env.STORAGE_MALWARE_SCAN_REQUIRED === 'true',
    malwareScannerDriver:
      process.env.STORAGE_MALWARE_SCANNER_DRIVER ?? 'unavailable',
    clamav: {
      host: process.env.STORAGE_CLAMAV_HOST ?? '127.0.0.1',
      port: int(process.env.STORAGE_CLAMAV_PORT, 3310),
      connectTimeoutMs: int(
        process.env.STORAGE_CLAMAV_CONNECT_TIMEOUT_MS,
        3000,
      ),
      scanTimeoutMs: int(process.env.STORAGE_CLAMAV_SCAN_TIMEOUT_MS, 30_000),
    },
    s3: {
      endpoint:
        process.env.STORAGE_S3_ENDPOINT ?? process.env.S3_ENDPOINT ?? '',
      region: process.env.STORAGE_S3_REGION ?? process.env.S3_REGION ?? '',
      bucket: process.env.STORAGE_S3_BUCKET ?? process.env.S3_BUCKET ?? '',
      accessKeyId:
        process.env.STORAGE_S3_ACCESS_KEY_ID ??
        process.env.S3_ACCESS_KEY_ID ??
        '',
      secretAccessKey:
        process.env.STORAGE_S3_SECRET_ACCESS_KEY ??
        process.env.S3_SECRET_ACCESS_KEY ??
        '',
      forcePathStyle:
        (process.env.STORAGE_S3_FORCE_PATH_STYLE ?? 'true') !== 'false',
    },
  },
  maps: {
    googleApiKey: process.env.GOOGLE_MAPS_API_KEY ?? '',
    /** Server-only Geoapify Routing. Never dart-define or return to clients. */
    geoapifyApiKey: process.env.GEOAPIFY_API_KEY ?? '',
  },
});
