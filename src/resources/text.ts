import {
  assertActionRuntime,
  failedRunResult,
  isAction,
  type Action,
} from "../actions.js"
import { AInvokerError } from "../errors.js"
import type { HttpClient } from "../http.js"
import type {
  ActionRun,
  ChatMessage,
  ChatUsage,
  TextChatEscapeParams,
  TextChatParams,
  TextChatResult,
  TextFinishReason,
  TextStreamEvent,
  ToolCall,
  ToolDefinition,
} from "../types.js"

const DEFAULT_MAX_STEPS = 5

type AnyChatParams = TextChatParams | TextChatEscapeParams<string, string>

type Approve = NonNullable<TextChatParams["approve"]>

type PreparedCall = {
  body: Record<string, unknown> & { messages: ChatMessage[] }
  actions: Map<string, Action>
  maxSteps: number
  approve: Approve | undefined
}

export function toGatewayModel(params: {
  provider?: string
  model: string
}): string {
  const { provider, model } = params
  return provider !== undefined && provider !== "" ? `${provider}/${model}` : model
}

/**
 * Split actions from plain tools, convert actions to tool definitions, and check
 * runtimes before any request is sent.
 */
function prepare(params: AnyChatParams): PreparedCall {
  const { provider, model, tools, maxSteps, approve, ...rest } = params

  const actions = new Map<string, Action>()
  const wireTools: ToolDefinition[] = []
  const names = new Set<string>()
  for (const tool of tools ?? []) {
    const definition = isAction(tool) ? tool.toTool() : tool
    if (names.has(definition.name)) {
      throw new AInvokerError(0, "VALIDATION_ERROR", `Duplicate tool name "${definition.name}"`)
    }
    names.add(definition.name)
    if (isAction(tool)) {
      assertActionRuntime(tool)
      actions.set(tool.name, tool)
    }
    wireTools.push(definition)
  }

  const steps = maxSteps ?? DEFAULT_MAX_STEPS
  if (!Number.isInteger(steps) || steps < 1) {
    throw new AInvokerError(0, "VALIDATION_ERROR", "maxSteps must be a positive integer")
  }

  return {
    body: {
      ...rest,
      ...(tools !== undefined ? { tools: wireTools } : {}),
      model: toGatewayModel({ provider, model }),
    },
    actions,
    maxSteps: steps,
    approve,
  }
}

function addUsage(total: ChatUsage | null, next: ChatUsage | null): ChatUsage | null {
  if (!next) return total
  if (!total) return { ...next }
  return {
    inputTokens: total.inputTokens + next.inputTokens,
    outputTokens: total.outputTokens + next.outputTokens,
    totalTokens: total.totalTokens + next.totalTokens,
  }
}

async function runActionCalls(
  calls: ToolCall[],
  actions: Map<string, Action>,
  approve: Approve | undefined,
): Promise<ActionRun[]> {
  const runs: ActionRun[] = []
  for (const call of calls) {
    const action = actions.get(call.name)
    if (!action) continue
    if (approve && !(await approve(call, action))) {
      runs.push({ call, result: failedRunResult(call, "DECLINED", "The user declined this action") })
      continue
    }
    runs.push({ call, result: await action.run(call) })
  }
  return runs
}

/**
 * After running this step's actions: stop with a reason, or continue.
 * Plain-tool calls need the caller's results, so the loop cannot continue past them.
 */
function nextStep(
  calls: ToolCall[],
  actions: Map<string, Action>,
  step: number,
  maxSteps: number,
): TextFinishReason | null {
  if (calls.length === 0) return "stop"
  if (calls.some((call) => !actions.has(call.name))) return "tool_calls"
  if (step >= maxSteps) return "max_steps"
  return null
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
   *
   * When `tools` contains actions, the SDK runs them as the model calls them and
   * sends the results back, up to `maxSteps` requests.
   */
  chat(params: TextChatParams): Promise<TextChatResult>
  chat<P extends string, M extends string>(
    params: TextChatEscapeParams<P, M>,
  ): Promise<TextChatResult>
  async chat(params: AnyChatParams): Promise<TextChatResult> {
    const { body, actions, maxSteps, approve } = prepare(params)
    if (actions.size === 0) {
      return this.http.post<TextChatResult>("/v1/text/chat", body)
    }

    const messages: ChatMessage[] = [...body.messages]
    const actionRuns: ActionRun[] = []
    const requestIds: string[] = []
    let usage: ChatUsage | null = null

    for (let step = 1; ; step++) {
      const res = await this.http.post<TextChatResult>("/v1/text/chat", { ...body, messages })
      requestIds.push(res.id)
      usage = addUsage(usage, res.usage)
      messages.push(res.message)

      const calls = res.message.toolCalls ?? []
      const runs = await runActionCalls(calls, actions, approve)
      actionRuns.push(...runs)
      messages.push(...runs.map((run) => run.result.message))

      const finishReason = nextStep(calls, actions, step, maxSteps)
      if (finishReason) {
        return { ...res, usage, actionRuns, messages, finishReason, requestIds }
      }
    }
  }

  /**
   * Stream a text completion (`POST /v1/text/stream`) as an async iterable of
   * {@link TextStreamEvent}. Same params and provider/model joining as {@link chat}.
   *
   * Non-2xx before the stream starts throws {@link AInvokerError}. An `error`
   * event is yielded, then the iterator throws {@link AInvokerError}.
   *
   * With actions, each step's events are yielded in turn, an `action_result`
   * follows each run, and a single final `done` carries summed usage.
   */
  stream(params: TextChatParams): AsyncGenerator<TextStreamEvent>
  stream<P extends string, M extends string>(
    params: TextChatEscapeParams<P, M>,
  ): AsyncGenerator<TextStreamEvent>
  stream(params: AnyChatParams): AsyncGenerator<TextStreamEvent> {
    const prepared = prepare(params)
    if (prepared.actions.size === 0) {
      return this.http.postStream("/v1/text/stream", prepared.body)
    }
    return this.streamWithActions(prepared)
  }

  private async *streamWithActions({
    body,
    actions,
    maxSteps,
    approve,
  }: PreparedCall): AsyncGenerator<TextStreamEvent> {
    const messages: ChatMessage[] = [...body.messages]
    const actionRuns: ActionRun[] = []
    const requestIds: string[] = []
    let usage: ChatUsage | null = null

    for (let step = 1; ; step++) {
      let done: Extract<TextStreamEvent, { type: "done" }> | undefined
      for await (const event of this.http.postStream("/v1/text/stream", { ...body, messages })) {
        if (event.type === "done") {
          done = event
          continue
        }
        if (event.type === "meta") {
          requestIds.push(event.id)
        }
        yield event
      }
      if (!done) {
        return
      }

      usage = addUsage(usage, done.usage)
      messages.push(done.message)

      const calls = done.message.toolCalls ?? []
      const runs = await runActionCalls(calls, actions, approve)
      for (const run of runs) {
        actionRuns.push(run)
        messages.push(run.result.message)
        yield { type: "action_result", id: run.call.id, name: run.call.name, result: run.result }
      }

      const finishReason = nextStep(calls, actions, step, maxSteps)
      if (finishReason) {
        yield {
          type: "done",
          message: done.message,
          usage,
          actionRuns,
          messages,
          finishReason,
          requestIds,
        }
        return
      }
    }
  }
}
