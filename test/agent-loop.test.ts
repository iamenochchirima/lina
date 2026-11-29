import assert from "node:assert/strict";
import { test } from "node:test";
import { runAgentStream, type AgentEvent } from "../src/agent-loop.ts";
import { toolsFor } from "../src/tools.ts";

const config = { apiKey: "test-key", model: "test/model" };

function sse(chunks: unknown[]): Response {
  const body = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
}

test("executes a requested tool, returns its result, and streams the final answer", async (t) => {
  const requests: unknown[] = [];
  let call = 0;
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(init.body as string));
    call++;
    if (call === 1) {
      return sse([
        {
          model: config.model,
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "call_1",
                    function: { name: "get_time", arguments: '{"timezone":"Asia/Tokyo"}' },
                  },
                ],
              },
            },
          ],
        },
      ]);
    }
    return sse([{ model: config.model, choices: [{ delta: { content: "It is morning in Tokyo." } }] }]);
  });

  const events: AgentEvent[] = [];
  for await (const event of runAgentStream({
    turns: [{ role: "user", content: "What time is it in Tokyo?" }],
    tools: toolsFor(["time"]),
    config,
  })) {
    events.push(event);
  }

  assert.equal(call, 2);
  const second = requests[1] as { messages: { role: string; tool_call_id?: string; content: string }[] };
  const toolMsg = second.messages.find((m) => m.role === "tool");
  assert.equal(toolMsg?.tool_call_id, "call_1");
  assert.match(toolMsg?.content ?? "", /Asia\/Tokyo/);

  assert.equal(events.some((e) => e.type === "tool_call" && e.name === "get_time"), true);
  assert.equal(events.some((e) => e.type === "tool_result" && e.name === "get_time"), true);
  assert.equal(events.at(-1)?.type, "done");
});

test("returns an error observation for unknown tools and respects maxSteps", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    sse([
      {
        model: config.model,
        choices: [
          {
            delta: {
              tool_calls: [{ index: 0, id: "call_x", function: { name: "missing_tool", arguments: "{}" } }],
            },
          },
        ],
      },
    ]),
  );

  const events: AgentEvent[] = [];
  for await (const event of runAgentStream({
    turns: [{ role: "user", content: "Run missing_tool" }],
    tools: toolsFor(["time"]),
    config,
    maxSteps: 2,
  })) {
    events.push(event);
  }

  const results = events.filter((e): e is Extract<AgentEvent, { type: "tool_result" }> => e.type === "tool_result");
  assert.equal(results.length, 2);
  assert.match(results[0]!.result, /No tool named missing_tool/);
  assert.equal(events.at(-1)?.type, "done");
});
