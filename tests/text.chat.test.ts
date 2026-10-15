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

  it("POSTs provider/model slug when provider is set", async () => {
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
      provider: "openai",
      model: "gpt-4o-mini",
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
    expect(JSON.parse(String(init.body))).not.toHaveProperty("provider")

    expect(result).toEqual({
      id: "req_123",
      model: "openai/gpt-4o-mini",
      message: { role: "assistant", content: "Hello" },
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    })
  })

  it("sends a bare model name when provider is omitted", async () => {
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

    const ai = new AInvoker({ apiKey: "ain_test_key", baseUrl: "http://localhost:3000" })
    await ai.text.chat({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "Hi" }],
    })

    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "Hi" }],
    })
  })

  it("accepts either catalog model when provider is omitted", async () => {
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          data: {
            id: "req_1",
            model: "gemini/gemini-3.6-flash",
            message: { role: "assistant", content: "ok" },
            usage: null,
          },
        }),
      ),
    )
    vi.stubGlobal("fetch", fetchMock)

    const ai = new AInvoker({ apiKey: "ain_test_key", baseUrl: "http://localhost:3000" })
    await ai.text.chat({
      model: "gemini-3.6-flash",
      messages: [{ role: "user", content: "Hi" }],
    })
    await ai.text.chat({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "Hi" }],
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("rejects cross-provider catalog literals at compile time", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () =>
        jsonResponse({
          data: {
            id: "req_1",
            model: "openai/gpt-4o-mini",
            message: { role: "assistant", content: "ok" },
            usage: null,
          },
        }),
      ),
    )
    const ai = new AInvoker({ apiKey: "ain_test_key", baseUrl: "http://localhost:3000" })

    // @ts-expect-error openai provider cannot take a Gemini model name
    void ai.text.chat({
      provider: "openai",
      model: "gemini-3.6-flash",
      messages: [{ role: "user", content: "Hi" }],
    })

    // @ts-expect-error gpt-4o-mini is not a Gemini model
    void ai.text.chat({
      provider: "gemini",
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "Hi" }],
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
      provider: "openai",
      model: "gpt-4o-mini",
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
      provider: "openai",
      model: "gpt-4o-mini",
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
        provider: "openai",
        model: "gpt-4o-mini",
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
      provider: "openai" as const,
      model: "gpt-4o-mini" as const,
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
        provider: "openai",
        model: "gpt-4o-mini",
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
        provider: "openai",
        model: "gpt-4o-mini",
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
        provider: "openai",
        model: "gpt-4o-mini",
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
        provider: "openai",
        model: "gpt-4o-mini",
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

  describe("PROVIDER_UNAVAILABLE retries", () => {
    const unavailable = () =>
      jsonResponse(
        { error: { code: "PROVIDER_UNAVAILABLE", message: "This model is busy" } },
        503,
      )
    const success = () =>
      jsonResponse({
        data: {
          id: "req_retry",
          model: "gemini/gemini-3.5-flash-lite",
          message: { role: "assistant", content: "Hi" },
          usage: null,
        },
      })
    const params = {
      model: "gemini-3.5-flash-lite",
      messages: [{ role: "user" as const, content: "Hi" }],
    }

    afterEach(() => {
      vi.useRealTimers()
    })

    it("retries with backoff and returns the eventual success", async () => {
      vi.useFakeTimers()
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(unavailable())
        .mockResolvedValueOnce(unavailable())
        .mockResolvedValueOnce(success())
      vi.stubGlobal("fetch", fetchMock)

      const pending = new AInvoker({ apiKey: "ain_test_key" }).text.chat(params)
      await vi.runAllTimersAsync()

      await expect(pending).resolves.toMatchObject({ id: "req_retry" })
      expect(fetchMock).toHaveBeenCalledTimes(3)
    })

    it("throws after maxRetries attempts", async () => {
      vi.useFakeTimers()
      const fetchMock = vi.fn().mockImplementation(async () => unavailable())
      vi.stubGlobal("fetch", fetchMock)

      const assertion = expect(
        new AInvoker({ apiKey: "ain_test_key", maxRetries: 1 }).text.chat(params),
      ).rejects.toMatchObject({ status: 503, code: "PROVIDER_UNAVAILABLE" })
      await vi.runAllTimersAsync()
      await assertion

      expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it("does not retry when maxRetries is 0 or the error is not PROVIDER_UNAVAILABLE", async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(unavailable())
        .mockResolvedValueOnce(
          jsonResponse({ error: { code: "UPSTREAM_ERROR", message: "bad request" } }, 400),
        )
      vi.stubGlobal("fetch", fetchMock)

      await expect(
        new AInvoker({ apiKey: "ain_test_key", maxRetries: 0 }).text.chat(params),
      ).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" })
      await expect(new AInvoker({ apiKey: "ain_test_key" }).text.chat(params)).rejects.toMatchObject(
        { code: "UPSTREAM_ERROR" },
      )
      expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it("rejects a negative maxRetries", () => {
      expect(() => new AInvoker({ apiKey: "ain_test_key", maxRetries: -1 })).toThrow(
        /maxRetries/,
      )
    })
  })
})
