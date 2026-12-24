import crypto from "node:crypto";
import path from "path";
import { z } from "zod";

const stringBool = (defaultValue: string) =>
  z
    .string()
    .prefault(defaultValue)
    .refine((s) => s === "true" || s === "false")
    .transform((s) => s === "true");

/**
 * `NO_COLOR` follows the https://no-color.org convention, not this codebase's
 * strict true/false wording: the variable means "disable colour" whenever it
 * is present and non-empty, whatever its value. Tooling, CI images and
 * terminals routinely export `NO_COLOR=1`, which `stringBool` rejects — and
 * because the whole schema is parsed at import time, that turned an everyday
 * environment variable into a hard startup failure for the web app (and the
 * workers) with an opaque ZodError.
 */
const noColorBool = z
  .string()
  .optional()
  .transform((s) => s !== undefined && s !== "");

const optionalStringBool = () =>
  z
    .string()
    .refine((s) => s === "true" || s === "false")
    .transform((s) => s === "true")
    .optional();

// Only asymmetric algorithms are supported here because ID tokens are verified
// against the provider's JWKS. Do not add "none" or symmetric HS* algorithms.
const oauthIdTokenSignedResponseAlg = z.enum([
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
  "ES256",
  "ES384",
  "ES512",
  "EdDSA",
]);

const allEnv = z.object({
  PORT: z.coerce.number().default(3000),
  WORKERS_HOST: z.string().default("127.0.0.1"),
  WORKERS_PORT: z.coerce.number().default(0),
  WORKERS_ENABLED_WORKERS: z
    .string()
    .prefault("")
    .transform((val) =>
      val
        .split(",")
        .map((w) => w.trim())
        .filter((w) => w),
    ),
  WORKERS_DISABLED_WORKERS: z
    .string()
    .prefault("")
    .transform((val) =>
      val
        .split(",")
        .map((w) => w.trim())
        .filter((w) => w),
    ),
  API_URL: z.string().url().default("http://localhost:3000"),
  NEXTAUTH_URL: z
    .string()
    .url()
    .prefault("http://localhost:3000")
    .transform((s) => s.replace(/\/+$/, "")),
  NEXTAUTH_SECRET: z.string().optional(),
  DISABLE_SIGNUPS: stringBool("false"),
  DISABLE_PASSWORD_AUTH: stringBool("false"),
  OAUTH_AUTO_REDIRECT: stringBool("false"),
  OAUTH_ALLOW_DANGEROUS_EMAIL_ACCOUNT_LINKING: stringBool("false"),
  OAUTH_WELLKNOWN_URL: z.string().url().optional(),
  OAUTH_CLIENT_SECRET: z.string().optional(),
  OAUTH_CLIENT_ID: z.string().optional(),
  OAUTH_ID_TOKEN_SIGNED_RESPONSE_ALG: oauthIdTokenSignedResponseAlg.optional(),
  OAUTH_TIMEOUT: z.coerce.number().optional().default(3500),
  OAUTH_SCOPE: z.string().default("openid email profile"),
  OAUTH_PROVIDER_NAME: z.string().default("Custom Provider"),
  TURNSTILE_SITE_KEY: z.string().optional(),
  TURNSTILE_SECRET_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().url().optional(),
  OPENAI_PROXY_URL: z.string().url().optional(),
  OPENAI_TIMEOUT_SEC: z.coerce.number().positive().optional(),
  OPENAI_SERVICE_TIER: z.enum(["auto", "default", "flex"]).optional(),
  OPENAI_REASONING_EFFORT: z
    .enum(["none", "minimal", "low", "medium", "high", "xhigh"])
    .optional(),
  OLLAMA_BASE_URL: z.string().url().optional(),
  OLLAMA_KEEP_ALIVE: z.string().optional(),
  CHAT_ENABLED: stringBool("false"),
  CHAT_MODEL: z.string().optional(),
  SEMANTIC_SEARCH_ENABLED: stringBool("true"),
  INFERENCE_JOB_TIMEOUT_SEC: z.coerce.number().default(30),
  INFERENCE_FETCH_TIMEOUT_SEC: z.coerce.number().default(300),
  INFERENCE_TEXT_MODEL: z.string().default("gpt-5.6-luna"),
  INFERENCE_IMAGE_MODEL: z.string().default("gpt-4o-mini"),
  EMBEDDING_ENABLE_AUTO_INDEXING: optionalStringBool(),
  EMBEDDING_OPENAI_API_KEY: z.string().optional(),
  EMBEDDING_OPENAI_BASE_URL: z.string().url().optional(),
  EMBEDDING_TEXT_MODEL: z.string().default("text-embedding-3-small"),
  EMBEDDING_TEXT_MODEL_DIMENSION_OVERRIDE: z.coerce
    .number()
    .int()
    .positive()
    .optional(),
  EMBEDDING_DIMENSIONS: z.coerce.number().default(1536),
  EMBEDDING_CONTEXT_LENGTH: z.coerce.number().int().positive().default(8000),
  EMBEDDING_NUM_WORKERS: z.coerce.number().default(1),
  EMBEDDING_JOB_TIMEOUT_SEC: z.coerce.number().default(60),
  INFERENCE_CONTEXT_LENGTH: z.coerce.number().default(2048),
  INFERENCE_MAX_OUTPUT_TOKENS: z.coerce.number().default(2048),
  INFERENCE_USE_MAX_COMPLETION_TOKENS: optionalStringBool(),
  INFERENCE_SUPPORTS_STRUCTURED_OUTPUT: optionalStringBool(),
  INFERENCE_OUTPUT_SCHEMA: z
    .enum(["structured", "json", "plain"])
    .default("structured"),
  INFERENCE_ENABLE_AUTO_TAGGING: stringBool("true"),
  INFERENCE_ENABLE_AUTO_SUMMARIZATION: stringBool("false"),
  INFERENCE_ENABLE_OBJECT_DETECTION: stringBool("true"),
  OCR_CACHE_DIR: z.string().optional(),
  OCR_LANGS: z
    .string()
    .prefault("eng")
    .transform((val) => val.split(",")),
  OCR_CONFIDENCE_THRESHOLD: z.coerce.number().default(50),
  OCR_USE_LLM: stringBool("false"),
  CRAWLER_HEADLESS_BROWSER: stringBool("true"),
  BROWSER_WEB_URL: z.string().optional(),
  BROWSER_WEBSOCKET_URL: z.string().optional(),
  BROWSER_CONNECT_ONDEMAND: stringBool("false"),
  BROWSER_COOKIE_PATH: z.string().optional(),
  CRAWLER_JOB_TIMEOUT_SEC: z.coerce.number().default(60),
  CRAWLER_NAVIGATE_TIMEOUT_SEC: z.coerce.number().default(30),
  CRAWLER_NUM_WORKERS: z.coerce.number().default(1),
  INFERENCE_NUM_WORKERS: z.coerce.number().default(1),
  SEARCH_NUM_WORKERS: z.coerce.number().default(1),
  SEARCH_JOB_TIMEOUT_SEC: z.coerce.number().default(30),
  WEBHOOK_NUM_WORKERS: z.coerce.number().default(1),
  ASSET_PREPROCESSING_NUM_WORKERS: z.coerce.number().default(1),
  ASSET_PREPROCESSING_JOB_TIMEOUT_SEC: z.coerce.number().default(60),
  RULE_ENGINE_NUM_WORKERS: z.coerce.number().default(1),
  CRAWLER_DOWNLOAD_BANNER_IMAGE: stringBool("true"),
  CRAWLER_STORE_SCREENSHOT: stringBool("true"),
  CRAWLER_FULL_PAGE_SCREENSHOT: stringBool("false"),
  CRAWLER_STORE_PDF: stringBool("false"),
  CRAWLER_FULL_PAGE_ARCHIVE: stringBool("false"),
  CRAWLER_VIDEO_DOWNLOAD: stringBool("false"),
  CRAWLER_VIDEO_DOWNLOAD_MAX_SIZE: z.coerce.number().default(50),
  CRAWLER_VIDEO_DOWNLOAD_TIMEOUT_SEC: z.coerce.number().default(10 * 60),
  CRAWLER_ENABLE_ADBLOCKER: stringBool("true"),
  CRAWLER_ENABLE_AUTOCONSENT: stringBool("true"),
  CRAWLER_YTDLP_ARGS: z
    .string()
    .prefault("")
    .transform((t) => t.split("%%").filter((a) => a)),

  // Authentication for sites that serve nothing to logged-out clients.
  // Instagram is the motivating case: it answers an anonymous request with an
  // empty media response, so a Reel yields neither a transcript nor audio to
  // transcribe until yt-dlp can present a session.
  //
  // A session cookie is a credential — it grants whatever the account can do,
  // and is not scoped to reading. Mount the file read-only, keep it 0600, and
  // use a disposable account made for this purpose — never a personal one.
  // Platforms rate-limit and action-block accounts they associate with
  // automated fetching, up to and including a suspension warning on the
  // account whose cookies are used; this has happened in practice at
  // ordinary crawl volumes, not just under heavy abuse.
  CRAWLER_YTDLP_COOKIES_FILE: z.string().optional(),
  // Alternative to the file: read cookies straight out of a local browser
  // profile, e.g. "firefox" or "chrome:Default". Needs the browser's profile
  // directory readable by the worker, so it's mostly useful for bare-metal
  // installs rather than containers.
  CRAWLER_YTDLP_COOKIES_FROM_BROWSER: z.string().optional(),

  // Video transcripts. Independent of CRAWLER_VIDEO_DOWNLOAD: fetching a
  // subtitle track costs a few KB and a couple of seconds, where downloading
  // the video costs tens of MB and minutes, so wanting the text is not at all
  // the same as wanting the file.
  CRAWLER_VIDEO_TRANSCRIPT: stringBool("true"),
  CRAWLER_VIDEO_TRANSCRIPT_TIMEOUT_SEC: z.coerce.number().default(60),
  // Subtitle languages to try, in order, first match wins. Deliberately a
  // short ordered list rather than yt-dlp's glob syntax: `--sub-langs "en.*"`
  // expands to every regional and translated variant (en-orig, en-en,
  // en-de-DE, ...) and yt-dlp fetches them all, which trips YouTube's rate
  // limiter into HTTP 429 within a handful of bookmarks.
  CRAWLER_VIDEO_TRANSCRIPT_LANGS: z
    .string()
    .prefault("en,en-US,en-GB,de,de-DE")
    .transform((t) =>
      t
        .split(",")
        .map((l) => l.trim())
        .filter((l) => l),
    ),
  // Cap on how much transcript text is kept. Long videos otherwise blow past
  // the inference context window, and the summariser gets a truncated prompt
  // with no idea it was truncated.
  CRAWLER_VIDEO_TRANSCRIPT_MAX_CHARS: z.coerce.number().default(40000),

  // Speech recognition fallback, for video that has no subtitle track at all —
  // which is most short-form content (Reels, TikTok). Off unless a model is
  // configured, since it needs both binaries present and is far slower than
  // fetching captions.
  CRAWLER_ASR_ENABLED: stringBool("false"),
  // whisper.cpp (a compiled binary + a .bin model file you provide) is the
  // original backend. faster-whisper (CTranslate2, pip-installed, model
  // names auto-downloaded on first use) measured ~3-4x faster on CPU in
  // testing and needs no binary compilation, at the cost of a Python
  // dependency instead of a C++ one — pick whichever is already available.
  CRAWLER_ASR_BACKEND: z
    .enum(["whispercpp", "faster-whisper"])
    .default("whispercpp"),
  CRAWLER_ASR_BINARY: z.string().default("whisper-cli"),
  // Only used for the faster-whisper backend. Left as "python3" — the plain
  // interpreter on PATH — by default; point it at a venv's python if
  // faster-whisper shouldn't be installed system-wide.
  CRAWLER_ASR_PYTHON_BINARY: z.string().default("python3"),
  // whisper.cpp: a path to a .bin model file. faster-whisper: a model name
  // (e.g. "small", "base.en") that gets downloaded and cached on first use —
  // there's no file to point at ahead of time.
  CRAWLER_ASR_MODEL: z.string().optional(),
  CRAWLER_ASR_LANGUAGE: z.string().default("auto"),
  CRAWLER_ASR_TIMEOUT_SEC: z.coerce.number().default(15 * 60),
  // Refuse to transcribe very long audio: whisper.cpp on CPU runs at roughly
  // real-time, so an hour-long video would occupy the worker for an hour.
  CRAWLER_ASR_MAX_DURATION_SEC: z.coerce.number().default(20 * 60),

  CRAWLER_MONOLITH_TIMEOUT_SEC: z.coerce.number().default(5),
  CRAWLER_MONOLITH_ARGS: z
    .string()
    .prefault("")
    .transform((t) => t.split("%%").filter((a) => a)),
  CRAWLER_PARSER_MEM_LIMIT_MB: z.coerce.number().default(512),
  CRAWLER_PARSE_TIMEOUT_SEC: z.coerce.number().default(60),
  CRAWLER_SCREENSHOT_TIMEOUT_SEC: z.coerce.number().default(5),
  CRAWLER_IP_VALIDATION_DNS_RESOLVER_TIMEOUT_SEC: z.coerce.number().default(1),
  CRAWLER_DOMAIN_RATE_LIMIT_WINDOW_MS: z.coerce.number().min(1).optional(),
  CRAWLER_DOMAIN_RATE_LIMIT_MAX_REQUESTS: z.coerce.number().min(1).optional(),
  CRAWLER_PREFLIGHT_USER_AGENT: z.string().optional(),
  LOG_LEVEL: z.string().default("debug"),
  NO_COLOR: noColorBool,
  DEMO_MODE: stringBool("false"),
  DEMO_MODE_EMAIL: z.string().optional(),
  DEMO_MODE_PASSWORD: z.string().optional(),
  DATA_DIR: z.string().default(""),
  ASSETS_DIR: z.string().optional(),
  MAX_ASSET_SIZE_MB: z.coerce.number().default(50),
  HTML_CONTENT_SIZE_INLINE_THRESHOLD_BYTES: z.coerce.number().default(5 * 1024),
  INFERENCE_LANG: z.string().default("english"),
  WEBHOOK_TIMEOUT_SEC: z.coerce.number().default(5),
  WEBHOOK_RETRY_TIMES: z.coerce.number().int().min(0).default(3),
  MAX_RSS_FEEDS_PER_USER: z.coerce.number().default(1000),
  MAX_WEBHOOKS_PER_USER: z.coerce.number().default(100),
  // Legal
  TERMS_OF_SERVICE_URL: z.string().url().optional(),
  PRIVACY_POLICY_URL: z.string().url().optional(),

  // Build only flag
  SERVER_VERSION: z.string().optional(),
  CHANGELOG_VERSION: z.string().optional(),
  DISABLE_NEW_RELEASE_CHECK: stringBool("false"),

  // A flag to detect if the user is running in the old separete containers setup
  USING_LEGACY_SEPARATE_CONTAINERS: stringBool("false"),

  // Prometheus metrics configuration
  PROMETHEUS_AUTH_TOKEN: z.string().optional(),

  // Email configuration
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().optional().default(587),
  SMTP_SECURE: stringBool("false"),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.string().optional(),
  EMAIL_VERIFICATION_REQUIRED: stringBool("false"),

  // Asset storage configuration
  ASSET_STORE_S3_ENDPOINT: z.string().optional(),
  ASSET_STORE_S3_REGION: z.string().optional(),
  ASSET_STORE_S3_BUCKET: z.string().optional(),
  ASSET_STORE_S3_ACCESS_KEY_ID: z.string().optional(),
  ASSET_STORE_S3_SECRET_ACCESS_KEY: z.string().optional(),
  ASSET_STORE_S3_FORCE_PATH_STYLE: stringBool("false"),

  // Rate limiting configuration
  RATE_LIMITING_ENABLED: stringBool("false"),

  // Redis configuration
  REDIS_URL: z.string().url().optional(),

  // Stripe configuration
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_PUBLISHABLE_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_PRICE_ID: z.string().optional(),
  STRIPE_YEARLY_PRICE_ID: z.string().optional(),

  FREE_QUOTA_BOOKMARK_LIMIT: z.coerce.number().optional(),
  FREE_QUOTA_ASSET_SIZE_BYTES: z.coerce.number().optional(),
  FREE_BROWSER_CRAWLING_ENABLED: optionalStringBool(),
  PAID_QUOTA_BOOKMARK_LIMIT: z.coerce.number().optional(),
  PAID_QUOTA_ASSET_SIZE_BYTES: z.coerce.number().optional(),
  PAID_BROWSER_CRAWLING_ENABLED: optionalStringBool(),

  // Proxy configuration
  CRAWLER_HTTP_PROXY: z
    .string()
    .transform((val) =>
      val
        .split(",")
        .map((p) => p.trim())
        .filter((p) => p),
    )
    .optional(),
  CRAWLER_HTTPS_PROXY: z
    .string()
    .transform((val) =>
      val
        .split(",")
        .map((p) => p.trim())
        .filter((p) => p),
    )
    .optional(),
  CRAWLER_NO_PROXY: z
    .string()
    .transform((val) =>
      val
        .split(",")
        .map((p) => p.trim())
        .filter((p) => p),
    )
    .optional(),
  CRAWLER_ALLOWED_INTERNAL_HOSTNAMES: z
    .string()
    .transform((val) =>
      val
        .split(",")
        .map((p) => p.trim())
        .filter((p) => p),
    )
    .optional(),

  // Database configuration
  DB_WAL_MODE: stringBool("false"),

  // OpenTelemetry tracing configuration
  OTEL_TRACING_ENABLED: stringBool("false"),
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: z.string().url().optional(),
  OTEL_SERVICE_NAME: z.string().default("karakeep"),
  OTEL_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(1.0),

  // Event logging configuration
  EVENT_LOGS_ENABLED: stringBool("false"),
  OTEL_EVENT_LOGS_EXPORT_ENABLED: stringBool("false"),
  OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: z.string().url().optional(),
});

const serverConfigSchema = allEnv.transform((val, ctx) => {
  const obj = {
    port: val.PORT,
    workers: {
      host: val.WORKERS_HOST,
      port: val.WORKERS_PORT,
      enabledWorkers: val.WORKERS_ENABLED_WORKERS,
      disabledWorkers: val.WORKERS_DISABLED_WORKERS,
    },
    apiUrl: val.API_URL,
    publicUrl: val.NEXTAUTH_URL,
    publicApiUrl: `${val.NEXTAUTH_URL}/api`,
    signingSecret: () => {
      if (!val.NEXTAUTH_SECRET) {
        throw new Error("NEXTAUTH_SECRET is not set");
      }
      return val.NEXTAUTH_SECRET;
    },
    auth: {
      disableSignups: val.DISABLE_SIGNUPS,
      disablePasswordAuth: val.DISABLE_PASSWORD_AUTH,
      emailVerificationRequired: val.EMAIL_VERIFICATION_REQUIRED,
      oauth: {
        autoRedirect: val.OAUTH_AUTO_REDIRECT,
        allowDangerousEmailAccountLinking:
          val.OAUTH_ALLOW_DANGEROUS_EMAIL_ACCOUNT_LINKING,
        wellKnownUrl: val.OAUTH_WELLKNOWN_URL,
        clientSecret: val.OAUTH_CLIENT_SECRET,
        clientId: val.OAUTH_CLIENT_ID,
        idTokenSignedResponseAlg: val.OAUTH_ID_TOKEN_SIGNED_RESPONSE_ALG,
        scope: val.OAUTH_SCOPE,
        name: val.OAUTH_PROVIDER_NAME,
        timeout: val.OAUTH_TIMEOUT,
      },
      turnstile: {
        enabled: val.TURNSTILE_SITE_KEY !== undefined,
        siteKey: val.TURNSTILE_SITE_KEY,
        secretKey: val.TURNSTILE_SECRET_KEY,
      },
    },
    email: {
      smtp: val.SMTP_HOST
        ? {
            host: val.SMTP_HOST,
            port: val.SMTP_PORT,
            secure: val.SMTP_SECURE,
            user: val.SMTP_USER,
            password: val.SMTP_PASSWORD,
            from: val.SMTP_FROM,
          }
        : undefined,
    },
    inference: {
      isConfigured: !!val.OPENAI_API_KEY || !!val.OLLAMA_BASE_URL,
      numWorkers: val.INFERENCE_NUM_WORKERS,
      jobTimeoutSec: val.INFERENCE_JOB_TIMEOUT_SEC,
      fetchTimeoutSec: val.INFERENCE_FETCH_TIMEOUT_SEC,
      openAIApiKey: val.OPENAI_API_KEY,
      openAIBaseUrl: val.OPENAI_BASE_URL,
      openAIProxyUrl: val.OPENAI_PROXY_URL,
      openAITimeoutSec: val.OPENAI_TIMEOUT_SEC,
      openAIServiceTier: val.OPENAI_SERVICE_TIER,
      openAIReasoningEffort: val.OPENAI_REASONING_EFFORT,
      ollamaBaseUrl: val.OLLAMA_BASE_URL,
      ollamaKeepAlive: val.OLLAMA_KEEP_ALIVE,
      chatModel: val.CHAT_MODEL ?? val.INFERENCE_TEXT_MODEL,
      textModel: val.INFERENCE_TEXT_MODEL,
      imageModel: val.INFERENCE_IMAGE_MODEL,
      inferredTagLang: val.INFERENCE_LANG,
      contextLength: val.INFERENCE_CONTEXT_LENGTH,
      maxOutputTokens: val.INFERENCE_MAX_OUTPUT_TOKENS,
      // The new default model (5.6 series) requires this being set to true.
      // So if someone explicitly sets it to false, we'll respect that. If
      // someone using the default openai based configuration, we'll default
      // to true.
      useMaxCompletionTokens:
        val.INFERENCE_USE_MAX_COMPLETION_TOKENS !== undefined
          ? val.INFERENCE_USE_MAX_COMPLETION_TOKENS
          : !val.OLLAMA_BASE_URL && !val.OPENAI_BASE_URL && !!val.OPENAI_API_KEY
            ? true
            : false,
      outputSchema:
        val.INFERENCE_SUPPORTS_STRUCTURED_OUTPUT !== undefined
          ? val.INFERENCE_SUPPORTS_STRUCTURED_OUTPUT
            ? ("structured" as const)
            : ("plain" as const)
          : val.INFERENCE_OUTPUT_SCHEMA,
      enableAutoTagging: val.INFERENCE_ENABLE_AUTO_TAGGING,
      enableAutoSummarization: val.INFERENCE_ENABLE_AUTO_SUMMARIZATION,
      enableObjectDetection: val.INFERENCE_ENABLE_OBJECT_DETECTION,
    },
    chat: {
      enabled: val.CHAT_ENABLED,
    },
    experimentalFeatures: {
      semanticSearch: val.SEMANTIC_SEARCH_ENABLED,
    },
    embedding: {
      isConfigured:
        !!val.OPENAI_API_KEY ||
        !!val.OLLAMA_BASE_URL ||
        !!val.EMBEDDING_OPENAI_BASE_URL,
      enableAutoIndexing:
        val.EMBEDDING_ENABLE_AUTO_INDEXING === undefined
          ? // Enabled by default if using the default inference configuration (based on OpenAI models)
            !val.OLLAMA_BASE_URL && !val.OPENAI_BASE_URL && !!val.OPENAI_API_KEY
          : val.EMBEDDING_ENABLE_AUTO_INDEXING,
      openAIApiKey: val.EMBEDDING_OPENAI_API_KEY,
      openAIBaseUrl: val.EMBEDDING_OPENAI_BASE_URL,
      textModel: val.EMBEDDING_TEXT_MODEL,
      textModelDimensionOverride: val.EMBEDDING_TEXT_MODEL_DIMENSION_OVERRIDE,
      dimensions: val.EMBEDDING_DIMENSIONS,
      contextLength: val.EMBEDDING_CONTEXT_LENGTH,
      numWorkers: val.EMBEDDING_NUM_WORKERS,
      jobTimeoutSec: val.EMBEDDING_JOB_TIMEOUT_SEC,
    },
    crawler: {
      numWorkers: val.CRAWLER_NUM_WORKERS,
      headlessBrowser: val.CRAWLER_HEADLESS_BROWSER,
      browserWebUrl: val.BROWSER_WEB_URL,
      browserWebSocketUrl: val.BROWSER_WEBSOCKET_URL,
      browserConnectOnDemand: val.BROWSER_CONNECT_ONDEMAND,
      browserCookiePath: val.BROWSER_COOKIE_PATH,
      jobTimeoutSec: val.CRAWLER_JOB_TIMEOUT_SEC,
      navigateTimeoutSec: val.CRAWLER_NAVIGATE_TIMEOUT_SEC,
      downloadBannerImage: val.CRAWLER_DOWNLOAD_BANNER_IMAGE,
      storeScreenshot: val.CRAWLER_STORE_SCREENSHOT,
      fullPageScreenshot: val.CRAWLER_FULL_PAGE_SCREENSHOT,
      storePdf: val.CRAWLER_STORE_PDF,
      fullPageArchive: val.CRAWLER_FULL_PAGE_ARCHIVE,
      downloadVideo: val.CRAWLER_VIDEO_DOWNLOAD,
      maxVideoDownloadSize: val.CRAWLER_VIDEO_DOWNLOAD_MAX_SIZE,
      downloadVideoTimeout: val.CRAWLER_VIDEO_DOWNLOAD_TIMEOUT_SEC,
      enableAdblocker: val.CRAWLER_ENABLE_ADBLOCKER,
      enableAutoconsent: val.CRAWLER_ENABLE_AUTOCONSENT,
      ytDlpArguments: val.CRAWLER_YTDLP_ARGS,
      ytDlpCookiesFile: val.CRAWLER_YTDLP_COOKIES_FILE,
      ytDlpCookiesFromBrowser: val.CRAWLER_YTDLP_COOKIES_FROM_BROWSER,
      videoTranscript: val.CRAWLER_VIDEO_TRANSCRIPT,
      videoTranscriptTimeoutSec: val.CRAWLER_VIDEO_TRANSCRIPT_TIMEOUT_SEC,
      videoTranscriptLangs: val.CRAWLER_VIDEO_TRANSCRIPT_LANGS,
      videoTranscriptMaxChars: val.CRAWLER_VIDEO_TRANSCRIPT_MAX_CHARS,
      asrEnabled: val.CRAWLER_ASR_ENABLED,
      asrBackend: val.CRAWLER_ASR_BACKEND,
      asrBinary: val.CRAWLER_ASR_BINARY,
      asrPythonBinary: val.CRAWLER_ASR_PYTHON_BINARY,
      asrModel: val.CRAWLER_ASR_MODEL,
      asrLanguage: val.CRAWLER_ASR_LANGUAGE,
      asrTimeoutSec: val.CRAWLER_ASR_TIMEOUT_SEC,
      asrMaxDurationSec: val.CRAWLER_ASR_MAX_DURATION_SEC,
      monolithTimeoutSec: val.CRAWLER_MONOLITH_TIMEOUT_SEC,
      monolithArguments: val.CRAWLER_MONOLITH_ARGS,
      parserMemLimitMb: val.CRAWLER_PARSER_MEM_LIMIT_MB,
      parseTimeoutSec: val.CRAWLER_PARSE_TIMEOUT_SEC,
      screenshotTimeoutSec: val.CRAWLER_SCREENSHOT_TIMEOUT_SEC,
      htmlContentSizeThreshold: val.HTML_CONTENT_SIZE_INLINE_THRESHOLD_BYTES,
      ipValidation: {
        dnsResolverTimeoutSec:
          val.CRAWLER_IP_VALIDATION_DNS_RESOLVER_TIMEOUT_SEC,
      },
      domainRatelimiting:
        val.CRAWLER_DOMAIN_RATE_LIMIT_WINDOW_MS !== undefined &&
        val.CRAWLER_DOMAIN_RATE_LIMIT_MAX_REQUESTS !== undefined
          ? {
              windowMs: val.CRAWLER_DOMAIN_RATE_LIMIT_WINDOW_MS,
              maxRequests: val.CRAWLER_DOMAIN_RATE_LIMIT_MAX_REQUESTS,
            }
          : null,
      preflightUserAgent: val.CRAWLER_PREFLIGHT_USER_AGENT,
    },
    ocr: {
      langs: val.OCR_LANGS,
      cacheDir: val.OCR_CACHE_DIR,
      confidenceThreshold: val.OCR_CONFIDENCE_THRESHOLD,
      useLLM: val.OCR_USE_LLM,
    },
    search: {
      numWorkers: val.SEARCH_NUM_WORKERS,
      jobTimeoutSec: val.SEARCH_JOB_TIMEOUT_SEC,
    },
    logLevel: val.LOG_LEVEL,
    logNoColor: val.NO_COLOR,
    demoMode: val.DEMO_MODE
      ? {
          email: val.DEMO_MODE_EMAIL,
          password: val.DEMO_MODE_PASSWORD,
        }
      : undefined,
    dataDir: val.DATA_DIR,
    assetsDir: val.ASSETS_DIR ?? path.join(val.DATA_DIR, "assets"),
    maxAssetSizeMb: val.MAX_ASSET_SIZE_MB,
    legal: {
      termsOfServiceUrl: val.TERMS_OF_SERVICE_URL,
      privacyPolicyUrl: val.PRIVACY_POLICY_URL,
    },
    serverVersion: val.SERVER_VERSION,
    changelogVersion: val.CHANGELOG_VERSION,
    disableNewReleaseCheck: val.DISABLE_NEW_RELEASE_CHECK,
    usingLegacySeparateContainers: val.USING_LEGACY_SEPARATE_CONTAINERS,
    webhook: {
      timeoutSec: val.WEBHOOK_TIMEOUT_SEC,
      retryTimes: val.WEBHOOK_RETRY_TIMES,
      numWorkers: val.WEBHOOK_NUM_WORKERS,
      maxWebhooksPerUser: val.MAX_WEBHOOKS_PER_USER,
    },
    feeds: {
      maxRssFeedsPerUser: val.MAX_RSS_FEEDS_PER_USER,
    },
    proxy: {
      httpProxy: val.CRAWLER_HTTP_PROXY,
      httpsProxy: val.CRAWLER_HTTPS_PROXY,
      noProxy: val.CRAWLER_NO_PROXY,
    },
    allowedInternalHostnames: val.CRAWLER_ALLOWED_INTERNAL_HOSTNAMES,
    assetPreprocessing: {
      numWorkers: val.ASSET_PREPROCESSING_NUM_WORKERS,
      jobTimeoutSec: val.ASSET_PREPROCESSING_JOB_TIMEOUT_SEC,
    },
    ruleEngine: {
      numWorkers: val.RULE_ENGINE_NUM_WORKERS,
    },
    assetStore: {
      type: val.ASSET_STORE_S3_ENDPOINT
        ? ("s3" as const)
        : ("filesystem" as const),
      s3: {
        endpoint: val.ASSET_STORE_S3_ENDPOINT,
        region: val.ASSET_STORE_S3_REGION,
        bucket: val.ASSET_STORE_S3_BUCKET,
        accessKeyId: val.ASSET_STORE_S3_ACCESS_KEY_ID,
        secretAccessKey: val.ASSET_STORE_S3_SECRET_ACCESS_KEY,
        forcePathStyle: val.ASSET_STORE_S3_FORCE_PATH_STYLE,
      },
    },
    prometheus: {
      metricsToken:
        val.PROMETHEUS_AUTH_TOKEN ?? crypto.randomBytes(64).toString("hex"),
    },
    rateLimiting: {
      enabled: val.RATE_LIMITING_ENABLED,
    },
    redis: {
      url: val.REDIS_URL,
    },
    stripe: {
      secretKey: val.STRIPE_SECRET_KEY,
      publishableKey: val.STRIPE_PUBLISHABLE_KEY,
      webhookSecret: val.STRIPE_WEBHOOK_SECRET,
      priceId: val.STRIPE_PRICE_ID,
      yearlyPriceId: val.STRIPE_YEARLY_PRICE_ID,
      isConfigured: !!val.STRIPE_SECRET_KEY && !!val.STRIPE_PUBLISHABLE_KEY,
    },
    quotas: {
      free: {
        bookmarkLimit: val.FREE_QUOTA_BOOKMARK_LIMIT ?? null,
        assetSizeBytes: val.FREE_QUOTA_ASSET_SIZE_BYTES ?? null,
        browserCrawlingEnabled: val.FREE_BROWSER_CRAWLING_ENABLED ?? null,
      },
      paid: {
        bookmarkLimit: val.PAID_QUOTA_BOOKMARK_LIMIT ?? null,
        assetSizeBytes: val.PAID_QUOTA_ASSET_SIZE_BYTES ?? null,
        browserCrawlingEnabled: val.PAID_BROWSER_CRAWLING_ENABLED ?? null,
      },
    },
    database: {
      walMode: val.DB_WAL_MODE,
    },
    tracing: {
      enabled: val.OTEL_TRACING_ENABLED,
      otlpTracesEndpoint: val.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
      serviceName: val.OTEL_SERVICE_NAME,
      sampleRate: val.OTEL_SAMPLE_RATE,
    },
    eventLogs: {
      enabled: val.EVENT_LOGS_ENABLED,
      otlpExport: {
        enabled: val.OTEL_EVENT_LOGS_EXPORT_ENABLED,
        endpoint: val.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT,
      },
    },
  };
  if (obj.auth.emailVerificationRequired && !obj.email.smtp) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "To enable email verification, SMTP settings must be configured",
      fatal: true,
    });
    return z.NEVER;
  }
  if (obj.auth.turnstile.enabled && !obj.auth.turnstile.secretKey) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        "TURNSTILE_SECRET_KEY is required when TURNSTILE_SITE_KEY is set",
      fatal: true,
    });
    return z.NEVER;
  }
  if (obj.eventLogs.otlpExport.enabled && !obj.eventLogs.otlpExport.endpoint) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT is required when OTEL_EVENT_LOGS_EXPORT_ENABLED is true",
      fatal: true,
    });
    return z.NEVER;
  }
  if (
    obj.embedding.textModelDimensionOverride !== undefined &&
    obj.embedding.textModelDimensionOverride !== obj.embedding.dimensions
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        "EMBEDDING_TEXT_MODEL_DIMENSION_OVERRIDE must match EMBEDDING_DIMENSIONS",
      path: ["EMBEDDING_TEXT_MODEL_DIMENSION_OVERRIDE"],
      fatal: true,
    });
    return z.NEVER;
  }
  return obj;
});

const serverConfig: Readonly<z.infer<typeof serverConfigSchema>> =
  serverConfigSchema.parse(process.env);

// Always explicitly pick up stuff from server config to avoid accidentally leaking stuff
export const clientConfig = {
  publicUrl: serverConfig.publicUrl,
  publicApiUrl: serverConfig.publicApiUrl,
  demoMode: serverConfig.demoMode,
  auth: {
    disableSignups: serverConfig.auth.disableSignups,
    disablePasswordAuth: serverConfig.auth.disablePasswordAuth,
    oauthAutoRedirect: serverConfig.auth.oauth.autoRedirect,
  },
  turnstile:
    serverConfig.auth.turnstile.enabled && serverConfig.auth.turnstile.siteKey
      ? {
          siteKey: serverConfig.auth.turnstile.siteKey,
        }
      : null,
  inference: {
    isConfigured: serverConfig.inference.isConfigured,
    inferredTagLang: serverConfig.inference.inferredTagLang,
    enableAutoTagging: serverConfig.inference.enableAutoTagging,
    enableAutoSummarization: serverConfig.inference.enableAutoSummarization,
    enableObjectDetection: serverConfig.inference.enableObjectDetection,
  },
  chat: {
    enabled: serverConfig.chat.enabled,
  },
  search: {
    semanticSearchEnabled:
      serverConfig.experimentalFeatures.semanticSearch &&
      serverConfig.embedding.enableAutoIndexing &&
      serverConfig.embedding.isConfigured,
  },
  stripe: {
    isConfigured: serverConfig.stripe.isConfigured,
  },
  legal: {
    termsOfServiceUrl: serverConfig.legal.termsOfServiceUrl,
    privacyPolicyUrl: serverConfig.legal.privacyPolicyUrl,
  },
  serverVersion: serverConfig.serverVersion,
  disableNewReleaseCheck: serverConfig.disableNewReleaseCheck,
};
export type ClientConfig = typeof clientConfig;

export default serverConfig;
