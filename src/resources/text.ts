import type { HttpClient } from "../http.js"
import type {
  TextChatEscapeParams,
  TextChatParams,
  TextChatResult,
  TextStreamEvent,
} from "../types.js"

function toGatewayModel(params: {
  provider?: string
  model: string
}): string {
  const { provider, model } = params
  return provider !== undefined && provider !== "" ? `${provider}/${model}` : model
}

/**
 * Text modality methods (`/v1/text/...`).
 */
export class TextResource {
  constructor(private readonly http: HttpClient) {}

  /**
   * Text chat completion via the AInvoker gateway (`POST /v1/text/chat`).
   *
   * Pass `provider` and `model` for typed autocomplete. When `provider` is set,
   * the SDK joins them into a `provider/model` slug. When `provider` is omitted,
   * the bare `model` name is sent and the API resolves it.
   */
  chat(params: TextChatParams): Promise<TextChatResult>
  chat<P extends string, M extends string>(
    params: TextChatEscapeParams<P, M>,
  ): Promise<TextChatResult>
  chat(
    params: TextChatParams | TextChatEscapeParams<string, string>,
  ): Promise<TextChatResult> {
    const { provider, model, ...rest } = params
    return this.http.post<TextChatResult>("/v1/text/chat", {
      ...rest,
      model: toGatewayModel({ provider, model }),
    })
  }

  /**
   * Stream a text completion (`POST /v1/text/stream`) as an async iterable of
   * {@link TextStreamEvent}. Same params and provider/model joining as {@link chat}.
   *
   * Non-2xx before the stream starts throws {@link AInvokerError}. An `error`
   * event is yielded, then the iterator throws {@link AInvokerError}.
   */
  stream(params: TextChatParams): AsyncGenerator<TextStreamEvent>
  stream<P extends string, M extends string>(
    params: TextChatEscapeParams<P, M>,
  ): AsyncGenerator<TextStreamEvent>
  stream(
    params: TextChatParams | TextChatEscapeParams<string, string>,
  ): AsyncGenerator<TextStreamEvent> {
    const { provider, model, ...rest } = params
    return this.http.postStream("/v1/text/stream", {
      ...rest,
      model: toGatewayModel({ provider, model }),
    })
  }
}
