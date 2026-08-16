/**
 * Client configuration for {@link AInvoker}.
 */
export interface AInvokerOptions {
  /**
   * Project API key (`ain_…`).
   * Sent as `Authorization: Bearer <apiKey>`.
   */
  apiKey: string

  /**
   * API host. Defaults to `http://localhost:3000`.
   * Override for staging/production or a custom deployment.
   */
  baseUrl?: string
}

/**
 * A single chat turn.
 */
export interface ChatMessage {
  role: "system" | "user" | "assistant"
  content: string
}

/**
 * Parameters for {@link TextResource.chat}.
 */
export interface TextChatParams {
  /**
   * Provider model slug, e.g. `"openai/gpt-4o-mini"` or `"gemini/gemini-2.5-flash"`.
   */
  model: string

  messages: ChatMessage[]

  /** Sampling temperature (0–2). */
  temperature?: number

  /** Maximum tokens to generate. */
  maxTokens?: number
}

/**
 * Token usage reported by the gateway (may be null).
 */
export interface ChatUsage {
  inputTokens: number
  outputTokens: number
  totalTokens: number
}

/**
 * Successful text chat result (API `{ data }` unwrapped).
 */
export interface TextChatResult {
  id: string
  model: string
  message: ChatMessage
  usage: ChatUsage | null
}

/** Internal envelope used by the AInvoker HTTP API. */
export interface DataEnvelope<T> {
  data: T
}
