import assert from "node:assert/strict";
import { test } from "node:test";
import { timeTool } from "../src/tools.ts";

test("get_time formats any valid IANA timezone and rejects unknown ones", () => {
  const ok = JSON.parse(String(timeTool.run({ timezone: "Europe/Amsterdam" })));
  assert.equal(ok.timezone, "Europe/Amsterdam");
  assert.equal(typeof ok.time, "string");

  const bad = JSON.parse(String(timeTool.run({ timezone: "Mars/Olympus" })));
  assert.match(bad.error, /Unknown timezone/);
});
