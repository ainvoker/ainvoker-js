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
import { Ainvoker, isAinvokerError } from "../src/index.js"

const apiKey = process.env.AINVOKER_API_KEY
const baseUrl = process.env.AINVOKER_BASE_URL
const model = process.env.AINVOKER_MODEL ?? "openai/gpt-4o-mini"

async function main() {
  if (!apiKey || apiKey.trim().length === 0) {
    console.error("Missing AINVOKER_API_KEY. Create a project key in the dashboard, then:")
    console.error("  set it in .env, or")
    console.error("  AINVOKER_API_KEY=ain_... npm run smoke")
    process.exit(1)
  }

  const ai = new Ainvoker({
    apiKey,
    ...(baseUrl ? { baseUrl } : {}),
  })

  console.log(`Calling text.chat (model=${model})…`)

  // Omit maxTokens: some Gemini models use thinking tokens that count
  // against maxOutputTokens and can return empty text when the budget is tight.
  const result = await ai.text.chat({
    model,
    messages: [{ role: "user", content: "Reply with exactly: pong" }],
  })

  console.log("id:", result.id)
  console.log("model:", result.model)
  console.log("message:", result.message.content)
  console.log("usage:", result.usage)
}

main().catch((error: unknown) => {
  if (isAinvokerError(error)) {
    console.error(`AinvokerError [${error.status}] ${error.code}: ${error.message}`)
  } else {
    console.error(error)
  }
  process.exit(1)
})
