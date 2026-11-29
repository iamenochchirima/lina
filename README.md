# Lina

A personal AI agent implemented in TypeScript on Node.js 24.

## Setup

```sh
cp .env.example .env
# add your OPENROUTER_API_KEY to .env
npm install
```

## Usage

```sh
npm start -- "What is the capital of Japan?"
npm start -- --json "What is the capital of Japan?"
echo "Summarize this" | node src/index.ts
```

## Configuration

- `OPENROUTER_API_KEY`: OpenRouter API key (required).
- `OPENROUTER_MODEL`: OpenRouter model ID (defaults to `google/gemini-2.5-flash`).

Reads `.env` from the working directory; existing environment variables take precedence.

## Checks

```sh
npm run typecheck
npm test
```
