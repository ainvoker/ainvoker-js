import { AInvokerError } from "./errors.js"
import type {
  ActionInvokeEscapeParams,
  ActionInvokeParams,
  TextChatParams,
  TextChatResult,
  ToolCall,
  ToolDefinition,
  ToolResultMessage,
} from "./types.js"

/**
 * Minimal Standard Schema v1 surface (https://standardschema.dev).
 * Zod 4, Valibot, and ArkType implement it; no runtime dependency is needed.
 */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly "~standard": {
    readonly version: 1
    readonly vendor: string
    readonly validate: (
      value: unknown,
    ) => StandardSchemaResult<Output> | Promise<StandardSchemaResult<Output>>
    readonly types?: { readonly input: Input; readonly output: Output } | undefined
  }
}

type StandardSchemaIssue = {
  readonly message: string
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined
}

type StandardSchemaResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<StandardSchemaIssue> }

type InferOutput<S extends StandardSchemaV1> = NonNullable<S["~standard"]["types"]>["output"]

/**
 * Where an action's method can run.
 * `universal` suits methods that work anywhere, such as an HTTP call.
 */
export type ActionRuntime = "browser" | "server" | "universal"

export type ActionErrorCode = "INVALID_ARGUMENTS" | "METHOD_FAILED" | "DECLINED"

export type ActionRunResult =
  | { ok: true; output: unknown; message: ToolResultMessage }
  | {
      ok: false
      error: { code: ActionErrorCode; message: string; issues?: unknown }
      message: ToolResultMessage
    }

export const ACTION_BRAND: unique symbol = Symbol.for("ainvoker.action") as never

/**
 * A tool plus the method that runs it in your app. Pass it in `tools` and
 * `ai.text.chat` / `ai.text.stream` run it when the model calls it.
 */
export interface Action {
  readonly [ACTION_BRAND]: true
  readonly name: string
  readonly description?: string | undefined
  readonly runtime: ActionRuntime
  /** JSON Schema sent to the model as the tool's parameters. */
  readonly parameters: Record<string, unknown>
  /** The gateway tool definition for this action. */
  toTool(): ToolDefinition
  /**
   * Validate the call's arguments, run the method, and build the tool message.
   * Argument and method failures are returned, not thrown. Throws only when the
   * action is used in the wrong runtime.
   */
  run(call: ToolCall): Promise<ActionRunResult>
}

type ActionBase = {
  /** Must match `^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$`. */
  name: string
  description?: string
  /** Defaults to `universal`. */
  runtime?: ActionRuntime
}

export type ActionWithSchema<S extends StandardSchemaV1> = ActionBase & {
  /** Any Standard Schema validator (Zod 4, Valibot, ArkType). */
  inputSchema: S
  /** JSON Schema override, required when the schema cannot produce JSON Schema itself. */
  parameters?: Record<string, unknown>
  method: (input: InferOutput<S>) => unknown
}

export type ActionWithParameters = ActionBase & {
  inputSchema?: undefined
  /** JSON Schema for the arguments. Arguments are passed to method unvalidated. */
  parameters: Record<string, unknown>
  method: (input: Record<string, unknown>) => unknown
}

const TOOL_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/

export function isAction(value: unknown): value is Action {
  return typeof value === "object" && value !== null && ACTION_BRAND in value
}

/** Runtime of the current JavaScript environment. */
export function currentRuntime(): "browser" | "server" {
  const g = globalThis as Record<string, unknown>
  if (typeof g.window !== "undefined" && typeof g.document !== "undefined") {
    return "browser"
  }
  const workerScope = g.WorkerGlobalScope as (abstract new () => unknown) | undefined
  if (typeof workerScope === "function" && globalThis instanceof workerScope) {
    return "browser"
  }
  return "server"
}

/** Throws ACTION_RUNTIME_MISMATCH when the action cannot run here. */
export function assertActionRuntime(action: Action): void {
  if (action.runtime === "universal") {
    return
  }
  const here = currentRuntime()
  if (action.runtime !== here) {
    throw new AInvokerError(
      0,
      "ACTION_RUNTIME_MISMATCH",
      `Action "${action.name}" is a ${action.runtime} action and cannot run in the ${here}`,
      { action: action.name, actionRuntime: action.runtime, currentRuntime: here },
    )
  }
}

function resolveParameters(
  name: string,
  schema: StandardSchemaV1 | undefined,
  explicit: Record<string, unknown> | undefined,
): Record<string, unknown> {
  let resolved: unknown = explicit
  if (resolved === undefined && schema) {
    // Standard JSON Schema: libraries that implement it expose a converter on ~standard.
    const jsonSchema = (schema["~standard"] as { jsonSchema?: { input?: unknown } }).jsonSchema
    if (jsonSchema && typeof jsonSchema.input === "function") {
      resolved = (jsonSchema.input as (options: { target: string }) => unknown)({
        target: "draft-2020-12",
      })
    }
  }
  if (resolved === undefined) {
    throw new AInvokerError(
      0,
      "INVALID_ACTION",
      `Action "${name}": inputSchema cannot produce JSON Schema; pass parameters explicitly`,
    )
  }
  if (typeof resolved !== "object" || resolved === null || Array.isArray(resolved)) {
    throw new AInvokerError(0, "INVALID_ACTION", `Action "${name}": parameters must be a JSON Schema object`)
  }
  const { $schema: _ignored, ...rest } = resolved as Record<string, unknown>
  if (rest.type !== "object") {
    throw new AInvokerError(
      0,
      "INVALID_ACTION",
      `Action "${name}": parameters must describe an object (type: "object")`,
    )
  }
  return rest
}

function stringifyOutput(output: unknown): string {
  if (typeof output === "string" && output.length > 0) {
    return output
  }
  try {
    const json = JSON.stringify(output ?? { ok: true })
    // The gateway rejects empty tool content; functions and symbols stringify to undefined.
    return json && json.length > 0 ? json : JSON.stringify({ ok: true })
  } catch {
    return String(output)
  }
}

function toolMessage(call: ToolCall, content: string): ToolResultMessage {
  return { role: "tool", toolCallId: call.id, name: call.name, content }
}

export function failedRunResult(
  call: ToolCall,
  code: ActionErrorCode,
  message: string,
  issues?: unknown,
): ActionRunResult {
  const error = issues === undefined ? { code, message } : { code, message, issues }
  return {
    ok: false,
    error,
    message: toolMessage(call, JSON.stringify({ error })),
  }
}

/**
 * Define an action: a tool schema plus the method that runs it in your app.
 * Does not check the runtime, so modules rendered on both server and browser can
 * define browser actions; the check happens when the action is used.
 */
export function defineAction<S extends StandardSchemaV1>(config: ActionWithSchema<S>): Action
export function defineAction(config: ActionWithParameters): Action
export function defineAction(
  config: ActionWithSchema<StandardSchemaV1> | ActionWithParameters,
): Action {
  if (typeof config.name !== "string" || !TOOL_NAME_PATTERN.test(config.name)) {
    throw new AInvokerError(
      0,
      "INVALID_ACTION",
      `Action name "${String(config.name)}" must match ^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$`,
    )
  }
  if (typeof config.method !== "function") {
    throw new AInvokerError(0, "INVALID_ACTION", `Action "${config.name}": method must be a function`)
  }

  const runtime: ActionRuntime = config.runtime ?? "universal"
  const schema = config.inputSchema
  const parameters = resolveParameters(config.name, schema, config.parameters)
  const method = config.method as (input: unknown) => unknown

  const action: Action = {
    [ACTION_BRAND]: true,
    name: config.name,
    description: config.description,
    runtime,
    parameters,
    toTool() {
      return {
        name: config.name,
        ...(config.description !== undefined ? { description: config.description } : {}),
        parameters,
      }
    },
    async run(call) {
      assertActionRuntime(action)

      let input: unknown = call.arguments
      if (schema) {
        const result = await schema["~standard"].validate(call.arguments)
        if (result.issues) {
          return failedRunResult(
            call,
            "INVALID_ARGUMENTS",
            result.issues.map((issue) => issue.message).join("; ") || "Invalid arguments",
            result.issues,
          )
        }
        input = result.value
      }

      let output: unknown
      try {
        output = await method(input)
      } catch (err) {
        return failedRunResult(
          call,
          "METHOD_FAILED",
          err instanceof Error ? err.message : "Action method failed",
        )
      }

      return { ok: true, output, message: toolMessage(call, stringifyOutput(output)) }
    },
  }

  return Object.freeze(action)
}

type TextChatDelegate = {
  chat(params: TextChatParams): Promise<TextChatResult>
}

/** `ai.action` namespace. */
export class ActionResource {
  constructor(private readonly text?: TextChatDelegate) {}

  define<S extends StandardSchemaV1>(config: ActionWithSchema<S>): Action
  define(config: ActionWithParameters): Action
  define(config: ActionWithSchema<StandardSchemaV1> | ActionWithParameters): Action {
    return defineAction(config as ActionWithParameters)
  }

  /**
   * Run a single prompt with your actions (`POST /v1/text/chat`).
   * Same as `ai.text.chat` with `messages: [{ role: "user", content: prompt }]`,
   * including the automatic action loop, `maxSteps`, and `approve`.
   */
  invoke(params: ActionInvokeParams): Promise<TextChatResult>
  invoke<P extends string, M extends string>(
    params: ActionInvokeEscapeParams<P, M>,
  ): Promise<TextChatResult>
  async invoke(
    params: ActionInvokeParams | ActionInvokeEscapeParams<string, string>,
  ): Promise<TextChatResult> {
    if (!this.text) {
      throw new AInvokerError(0, "VALIDATION_ERROR", "ai.action.invoke requires an AInvoker client")
    }
    const { prompt, ...rest } = params
    if (typeof prompt !== "string" || prompt.trim().length === 0) {
      throw new AInvokerError(0, "VALIDATION_ERROR", "prompt is required")
    }
    return this.text.chat({
      ...rest,
      messages: [{ role: "user", content: prompt }],
    } as TextChatParams)
  }
}
