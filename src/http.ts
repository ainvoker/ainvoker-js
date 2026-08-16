import { AInvokerError } from "./errors.js"
import type { AInvokerErrorCode } from "./errors.js"
import type { DataEnvelope } from "./types.js"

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

export class HttpClient {
  private readonly apiKey: string
  private readonly baseUrl: string

  constructor(options: HttpClientOptions) {
    this.apiKey = options.apiKey
    this.baseUrl = options.baseUrl.replace(/\/+$/, "")
  }

  /**
   * POST JSON to a path under `baseUrl`. Unwraps `{ data: T }` on success.
   */
  async post<T>(path: string, body: unknown): Promise<T> {
    const url = `${this.baseUrl}${path.startsWith("/") ? path : `/${path}`}`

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
}
