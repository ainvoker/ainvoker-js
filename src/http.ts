import { AInvokerError } from "./errors.js"
import type { AInvokerErrorCode } from "./errors.js"
import type { DataEnvelope, TextStreamEvent, ToolCall } from "./types.js"

export interface HttpClientOptions {
  apiKey: string
  baseUrl: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object"
}

function parseErrorPayload(json: unknown): { code: AInvokerErrorCode; message: string } | null {
  if (!isRecord(json) || !isRecord(json.error)) {
    return null
  }
  const { code, message } = json.error
  if (typeof code !== "string" || typeof message !== "string") {
    return null
  }
  return { code, message }
}

function hasDataEnvelope(json: unknown): json is DataEnvelope<unknown> {
  return isRecord(json) && "data" in json
}

function parseToolCall(value: unknown): ToolCall | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    !isRecord(value.arguments) ||
    Array.isArray(value.arguments)
  ) {
    return null
  }
  const call: ToolCall = { id: value.id, name: value.name, arguments: value.arguments }
  if (isRecord(value.providerMetadata) && !Array.isArray(value.providerMetadata)) {
    call.providerMetadata = value.providerMetadata
  }
  return call
}

function mapSseEvent(eventName: string, data: unknown): TextStreamEvent | null {
  if (!isRecord(data)) {
    return null
  }

  if (eventName === "meta") {
    if (typeof data.id === "string" && typeof data.model === "string") {
      return { type: "meta", id: data.id, model: data.model }
    }
    return null
  }

  if (eventName === "delta") {
    if (typeof data.content === "string") {
      return { type: "delta", content: data.content }
    }
    return null
  }

  if (eventName === "tool_call") {
    const call = parseToolCall(data)
    return call ? { type: "tool_call", ...call } : null
  }

  if (eventName === "done") {
    if (
      isRecord(data.message) &&
      data.message.role === "assistant" &&
      typeof data.message.content === "string"
    ) {
      let toolCalls: ToolCall[] | undefined
      if (data.message.toolCalls !== undefined) {
        if (!Array.isArray(data.message.toolCalls)) {
          return null
        }
        toolCalls = []
        for (const raw of data.message.toolCalls) {
          const call = parseToolCall(raw)
          if (!call) {
            return null
          }
          toolCalls.push(call)
        }
      }
      const usage =
        data.usage === null
          ? null
          : isRecord(data.usage) &&
              typeof data.usage.inputTokens === "number" &&
              typeof data.usage.outputTokens === "number" &&
              typeof data.usage.totalTokens === "number"
            ? {
                inputTokens: data.usage.inputTokens,
                outputTokens: data.usage.outputTokens,
                totalTokens: data.usage.totalTokens,
              }
            : null
      return {
        type: "done",
        message: {
          role: "assistant",
          content: data.message.content,
          ...(toolCalls ? { toolCalls } : {}),
        },
        usage,
      }
    }
    return null
  }

  if (eventName === "error") {
    if (typeof data.code === "string" && typeof data.message === "string") {
      return { type: "error", code: data.code, message: data.message }
    }
    return null
  }

  return null
}

/**
 * Parse SSE from a fetch body. Yields typed gateway stream events.
 * After an `error` event is yielded, throws AInvokerError.
 */
async function* parseTextStreamBody(
  body: ReadableStream<Uint8Array>,
  responseStatus: number,
): AsyncGenerator<TextStreamEvent> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let eventName = "message"
  const dataLines: string[] = []

  const flush = (): TextStreamEvent | null => {
    if (dataLines.length === 0) {
      eventName = "message"
      return null
    }
    const raw = dataLines.join("\n")
    dataLines.length = 0
    const name = eventName
    eventName = "message"

    let json: unknown
    try {
      json = JSON.parse(raw) as unknown
    } catch {
      throw new AInvokerError(
        responseStatus,
        "INVALID_RESPONSE",
        "Stream event data was not valid JSON",
        raw,
      )
    }

    const mapped = mapSseEvent(name, json)
    if (!mapped) {
      throw new AInvokerError(
        responseStatus,
        "INVALID_RESPONSE",
        `Unrecognized stream event "${name}"`,
        json,
      )
    }
    return mapped
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }

      buffer += decoder.decode(value, { stream: true })

      while (true) {
        const newlineIndex = buffer.indexOf("\n")
        if (newlineIndex < 0) {
          break
        }

        let line = buffer.slice(0, newlineIndex)
        buffer = buffer.slice(newlineIndex + 1)
        if (line.endsWith("\r")) {
          line = line.slice(0, -1)
        }

        if (line === "") {
          const event = flush()
          if (event) {
            yield event
            if (event.type === "error") {
              throw new AInvokerError(responseStatus, event.code, event.message, event)
            }
          }
          continue
        }

        if (line.startsWith(":")) {
          continue
        }

        if (line.startsWith("event:")) {
          eventName = line.slice(6).replace(/^ /, "")
          continue
        }

        if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).replace(/^ /, ""))
        }
      }
    }

    buffer += decoder.decode()
    if (buffer.length > 0) {
      const trailing = buffer.replace(/\r$/, "")
      if (trailing.startsWith("event:")) {
        eventName = trailing.slice(6).replace(/^ /, "")
      } else if (trailing.startsWith("data:")) {
        dataLines.push(trailing.slice(5).replace(/^ /, ""))
      }
    }

    const event = flush()
    if (event) {
      yield event
      if (event.type === "error") {
        throw new AInvokerError(responseStatus, event.code, event.message, event)
      }
    }
  } finally {
    reader.releaseLock()
  }
}

export class HttpClient {
  private readonly apiKey: string
  private readonly baseUrl: string

  constructor(options: HttpClientOptions) {
    this.apiKey = options.apiKey
    this.baseUrl = options.baseUrl.replace(/\/+$/, "")
  }

  private urlFor(path: string): string {
    return `${this.baseUrl}${path.startsWith("/") ? path : `/${path}`}`
  }

  /**
   * POST JSON to a path under `baseUrl`. Unwraps `{ data: T }` on success.
   */
  async post<T>(path: string, body: unknown): Promise<T> {
    const url = this.urlFor(path)

    let response: Response
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
      })
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Network request failed"
      throw new AInvokerError(0, "NETWORK_ERROR", message)
    }

    const text = await response.text()
    let json: unknown = undefined
    if (text.length > 0) {
      try {
        json = JSON.parse(text) as unknown
      } catch {
        throw new AInvokerError(
          response.status,
          "INVALID_RESPONSE",
          "Response body was not valid JSON",
          text,
        )
      }
    }

    if (!response.ok) {
      const parsed = parseErrorPayload(json)
      throw new AInvokerError(
        response.status,
        parsed?.code ?? "HTTP_ERROR",
        parsed?.message ?? `Request failed with status ${response.status}`,
        json,
      )
    }

    if (!hasDataEnvelope(json)) {
      throw new AInvokerError(
        response.status,
        "INVALID_RESPONSE",
        "Response missing data envelope",
        json,
      )
    }

    return json.data as T
  }

  /**
   * POST JSON and consume an SSE body as typed {@link TextStreamEvent}s.
   * Does not unwrap a `{ data }` envelope. Non-2xx before the stream throws like {@link post}.
   */
  async *postStream(path: string, body: unknown): AsyncGenerator<TextStreamEvent> {
    const url = this.urlFor(path)

    let response: Response
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify(body),
      })
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Network request failed"
      throw new AInvokerError(0, "NETWORK_ERROR", message)
    }

    if (!response.ok) {
      const text = await response.text()
      let json: unknown = undefined
      if (text.length > 0) {
        try {
          json = JSON.parse(text) as unknown
        } catch {
          throw new AInvokerError(
            response.status,
            "INVALID_RESPONSE",
            "Response body was not valid JSON",
            text,
          )
        }
      }
      const parsed = parseErrorPayload(json)
      throw new AInvokerError(
        response.status,
        parsed?.code ?? "HTTP_ERROR",
        parsed?.message ?? `Request failed with status ${response.status}`,
        json,
      )
    }

    if (!response.body) {
      throw new AInvokerError(
        response.status,
        "INVALID_RESPONSE",
        "Stream response missing body",
      )
    }

    yield* parseTextStreamBody(response.body, response.status)
  }
}
