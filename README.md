# Grok Workers AI Example

Minimal Cloudflare Worker page using the Workers AI binding and `env.AI.run`.

## Models

The app calls these Cloudflare AI catalog IDs:

- Text: `xai/grok-4.3`
- Image + text input: `xai/grok-4.3`
- TTS: `xai/grok-tts`
- STT: `xai/grok-stt`
- Image: `xai/grok-imagine-image`
- Preview video: `xai/grok-imagine-video-1.5-preview` at `480p` or `720p`

Cloudflare's current catalog did not show an `xai/grok-3` or `grok-image-preview` ID when this was built. The text model is isolated in `src/index.ts` as `MODELS.text`, so you can switch it to `xai/grok-3` if your account exposes that alias.

## Run

```bash
npm install
npm run dev
```

The app uses normal local Wrangler dev, with the AI binding configured as a remote binding:

```jsonc
"ai": {
  "binding": "AI",
  "remote": true
},
"vars": {
  "AI_GATEWAY_ID": "test"
}
```

Open `http://localhost:8787`.

## Troubleshooting

The `xai/...` models are third-party models, so the Worker passes:

```ts
{ gateway: { id: env.AI_GATEWAY_ID || "default" } }
```

as the third argument to `env.AI.run(...)`. Cloudflare's current docs say third-party models called through the AI binding require AI Gateway Unified Billing. You do not provide xAI provider keys in this Worker; Cloudflare-managed Unified Billing handles that.

This account's `default` gateway currently has authentication disabled, which causes `2021: Invalid User Credentials` for Unified Billing. The existing `test` gateway has authentication enabled, so this sample sets `AI_GATEWAY_ID` to `test`.

If an xAI call still returns `2021: Invalid User Credentials`, check that the Cloudflare account has AI Gateway credits loaded and access to the specific xAI model.

For `xai/grok-imagine-video-1.5-preview`, this account returns:

```text
Zero Data Retention teams must provide output.upload_url for video generation.
```

The video section creates this automatically. For local dev, run a tunnel:

```bash
cloudflared tunnel --url http://localhost:8787
```

Then set `PUBLIC_BASE_URL` in `wrangler.jsonc` to that `https://...trycloudflare.com` URL. After that, you can keep using `http://localhost:8787`; the Worker creates a random `/api/video-output/<id>` upload target for each preview video request.

When a URL is available, the Worker sends it to `env.AI.run` as:

```ts
output: { upload_url: outputUploadUrl }
```

The source image can be either an HTTPS URL or a local image file. Local files are sent as `image: { url: "data:image/...;base64,..." }`, matching the working xAI REST example in `/Users/carlos/source/matrixmd/matrixmd-video-ad`.
