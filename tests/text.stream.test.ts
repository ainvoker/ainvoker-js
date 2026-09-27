import "dotenv/config"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AInvoker, AInvokerError, isAInvokerError } from "../src/index.js"
import type { TextStreamEvent } from "../src/index.js"

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function sseResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/event-stream" },
  })
}

const happySse = [
  'event: meta\ndata: {"id":"req_stream","model":"openai/gpt-4o-mini"}\n\n',
  'event: delta\ndata: {"content":"Hello"}\n\n',
  'event: delta\ndata: {"content":"!"}\n\n',
  'event: done\ndata: {"message":{"role":"assistant","content":"Hello!"},"usage":{"inputTokens":10,"outputTokens":5,"totalTokens":15}}\n\n',
].join("")

async function collect(events: AsyncIterable<TextStreamEvent>): Promise<TextStreamEvent[]> {
  const out: TextStreamEvent[] = []
  for await (const event of events) {
    out.push(event)
  }
  return out
}

describe("ai.text.stream", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("POSTs /v1/text/stream with joined provider/model and parses events in order", async () => {
    const fetchMock = vi.fn().mockResolvedValue(sseResponse(happySse))
    vi.stubGlobal("fetch", fetchMock)

    const ai = new AInvoker({
      apiKey: "ain_test_key",
      baseUrl: "http://localhost:3000",
    })

    const events = await collect(
      ai.text.stream({
        provider: "openai",
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: "Hi" }],
        temperature: 0.2,
        maxTokens: 64,
      }),
    )

    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe("http://localhost:3000/v1/text/stream")
    expect(init.method).toBe("POST")
    expect(init.headers).toMatchObject({
      Authorization: "Bearer ain_test_key",
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    })
    expect(JSON.parse(String(init.body))).toEqual({
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "Hi" }],
      temperature: 0.2,
      maxTokens: 64,
    })
    expect(JSON.parse(String(init.body))).not.toHaveProperty("provider")

    expect(events).toEqual([
      { type: "meta", id: "req_stream", model: "openai/gpt-4o-mini" },
      { type: "delta", content: "Hello" },
      { type: "delta", content: "!" },
      {
        type: "done",
        message: { role: "assistant", content: "Hello!" },
        usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      },
    ])
  })

  it("sends a bare model name when provider is omitted", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      sseResponse(
        'event: meta\ndata: {"id":"r1","model":"openai/gpt-4o-mini"}\n\nevent: done\ndata: {"message":{"role":"assistant","content":"ok"},"usage":null}\n\n',
      ),
    )
    vi.stubGlobal("fetch", fetchMock)

    const ai = new AInvoker({ apiKey: "ain_test_key", baseUrl: "http://localhost:3000" })
    await collect(
      ai.text.stream({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: "Hi" }],
      }),
    )

    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "Hi" }],
    })
  })

  it("forwards reasoning in the request body", async () => {
    const fetchMock = vi.fn().mockResolvedValue(sseResponse(happySse))
    vi.stubGlobal("fetch", fetchMock)

    const ai = new AInvoker({ apiKey: "ain_test_key", baseUrl: "http://localhost:3000" })
    await collect(
      ai.text.stream({
        provider: "gemini",
        model: "gemini-3.6-flash",
        messages: [{ role: "user", content: "Hi" }],
        reasoning: "minimal",
      }),
    )

    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      model: "gemini/gemini-3.6-flash",
      messages: [{ role: "user", content: "Hi" }],
      reasoning: "minimal",
    })
  })

  it("sends tools and tool messages, and parses tool_call events", async () => {
    const call = { id: "call_abc", name: "get_weather", arguments: { city: "Manila" } }
    const toolSse = [
      'event: meta\ndata: {"id":"req_tool","model":"openai/gpt-4o-mini"}\n\n',
      `event: tool_call\ndata: ${JSON.stringify(call)}\n\n`,
      `event: done\ndata: ${JSON.stringify({
        message: { role: "assistant", content: "", toolCalls: [call] },
        usage: null,
      })}\n\n`,
    ].join("")
    const fetchMock = vi.fn().mockResolvedValue(sseResponse(toolSse))
    vi.stubGlobal("fetch", fetchMock)

    const tools = [
      {
        name: "get_weather",
        parameters: { type: "object", properties: { city: { type: "string" } } },
      },
    ]
    const messages = [
      { role: "user" as const, content: "Weather?" },
      { role: "assistant" as const, content: "", toolCalls: [call] },
      { role: "tool" as const, toolCallId: "call_abc", name: "get_weather", content: "31C" },
    ]

    const ai = new AInvoker({ apiKey: "ain_test_key", baseUrl: "http://localhost:3000" })
    const events = await collect(
      ai.text.stream({ provider: "openai", model: "gpt-4o-mini", messages, tools }),
    )

    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      model: "openai/gpt-4o-mini",
      messages,
      tools,
    })
    expect(events).toEqual([
      { type: "meta", id: "req_tool", model: "openai/gpt-4o-mini" },
      { type: "tool_call", ...call },
      {
        type: "done",
        message: { role: "assistant", content: "", toolCalls: [call] },
        usage: null,
      },
    ])
  })

  it("rejects an unknown reasoning level at compile time", () => {
    const ai = new AInvoker({ apiKey: "ain_test_key", baseUrl: "http://localhost:3000" })

    void ai.text.stream({
      provider: "gemini",
      model: "gemini-3.6-flash",
      messages: [{ role: "user", content: "Hi" }],
      // @ts-expect-error reasoning must be minimal | low | medium | high
      reasoning: "extreme",
    })
  })

  it("accepts gemini-3.5-flash-lite for gemini and joins the slug", async () => {
    const fetchMock = vi.fn().mockResolvedValue(sseResponse(happySse))
    vi.stubGlobal("fetch", fetchMock)

    const ai = new AInvoker({ apiKey: "ain_test_key", baseUrl: "http://localhost:3000" })
    await collect(
      ai.text.stream({
        provider: "gemini",
        model: "gemini-3.5-flash-lite",
        messages: [{ role: "user", content: "Hi" }],
      }),
    )

    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)).model).toBe(
      "gemini/gemini-3.5-flash-lite",
    )
  })

  it("rejects cross-provider catalog literals at compile time", () => {
    const ai = new AInvoker({ apiKey: "ain_test_key", baseUrl: "http://localhost:3000" })

    // @ts-expect-error openai provider cannot take a Gemini Flash-Lite model name
    void ai.text.stream({
      provider: "openai",
      model: "gemini-3.5-flash-lite",
      messages: [{ role: "user", content: "Hi" }],
    })

    // @ts-expect-error openai provider cannot take a Gemini model name
    void ai.text.stream({
      provider: "openai",
      model: "gemini-3.6-flash",
      messages: [{ role: "user", content: "Hi" }],
    })

    // @ts-expect-error gpt-4o-mini is not a Gemini model
    void ai.text.stream({
      provider: "gemini",
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "Hi" }],
    })
  })

  it("throws AInvokerError on non-2xx before the stream starts", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(
        { error: { code: "NOT_FOUND", message: "Unknown or inactive text model" } },
        404,
      ),
    )
    vi.stubGlobal("fetch", fetchMock)

    const ai = new AInvoker({ apiKey: "ain_test_key", baseUrl: "http://localhost:3000" })

    await expect(
      collect(
        ai.text.stream({
          model: "missing",
          messages: [{ role: "user", content: "Hi" }],
        }),
      ),
    ).rejects.toMatchObject({
      status: 404,
      code: "NOT_FOUND",
    })
  })

  it("yields an error event then throws AInvokerError", async () => {
    const body = [
      'event: meta\ndata: {"id":"req_err","model":"openai/gpt-4o-mini"}\n\n',
      'event: delta\ndata: {"content":"Hi"}\n\n',
      'event: error\ndata: {"code":"UPSTREAM_ERROR","message":"provider failed"}\n\n',
    ].join("")
    const fetchMock = vi.fn().mockResolvedValue(sseResponse(body))
    vi.stubGlobal("fetch", fetchMock)

    const ai = new AInvoker({ apiKey: "ain_test_key", baseUrl: "http://localhost:3000" })
    const seen: TextStreamEvent[] = []

    try {
      for await (const event of ai.text.stream({
        provider: "openai",
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: "Hi" }],
      })) {
        seen.push(event)
      }
      expect.unreachable("expected throw after error event")
    } catch (error) {
      expect(isAInvokerError(error)).toBe(true)
      expect(error).toBeInstanceOf(AInvokerError)
      expect(error).toMatchObject({
        status: 200,
        code: "UPSTREAM_ERROR",
        message: "provider failed",
      })
    }

    expect(seen).toEqual([
      { type: "meta", id: "req_err", model: "openai/gpt-4o-mini" },
      { type: "delta", content: "Hi" },
      { type: "error", code: "UPSTREAM_ERROR", message: "provider failed" },
    ])
  })

  it("parses events when SSE chunks split mid-line", async () => {
    const full = happySse
    const mid = Math.floor(full.length / 2)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder()
        controller.enqueue(encoder.encode(full.slice(0, mid)))
        controller.enqueue(encoder.encode(full.slice(mid)))
        controller.close()
      },
    })
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
    )
    vi.stubGlobal("fetch", fetchMock)

    const ai = new AInvoker({ apiKey: "ain_test_key", baseUrl: "http://localhost:3000" })
    const events = await collect(
      ai.text.stream({
        provider: "openai",
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: "Hi" }],
      }),
    )

    expect(events.map((e) => e.type)).toEqual(["meta", "delta", "delta", "done"])
  })
})
