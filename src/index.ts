import { existsSync } from "node:fs";
import { DEFAULT_MODEL } from "./agent.ts";
import { runAgentStream } from "./agent-loop.ts";
import { toolsFor } from "./tools.ts";

const help = `Usage:
  npm start -- "Your prompt"
  npm start -- --json "Your prompt"
  cat prompt.txt | node src/index.ts --json

Options:
  --json   Print the answer and run metadata as JSON.
  --help   Show this help without calling the model.
  --       Treat remaining arguments as prompt text.

Configuration:
  OPENROUTER_API_KEY   Your API key.
  OPENROUTER_MODEL     An OpenRouter model ID. Defaults to google/gemini-2.5-flash.

Reads .env from the current directory. Existing environment variables take precedence.`;

try {
  const args = process.argv.slice(2);
  let json = false;
  let showHelp = false;
  const words: string[] = [];
  let options = true;
  for (const arg of args) {
    if (options && arg === "--") options = false;
    else if (options && arg === "--json") json = true;
    else if (options && arg === "--help") showHelp = true;
    else if (options && arg.startsWith("--")) throw new Error(`Unknown option: ${arg}. Use --help for usage.`);
    else words.push(arg);
  }

  if (showHelp) {
    console.log(help);
  } else {
    let prompt = words.join(" ");
    if (!words.length && !process.stdin.isTTY) {
      process.stdin.setEncoding("utf8");
      for await (const chunk of process.stdin) prompt += chunk;
    }
    if (!prompt.trim()) throw new Error("Provide a non-empty prompt. Use --help for usage.");
    if (existsSync(".env")) process.loadEnvFile(".env");

    const config = {
      apiKey: process.env.OPENROUTER_API_KEY ?? "",
      model: process.env.OPENROUTER_MODEL ?? DEFAULT_MODEL,
    };

    let text = "";
    let model = config.model;
    let durationMs = 0;
    const tools: { id: string; name: string; arguments: string; result?: string }[] = [];

    for await (const event of runAgentStream({
      turns: [{ role: "user", content: prompt }],
      tools: toolsFor(["time", "weather", "stock"]),
      config,
    })) {
      if (event.type === "delta") {
        text += event.text;
        if (!json) process.stdout.write(event.text);
      } else if (event.type === "tool_call") {
        tools.push({ id: event.id, name: event.name, arguments: event.arguments });
      } else if (event.type === "tool_result") {
        const entry = tools.find((item) => item.id === event.id);
        if (entry) entry.result = event.result;
      } else if (event.type === "done") {
        model = event.model;
        durationMs = event.durationMs;
      }
    }

    if (json) {
      console.log(JSON.stringify({ text, requestedModel: config.model, model, durationMs, tools }));
    } else if (!text.endsWith("\n")) {
      process.stdout.write("\n");
    }
  }
} catch (error) {
  console.error(`Error: ${error instanceof Error ? error.message : "Unexpected failure."}`);
  process.exitCode = 1;
}
