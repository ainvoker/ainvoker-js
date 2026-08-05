import { HttpClient } from "./http.js"
import { TextResource } from "./resources/text.js"
import type { AinvokerOptions } from "./types.js"

const DEFAULT_BASE_URL = "http://localhost:3000"

/**
 * Official AInvoker SDK client.
 *
 * Use modality namespaces such as {@link Ainvoker.text} for gateway calls.
 */
export class Ainvoker {
  /** Text modality (`/v1/text/...`). */
  readonly text: TextResource

  constructor(options: AinvokerOptions) {
    if (!options.apiKey || options.apiKey.trim().length === 0) {
      throw new Error("Ainvoker: apiKey is required")
    }

    const http = new HttpClient({
      apiKey: options.apiKey,
      baseUrl: options.baseUrl ?? DEFAULT_BASE_URL,
    })

    this.text = new TextResource(http)
  }
}
