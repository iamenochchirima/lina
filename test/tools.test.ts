import assert from "node:assert/strict";
import { test } from "node:test";
import { stockTool, timeTool, weatherTool } from "../src/tools.ts";

test("get_time formats any valid IANA timezone and rejects unknown ones", () => {
  const ok = JSON.parse(String(timeTool.run({ timezone: "Europe/Amsterdam" })));
  assert.equal(ok.timezone, "Europe/Amsterdam");
  assert.equal(typeof ok.time, "string");

  const bad = JSON.parse(String(timeTool.run({ timezone: "Mars/Olympus" })));
  assert.match(bad.error, /Unknown timezone/);
});

test("get_weather fetches live weather for any city and retries comma-separated names", async (t) => {
  const requested: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    requested.push(url);
    if (url.includes("geocoding-api.open-meteo.com")) {
      if (url.includes("Amsterdam%2C%20NL")) return Response.json({ results: [] });
      if (url.includes("name=Amsterdam")) {
        return Response.json({
          results: [
            { name: "Amsterdam", country: "Netherlands", latitude: 52.37, longitude: 4.89 },
          ],
        });
      }
      return Response.json({ results: [] });
    }
    return Response.json({
      current: {
        temperature_2m: 7.4,
        apparent_temperature: 4.8,
        weather_code: 61,
        wind_speed_10m: 18.2,
      },
    });
  });

  const result = JSON.parse(await weatherTool.run({ city: "Amsterdam, NL" }));
  assert.deepEqual(result, {
    city: "Amsterdam",
    country: "Netherlands",
    condition: "Light rain",
    temperature_c: 7.4,
    feels_like_c: 4.8,
    wind_kph: 18.2,
  });
  assert.equal(requested.length, 3);

  const missing = JSON.parse(await weatherTool.run({ city: "Atlantis" }));
  assert.match(missing.error, /No location found/);
});

test("get_stock_price fetches live quotes and handles missing tickers", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.includes("/TSLA?")) {
      return Response.json({
        chart: {
          result: [
            {
              meta: {
                symbol: "TSLA",
                regularMarketPrice: 400.0,
                currency: "USD",
                exchangeName: "NMS",
              },
            },
          ],
        },
      });
    }
    return new Response("Not Found", { status: 404 });
  });

  const ok = JSON.parse(await stockTool.run({ ticker: "tsla" }));
  assert.deepEqual(ok, {
    ticker: "TSLA",
    price: 400.0,
    currency: "USD",
    exchange: "NMS",
  });

  const bad = JSON.parse(await stockTool.run({ ticker: "ZZZZZZ" }));
  assert.match(bad.error, /No quote found/);
});
