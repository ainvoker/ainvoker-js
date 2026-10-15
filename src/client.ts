import { ActionResource } from "./actions.js"
import { HttpClient } from "./http.js"
import { ImageResource } from "./resources/image.js"
import { TextResource } from "./resources/text.js"
import type { AInvokerOptions } from "./types.js"

const DEFAULT_BASE_URL = "https://api.ainvoker.dev"
const DEFAULT_MAX_RETRIES = 2

/**
 * Official AInvoker SDK client.
 *
 * Use modality namespaces such as {@link AInvoker.text} for gateway calls.
 */
export class AInvoker {
  /** Text modality (`/v1/text/...`). */
  readonly text: TextResource

  /** Image modality (`/v1/image/...`). */
  readonly image: ImageResource

  /**
   * Actions: tools with a method that runs in your app (`ai.action.define`),
   * and `ai.action.invoke` to run a single prompt with them.
   */
  readonly action: ActionResource

  constructor(options: AInvokerOptions) {
    if (!options.apiKey || options.apiKey.trim().length === 0) {
      throw new Error("AInvoker: apiKey is required")
    }

    const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES
    if (!Number.isInteger(maxRetries) || maxRetries < 0) {
      throw new Error("AInvoker: maxRetries must be a non-negative integer")
    }

    const http = new HttpClient({
      apiKey: options.apiKey,
      baseUrl: options.baseUrl ?? DEFAULT_BASE_URL,
      maxRetries,
    })

    this.text = new TextResource(http)
    this.image = new ImageResource(http)
    this.action = new ActionResource(this.text)
  }
}
