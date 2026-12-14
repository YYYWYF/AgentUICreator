import type { ConversationFeedbackAdapter } from "./feedback.js";

export interface ServiceDataSourceOptions {
  signal?: AbortSignal | undefined;
}

export interface AttachmentDataSource {
  /** Return the uploaded file's HTTP(S) URL, resolved against the page for relative URLs. */
  upload(file: File, options?: ServiceDataSourceOptions): Promise<string>;
}

export type FeedbackDataSource = ConversationFeedbackAdapter;

/** Browser requests use user-scoped credentials; server secrets belong behind a gateway. */
export interface ServiceRequestConfig {
  headers?: Record<string, string> | undefined;
  credentials?: RequestCredentials | undefined;
}

/** Files are embedded as Base64 unless dataSource or uploadUrl is configured. */
export interface AttachmentConfig extends ServiceRequestConfig {
  /** Custom upload implementation; takes precedence over uploadUrl and HTTP options. */
  dataSource?: AttachmentDataSource | undefined;
  accept?: string | undefined;
  maxSizeBytes?: number | undefined;
  uploadUrl?: string | undefined;
  /** Multipart field name. Default: file. */
  fieldName?: string | undefined;
  /** Dotted path to the URL in the JSON response. Default: url. */
  urlField?: string | undefined;
}

/** Streaming ASR only. Without configuration, built-in dictation is unavailable. */
export interface DictationConfig {
  /** ASR endpoint, e.g. wss://host/ws/asr. Uses Start/Stop and 16 kHz mono PCM. */
  websocketUrl: string;
}

/** Without dataSource or url, feedback stays in the current conversation UI only. */
export interface FeedbackConfig extends ServiceRequestConfig {
  /** Custom persistence implementation; takes precedence over url and HTTP options. */
  dataSource?: FeedbackDataSource | undefined;
  url?: string | undefined;
}
