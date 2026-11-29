import assert from "node:assert/strict";
import { test } from "node:test";
import { run } from "../src/agent.ts";

const config = { apiKey: "test-key", model: "test/requested-model" };
const answer = {
  model: "test/resolved-model",
  choices: [{ message: { content: "17" }, finish_reason: "stop" }],
  usage: { prompt_tokens: 20, completion_tokens: 1, total_tokens: 21 },
};

test("sends the supplied prompt once and retains reported model and usage", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls++;
    assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(init.method, "POST");
    assert.deepEqual(init.headers, {
      Authorization: "Bearer test-key",
      "Content-Type": "application/json",
    });
    assert.deepEqual(JSON.parse(init.body as string), {
      model: config.model,
      messages: [{ role: "user", content: "Return 17." }],
      stream: false,
    });
    assert.ok(init.signal instanceof AbortSignal);
    return Response.json(answer);
  });
  const result = await run("Return 17.", config);
  assert.equal(calls, 1);
  assert.equal(result.text, "17");
  assert.equal(result.requestedModel, config.model);
  assert.equal(result.model, answer.model);
  assert.deepEqual(result.usage, answer.usage);
  assert.ok(result.durationMs >= 0);
});

test("rejects missing input and configuration before making a request", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", () => { throw new Error("Must not call fetch"); });
  await assert.rejects(run(" ", config), /non-empty prompt/);
  await assert.rejects(run("Hello", { ...config, apiKey: "" }), /OPENROUTER_API_KEY/);
  await assert.rejects(run("Hello", { ...config, model: "" }), /OPENROUTER_MODEL/);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("distinguishes failures and does not retry", async (t) => {
  const cases = [
    { response: () => Response.json({ error: { message: "private provider details" } }, { status: 401 }), error: /HTTP 401/ },
    { response: () => Response.json({ error: { message: "generation failed" } }), error: /HTTP 200/ },
    { response: () => new Response("not JSON", { status: 502 }), error: /invalid JSON.*502/ },
    { response: () => Response.json({ choices: [] }), error: /no usable text/ },
    { response: () => Response.json({ ...answer, choices: [{ message: { content: "partial" }, finish_reason: "length" }] }), error: /not return a completed answer/ },
    { response: () => { throw new TypeError("fetch failed"); }, error: /network connection/ },
    { response: () => { throw new DOMException("expired", "TimeoutError"); }, error: /timed out/ },
  ];
  for (const scenario of cases) {
    const fetchMock = t.mock.method(globalThis, "fetch", scenario.response);
    await assert.rejects(run("Hello", config), scenario.error);
    assert.equal(fetchMock.mock.callCount(), 1);
    fetchMock.mock.restore();
  }
});

test("absent usage remains unknown rather than becoming zero", async (t) => {
  t.mock.method(globalThis, "fetch", () => Response.json({ ...answer, usage: undefined }));
  assert.equal((await run("Hello", config)).usage, null);
});
