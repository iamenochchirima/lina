export type ToolDefinition = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export type Tool = {
  definition: ToolDefinition;
  run: (args: Record<string, unknown>) => Promise<string> | string;
};

const REQUEST_TIMEOUT_MS = 5000;

export const objectSchema = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

export const timeTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "get_time",
      description:
        "Read the current local time in a named IANA timezone, for example Europe/London or Asia/Tokyo.",
      parameters: objectSchema(
        {
          timezone: {
            type: "string",
            description: "IANA timezone name, for example Asia/Tokyo.",
          },
        },
        ["timezone"],
      ),
    },
  },
  run(args) {
    const timezone = String(args.timezone ?? "").trim();
    if (!timezone) return JSON.stringify({ error: "A timezone is required." });
    try {
      const time = new Intl.DateTimeFormat("en-GB", {
        timeZone: timezone,
        hour: "2-digit",
        minute: "2-digit",
        weekday: "short",
        day: "numeric",
        month: "short",
      }).format(new Date());
      return JSON.stringify({ timezone, time });
    } catch {
      return JSON.stringify({
        error: `Unknown timezone: ${timezone}`,
        hint: "Use an IANA name such as Europe/London.",
      });
    }
  },
};

const WMO_CONDITIONS: Record<number, string> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Depositing rime fog",
  51: "Light drizzle",
  53: "Moderate drizzle",
  55: "Dense drizzle",
  56: "Freezing drizzle",
  57: "Dense freezing drizzle",
  61: "Light rain",
  63: "Moderate rain",
  65: "Heavy rain",
  66: "Freezing rain",
  67: "Heavy freezing rain",
  71: "Light snow",
  73: "Moderate snow",
  75: "Heavy snow",
  77: "Snow grains",
  80: "Light rain showers",
  81: "Moderate rain showers",
  82: "Violent rain showers",
  85: "Light snow showers",
  86: "Heavy snow showers",
  95: "Thunderstorm",
  96: "Thunderstorm with slight hail",
  99: "Thunderstorm with heavy hail",
};

type GeoMatch = { name: string; country?: string; latitude: number; longitude: number };

async function geocodeCity(query: string): Promise<GeoMatch | null> {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=1&language=en&format=json`;
  const response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Geocoding failed (${response.status})`);
  const payload = (await response.json()) as { results?: GeoMatch[] };
  return payload.results?.[0] ?? null;
}

export const weatherTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "get_weather",
      description: "Read the current live weather for any city in the world.",
      parameters: objectSchema(
        {
          city: {
            type: "string",
            description: "City name, for example Amsterdam or Cape Town.",
          },
        },
        ["city"],
      ),
    },
  },
  async run(args) {
    const city = String(args.city ?? "").trim();
    if (!city) return JSON.stringify({ error: "A city name is required." });
    try {
      let place = await geocodeCity(city);
      if (!place && city.includes(",")) {
        const primary = city.split(",")[0]?.trim();
        if (primary) place = await geocodeCity(primary);
      }
      if (!place) return JSON.stringify({ error: `No location found for "${city}".` });

      const url = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m`;
      const response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (!response.ok) throw new Error(`Forecast failed (${response.status})`);
      const payload = (await response.json()) as {
        current?: {
          temperature_2m?: number;
          apparent_temperature?: number;
          weather_code?: number;
          wind_speed_10m?: number;
        };
      };
      const current = payload.current;
      if (!current || typeof current.temperature_2m !== "number")
        throw new Error("Forecast unavailable");

      const code = current.weather_code;
      const condition =
        typeof code === "number" ? (WMO_CONDITIONS[code] ?? `Weather code ${code}`) : "Unknown";

      return JSON.stringify({
        city: place.name,
        ...(place.country ? { country: place.country } : {}),
        condition,
        temperature_c: current.temperature_2m,
        ...(typeof current.apparent_temperature === "number"
          ? { feels_like_c: current.apparent_temperature }
          : {}),
        ...(typeof current.wind_speed_10m === "number"
          ? { wind_kph: current.wind_speed_10m }
          : {}),
      });
    } catch {
      return JSON.stringify({ error: `Weather lookup failed for "${city}".` });
    }
  },
};

export const stockTool: Tool = {
  definition: {
    type: "function",
    function: {
      name: "get_stock_price",
      description: "Read the latest market price for a stock or index ticker symbol.",
      parameters: objectSchema(
        {
          ticker: { type: "string", description: "Ticker symbol, for example AAPL or TSLA." },
        },
        ["ticker"],
      ),
    },
  },
  async run(args) {
    const ticker = String(args.ticker ?? "").trim().toUpperCase();
    if (!ticker) return JSON.stringify({ error: "A ticker symbol is required." });
    try {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=1d`;
      const response = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.status === 404)
        return JSON.stringify({ error: `No quote found for "${ticker}".` });
      if (!response.ok) throw new Error(`Quote failed (${response.status})`);
      const payload = (await response.json()) as {
        chart?: {
          result?: {
            meta?: {
              symbol?: string;
              regularMarketPrice?: number;
              currency?: string;
              exchangeName?: string;
            };
          }[];
        };
      };
      const meta = payload.chart?.result?.[0]?.meta;
      if (!meta || typeof meta.regularMarketPrice !== "number")
        return JSON.stringify({ error: `No quote found for "${ticker}".` });

      return JSON.stringify({
        ticker: meta.symbol ?? ticker,
        price: meta.regularMarketPrice,
        ...(meta.currency ? { currency: meta.currency } : {}),
        ...(meta.exchangeName ? { exchange: meta.exchangeName } : {}),
      });
    } catch {
      return JSON.stringify({ error: `Quote lookup failed for "${ticker}".` });
    }
  },
};

export function toolsFor(names: string[]): Tool[] {
  const catalogue: Record<string, Tool> = {
    time: timeTool,
    weather: weatherTool,
    stock: stockTool,
  };
  return names.map((name) => catalogue[name]).filter((tool): tool is Tool => Boolean(tool));
}
