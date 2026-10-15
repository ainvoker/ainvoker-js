# ainvoker

Official TypeScript/JavaScript SDK for the AInvoker AI gateway.

[Docs](https://ainvoker.com/docs/sdk) · [Getting started](https://ainvoker.com/docs/getting-started) · [API](https://api.ainvoker.dev)

AInvoker is an AI gateway. This package calls one HTTP API and routes to providers such as OpenAI and Gemini. Create projects, API keys, and billing in the [dashboard](https://ainvoker.com). Use the SDK to call models from your application.

Current release: **3.2.3** — `ai.text.chat`, `ai.text.stream`, `ai.image.generate`, `ai.action.define`, and `ai.action.invoke` (optional `reasoning` on text; `gemini-3.5-flash-lite` in the catalog).

## Install

```bash
npm install ainvoker
```

Requires Node.js 18+ (native `fetch`). The package ships ESM and CommonJS.

## Quick start

```ts
import { AInvoker, isAInvokerError } from "ainvoker"

const ai = new AInvoker({
  apiKey: process.env.AINVOKER_API_KEY!,
  // optional — defaults to https://api.ainvoker.dev
})

try {
  const result = await ai.text.chat({
    provider: "openai",
    model: "gpt-4o-mini",
    messages: [{ role: "user", content: "Hello" }],
  })
  console.log(result.message.content)
} catch (error) {
  if (isAInvokerError(error)) {
    console.error(error.status, error.code, error.message)
  } else {
    throw error
  }
}
```

1. [Sign up](https://ainvoker.com/signup) and open your Personal workspace.
2. Create a project and an API key (`ain_…`). Keep it server-side.
3. Call `ai.text.chat` or `ai.text.stream`. See [Getting Started](https://ainvoker.com/docs/getting-started).

## Client options

| Option | Required | Notes |
| --- | --- | --- |
| `apiKey` | Yes | Project key starting with `ain_`. Sent as `Authorization: Bearer`. |
| `baseUrl` | No | Defaults to `https://api.ainvoker.dev`. |

## Text chat

`ai.text.chat(params)` calls `POST /v1/text/chat` and unwraps the `{ data }` envelope.

| Field | Required | Notes |
| --- | --- | --- |
| `provider` | No | Catalog provider, for example `openai` or `gemini`. When set, autocomplete narrows `model` to that provider. When a `model` is chosen first, autocomplete narrows `provider` to matching providers. |
| `model` | Yes | Short model name (for example `gpt-4o-mini`). With `provider`, the SDK sends `provider/model`. Without `provider`, the bare name is sent and the API resolves it when unique. Models added to the catalog after this SDK release are accepted as plain strings without autocomplete. |
| `messages` | Yes | At least one message. Roles: `system`, `user`, `assistant`. |
| `temperature` | No | Sampling temperature from 0 to 2. |
| `maxTokens` | No | Maximum tokens to generate. When omitted, the gateway reserves and caps output at 8192. |
| `reasoning` | No | `minimal`, `low`, `medium`, or `high`. Thinking depth for models that support it (Gemini); lower reaches the first token faster. Ignored by models without thinking, such as `gpt-4o-mini`. Omit for the provider default. |

The result is `{ id, model, message, usage }`. `usage` is `{ inputTokens, outputTokens, totalTokens }` or `null` when the gateway does not report it. For thinking models, `outputTokens` includes thinking tokens.

For Gemini models, include at least one `user` or `assistant` message. A system-only prompt is not enough.

Model catalog and plan limits: [Models](https://ainvoker.com/docs/models) · [Limits](https://ainvoker.com/docs/limits).

## Text stream

`ai.text.stream(params)` calls `POST /v1/text/stream` with the same params as chat. It returns an async iterable of typed events (it does **not** unwrap a `{ data }` envelope):

| Event | Fields |
| --- | --- |
| `meta` | `id`, `model` |
| `delta` | `content` |
| `done` | `message`, `usage` |
| `error` | `code`, `message` |

```ts
for await (const event of ai.text.stream({
  provider: "openai",
  model: "gpt-4o-mini",
  messages: [{ role: "user", content: "Hello" }],
})) {
  if (event.type === "delta") process.stdout.write(event.content)
}
```

Non-2xx responses before the stream starts throw `AInvokerError` like chat. If an `error` event arrives mid-stream, the SDK yields that event and then throws `AInvokerError` (HTTP status `200` because the SSE response already started; `code` and `message` come from the event).

See [Text Stream](https://ainvoker.com/docs/text-stream).

## Image generation

`ai.image.generate(params)` calls `POST /v1/image/generate`. Image models are available on Pro and Scale only; Free workspaces get `403 MODEL_NOT_ALLOWED_ON_PLAN`. OpenAI (`gpt-image-2.5-flare`, `gpt-image-2.5-sunburst`) and Gemini (`gemini-3.1-flash-lite-image`, `gemini-nano-banana-2.1`, `gemini-3-pro-image`) models are in the catalog.

```ts
const result = await ai.image.generate({
  provider: "openai",
  model: "gpt-image-2.5-flare",
  prompt: "A cute puppy eating carrots",
  size: "1024x1024", // or 1024x1536, 1536x1024, auto
  quality: "medium", // low, medium, high, xhigh, max, auto
})

await fs.writeFile("puppy.png", Buffer.from(result.image.base64, "base64"))
```

Optional fields: `n` (1 to 4 images, default 1), `size`, `quality`, and `outputFormat` (`png`, `jpeg`, or `webp`); Gemini models ignore `size`, `quality`, and `outputFormat`. The result is `{ id, model, images, image, usage }`, where `image` is the first entry of `images` and each entry is `{ base64, mimeType, revisedPrompt? }`. The gateway does not store image bytes, so save them yourself.

See [Image Generation](https://ainvoker.com/docs/image-generate).

## Actions

`ai.action.define` pairs a tool with a method that runs in your app. Pass actions in `tools` on chat or stream and the SDK runs them when the model calls them. `ai.action.invoke` is the same as `ai.text.chat` with a single user message, so you pass `prompt` instead of `messages`:

```ts
const result = await ai.action.invoke({
  model: "openai/gpt-4o-mini",
  tools: [setThemeAction],
  prompt: "Switch theme to dark",
})
```

See [Actions](https://ainvoker.com/docs/text-chat#actions).

## Errors

Failures throw `AInvokerError` (`status`, `code`, `message`, and `body` when the response was parsed). Use `isAInvokerError` to narrow the type.

| HTTP | Code | Typical cause |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Invalid request body |
| 401 | `UNAUTHORIZED` | Missing, invalid, or expired API key |
| 402 | `SUBSCRIPTION_REQUIRED` | No active plan on the workspace |
| 403 | `FORBIDDEN` | Access denied for this project |
| 403 | `MODEL_NOT_ALLOWED_ON_PLAN` | Model not available on your plan |
| 403 | `MODEL_DISABLED` | Model disabled on the project allowlist |
| 404 | `NOT_FOUND` | Unknown model |
| 429 | `RATE_LIMIT_EXCEEDED` | Monthly request or token quota |
| 500 | `INTERNAL_ERROR` | Unexpected server error |
| 400 / 502 | `UPSTREAM_ERROR` | Provider rejected the request or returned an unusable reply |
| 503 | `PROVIDER_UNAVAILABLE` | Provider overloaded or unreachable; safe to retry |

The gateway retries a provider once before returning `PROVIDER_UNAVAILABLE`, and the SDK retries that code up to `maxRetries` times (default `2`) with a short backoff. Set `maxRetries: 0` to handle it yourself. Each request that reaches AInvoker counts toward your monthly request limit, including failed ones.

Client-side codes (no HTTP success body): `NETWORK_ERROR`, `INVALID_RESPONSE`, `HTTP_ERROR`.

See [Errors](https://ainvoker.com/docs/errors).

## Browser

Do not put `ain_` keys in frontend code. The supported pattern is: the browser calls your backend, and your server uses this SDK with `AINVOKER_API_KEY`.

Keys are created as either **Server** (default) or **Browser**, and the type cannot be changed later:

- **Server** keys are for Node and other server calls. Any request with an `Origin` header is rejected with `403 ORIGIN_NOT_ALLOWED`.
- **Browser** keys are for direct browser calls. The app origin must be listed under **Project → Settings → Allowed app URLs** (exact scheme, host, and port). Requests without an `Origin` get `403 ORIGIN_REQUIRED`; unlisted origins get `403 ORIGIN_NOT_ALLOWED`.

Origin allowlisting does not hide a key shipped in a bundle, and a script outside a browser can fake the `Origin` header. Give browser keys minimal permissions and an expiry.

See [Browser usage](https://ainvoker.com/docs/sdk/browser).

## Local smoke

```bash
AINVOKER_API_KEY=ain_... npm run smoke
```

Optional: `AINVOKER_BASE_URL`, `AINVOKER_MODEL` (defaults to `openai/gpt-4o-mini` as a slug; omit `provider` in smoke and send the env value as `model`).

## License

MIT
