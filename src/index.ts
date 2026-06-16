interface AiBinding {
  aiGatewayLogId?: string;
  run(model: string, input: unknown, options?: unknown): Promise<unknown>;
}

export interface Env {
  AI: AiBinding;
  AI_GATEWAY_ID?: string;
  PUBLIC_BASE_URL?: string;
}

const MODELS = {
  text: "xai/grok-4.3",
  tts: "xai/grok-tts",
  stt: "xai/grok-stt",
  vision: "xai/grok-4.3",
  image: "xai/grok-imagine-image",
  videoPreview: "xai/grok-imagine-video-1.5-preview"
} as const;

const SAMPLE_AUDIO_URL =
  "https://storage.googleapis.com/cloud-samples-data/speech/brooklyn_bridge.mp3";
const SAMPLE_IMAGE_URL =
  "https://docs.x.ai/assets/api-examples/video/milkyway-still.png";

const VIDEO_DURATION_MIN = 1;
const VIDEO_DURATION_MAX = 15;
const VIDEO_RESOLUTIONS = ["480p", "720p"] as const;

type JsonRecord = Record<string, unknown>;
type VideoResolution = (typeof VIDEO_RESOLUTIONS)[number];
type StoredVideoOutput = {
  body: ArrayBuffer;
  contentType: string;
  createdAt: number;
};

const VIDEO_OUTPUTS = new Map<string, StoredVideoOutput>();
const MAX_VIDEO_OUTPUTS = 10;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return html(INDEX_HTML);
    }

    if (url.pathname.startsWith("/api/video-output/")) {
      return await videoOutput(request, url);
    }

    if (request.method !== "POST") {
      return json({ error: "Not found" }, { status: 404 });
    }

    try {
      if (url.pathname === "/api/chat") return await chat(request, env);
      if (url.pathname === "/api/tts") return await textToSpeech(request, env);
      if (url.pathname === "/api/stt") return await speechToText(request, env);
      if (url.pathname === "/api/vision") return await vision(request, env);
      if (url.pathname === "/api/image") return await image(request, env);
      if (url.pathname === "/api/video-preview") return await videoPreview(request, env);

      return json({ error: "Not found" }, { status: 404 });
    } catch (error) {
      return json({ error: errorMessage(error) }, { status: 500 });
    }
  }
};

async function chat(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const prompt = stringValue(body.prompt, "Give one practical tip for building on Cloudflare Workers.");
  const options = aiOptions(env);

  const response = await env.AI.run(
    MODELS.text,
    {
      messages: [
        {
          role: "system",
          content: "You are concise and practical. Answer in a few sentences."
        },
        { role: "user", content: prompt }
      ]
    },
    options
  );

  return json({
    model: MODELS.text,
    gateway: options.gateway.id,
    logId: env.AI.aiGatewayLogId,
    text: extractText(response),
    raw: response
  });
}

async function textToSpeech(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const text = stringValue(
    body.text,
    "Hello from Grok text to speech running through env dot AI dot run."
  );
  const language = stringValue(body.language, "en");
  const voiceId = stringValue(body.voice_id, "eve");
  const options = aiOptions(env);

  const response = await env.AI.run(
    MODELS.tts,
    {
      text,
      language,
      voice_id: voiceId
    },
    options
  );

  return json({
    model: MODELS.tts,
    gateway: options.gateway.id,
    logId: env.AI.aiGatewayLogId,
    audio: await extractMediaUrl(response, "audio", "audio/mpeg"),
    raw: response
  });
}

async function speechToText(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const file = stringValue(body.file, "");
  const audioUrl = stringValue(body.url, SAMPLE_AUDIO_URL);
  const options = aiOptions(env);
  const input = file ? { file } : { url: audioUrl };

  const response = await env.AI.run(
    MODELS.stt,
    input,
    options
  );

  return json({
    model: MODELS.stt,
    gateway: options.gateway.id,
    logId: env.AI.aiGatewayLogId,
    source: file ? "file" : "url",
    text: extractText(response),
    raw: response
  });
}

async function vision(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const prompt = stringValue(body.prompt, "Describe this image in one short paragraph.");
  const imageUrl = stringValue(body.image_url, "");
  const options = aiOptions(env);

  if (!imageUrl) {
    return json(
      {
        error: "Image + text needs an image URL or an uploaded image file.",
        fix: "Paste an HTTPS image URL, or select a local image file."
      },
      { status: 400 }
    );
  }

  if (!isDataUrl(imageUrl) && !isHttpsUrl(imageUrl)) {
    return json(
      {
        error: "Image + text input must be an HTTPS URL or an uploaded image file.",
        fix: "Paste an HTTPS image URL, or select a local image file."
      },
      { status: 400 }
    );
  }

  const response = await env.AI.run(
    MODELS.vision,
    {
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            {
              type: "image_url",
              image_url: {
                url: imageUrl,
                detail: "auto"
              }
            }
          ]
        }
      ]
    },
    options
  );

  return json({
    model: MODELS.vision,
    gateway: options.gateway.id,
    logId: env.AI.aiGatewayLogId,
    source: isDataUrl(imageUrl) ? "file" : "url",
    text: extractText(response),
    raw: response
  });
}

async function image(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const prompt = stringValue(
    body.prompt,
    "A small, friendly robot tending a rooftop garden at sunrise"
  );
  const options = aiOptions(env);

  const response = await env.AI.run(
    MODELS.image,
    {
      prompt,
      aspect_ratio: stringValue(body.aspect_ratio, "1:1"),
      resolution: stringValue(body.resolution, "1k")
    },
    options
  );

  return json({
    model: MODELS.image,
    gateway: options.gateway.id,
    logId: env.AI.aiGatewayLogId,
    image: await extractMediaUrl(response, "image", "image/jpeg"),
    raw: response
  });
}

async function videoOutput(request: Request, url: URL): Promise<Response> {
  const id = decodeURIComponent(url.pathname.replace("/api/video-output/", ""));
  if (!id) return json({ error: "Missing video output id" }, { status: 400 });

  if (request.method === "PUT" || request.method === "POST") {
    const body = await request.arrayBuffer();
    VIDEO_OUTPUTS.set(id, {
      body,
      contentType: request.headers.get("content-type") || "video/mp4",
      createdAt: Date.now()
    });
    trimVideoOutputs();

    return new Response(null, { status: 200 });
  }

  if (request.method === "GET" || request.method === "HEAD") {
    const stored = VIDEO_OUTPUTS.get(id);
    if (!stored) {
      return json(
        {
          error: "Video output is not available yet.",
          fix: "Wait for the video request to complete, then try this URL again."
        },
        { status: 404 }
      );
    }

    return new Response(request.method === "HEAD" ? null : stored.body.slice(0), {
      headers: {
        "content-type": stored.contentType,
        "cache-control": "no-store"
      }
    });
  }

  return json({ error: "Method not allowed" }, { status: 405 });
}

async function videoPreview(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const prompt = stringValue(body.prompt, "Generate a slow and serene time-lapse");
  const imageUrl = stringValue(body.image_url, "");
  const duration = numberValue(body.duration, 1, VIDEO_DURATION_MIN, VIDEO_DURATION_MAX);
  const resolution = videoResolutionValue(body.resolution);
  const size = videoSizeForResolution(resolution);
  const options = aiOptions(env);
  const input: JsonRecord = {
    prompt,
    duration,
    resolution,
    size
  };

  if (!imageUrl) {
    return json(
      {
        error: "Video generation needs an image URL or an uploaded image file.",
        fix: "Paste an HTTPS image URL, or select a local image file."
      },
      { status: 400 }
    );
  }

  if (!isDataUrl(imageUrl) && !isHttpsUrl(imageUrl)) {
    return json(
      {
        error: "Video source image must be an HTTPS URL or an uploaded image file.",
        fix: "Paste an HTTPS image URL, or select a local image file."
      },
      { status: 400 }
    );
  }

  let generatedOutputUrl = "";
  let generatedOutputId = "";
  const publicBaseUrl = publicWorkerBaseUrl(request, env);
  if (!publicBaseUrl) {
    return json(
      {
        error:
          "Video generation needs a public HTTPS Worker callback URL for output.upload_url.",
        fix:
          "Open this Worker through a public HTTPS tunnel or deployed workers.dev URL, or set PUBLIC_BASE_URL in wrangler.jsonc."
      },
      { status: 400 }
    );
  }

  generatedOutputId = crypto.randomUUID();
  generatedOutputUrl = `${publicBaseUrl}/api/video-output/${generatedOutputId}`;

  input.output = { upload_url: generatedOutputUrl };
  input.image = { url: imageUrl };

  const response = await env.AI.run(
    MODELS.videoPreview,
    input,
    options
  );

  const videoUrl = await extractMediaUrl(response, "video", "video/mp4");
  const playableVideoUrl = videoUrl || generatedOutputUrl;

  return json({
    model: MODELS.videoPreview,
    gateway: options.gateway.id,
    logId: env.AI.aiGatewayLogId,
    source: isDataUrl(imageUrl) ? "file" : "url",
    resolution,
    size,
    generatedOutputId,
    outputUploadUrl: generatedOutputUrl,
    video: playableVideoUrl,
    raw: response
  });
}

function aiOptions(env: Env): { gateway: { id: string } } {
  return {
    gateway: {
      id: env.AI_GATEWAY_ID || "default"
    }
  };
}

async function readJson(request: Request): Promise<JsonRecord> {
  try {
    const body = await request.json();
    return isRecord(body) ? body : {};
  } catch {
    return {};
  }
}

function stringValue(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function isDataUrl(value: string): boolean {
  return /^data:image\/[a-z0-9.+-]+;base64,/i.test(value);
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function publicWorkerBaseUrl(request: Request, env: Env): string {
  const configuredBaseUrl = stringValue(env.PUBLIC_BASE_URL, "");
  if (configuredBaseUrl && isHttpsUrl(configuredBaseUrl)) return trimTrailingSlash(configuredBaseUrl);

  const url = new URL(request.url);
  const forwardedBaseUrl = forwardedWorkerBaseUrl(request, url);
  if (forwardedBaseUrl) return forwardedBaseUrl;

  if (url.protocol !== "https:") return "";
  if (isLocalHostname(url.hostname)) return "";

  return url.origin;
}

function forwardedWorkerBaseUrl(request: Request, url: URL): string {
  const forwardedHost = request.headers.get("x-forwarded-host") || request.headers.get("host") || "";
  const forwardedProto = request.headers.get("x-forwarded-proto") || cfVisitorScheme(request) || "";
  const host = forwardedHost.split(",")[0]?.trim() || url.host;
  const proto = forwardedProto.split(",")[0]?.trim() || url.protocol.replace(":", "");

  if (proto !== "https") return "";
  if (!host || isLocalHostname(host.split(":")[0] || host)) return "";

  return `https://${host}`;
}

function cfVisitorScheme(request: Request): string {
  const value = request.headers.get("cf-visitor");
  if (!value) return "";

  try {
    const parsed = JSON.parse(value);
    return isRecord(parsed) && typeof parsed.scheme === "string" ? parsed.scheme : "";
  } catch {
    return "";
  }
}

function isLocalHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

function trimTrailingSlash(value: string): string {
  return value.endsWith("/") ? value.slice(0, -1) : value;
}

function numberValue(value: unknown, fallback: number, min: number, max: number): number {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

function videoResolutionValue(value: unknown): VideoResolution {
  return value === "720p" ? "720p" : "480p";
}

function videoSizeForResolution(resolution: VideoResolution): string {
  return resolution === "720p" ? "1280x720" : "848x480";
}

function extractText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!isRecord(value)) return "";

  const result = value.result;
  if (isRecord(result)) {
    const resultText = firstString(result.text, result.response, result.output_text, result.content);
    if (resultText) return resultText;
  }

  const choices = value.choices;
  if (Array.isArray(choices)) {
    const first = choices[0];
    if (isRecord(first)) {
      const message = first.message;
      if (isRecord(message) && typeof message.content === "string") return message.content;
      if (typeof first.text === "string") return first.text;
    }
  }

  return firstString(value.text, value.response, value.output_text, value.content) ?? "";
}

async function extractMediaUrl(
  value: unknown,
  key: "audio" | "image" | "video",
  contentType: string
): Promise<string> {
  if (value instanceof ArrayBuffer) return dataUrl(value, contentType);
  if (value instanceof Uint8Array) return bytesToDataUrl(value, contentType);
  if (value instanceof ReadableStream) {
    const buffer = await new Response(value).arrayBuffer();
    return dataUrl(buffer, contentType);
  }
  if (value instanceof Response) {
    const buffer = await value.arrayBuffer();
    return dataUrl(buffer, value.headers.get("content-type") ?? contentType);
  }

  if (!isRecord(value)) return "";

  const result = value.result;
  if (isRecord(result) && typeof result[key] === "string") return result[key];
  if (typeof value[key] === "string") return value[key];

  return "";
}

function dataUrl(buffer: ArrayBuffer, contentType: string): string {
  return bytesToDataUrl(new Uint8Array(buffer), contentType);
}

function bytesToDataUrl(bytes: Uint8Array, contentType: string): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return `data:${contentType};base64,${btoa(binary)}`;
}

function trimVideoOutputs(): void {
  if (VIDEO_OUTPUTS.size <= MAX_VIDEO_OUTPUTS) return;

  const oldest = [...VIDEO_OUTPUTS.entries()].sort((left, right) => {
    return left[1].createdAt - right[1].createdAt;
  });

  for (const [id] of oldest.slice(0, VIDEO_OUTPUTS.size - MAX_VIDEO_OUTPUTS)) {
    VIDEO_OUTPUTS.delete(id);
  }
}

function firstString(...values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === "string" && value.length > 0);
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function json(data: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(data, null, 2), {
    ...init,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...init?.headers
    }
  });
}

function html(markup: string): Response {
  return new Response(markup, {
    headers: {
      "content-type": "text/html; charset=utf-8"
    }
  });
}

const INDEX_HTML = String.raw`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Grok Workers AI</title>
    <style>
      :root {
        color-scheme: light;
        --bg: #f4f6f8;
        --panel: #ffffff;
        --ink: #17202a;
        --muted: #5c6773;
        --line: #d7dde4;
        --blue: #1d4ed8;
        --green: #0f766e;
        --red: #b42318;
        --code: #102033;
      }

      * {
        box-sizing: border-box;
      }

      body {
        margin: 0;
        background: var(--bg);
        color: var(--ink);
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }

      main {
        width: min(1180px, calc(100vw - 32px));
        margin: 0 auto;
        padding: 28px 0 48px;
      }

      header {
        display: flex;
        align-items: end;
        justify-content: space-between;
        gap: 18px;
        margin-bottom: 18px;
      }

      h1 {
        margin: 0;
        font-size: clamp(28px, 4vw, 44px);
        line-height: 1;
      }

      .subtitle {
        color: var(--muted);
        margin: 8px 0 0;
        max-width: 760px;
      }

      .binding {
        border: 1px solid var(--line);
        background: var(--panel);
        color: var(--code);
        padding: 10px 12px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 13px;
        white-space: nowrap;
      }

      .grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 14px;
      }

      section {
        border: 1px solid var(--line);
        background: var(--panel);
        padding: 16px;
      }

      h2 {
        margin: 0 0 6px;
        font-size: 18px;
      }

      .model {
        display: inline-block;
        margin-bottom: 10px;
        border: 1px solid var(--line);
        background: #f9fafb;
        color: var(--muted);
        padding: 5px 8px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12px;
      }

      label {
        display: grid;
        gap: 6px;
        color: var(--muted);
        font-size: 13px;
        margin: 10px 0;
      }

      input,
      select,
      textarea {
        width: 100%;
        border: 1px solid var(--line);
        background: #fbfcfd;
        color: var(--ink);
        font: inherit;
        padding: 10px;
      }

      input[type="range"] {
        padding: 10px 0;
      }

      textarea {
        min-height: 94px;
        resize: vertical;
      }

      .row {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
      }

      fieldset {
        border: 1px solid var(--line);
        margin: 10px 0;
        padding: 10px;
      }

      legend {
        color: var(--muted);
        font-size: 13px;
        padding: 0 4px;
      }

      .radio-group {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }

      .radio-option {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        margin: 0;
        border: 1px solid var(--line);
        background: #fbfcfd;
        color: var(--ink);
        padding: 8px 10px;
      }

      .radio-option input {
        width: auto;
      }

      .range-meta {
        display: flex;
        justify-content: space-between;
        gap: 10px;
        color: var(--muted);
        font-size: 12px;
      }

      button {
        border: 0;
        background: var(--blue);
        color: #ffffff;
        cursor: pointer;
        font: inherit;
        font-weight: 700;
        padding: 10px 14px;
        min-height: 42px;
      }

      button.secondary {
        background: var(--green);
      }

      button:disabled {
        cursor: wait;
        opacity: 0.65;
      }

      output,
      pre {
        display: block;
        min-height: 54px;
        margin-top: 12px;
        border: 1px solid var(--line);
        background: #f9fafb;
        padding: 10px;
        color: var(--code);
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 13px;
      }

      audio,
      video,
      img {
        width: 100%;
        margin-top: 12px;
        border: 1px solid var(--line);
        background: #eef2f6;
      }

      img {
        aspect-ratio: 1 / 1;
        object-fit: contain;
      }

      .wide-preview {
        aspect-ratio: 16 / 9;
      }

      video {
        aspect-ratio: 16 / 9;
      }

      .error {
        color: var(--red);
      }

      @media (max-width: 820px) {
        header,
        .grid,
        .row {
          grid-template-columns: 1fr;
          display: grid;
        }

        header {
          align-items: stretch;
        }

        .binding {
          white-space: normal;
        }
      }
    </style>
  </head>
  <body>
    <main>
      <header>
        <div>
          <h1>Grok Workers AI</h1>
          <p class="subtitle">One Worker page calling Grok text, TTS, STT, image generation, and preview video through the Workers AI binding.</p>
        </div>
        <div class="binding">env.AI.run(...)</div>
      </header>

      <div class="grid">
        <section>
          <h2>Grok Text</h2>
          <div class="model">Model: ${MODELS.text}</div>
          <label>
            Prompt
            <textarea id="chatPrompt">Write a 3 sentence launch note for a tiny Cloudflare Worker demo.</textarea>
          </label>
          <button data-action="chat">Run Grok</button>
          <output id="chatOutput"></output>
        </section>

        <section>
          <h2>Grok TTS</h2>
          <div class="model">Model: ${MODELS.tts}</div>
          <label>
            Text
            <textarea id="ttsText">Hello! This is Grok text to speech running directly from a Cloudflare Worker.</textarea>
          </label>
          <div class="row">
            <label>
              Voice
              <select id="ttsVoice">
                <option value="eve">eve</option>
                <option value="ara">ara</option>
                <option value="rex">rex</option>
                <option value="sal">sal</option>
                <option value="leo">leo</option>
              </select>
            </label>
            <label>
              Language
              <input id="ttsLanguage" value="en">
            </label>
          </div>
          <button class="secondary" data-action="tts">Speak</button>
          <audio id="ttsAudio" controls></audio>
          <output id="ttsOutput"></output>
        </section>

        <section>
          <h2>Grok STT</h2>
          <div class="model">Model: ${MODELS.stt}</div>
          <label>
            Audio URL
            <input id="sttUrl" value="${SAMPLE_AUDIO_URL}">
          </label>
          <label>
            Audio file
            <input id="sttFile" type="file" accept="audio/*">
          </label>
          <audio id="sttAudio" controls></audio>
          <button data-action="stt">Transcribe</button>
          <output id="sttOutput"></output>
        </section>

        <section>
          <h2>Grok Image + Text</h2>
          <div class="model">Model: ${MODELS.vision}</div>
          <label>
            Prompt
            <textarea id="visionPrompt">What is visible in this image? Mention mood, setting, and any notable objects.</textarea>
          </label>
          <label>
            Image URL
            <input id="visionImageUrl" value="${SAMPLE_IMAGE_URL}">
          </label>
          <label>
            Image file
            <input id="visionImageFile" type="file" accept="image/*">
          </label>
          <img id="visionPreview" class="wide-preview" alt="">
          <button class="secondary" data-action="vision">Ask With Image</button>
          <output id="visionOutput"></output>
        </section>

        <section>
          <h2>Grok Image</h2>
          <div class="model">Model: ${MODELS.image}</div>
          <label>
            Prompt
            <textarea id="imagePrompt">A clean product photo of a small translucent cube glowing on a workbench, soft studio light</textarea>
          </label>
          <div class="row">
            <label>
              Aspect
              <select id="imageAspect">
                <option value="1:1">1:1</option>
                <option value="16:9">16:9</option>
                <option value="9:16">9:16</option>
                <option value="3:4">3:4</option>
              </select>
            </label>
            <label>
              Resolution
              <select id="imageResolution">
                <option value="1k">1k</option>
                <option value="2k">2k</option>
              </select>
            </label>
          </div>
          <button class="secondary" data-action="image">Generate Image</button>
          <img id="imageResult" alt="">
          <output id="imageOutput"></output>
        </section>

        <section>
          <h2>Grok Preview Video</h2>
          <div class="model">Model: ${MODELS.videoPreview}</div>
          <label>
            Prompt
            <textarea id="videoPrompt">Generate a slow and serene time-lapse with gentle camera motion</textarea>
          </label>
          <label>
            Image URL
            <input id="videoImageUrl" value="${SAMPLE_IMAGE_URL}">
          </label>
          <label>
            Image file
            <input id="videoImageFile" type="file" accept="image/*">
          </label>
          <img id="videoImagePreview" class="wide-preview" alt="">
          <label>
            Duration
            <input id="videoDuration" type="range" min="${VIDEO_DURATION_MIN}" max="${VIDEO_DURATION_MAX}" value="1">
            <span class="range-meta">
              <span>Min ${VIDEO_DURATION_MIN}s</span>
              <span><output id="videoDurationValue">1</output>s</span>
              <span>Max ${VIDEO_DURATION_MAX}s</span>
            </span>
          </label>
          <fieldset>
            <legend>Resolution</legend>
            <div class="radio-group">
              <label class="radio-option">
                <input type="radio" name="videoResolution" value="480p" checked>
                480p
              </label>
              <label class="radio-option">
                <input type="radio" name="videoResolution" value="720p">
                720p
              </label>
            </div>
          </fieldset>
          <button data-action="video">Generate Video</button>
          <video id="videoResult" controls></video>
          <output id="videoOutput"></output>
        </section>
      </div>
    </main>

    <script>
      const $ = (id) => document.getElementById(id);

      const actions = {
        chat: async () => {
          const data = await postJson("/api/chat", { prompt: $("chatPrompt").value });
          $("chatOutput").textContent = data.text || JSON.stringify(data.raw, null, 2);
        },
        tts: async () => {
          const data = await postJson("/api/tts", {
            text: $("ttsText").value,
            language: $("ttsLanguage").value,
            voice_id: $("ttsVoice").value
          });
          $("ttsAudio").src = data.audio || "";
          $("ttsOutput").textContent = data.audio ? "Audio ready: " + data.model : JSON.stringify(data.raw, null, 2);
        },
        stt: async () => {
          const file = $("sttFile").files[0];
          const payload = file
            ? { file: await readFileAsDataUrl(file), file_name: file.name }
            : { url: $("sttUrl").value };
          const data = await postJson("/api/stt", payload);
          $("sttOutput").textContent = data.text || JSON.stringify(data.raw, null, 2);
        },
        vision: async () => {
          const file = $("visionImageFile").files[0];
          const imageUrl = file ? await readFileAsDataUrl(file) : $("visionImageUrl").value;
          const data = await postJson("/api/vision", {
            prompt: $("visionPrompt").value,
            image_url: imageUrl
          });
          $("visionOutput").textContent = data.text || JSON.stringify(data.raw, null, 2);
        },
        image: async () => {
          const data = await postJson("/api/image", {
            prompt: $("imagePrompt").value,
            aspect_ratio: $("imageAspect").value,
            resolution: $("imageResolution").value
          });
          $("imageResult").src = data.image || "";
          $("imageOutput").textContent = data.image ? "Image ready: " + data.model : JSON.stringify(data.raw, null, 2);
        },
        video: async () => {
          const file = $("videoImageFile").files[0];
          const imageUrl = file ? await readFileAsDataUrl(file) : $("videoImageUrl").value;
          const data = await postJson("/api/video-preview", {
            prompt: $("videoPrompt").value,
            image_url: imageUrl,
            duration: Number($("videoDuration").value),
            resolution: selectedVideoResolution()
          });
          $("videoResult").src = data.video || "";
          $("videoOutput").textContent = data.video
            ? "Video ready: " + data.model + " at " + data.resolution
            : JSON.stringify(data.raw, null, 2);
        }
      };

      $("sttUrl").addEventListener("input", () => {
        if ($("sttUrl").value.trim()) {
          $("sttFile").value = "";
          $("sttAudio").removeAttribute("src");
        }
      });

      $("sttFile").addEventListener("change", () => {
        const file = $("sttFile").files[0];
        if (file) {
          $("sttUrl").value = "";
          $("sttAudio").src = URL.createObjectURL(file);
        } else {
          $("sttAudio").removeAttribute("src");
        }
      });

      $("visionImageUrl").addEventListener("input", () => {
        if ($("visionImageUrl").value.trim()) {
          $("visionImageFile").value = "";
        }
        if (!$("visionImageFile").files[0]) {
          $("visionPreview").src = $("visionImageUrl").value;
        }
      });

      $("visionImageFile").addEventListener("change", async () => {
        const file = $("visionImageFile").files[0];
        if (file) {
          $("visionImageUrl").value = "";
          $("visionPreview").src = await readFileAsDataUrl(file);
        } else {
          $("visionPreview").src = $("visionImageUrl").value;
        }
      });

      $("visionPreview").src = $("visionImageUrl").value;

      $("videoImageUrl").addEventListener("input", () => {
        if ($("videoImageUrl").value.trim()) {
          $("videoImageFile").value = "";
        }
        if (!$("videoImageFile").files[0]) {
          $("videoImagePreview").src = $("videoImageUrl").value;
        }
      });

      $("videoImageFile").addEventListener("change", async () => {
        const file = $("videoImageFile").files[0];
        if (file) {
          $("videoImageUrl").value = "";
          $("videoImagePreview").src = await readFileAsDataUrl(file);
        } else {
          $("videoImagePreview").src = $("videoImageUrl").value;
        }
      });

      $("videoDuration").addEventListener("input", () => {
        $("videoDurationValue").textContent = $("videoDuration").value;
      });

      $("videoImagePreview").src = $("videoImageUrl").value;

      document.querySelectorAll("button[data-action]").forEach((button) => {
        button.addEventListener("click", async () => {
          const action = button.dataset.action;
          button.disabled = true;
          const original = button.textContent;
          button.textContent = "Working...";
          clearErrors();
          try {
            await actions[action]();
          } catch (error) {
            showError(action, error);
          } finally {
            button.disabled = false;
            button.textContent = original;
          }
        });
      });

      async function postJson(path, payload) {
        const response = await fetch(path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload)
        });
        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.fix ? data.error + "\\n" + data.fix : data.error || "Request failed");
        }
        return data;
      }

      function selectedVideoResolution() {
        return document.querySelector("input[name='videoResolution']:checked").value;
      }

      function readFileAsDataUrl(file) {
        return new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.addEventListener("load", () => resolve(reader.result));
          reader.addEventListener("error", () => reject(reader.error || new Error("Could not read audio file")));
          reader.readAsDataURL(file);
        });
      }

      function clearErrors() {
        document.querySelectorAll(".error").forEach((node) => node.classList.remove("error"));
      }

      function showError(action, error) {
        const id = {
          chat: "chatOutput",
          tts: "ttsOutput",
          stt: "sttOutput",
          vision: "visionOutput",
          image: "imageOutput",
          video: "videoOutput"
        }[action];
        const output = $(id);
        output.classList.add("error");
        output.textContent = error.message || String(error);
      }
    </script>
  </body>
</html>`;
