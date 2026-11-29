export const DEFAULT_MODEL = "google/gemini-2.5-flash";

export type ChatTurn = { role: "user" | "assistant"; content: string };

export type AgentConfig = {
  apiKey: string;
  model: string;
};

export type RunResult = {
  text: string;
  requestedModel: string;
  model: string;
  durationMs: number;
  usage: Record<string, unknown> | null;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertConfig(turns: ChatTurn[], config: AgentConfig) {
  if (!turns.length || !turns.some((turn) => turn.content.trim()))
    throw new Error("Provide a non-empty prompt.");
  if (!config.apiKey.trim()) throw new Error("Set OPENROUTER_API_KEY in your environment or .env file.");
  if (!config.model.trim()) throw new Error("Set OPENROUTER_MODEL to an explicit OpenRouter model ID.");
}

export type StreamEvent =
  | { type: "delta"; text: string }
  | { type: "done"; model: string; durationMs: number };

export async function* runStream(
  input: string | ChatTurn[],
  config: AgentConfig,
): AsyncIterable<StreamEvent> {
  const turns: ChatTurn[] =
    typeof input === "string" ? [{ role: "user", content: input }] : input;
  assertConfig(turns, config);
  const started = performance.now();

  let response: Response;
  try {
    response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.model,
        messages: turns,
        stream: true,
        usage: { include: true },
      }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error("OpenRouter request timed out after 60 seconds.");
    }
    throw new Error("Could not reach OpenRouter. Check your network connection.");
  }

  if (!response.ok || !response.body) {
    throw new Error(
      `OpenRouter rejected the request (HTTP ${response.status}). Check credentials, credits, model availability, and provider status.`,
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let model = config.model;
  let sawText = false;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    for (let cut = buffer.indexOf("\n\n"); cut >= 0; cut = buffer.indexOf("\n\n")) {
      const chunk = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const data = chunk
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("");
      if (!data || data === "[DONE]") continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        continue;
      }
      if (!isObject(parsed)) continue;
      if (isObject(parsed.error)) throw new Error("OpenRouter returned an error mid-stream.");
      if (typeof parsed.model === "string") model = parsed.model;
      const choice = Array.isArray(parsed.choices) ? parsed.choices[0] : undefined;
      const delta = isObject(choice) ? choice.delta : undefined;
      const text = isObject(delta) ? delta.content : undefined;
      if (typeof text === "string" && text) {
        sawText = true;
        yield { type: "delta", text };
      }
    }
  }

  if (!sawText) throw new Error("OpenRouter returned no usable text response.");
  yield { type: "done", model, durationMs: Math.round(performance.now() - started) };
}

export async function run(prompt: string, config: AgentConfig): Promise<RunResult> {
  assertConfig([{ role: "user", content: prompt }], config);

  const started = performance.now();
  let response: Response;
  try {
    response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: "user", content: prompt }],
        stream: false,
      }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error("OpenRouter request timed out after 60 seconds.");
    }
    throw new Error("Could not reach OpenRouter. Check your network connection.");
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error("OpenRouter request timed out after 60 seconds.");
    }
    throw new Error(`OpenRouter returned invalid JSON (HTTP ${response.status}).`);
  }

  if (!response.ok || (isObject(body) && body.error)) {
    // Do not print raw provider errors, which can contain request details.
    throw new Error(`OpenRouter rejected the request (HTTP ${response.status}). Check credentials, credits, model availability, and provider status.`);
  }

  const choice = isObject(body) && Array.isArray(body.choices) ? body.choices[0] : undefined;
  const message = isObject(choice) ? choice.message : undefined;
  const text = isObject(message) ? message.content : undefined;
  if (!isObject(body) || typeof body.model !== "string" || typeof text !== "string" || !text.trim()) {
    throw new Error("OpenRouter returned no usable text response.");
  }
  if (choice.finish_reason !== "stop") {
    throw new Error("OpenRouter did not return a completed answer. The response may be truncated, filtered, or require an unsupported action.");
  }

  return {
    text,
    requestedModel: config.model,
    model: body.model,
    durationMs: Math.round(performance.now() - started),
    usage: isObject(body.usage) ? body.usage : null,
  };
}
