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
 * Hardcoded text catalog (provider → models). Keep in sync with the API seed.
 * Do not fetch models to generate these types.
 */
export type TextCatalog = {
  openai: "gpt-4o-mini"
  gemini: "gemini-3.6-flash" | "gemini-3.5-flash-lite"
}

export type TextProvider = keyof TextCatalog
export type TextModel = TextCatalog[TextProvider]

/** Exact provider/model pairs for bidirectional autocomplete. */
export type TextCatalogPair = {
  [P in TextProvider]: { provider: P; model: TextCatalog[P] }
}[TextProvider]

/** Thinking depth for models that support it. */
export type TextReasoning = "minimal" | "low" | "medium" | "high"

type TextChatFields = {
  messages: ChatMessage[]
  /** Sampling temperature (0–2). */
  temperature?: number
  /**
   * Maximum tokens to generate.
   * When omitted, the gateway reserves and caps output at 8192.
   */
  maxTokens?: number
  /**
   * Thinking depth for models that support it (Gemini). Lower is faster to the
   * first token. Ignored by models without thinking (for example gpt-4o-mini).
   * When omitted, the provider default applies.
   */
  reasoning?: TextReasoning
}

/**
 * Provider omitted: model may be any catalog name (or a future API name).
 * The SDK sends the bare model string; the API resolves it.
 */
type TextChatWithoutProvider = {
  provider?: undefined
  model: TextModel | (string & {})
} & TextChatFields

/**
 * Parameters for {@link TextResource.chat}.
 *
 * In the same object literal:
 * - Neither field written: both suggest the full catalog.
 * - `provider` set: `model` narrows to that provider’s models.
 * - `model` set: `provider` narrows to providers that have that model.
 */
export type TextChatParams = (TextCatalogPair & TextChatFields) | TextChatWithoutProvider

/**
 * Reject known catalog mismatches while allowing unknown strings for forward compat.
 */
export type TextChatEscapeParams<
  P extends string = string,
  M extends string = string,
> = P extends TextProvider
  ? M extends TextModel
    ? M extends TextCatalog[P]
      ? { provider: P; model: M } & TextChatFields
      : never
    : { provider: P; model: M } & TextChatFields
  : { provider: P; model: M } & TextChatFields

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

/**
 * Events from {@link TextResource.stream} (`POST /v1/text/stream`).
 * The SDK adds `type`; the wire SSE uses the event name instead.
 */
export type TextStreamEvent =
  | { type: "meta"; id: string; model: string }
  | { type: "delta"; content: string }
  | { type: "done"; message: ChatMessage; usage: ChatUsage | null }
  | { type: "error"; code: string; message: string }

/** Internal envelope used by the AInvoker HTTP API. */
export interface DataEnvelope<T> {
  data: T
}
