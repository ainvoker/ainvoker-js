import type { HttpClient } from "../http.js"
import type { ImageGenerateParams, ImageGenerateResult } from "../types.js"
import { toGatewayModel } from "./text.js"

/**
 * Image modality methods (`/v1/image/...`).
 */
export class ImageResource {
  constructor(private readonly http: HttpClient) {}

  /**
   * Generate images from a prompt (`POST /v1/image/generate`).
   * Same provider/model joining as `ai.text.chat`. Not available on the Free plan.
   */
  async generate(params: ImageGenerateParams): Promise<ImageGenerateResult> {
    const { provider, model, ...rest } = params
    const res = await this.http.post<Omit<ImageGenerateResult, "image">>("/v1/image/generate", {
      ...rest,
      model: toGatewayModel({ provider, model }),
    })
    return { ...res, image: res.images[0]! }
  }
}
