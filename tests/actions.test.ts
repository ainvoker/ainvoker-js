import { afterEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { AInvoker, AInvokerError, defineAction } from "../src/index.js"
import type { StandardSchemaV1, TextStreamEvent } from "../src/index.js"

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function sseResponse(body: string): Response {
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } })
}

function chatData(message: Record<string, unknown>, id: string, tokens = 10) {
  return {
    data: {
      id,
      model: "openai/gpt-4o-mini",
      message: { role: "assistant", ...message },
      usage: { inputTokens: tokens, outputTokens: 1, totalTokens: tokens + 1 },
    },
  }
}

function sentBodies(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls.map((call) => JSON.parse(String((call[1] as RequestInit).body)))
}

async function expectAInvokerError(promise: Promise<unknown>, code: string) {
  const err = await promise.catch((e: unknown) => e)
  expect(err).toBeInstanceOf(AInvokerError)
  expect((err as AInvokerError).code).toBe(code)
}

const themeSchema = z.object({ theme: z.enum(["light", "dark", "system"]) })
const callSetTheme = { id: "call_1", name: "set_theme", arguments: { theme: "dark" } }

function stubBrowser() {
  vi.stubGlobal("window", {})
  vi.stubGlobal("document", {})
}

const ai = () => new AInvoker({ apiKey: "ain_test_key", baseUrl: "http://localhost:3000" })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("ai.action.define", () => {
  it("converts a Zod schema to an object JSON Schema without $schema", () => {
    const action = ai().action.define({
      name: "set_theme",
      description: "Switch the UI theme",
      inputSchema: themeSchema,
      method: () => undefined,
    })

    expect(action.runtime).toBe("universal")
    expect(action.parameters).not.toHaveProperty("$schema")
    expect(action.toTool()).toEqual({
      name: "set_theme",
      description: "Switch the UI theme",
      parameters: {
        type: "object",
        properties: { theme: { type: "string", enum: ["light", "dark", "system"] } },
        required: ["theme"],
      },
    })
  })

  it("prefers explicit parameters over the schema's own conversion", () => {
    const parameters = { type: "object", properties: { theme: { type: "string" } } }
    const action = defineAction({
      name: "set_theme",
      inputSchema: themeSchema,
      parameters,
      method: () => undefined,
    })
    expect(action.parameters).toEqual(parameters)
  })

  it("throws when the schema cannot produce JSON Schema and parameters are missing", () => {
    const opaqueSchema: StandardSchemaV1<{ theme: string }> = {
      "~standard": {
        version: 1,
        vendor: "custom",
        validate: (value) => ({ value: value as { theme: string } }),
      },
    }
    expect(() =>
      defineAction({ name: "set_theme", inputSchema: opaqueSchema, method: () => undefined }),
    ).toThrowError(/pass parameters explicitly/)
  })

  it("rejects an invalid name and a non-object schema", () => {
    expect(() =>
      defineAction({ name: "set theme", inputSchema: themeSchema, method: () => undefined }),
    ).toThrowError(/must match/)
    expect(() =>
      defineAction({ name: "count", inputSchema: z.string(), method: () => undefined }),
    ).toThrowError(/type: "object"/)
  })

  it("infers the method input from the schema", () => {
    defineAction({
      name: "set_theme",
      inputSchema: themeSchema,
      method: ({ theme }) => {
        const narrowed: "light" | "dark" | "system" = theme
        // @ts-expect-error color is not part of the schema
        void (({ color }: { color: string }) => color)({ theme })
        return narrowed
      },
    })
  })

  it("does not check the runtime when an action is defined", () => {
    expect(() =>
      defineAction({ name: "set_theme", runtime: "browser", inputSchema: themeSchema, method: () => 1 }),
    ).not.toThrow()
  })
})

describe("action.run", () => {
  it("returns the output and a ready tool message", async () => {
    const method = vi.fn(() => ({ applied: "dark" }))
    const action = defineAction({ name: "set_theme", inputSchema: themeSchema, method })

    const result = await action.run(callSetTheme)

    expect(method).toHaveBeenCalledWith({ theme: "dark" })
    expect(result).toEqual({
      ok: true,
      output: { applied: "dark" },
      message: {
        role: "tool",
        toolCallId: "call_1",
        name: "set_theme",
        content: '{"applied":"dark"}',
      },
    })
  })

  it("sends a non-empty tool message when the method returns nothing", async () => {
    const action = defineAction({ name: "set_theme", inputSchema: themeSchema, method: () => undefined })
    const result = await action.run(callSetTheme)
    expect(result.message.content).toBe('{"ok":true}')
  })

  it("returns INVALID_ARGUMENTS without calling the method", async () => {
    const method = vi.fn()
    const action = defineAction({ name: "set_theme", inputSchema: themeSchema, method })

    const result = await action.run({ ...callSetTheme, arguments: { theme: "blue" } })

    expect(method).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_ARGUMENTS")
      expect(JSON.parse(result.message.content).error.code).toBe("INVALID_ARGUMENTS")
    }
  })

  it("returns METHOD_FAILED when the method throws", async () => {
    const action = defineAction({
      name: "set_theme",
      inputSchema: themeSchema,
      method: () => {
        throw new Error("storage unavailable")
      },
    })
    const result = await action.run(callSetTheme)
    expect(result).toMatchObject({ ok: false, error: { code: "METHOD_FAILED", message: "storage unavailable" } })
  })
})

describe("runtime checks", () => {
  it("throws ACTION_RUNTIME_MISMATCH for a browser action on the server before any fetch", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const client = ai()
    const action = client.action.define({
      name: "set_theme",
      runtime: "browser",
      inputSchema: themeSchema,
      method: () => undefined,
    })

    await expectAInvokerError(
      client.text.chat({ model: "gpt-4o-mini", messages: [{ role: "user", content: "Hi" }], tools: [action] }),
      "ACTION_RUNTIME_MISMATCH",
    )
    expect(() =>
      client.text.stream({ model: "gpt-4o-mini", messages: [{ role: "user", content: "Hi" }], tools: [action] }),
    ).toThrowError(/browser action/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("throws ACTION_RUNTIME_MISMATCH for a server action in a browser", async () => {
    stubBrowser()
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const client = ai()
    const action = client.action.define({
      name: "find_order",
      runtime: "server",
      inputSchema: z.object({ orderId: z.string() }),
      method: () => ({ status: "shipped" }),
    })

    await expectAInvokerError(
      client.text.chat({ model: "gpt-4o-mini", messages: [{ role: "user", content: "Hi" }], tools: [action] }),
      "ACTION_RUNTIME_MISMATCH",
    )
    await expectAInvokerError(
      action.run({ id: "c", name: "find_order", arguments: { orderId: "1" } }),
      "ACTION_RUNTIME_MISMATCH",
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("runs a universal action in both the server and a browser", async () => {
    const action = defineAction({
      name: "get_order",
      inputSchema: z.object({ orderId: z.string() }),
      method: ({ orderId }) => ({ orderId }),
    })
    const call = { id: "c", name: "get_order", arguments: { orderId: "1" } }

    expect((await action.run(call)).ok).toBe(true)
    stubBrowser()
    expect((await action.run(call)).ok).toBe(true)
  })

  it("runs a browser action in a browser", async () => {
    stubBrowser()
    const action = defineAction({
      name: "set_theme",
      runtime: "browser",
      inputSchema: themeSchema,
      method: () => "done",
    })
    expect((await action.run(callSetTheme)).ok).toBe(true)
  })
})

describe("ai.action.invoke", () => {
  it("sends the prompt as a user message and runs the same action loop as chat", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(chatData({ content: "", toolCalls: [callSetTheme] }, "req_1", 10)))
      .mockResolvedValueOnce(jsonResponse(chatData({ content: "Dark mode is on." }, "req_2", 20)))
    vi.stubGlobal("fetch", fetchMock)

    const setTheme = vi.fn()
    const client = ai()
    const action = client.action.define({
      name: "set_theme",
      inputSchema: themeSchema,
      method: ({ theme }) => setTheme(theme),
    })

    const res = await client.action.invoke({
      model: "openai/gpt-4o-mini",
      tools: [action],
      prompt: "Switch theme to dark",
    })

    expect(setTheme).toHaveBeenCalledWith("dark")
    expect(res.message).toEqual({ role: "assistant", content: "Dark mode is on." })
    expect(res.finishReason).toBe("stop")
    expect(res.requestIds).toEqual(["req_1", "req_2"])
    expect(res.usage).toEqual({ inputTokens: 30, outputTokens: 2, totalTokens: 32 })
    expect(res.actionRuns).toHaveLength(1)

    const [first, second] = sentBodies(fetchMock)
    expect(first).toEqual({
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "Switch theme to dark" }],
      tools: [action.toTool()],
    })
    expect(first).not.toHaveProperty("prompt")
    expect(second.messages).toHaveLength(3)
  })

  it("joins provider and model like chat", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(chatData({ content: "Hi" }, "req_1")))
    vi.stubGlobal("fetch", fetchMock)

    await ai().action.invoke({ provider: "openai", model: "gpt-4o-mini", prompt: "Hello" })

    expect(sentBodies(fetchMock)[0]).toEqual({
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "Hello" }],
    })
  })

  it("rejects an empty prompt before any fetch", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)

    await expectAInvokerError(ai().action.invoke({ model: "gpt-4o-mini", prompt: "   " }), "VALIDATION_ERROR")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("throws ACTION_RUNTIME_MISMATCH for a browser action on the server before any fetch", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const client = ai()
    const action = client.action.define({
      name: "set_theme",
      runtime: "browser",
      inputSchema: themeSchema,
      method: () => undefined,
    })

    await expectAInvokerError(
      client.action.invoke({ model: "gpt-4o-mini", prompt: "Hi", tools: [action] }),
      "ACTION_RUNTIME_MISMATCH",
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("ai.text.chat with actions", () => {
  it("runs the action, sends the result back, and sums usage", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(chatData({ content: "", toolCalls: [callSetTheme] }, "req_1", 10)))
      .mockResolvedValueOnce(jsonResponse(chatData({ content: "Dark mode is on." }, "req_2", 20)))
    vi.stubGlobal("fetch", fetchMock)

    const setTheme = vi.fn()
    const client = ai()
    const action = client.action.define({
      name: "set_theme",
      inputSchema: themeSchema,
      method: ({ theme }) => setTheme(theme),
    })

    const res = await client.text.chat({
      provider: "openai",
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "Switch to dark" }],
      tools: [action],
    })

    expect(setTheme).toHaveBeenCalledWith("dark")
    expect(res.message).toEqual({ role: "assistant", content: "Dark mode is on." })
    expect(res.finishReason).toBe("stop")
    expect(res.id).toBe("req_2")
    expect(res.requestIds).toEqual(["req_1", "req_2"])
    expect(res.usage).toEqual({ inputTokens: 30, outputTokens: 2, totalTokens: 32 })
    expect(res.actionRuns).toHaveLength(1)

    const [first, second] = sentBodies(fetchMock)
    expect(first).toEqual({
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "Switch to dark" }],
      tools: [action.toTool()],
    })
    expect(second.messages).toEqual([
      { role: "user", content: "Switch to dark" },
      { role: "assistant", content: "", toolCalls: [callSetTheme] },
      { role: "tool", toolCallId: "call_1", name: "set_theme", content: '{"ok":true}' },
    ])
    expect(second).not.toHaveProperty("maxSteps")
    expect(res.messages).toEqual([...second.messages, res.message])
  })

  it("sends DECLINED to the model when approve returns false", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(chatData({ content: "", toolCalls: [callSetTheme] }, "req_1")))
      .mockResolvedValueOnce(jsonResponse(chatData({ content: "Okay, left it alone." }, "req_2")))
    vi.stubGlobal("fetch", fetchMock)

    const method = vi.fn()
    const action = defineAction({ name: "set_theme", inputSchema: themeSchema, method })
    const approve = vi.fn(() => false)

    const res = await ai().text.chat({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "Switch to dark" }],
      tools: [action],
      approve,
    })

    expect(approve).toHaveBeenCalledWith(callSetTheme, action)
    expect(method).not.toHaveBeenCalled()
    expect(res.actionRuns?.[0]?.result).toMatchObject({ ok: false, error: { code: "DECLINED" } })
    const toolMessage = sentBodies(fetchMock)[1].messages[2]
    expect(JSON.parse(toolMessage.content).error.code).toBe("DECLINED")
  })

  it("stops with tool_calls when the model also calls a plain tool", async () => {
    const plainCall = { id: "call_2", name: "lookup", arguments: { q: "x" } }
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(chatData({ content: "", toolCalls: [callSetTheme, plainCall] }, "req_1")),
      )
    vi.stubGlobal("fetch", fetchMock)

    const method = vi.fn()
    const action = defineAction({ name: "set_theme", inputSchema: themeSchema, method })

    const res = await ai().text.chat({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "Hi" }],
      tools: [action, { name: "lookup", parameters: { type: "object" } }],
    })

    expect(fetchMock).toHaveBeenCalledOnce()
    expect(method).toHaveBeenCalledOnce()
    expect(res.finishReason).toBe("tool_calls")
    expect(res.message.toolCalls).toEqual([callSetTheme, plainCall])
    expect(res.messages?.at(-1)).toMatchObject({ role: "tool", toolCallId: "call_1" })
  })

  it("stops at maxSteps", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () =>
        jsonResponse(chatData({ content: "", toolCalls: [callSetTheme] }, "req")),
      )
    vi.stubGlobal("fetch", fetchMock)

    const action = defineAction({ name: "set_theme", inputSchema: themeSchema, method: () => 1 })
    const res = await ai().text.chat({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "Hi" }],
      tools: [action],
      maxSteps: 2,
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(res.finishReason).toBe("max_steps")
    expect(res.actionRuns).toHaveLength(2)
  })

  it("throws on a duplicate name across tools and actions", async () => {
    const action = defineAction({ name: "set_theme", inputSchema: themeSchema, method: () => 1 })
    await expectAInvokerError(
      ai().text.chat({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: "Hi" }],
        tools: [action, { name: "set_theme", parameters: { type: "object" } }],
      }),
      "VALIDATION_ERROR",
    )
  })

  it("keeps the plain result shape when no actions are passed", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(chatData({ content: "Hi" }, "req_1")))
    vi.stubGlobal("fetch", fetchMock)

    const res = await ai().text.chat({ model: "gpt-4o-mini", messages: [{ role: "user", content: "Hi" }] })

    expect(Object.keys(res).sort()).toEqual(["id", "message", "model", "usage"])
  })
})

describe("ai.text.stream with actions", () => {
  it("yields each step, an action_result, and one final done with summed usage", async () => {
    const step1 = [
      'event: meta\ndata: {"id":"req_1","model":"openai/gpt-4o-mini"}\n\n',
      `event: tool_call\ndata: ${JSON.stringify(callSetTheme)}\n\n`,
      `event: done\ndata: ${JSON.stringify({
        message: { role: "assistant", content: "", toolCalls: [callSetTheme] },
        usage: { inputTokens: 10, outputTokens: 1, totalTokens: 11 },
      })}\n\n`,
    ].join("")
    const step2 = [
      'event: meta\ndata: {"id":"req_2","model":"openai/gpt-4o-mini"}\n\n',
      'event: delta\ndata: {"content":"Dark mode is on."}\n\n',
      `event: done\ndata: ${JSON.stringify({
        message: { role: "assistant", content: "Dark mode is on." },
        usage: { inputTokens: 20, outputTokens: 1, totalTokens: 21 },
      })}\n\n`,
    ].join("")
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(sseResponse(step1))
      .mockResolvedValueOnce(sseResponse(step2))
    vi.stubGlobal("fetch", fetchMock)

    const setTheme = vi.fn()
    const action = defineAction({
      name: "set_theme",
      inputSchema: themeSchema,
      method: ({ theme }) => setTheme(theme),
    })

    const events: TextStreamEvent[] = []
    for await (const event of ai().text.stream({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "Switch to dark" }],
      tools: [action],
    })) {
      events.push(event)
    }

    expect(events.map((e) => e.type)).toEqual([
      "meta",
      "tool_call",
      "action_result",
      "meta",
      "delta",
      "done",
    ])
    expect(setTheme).toHaveBeenCalledWith("dark")
    expect(events[2]).toMatchObject({ id: "call_1", name: "set_theme", result: { ok: true } })
    expect(events[5]).toMatchObject({
      type: "done",
      message: { role: "assistant", content: "Dark mode is on." },
      usage: { inputTokens: 30, outputTokens: 2, totalTokens: 32 },
      finishReason: "stop",
      requestIds: ["req_1", "req_2"],
    })

    const second = sentBodies(fetchMock)[1]
    expect(second.messages.at(-1)).toEqual({
      role: "tool",
      toolCallId: "call_1",
      name: "set_theme",
      content: '{"ok":true}',
    })
  })

  it("sends providerMetadata back unchanged on the next step", async () => {
    const signedCall = { ...callSetTheme, providerMetadata: { gemini: { thoughtSignature: "sig-abc" } } }
    const step1 = [
      'event: meta\ndata: {"id":"req_1","model":"gemini/gemini-3-flash"}\n\n',
      `event: tool_call\ndata: ${JSON.stringify(signedCall)}\n\n`,
      `event: done\ndata: ${JSON.stringify({
        message: { role: "assistant", content: "", toolCalls: [signedCall] },
        usage: null,
      })}\n\n`,
    ].join("")
    const step2 = [
      'event: meta\ndata: {"id":"req_2","model":"gemini/gemini-3-flash"}\n\n',
      `event: done\ndata: ${JSON.stringify({
        message: { role: "assistant", content: "Done." },
        usage: null,
      })}\n\n`,
    ].join("")
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(sseResponse(step1))
      .mockResolvedValueOnce(sseResponse(step2))
    vi.stubGlobal("fetch", fetchMock)

    const action = defineAction({ name: "set_theme", inputSchema: themeSchema, method: () => undefined })
    const events: TextStreamEvent[] = []
    for await (const event of ai().text.stream({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "Switch to dark" }],
      tools: [action],
    })) {
      events.push(event)
    }

    expect(events[1]).toEqual({ type: "tool_call", ...signedCall })
    const second = sentBodies(fetchMock)[1]
    expect(second.messages[1]).toEqual({ role: "assistant", content: "", toolCalls: [signedCall] })
  })
})
