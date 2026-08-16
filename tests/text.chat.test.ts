import "dotenv/config"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AInvoker, AInvokerError, isAInvokerError } from "../src/index.js"

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

describe("ai.text.chat", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("POSTs to /v1/text/chat with Bearer auth and unwraps data", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        data: {
          id: "req_123",
          model: "openai/gpt-4o-mini",
          message: { role: "assistant", content: "Hello" },
          usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
        },
      }),
    )
    vi.stubGlobal("fetch", fetchMock)

    const ai = new AInvoker({
      apiKey: "ain_test_key",
      baseUrl: "http://localhost:3000",
    })

    const result = await ai.text.chat({
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "Hi" }],
      temperature: 0.2,
      maxTokens: 64,
    })

    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe("http://localhost:3000/v1/text/chat")
    expect(init.method).toBe("POST")
    expect(init.headers).toMatchObject({
      Authorization: "Bearer ain_test_key",
      "Content-Type": "application/json",
    })
    expect(JSON.parse(String(init.body))).toEqual({
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "Hi" }],
      temperature: 0.2,
      maxTokens: 64,
    })

    expect(result).toEqual({
      id: "req_123",
      model: "openai/gpt-4o-mini",
      message: { role: "assistant", content: "Hello" },
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    })
  })

  it("uses the default baseUrl when omitted", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        data: {
          id: "req_1",
          model: "openai/gpt-4o-mini",
          message: { role: "assistant", content: "ok" },
          usage: null,
        },
      }),
    )
    vi.stubGlobal("fetch", fetchMock)

    const ai = new AInvoker({ apiKey: "ain_test_key" })
    await ai.text.chat({
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "Hi" }],
    })

    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${process.env.AINVOKER_BASE_URL}/v1/text/chat`)
  })

  it("strips trailing slashes from baseUrl", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        data: {
          id: "req_1",
          model: "openai/gpt-4o-mini",
          message: { role: "assistant", content: "ok" },
          usage: null,
        },
      }),
    )
    vi.stubGlobal("fetch", fetchMock)

    const ai = new AInvoker({
      apiKey: "ain_test_key",
      baseUrl: "http://localhost:3000///",
    })
    await ai.text.chat({
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "Hi" }],
    })

    expect(fetchMock.mock.calls[0]?.[0]).toBe("http://localhost:3000/v1/text/chat")
  })

  it("throws AInvokerError on API error bodies", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(
          { error: { code: "UNAUTHORIZED", message: "API key required" } },
          401,
        ),
      ),
    )

    const ai = new AInvoker({ apiKey: "ain_bad" })

    let caught: unknown
    try {
      await ai.text.chat({
        model: "openai/gpt-4o-mini",
        messages: [{ role: "user", content: "Hi" }],
      })
    } catch (error) {
      caught = error
    }

    expect(isAInvokerError(caught)).toBe(true)
    expect(caught).toBeInstanceOf(AInvokerError)
    expect(caught).toMatchObject({
      name: "AInvokerError",
      status: 401,
      code: "UNAUTHORIZED",
      message: "API key required",
      body: { error: { code: "UNAUTHORIZED", message: "API key required" } },
    })
  })

  it("maps NOT_FOUND and VALIDATION_ERROR codes from the API", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          { error: { code: "NOT_FOUND", message: 'Unknown or inactive text model "x/y"' } },
          404,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          { error: { code: "VALIDATION_ERROR", message: "Invalid body" } },
          400,
        ),
      )
    vi.stubGlobal("fetch", fetchMock)

    const ai = new AInvoker({ apiKey: "ain_test_key" })
    const params = {
      model: "openai/gpt-4o-mini" as const,
      messages: [{ role: "user" as const, content: "Hi" }],
    }

    await expect(ai.text.chat(params)).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
    })
    await expect(ai.text.chat(params)).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      status: 400,
    })
  })

  it("falls back to HTTP_ERROR when the error body is missing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 503 })))

    const ai = new AInvoker({ apiKey: "ain_test_key" })

    await expect(
      ai.text.chat({
        model: "openai/gpt-4o-mini",
        messages: [{ role: "user", content: "Hi" }],
      }),
    ).rejects.toMatchObject({
      code: "HTTP_ERROR",
      status: 503,
      message: "Request failed with status 503",
    })
  })

  it("throws INVALID_RESPONSE for non-JSON bodies", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("<html>nope</html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        }),
      ),
    )

    const ai = new AInvoker({ apiKey: "ain_test_key" })

    await expect(
      ai.text.chat({
        model: "openai/gpt-4o-mini",
        messages: [{ role: "user", content: "Hi" }],
      }),
    ).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
      message: "Response body was not valid JSON",
    })
  })

  it("throws INVALID_RESPONSE when the success envelope is missing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ ok: true })))

    const ai = new AInvoker({ apiKey: "ain_test_key" })

    await expect(
      ai.text.chat({
        model: "openai/gpt-4o-mini",
        messages: [{ role: "user", content: "Hi" }],
      }),
    ).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
      message: "Response missing data envelope",
      body: { ok: true },
    })
  })

  it("throws NETWORK_ERROR when fetch rejects", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")))

    const ai = new AInvoker({ apiKey: "ain_test_key" })

    await expect(
      ai.text.chat({
        model: "openai/gpt-4o-mini",
        messages: [{ role: "user", content: "Hi" }],
      }),
    ).rejects.toMatchObject({
      code: "NETWORK_ERROR",
      status: 0,
      message: "fetch failed",
    })
  })

  it("rejects an empty apiKey", () => {
    expect(() => new AInvoker({ apiKey: "   " })).toThrow(/apiKey is required/)
  })
})
