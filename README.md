# @ainvoker/sdk

Official TypeScript/JavaScript SDK for the AInvoker AI gateway.

## Install

```bash
npm install ainvoker
```

Requires Node.js 18+ (native `fetch`).

## Quick start

```ts
import { Ainvoker, isAinvokerError } from "ainvoker"

const ai = new Ainvoker({
  apiKey: process.env.AINVOKER_API_KEY!,
  // optional — defaults to http://localhost:3000
  // baseUrl: "https://api.example.com",
})

try {
  const result = await ai.text.chat({
    model: "openai/gpt-4o-mini",
    messages: [{ role: "user", content: "Hello" }],
  })
  console.log(result.message.content)
} catch (error) {
  if (isAinvokerError(error)) {
    console.error(error.status, error.code, error.message)
  } else {
    throw error
  }
}
```

## Local smoke

With the API running locally:

1. Copy `.env.example` → `.env` and set `AINVOKER_API_KEY`
2. Run:

```bash
npm run smoke
```

Optional env: `AINVOKER_BASE_URL`, `AINVOKER_MODEL`.

## Development

```bash
npm install
npm test
npm run build
```

## Publishing

Version is semver (`0.1.0` while the API surface is early). Before publish:

```bash
npm run prepublishOnly   # typecheck + test + build
npm publish              # requires npm login + @ainvoker org access
```

`publishConfig.access` is `public` so the scoped package can be published without a paid org private default.
