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
npm start -- "What is the weather in Amsterdam and the TSLA stock price?"
npm start -- --json "What time is it in Tokyo?"
echo "Summarize this" | node src/index.ts
```

## Tools

- `get_time`: Current local time for any IANA timezone.
- `get_weather`: Live current weather for any city via Open-Meteo.
- `get_stock_price`: Latest quote for any ticker symbol via Yahoo Finance.

## Configuration

- `OPENROUTER_API_KEY`: OpenRouter API key (required).
- `OPENROUTER_MODEL`: OpenRouter model ID (defaults to `google/gemini-2.5-flash`).

Reads `.env` from the working directory; existing environment variables take precedence.

## Checks

```sh
npm run typecheck
npm test
```
