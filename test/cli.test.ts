import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));

function invoke(args: string[], options: { input?: string; envFile?: string; configured?: boolean } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "lina-cli-"));
  try {
    if (options.envFile) writeFileSync(join(cwd, ".env"), options.envFile);
    const env = { ...process.env };
    delete env.OPENROUTER_API_KEY;
    delete env.OPENROUTER_MODEL;
    delete env.NODE_OPTIONS;
    if (options.configured !== false) {
      env.OPENROUTER_API_KEY = "test-key";
      env.OPENROUTER_MODEL = "test/model";
    }
    const preload = `globalThis.fetch = async (_url, init) => {
      const request = JSON.parse(init.body);
      if (request.model !== 'test/model' || init.headers.Authorization !== 'Bearer test-key') {
        throw new Error('Unexpected configuration');
      }
      const chunk = { model: request.model, choices: [{ delta: { content: request.messages[0].content } }] };
      const body = "data: " + JSON.stringify(chunk) + "\\n\\ndata: [DONE]\\n\\n";
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    };`;
    return spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(preload)}`, entry, ...args], {
      cwd, env, input: options.input ?? "", encoding: "utf8", timeout: 5000,
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test("plain output contains only the response", () => {
  const result = invoke(["Hello", "world"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "Hello world\n");
  assert.equal(result.stderr, "");
});

test("piped input and JSON output work cleanly", () => {
  const result = invoke(["--json"], { input: "A multiline\nprompt" });
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.equal(body.text, "A multiline\nprompt");
  assert.equal(body.model, "test/model");
  assert.deepEqual(body.tools, []);
  assert.equal(result.stderr, "");
});

test("help needs no credentials; invalid input and configuration fail on stderr", () => {
  const help = invoke(["--help"], { configured: false });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage:/);
  for (const [args, error] of [
    [[], /non-empty prompt/],
    [["Hello"], /OPENROUTER_API_KEY/],
    [["--unknown"], /Unknown option/],
  ] as const) {
    const result = invoke([...args], { configured: false });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, error);
  }
});

test("loads local .env values without overriding the environment", () => {
  const loaded = invoke(["Hello"], {
    configured: false,
    envFile: "OPENROUTER_API_KEY=test-key\nOPENROUTER_MODEL=test/model\n",
  });
  assert.equal(loaded.status, 0, loaded.stderr);
  const overridden = invoke(["Hello"], {
    envFile: "OPENROUTER_API_KEY=wrong-key\nOPENROUTER_MODEL=wrong/model\n",
  });
  assert.equal(overridden.status, 0, overridden.stderr);
});

test("arguments after -- can contain option-like prompt text", () => {
  const result = invoke(["--", "--help"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "--help\n");
});
