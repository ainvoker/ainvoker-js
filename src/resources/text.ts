import type { HttpClient } from "../http.js"
import type { TextChatParams, TextChatResult } from "../types.js"

/**
 * Text modality methods (`/v1/text/...`).
 */
export class TextResource {
  constructor(private readonly http: HttpClient) {}

  /**
   * Text chat completion via the AInvoker gateway (`POST /v1/text/chat`).
   *
   * Authenticate with a project API key. `model` must be a `provider/model`
   * slug (e.g. `"openai/gpt-4o-mini"` or `"gemini/gemini-2.5-flash"`).
   */
  chat(params: TextChatParams): Promise<TextChatResult> {
    return this.http.post<TextChatResult>("/v1/text/chat", params)
  }
}
