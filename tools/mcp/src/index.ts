import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/server";
import { loadSkills } from "@modelcontextprotocol/server/ext/skills/node";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { commitInput, draftResult, editInput, editResult, revision } from "./edits.js";
import { replacement, sceneList, splitInput, splitResult, splitScript, updateInput } from "./scenes.js";
import { grouped, groupTakes, inventory } from "./takes.js";
import { Phone, settings } from "./phone.js";

const skills = await loadSkills(fileURLToPath(new URL("../skills/", import.meta.url)), { strict: true });
const read = { readOnlyHint: true, openWorldHint: false };
const control = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const seconds = z.number().nonnegative().describe("Time in seconds on the edited timeline");
const range = { start: seconds.optional(), end: seconds.optional() };
const draft = z.uuid().optional().describe("Existing draft UUID, if previewing a draft");
const write = { ...control, destructiveHint: true, idempotentHint: false };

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

function result<T extends Record<string, unknown>>(schema: z.ZodType<T>, value: unknown) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error("Unexpected response. Check the phone before retrying.");
  return { content: [text(parsed.data)], structuredContent: parsed.data };
}

serveStdio(() => {
  const server = new McpServer({ name: "takes", version: "0.1.0" }, { extensions: [skills] });
  // Reading bundled instructions needs neither phone credentials nor a connection.
  let session: Phone | undefined;
  const phone = () => session ??= new Phone(settings(process.env));

  server.registerTool("timeline", {
    description: "Read the open Takes project, tracks, duration, playhead and revision. Approve on the phone on first use.",
    inputSchema: {},
    annotations: read,
  }, async () => ({ content: [text(await phone().json("/timeline"))] }));

  async function sources() {
    const parsed = inventory.safeParse(await phone().json("/sources"));
    if (!parsed.success) throw new Error("Invalid source list from Takes. Check the phone app version.");
    return parsed.data;
  }

  server.registerTool("sources", {
    description: "List open project media, original names, durations, recording times and video placements. Includes unused sources.",
    inputSchema: {},
    outputSchema: inventory,
    annotations: read,
  }, async () => {
    const data = await sources();
    return { content: [text(data)], structuredContent: data };
  });

  server.registerTool("takes", {
    description: "Group video takes by scene name. Each segment's video array gives current timeline ranges in seconds. Empty means off timeline.",
    inputSchema: {},
    outputSchema: grouped,
    annotations: read,
  }, async () => {
    const data = groupTakes(await sources());
    return { content: [text(data)], structuredContent: data };
  });

  async function scenes() {
    return sceneList.parse(await phone().json("/scenes"));
  }

  server.registerTool("scenes", {
    description: "Read the shared teleprompter, its own revision and zero-based selection. Requires opt-in on the phone.",
    inputSchema: {},
    outputSchema: sceneList,
    annotations: read,
  }, async () => result(sceneList, await scenes()));

  server.registerTool("split_script", {
    description: "Preview numbered scenes locally. Split on lines containing --- or, if absent, blank lines. Does not save.",
    inputSchema: splitInput,
    outputSchema: splitResult,
    annotations: read,
  }, async input => result(splitResult, splitScript(input)));

  server.registerTool("update_scenes", {
    description: "Save an approved change to shared teleprompter scenes across all projects. No project undo. Use zero-based indices and the revision from scenes.",
    inputSchema: updateInput,
    outputSchema: sceneList,
    annotations: write,
  }, async input => {
    const next = replacement(await scenes(), input);
    return result(sceneList, await phone().json("/scenes", next));
  });

  server.registerTool("transcript", {
    description: "Read timestamped subtitle cues overlapping a range, or all cues if omitted.",
    inputSchema: range,
    annotations: read,
  }, async args => {
    checkRange(args);
    return { content: [text(await phone().json(query("/transcript", args)))] };
  });

  server.registerTool("frame", {
    description: "Get a source JPEG at a timeline or draft time. Use full for a larger preview. No grading or crop is rendered.",
    inputSchema: { time: seconds, size: z.literal("full").optional(), draft },
    annotations: read,
  }, async args => ({ content: [await phone().jpeg(query("/frame", args))] }));

  server.registerTool("sheet", {
    description: "Get source JPEGs and timestamps for a timeline or draft, without grading or crop. Size is the column count (default 4).",
    inputSchema: { ...range, size: z.number().int().min(2).max(8).optional(), draft },
    annotations: read,
  }, async args => {
    checkRange(args);
    const { tiles, image } = await phone().sheet(query("/sheet", args));
    return { content: [text({ tiles }), image] };
  });

  server.registerTool("seek", {
    description: "Move the playhead on the phone and return its time.",
    inputSchema: { revision, time: seconds },
    annotations: control,
  }, async ({ revision, time }) => ({ content: [text(await phone().playback("seek", revision, time))] }));

  for (const action of ["play", "pause"] as const) {
    server.registerTool(action, {
      description: action === "play" ? "Start playback on the phone." : "Pause on the phone and return the stopped time.",
      inputSchema: { revision },
      annotations: control,
    }, async ({ revision }) => ({ content: [text(await phone().playback(action, revision))] }));
  }

  server.registerTool("draft", {
    description: "Try edits without changing the project. Preview the returned draft UUID with frame or sheet before committing.",
    inputSchema: editInput,
    outputSchema: draftResult,
    annotations: control,
  }, async input => result(draftResult, await phone().edit("draft", input)));

  server.registerTool("commit", {
    description: "Apply an approved draft to the project as one undo step. Use the original revision and draft UUID after user confirmation.",
    inputSchema: commitInput,
    outputSchema: editResult,
    annotations: write,
  }, async input => result(editResult, await phone().edit("commit", input)));

  server.registerTool("edits", {
    description: "Immediately apply all operations as one undo step. Use only for explicitly approved direct changes. Prefer draft for review.",
    inputSchema: editInput,
    outputSchema: editResult,
    annotations: write,
  }, async input => result(editResult, await phone().edit("edits", input)));

  return server;
});
