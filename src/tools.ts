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

export function toolsFor(names: string[]): Tool[] {
  const catalogue: Record<string, Tool> = {
    time: timeTool,
  };
  return names.map((name) => catalogue[name]).filter((tool): tool is Tool => Boolean(tool));
}
