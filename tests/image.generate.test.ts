import { afterEach, describe, expect, it, vi } from "vitest"
import { AInvoker, AInvokerError } from "../src/index.js"

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

const image = { base64: "aGVsbG8=", mimeType: "image/png" }

describe("ai.image.generate", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("POSTs a provider/model slug and exposes the first image", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        data: {
          id: "req_img",
          model: "openai/gpt-image-2.5-flare",
          images: [image],
          usage: { inputTokens: 12, outputTokens: 1000, totalTokens: 1012 },
        },
      }),
    )
    vi.stubGlobal("fetch", fetchMock)

    const ai = new AInvoker({ apiKey: "ain_test_key", baseUrl: "http://localhost:3000" })
    const result = await ai.image.generate({
      provider: "openai",
      model: "gpt-image-2.5-flare",
      prompt: "A cute puppy eating carrots",
      size: "1024x1024",
      quality: "low",
    })

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe("http://localhost:3000/v1/image/generate")
    expect(JSON.parse(String(init.body))).toEqual({
      model: "openai/gpt-image-2.5-flare",
      prompt: "A cute puppy eating carrots",
      size: "1024x1024",
      quality: "low",
    })
    expect(result.image).toEqual(image)
    expect(result.images).toEqual([image])
    expect(result.usage?.totalTokens).toBe(1012)
  })

  it("sends a slug passed as model unchanged", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        data: { id: "req_img", model: "openai/gpt-image-2.5-flare", images: [image], usage: null },
      }),
    )
    vi.stubGlobal("fetch", fetchMock)

    const ai = new AInvoker({ apiKey: "ain_test_key", baseUrl: "http://localhost:3000" })
    await ai.image.generate({ model: "openai/gpt-image-2.5-flare", prompt: "A puppy" })

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toEqual({
      model: "openai/gpt-image-2.5-flare",
      prompt: "A puppy",
    })
  })

  it("throws AInvokerError for a Free plan rejection", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(
          {
            error: {
              code: "MODEL_NOT_ALLOWED_ON_PLAN",
              message: 'Model "gpt-image-2.5-flare" is not available on the Free plan',
            },
          },
          403,
        ),
      ),
    )

    const ai = new AInvoker({ apiKey: "ain_test_key", baseUrl: "http://localhost:3000" })
    const error = await ai.image
      .generate({ provider: "openai", model: "gpt-image-2.5-flare", prompt: "A puppy" })
      .catch((err: unknown) => err)

    expect(error).toBeInstanceOf(AInvokerError)
    expect(error).toMatchObject({ status: 403, code: "MODEL_NOT_ALLOWED_ON_PLAN" })
  })
})
