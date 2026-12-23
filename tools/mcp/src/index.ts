import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { Phone, settings } from "./phone.js";

const server = new McpServer({ name: "takes", version: "0.1.0" });
const phone = new Phone(settings(process.env));
const read = { readOnlyHint: true, openWorldHint: false };
const control = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const seconds = z.number().nonnegative().describe("Time in seconds on the edited timeline");
const range = { start: seconds.optional(), end: seconds.optional() };
const draft = z.uuid().optional().describe("Existing draft UUID, if previewing a draft");
const revision = z.string().min(1).describe("Exact revision from timeline");

function query(path: string, args: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(args)) {
    if (value !== undefined) params.set(key, String(value));
  }
  return params.size ? path + "?" + params : path;
}

function checkRange({ start = 0, end }: { start?: number; end?: number }) {
  if (end !== undefined && end <= start) throw new Error("end must be greater than start.");
}

function text(value: unknown) {
  return { type: "text", text: JSON.stringify(value) } as const;
}

server.registerTool("timeline", {
  description: "Read the open Takes project, tracks, duration, playhead and revision. Approve on the phone on first use.",
  inputSchema: {},
  annotations: read,
}, async () => ({ content: [text(await phone.json("/timeline"))] }));

server.registerTool("transcript", {
  description: "Read timestamped subtitle cues overlapping a range, or all cues if omitted.",
  inputSchema: range,
  annotations: read,
}, async args => {
  checkRange(args);
  return { content: [text(await phone.json(query("/transcript", args)))] };
});

server.registerTool("frame", {
  description: "Get a JPEG frame from the open project. Use full for a larger preview.",
  inputSchema: { time: seconds, size: z.literal("full").optional(), draft },
  annotations: read,
}, async args => ({ content: [await phone.jpeg(query("/frame", args))] }));

server.registerTool("sheet", {
  description: "Get a JPEG contact sheet and tile timestamps. Size is the number of columns (default 4).",
  inputSchema: { ...range, size: z.number().int().min(2).max(8).optional(), draft },
  annotations: read,
}, async args => {
  checkRange(args);
  const { tiles, image } = await phone.sheet(query("/sheet", args));
  return { content: [text({ tiles }), image] };
});

server.registerTool("seek", {
  description: "Move the playhead on the phone and return its time.",
  inputSchema: { revision, time: seconds },
  annotations: control,
}, async ({ revision, time }) => ({ content: [text(await phone.playback("seek", revision, time))] }));

for (const action of ["play", "pause"] as const) {
  server.registerTool(action, {
    description: action === "play" ? "Start playback on the phone." : "Pause on the phone and return the stopped time.",
    inputSchema: { revision },
    annotations: control,
  }, async ({ revision }) => ({ content: [text(await phone.playback(action, revision))] }));
}

await server.connect(new StdioServerTransport());
