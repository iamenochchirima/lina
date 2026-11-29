import type { AgentConfig, ChatTurn } from "./agent.ts";
import type { Tool, ToolDefinition } from "./tools.ts";

export type AgentEvent =
  | { type: "delta"; text: string }
  | { type: "tool_call"; id: string; name: string; arguments: string }
  | { type: "tool_result"; id: string; name: string; result: string }
  | { type: "done"; model: string; durationMs: number };

type ToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

type WireMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: ToolCall[] }
  | { role: "tool"; content: string; tool_call_id: string };

type StreamResult = {
  text: string;
  toolCalls: ToolCall[];
  model: string;
};

function assertConfig(config: AgentConfig) {
  if (!config.apiKey.trim()) throw new Error("Set OPENROUTER_API_KEY in your environment or .env file.");
  if (!config.model.trim()) throw new Error("Set OPENROUTER_MODEL to an explicit OpenRouter model ID.");
}

async function streamOnce(
  messages: WireMessage[],
  tools: ToolDefinition[],
  config: AgentConfig,
): Promise<StreamResult> {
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
        messages,
        stream: true,
        ...(tools.length ? { tools } : {}),
      }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError")
      throw new Error("OpenRouter request timed out after 60 seconds.");
    throw new Error("Could not reach OpenRouter. Check your network connection.");
  }
  if (!response.ok || !response.body)
    throw new Error(`OpenRouter rejected the request (HTTP ${response.status}).`);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let model = config.model;
  const calls = new Map<number, ToolCall>();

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
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(data) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (typeof parsed.model === "string") model = parsed.model;
      const choice = Array.isArray(parsed.choices) ? parsed.choices[0] : undefined;
      if (!choice || typeof choice !== "object") continue;
      const delta = (choice as { delta?: Record<string, unknown> }).delta;
      if (!delta) continue;
      if (typeof delta.content === "string" && delta.content) text += delta.content;
      const partial = delta.tool_calls;
      if (Array.isArray(partial)) {
        for (const entry of partial) {
          const index = Number((entry as { index?: unknown }).index ?? 0);
          const current = calls.get(index) ?? {
            id: "",
            type: "function" as const,
            function: { name: "", arguments: "" },
          };
          const id = (entry as { id?: unknown }).id;
          const fn = (entry as { function?: { name?: unknown; arguments?: unknown } }).function;
          if (typeof id === "string" && id) current.id = id;
          if (typeof fn?.name === "string") current.function.name += fn.name;
          if (typeof fn?.arguments === "string") current.function.arguments += fn.arguments;
          calls.set(index, current);
        }
      }
    }
  }

  return { text, toolCalls: [...calls.values()], model };
}

/**
 * The loop: ask the model, run whatever tools it requests, feed the results
 * back, and stop when it answers or the step budget runs out.
 */
export async function* runAgentStream(input: {
  turns: ChatTurn[];
  tools: Tool[];
  config: AgentConfig;
  maxSteps?: number;
}): AsyncIterable<AgentEvent> {
  assertConfig(input.config);
  const maxSteps = input.maxSteps ?? 4;
  const started = performance.now();
  const messages: WireMessage[] = input.turns.map((turn) => ({
    role: turn.role,
    content: turn.content,
  }));
  let model = input.config.model;

  for (let step = 0; step < maxSteps; step += 1) {
    const result = await streamOnce(messages, input.tools.map((tool) => tool.definition), input.config);
    model = result.model;
    // Text before a tool call is narration; text without one is the answer.
    if (result.text.trim()) for (const part of chunkText(result.text)) yield part;

    if (!result.toolCalls.length) {
      yield { type: "done", model, durationMs: Math.round(performance.now() - started) };
      return;
    }

    messages.push({ role: "assistant", content: result.text, tool_calls: result.toolCalls });
    for (const call of result.toolCalls) {
      const id = call.id || `call_${step}_${call.function.name}`;
      const name = call.function.name;
      yield { type: "tool_call", id, name, arguments: call.function.arguments };
      const tool = input.tools.find((candidate) => candidate.definition.function.name === name);
      let observed: string;
      if (!tool) {
        observed = JSON.stringify({ error: `No tool named ${name} is available.` });
      } else {
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(call.function.arguments || "{}") as Record<string, unknown>;
        } catch {
          args = {};
        }
        try {
          observed = await tool.run(args);
        } catch (error) {
          observed = JSON.stringify({
            error: error instanceof Error ? error.message : "The tool failed.",
          });
        }
      }
      yield { type: "tool_result", id, name, result: observed };
      messages.push({ role: "tool", tool_call_id: id, content: observed });
    }
  }

  yield { type: "done", model, durationMs: Math.round(performance.now() - started) };
}

/** Emit text in small pieces so the transcript still streams after a tool call. */
function* chunkText(text: string): Iterable<{ type: "delta"; text: string }> {
  const size = 24;
  for (let i = 0; i < text.length; i += size)
    yield { type: "delta", text: text.slice(i, i + size) };
}
