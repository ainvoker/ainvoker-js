import type { Action, ActionRunResult } from "./actions.js"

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
   * API host. Defaults to `https://api.ainvoker.dev`.
   * Override for staging/production or a custom deployment.
   */
  baseUrl?: string

  /**
   * Extra attempts when the model provider is overloaded (`PROVIDER_UNAVAILABLE`),
   * waiting 1s, then 2s, and so on. Defaults to `2`; set `0` to disable.
   * Each attempt counts toward your monthly request limit.
   */
  maxRetries?: number
}

/**
 * A tool the model may call. The gateway forwards it to the provider and never runs it.
 */
export interface ToolDefinition {
  /** Must match `^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$` and be unique within the request. */
  name: string
  description?: string
  /** JSON Schema object describing the arguments. */
  parameters: Record<string, unknown>
}

/**
 * A tool call requested by the model. Run it yourself, then send a
 * {@link ToolResultMessage} with the same `id` on the next request.
 */
export interface ToolCall {
  id: string
  name: string
  arguments: Record<string, unknown>
  /**
   * Opaque provider data (for example Gemini's thought signature). Keep it on the
   * call when you send the assistant message back; Gemini rejects the next request
   * without it.
   */
  providerMetadata?: Record<string, unknown>
}

export interface SystemMessage {
  role: "system"
  content: string
}

export interface UserMessage {
  role: "user"
  content: string
}

/**
 * Assistant turn. `content` may be `""` only when `toolCalls` is non-empty.
 */
export interface AssistantMessage {
  role: "assistant"
  content: string
  toolCalls?: ToolCall[]
}

/**
 * Result of a tool you ran, sent back to the model as text.
 */
export interface ToolResultMessage {
  role: "tool"
  toolCallId: string
  name: string
  content: string
}

/**
 * A single chat turn.
 */
export type ChatMessage = SystemMessage | UserMessage | AssistantMessage | ToolResultMessage

/**
 * Known text models (provider → models), used only for editor autocomplete.
 * The live catalog is managed by platform admins in the API, so models added
 * after this release are still accepted as plain strings. TypeScript cannot
 * derive these literals from the API at compile time; update this list (or
 * generate it before publishing) when you want autocomplete for new models.
 */
export type TextCatalog = {
  openai: "gpt-4o-mini" | "gpt-6-luna" | "gpt-6.1-sol" | "gpt-6-astra"
  gemini:
    | "gemini-3.5-flash-lite"
    | "gemini-3.6-flash"
    | "gemini-3.8-flash"
    | "gemini-3.1-pro-preview"
    | "gemini-4-argon"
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
  /**
   * Tools the model may call (max 32). Plain tool definitions are returned as
   * `toolCalls` for you to run. Actions from `ai.action.define` run automatically.
   */
  tools?: Array<ToolDefinition | Action>
  /**
   * Maximum model requests when actions run automatically (default 5).
   * Ignored when `tools` contains no actions.
   */
  maxSteps?: number
  /**
   * Called before each action runs. Return `false` to decline; the model then
   * receives a DECLINED result instead of the action output.
   */
  approve?: (call: ToolCall, action: Action) => boolean | Promise<boolean>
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

type ActionInvokeFields = Omit<TextChatFields, "messages"> & {
  /** Sent as the single user message. */
  prompt: string
}

/**
 * Parameters for {@link ActionResource.invoke}. Same as {@link TextChatParams}
 * with `prompt` in place of `messages`.
 */
export type ActionInvokeParams =
  | (TextCatalogPair & ActionInvokeFields)
  | ({ provider?: undefined; model: TextModel | (string & {}) } & ActionInvokeFields)

/** {@link TextChatEscapeParams} with `prompt` in place of `messages`. */
export type ActionInvokeEscapeParams<
  P extends string = string,
  M extends string = string,
> = P extends TextProvider
  ? M extends TextModel
    ? M extends TextCatalog[P]
      ? { provider: P; model: M } & ActionInvokeFields
      : never
    : { provider: P; model: M } & ActionInvokeFields
  : { provider: P; model: M } & ActionInvokeFields

/**
 * Token usage reported by the gateway (may be null).
 */
export interface ChatUsage {
  inputTokens: number
  outputTokens: number
  totalTokens: number
}

/** One action the SDK ran during an auto-run chat or stream. */
export interface ActionRun {
  call: ToolCall
  result: ActionRunResult
}

/**
 * Why an auto-run loop stopped.
 * - `stop`: the model replied without tool calls.
 * - `tool_calls`: the model called plain tools, returned for you to run.
 * - `max_steps`: `maxSteps` was reached while actions were still being called.
 */
export type TextFinishReason = "stop" | "tool_calls" | "max_steps"

/** Fields present only when `tools` contained actions. */
export interface ActionLoopFields {
  /** Actions run across all steps, in order. */
  actionRuns?: ActionRun[]
  /** Full conversation including action turns, ready to send on the next request. */
  messages?: ChatMessage[]
  finishReason?: TextFinishReason
  /** Gateway request id for each step. */
  requestIds?: string[]
}

/**
 * Successful text chat result (API `{ data }` unwrapped).
 * With actions, `id` and `message` are from the last step and `usage` is summed.
 */
export interface TextChatResult extends ActionLoopFields {
  id: string
  model: string
  message: AssistantMessage
  usage: ChatUsage | null
}

/**
 * Events from {@link TextResource.stream} (`POST /v1/text/stream`).
 * The SDK adds `type`; the wire SSE uses the event name instead.
 * With actions, `meta`/`delta`/`tool_call` repeat for each step, `action_result`
 * follows each run, and one final `done` has summed usage.
 */
export type TextStreamEvent =
  | { type: "meta"; id: string; model: string }
  | { type: "delta"; content: string }
  | ({ type: "tool_call" } & ToolCall)
  | { type: "action_result"; id: string; name: string; result: ActionRunResult }
  | ({ type: "done"; message: AssistantMessage; usage: ChatUsage | null } & ActionLoopFields)
  | { type: "error"; code: string; message: string }

/**
 * Known image models (provider → models), used only for editor autocomplete.
 * Newer catalog models are accepted as plain strings; see {@link TextCatalog}.
 * Image models are not available on the Free plan.
 */
export type ImageCatalog = {
  openai: "gpt-image-2.5-flare" | "gpt-image-2.5-sunburst"
  gemini: "gemini-3.1-flash-lite-image" | "gemini-nano-banana-2.1" | "gemini-3-pro-image"
}

export type ImageProvider = keyof ImageCatalog
export type ImageModel = ImageCatalog[ImageProvider]

/** Exact provider/model pairs for bidirectional autocomplete. */
export type ImageCatalogPair = {
  [P in ImageProvider]: { provider: P; model: ImageCatalog[P] }
}[ImageProvider]

export type ImageSize = "1024x1024" | "1024x1536" | "1536x1024" | "auto"
export type ImageQuality = "low" | "medium" | "high" | "xhigh" | "max" | "auto"
export type ImageOutputFormat = "png" | "jpeg" | "webp"

type ImageGenerateFields = {
  prompt: string
  /** Number of images (1–4, default 1). */
  n?: number
  size?: ImageSize
  /** Higher quality costs more tokens. */
  quality?: ImageQuality
  /** Defaults to `png`. */
  outputFormat?: ImageOutputFormat
}

/**
 * Parameters for {@link ImageResource.generate}. Same provider/model rules as
 * {@link TextChatParams}.
 */
export type ImageGenerateParams =
  | (ImageCatalogPair & ImageGenerateFields)
  | ({ provider?: undefined; model: ImageModel | (string & {}) } & ImageGenerateFields)

/** One generated image. */
export interface GeneratedImage {
  /** Image bytes, base64-encoded (no `data:` prefix). */
  base64: string
  mimeType: string
  /** The prompt the provider actually used, when it rewrote yours. */
  revisedPrompt?: string
}

/** Successful image generation result (API `{ data }` unwrapped). */
export interface ImageGenerateResult {
  id: string
  model: string
  images: GeneratedImage[]
  /** First item of `images`. */
  image: GeneratedImage
  usage: ChatUsage | null
}

/** Internal envelope used by the AInvoker HTTP API. */
export interface DataEnvelope<T> {
  data: T
}
