/**
 * Live smoke against a running AInvoker API.
 *
 * Prerequisites:
 *   1. API listening (default http://localhost:3000)
 *   2. A project API key in AINVOKER_API_KEY (or .env)
 *
 * Usage:
 *   npm run smoke
 *   AINVOKER_API_KEY=ain_... npm run smoke
 */
import "dotenv/config"
import { AInvoker, isAInvokerError } from "../src/index.js"

const apiKey = process.env.AINVOKER_API_KEY
const baseUrl = process.env.AINVOKER_BASE_URL
const model = process.env.AINVOKER_MODEL ?? "gpt-4o-mini"
const provider = process.env.AINVOKER_PROVIDER

async function main() {
  if (!apiKey || apiKey.trim().length === 0) {
    console.error("Missing AINVOKER_API_KEY. Create a project key in the dashboard, then:")
    console.error("  set it in .env, or")
    console.error("  AINVOKER_API_KEY=ain_... npm run smoke")
    process.exit(1)
  }

  const ai = new AInvoker({
    apiKey,
    ...(baseUrl ? { baseUrl } : {}),
  })

  console.log(
    `Calling text.chat (${provider ? `${provider}/` : ""}${model})…`,
  )

  // The gateway caps omitted maxTokens at 8192. Gemini thinking tokens count
  // against that budget; pass a larger maxTokens if a reply comes back empty.
  const result = provider
    ? await ai.text.chat({
        provider,
        model,
        messages: [{ role: "user", content: "Reply with exactly: pong" }],
      })
    : await ai.text.chat({
        model,
        messages: [{ role: "user", content: "Reply with exactly: pong" }],
      })

  console.log("id:", result.id)
  console.log("model:", result.model)
  console.log("message:", result.message.content)
  console.log("usage:", result.usage)
}

main().catch((error: unknown) => {
  if (isAInvokerError(error)) {
    console.error(`AInvokerError [${error.status}] ${error.code}: ${error.message}`)
  } else {
    console.error(error)
  }
  process.exit(1)
})
