import { z } from "zod";

// RemoteEditorEdits.kt validates these operations in order against the evolving
// timeline. Selection, transitions, gaps and project duration are checked on-device.
export const revision = z.string().min(1).describe("Exact revision from timeline");
const week = 604_800;
const time = z.number().min(0).max(week).describe("Edited timeline time in seconds");
const items = z.array(z.string().min(1)).min(1)
  .describe("Item IDs from timeline, not source IDs. Omit to select all where optional.");
const unit = z.number().min(0).max(1);

// EditTime.kt rounds each endpoint independently to 1/240000 s.
const scale = 240_000;
function ticks({ start, end }: { start: number; end: number }) {
  return Math.round(end * scale) - Math.round(start * scale);
}
const span = z.strictObject({ start: time, end: time })
  .refine(range => ticks(range) > 0, "A passage must end after it starts on the edit clock.");

// ColorLook in ColorSettings.kt. Android accepts the enum names case-insensitively.
const look = z.enum([
  "natural", "warm", "cool", "cinema", "mono", "portrait", "daylight",
  "goldenHour", "mutedFilm", "richContrast", "pastel", "night", "silver", "ink",
]);

const operation = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("assemble"),
    ranges: z.array(span).min(1).max(128)
      .describe("Replace the timeline with these passages in the supplied order."),
  }),
  z.strictObject({
    op: z.literal("split"), items: items.optional(),
    time: time.positive().describe("Cut inside a selected item, outside transitions."),
  }),
  z.strictObject({
    op: z.literal("move"), items,
    delta: z.number().min(-week).max(week).describe("Signed displacement in seconds"),
  }),
  z.strictObject({
    op: z.literal("volume"), items: items.optional(),
    db: z.number().min(-60).max(12), muted: z.boolean().optional(),
  }),
  z.strictObject({
    op: z.literal("speed"), items: items.optional(),
    rate: z.number().min(0.05).max(10).describe("Playback multiplier, 1 resets speed"),
  }),
  z.strictObject({
    op: z.literal("reframe"), items: items.optional(),
    shape: z.enum(["portrait", "landscape", "square", "feed"]),
    x: unit.optional(), y: unit.optional(), zoom: z.number().min(1).max(8).optional(),
  }),
  z.strictObject({
    op: z.literal("grade"), items: items.optional(), look,
    amount: unit.optional(), range: span.optional(),
    rise: z.number().positive().describe("Fade-in duration in seconds").optional(),
  }).refine(op => !op.range || op.rise === undefined || op.rise <= ticks(op.range) / scale,
    "Rise must fit inside the grade range."),
  z.strictObject({
    op: z.literal("mark"), time, text: z.string().max(120).optional(),
  }),
]);

export const editInput = z.strictObject({
  revision,
  name: z.string().min(1).optional().describe("Name of the undo step in Takes"),
  operations: z.array(operation).min(1).describe("Apply in order. Later times refer to the updated timeline."),
});
export const commitInput = z.strictObject({
  revision, draft: z.uuid().describe("UUID returned by draft for this revision"),
});
const duration = z.number().nonnegative();
export const draftResult = z.object({ draft: z.uuid(), duration });
export const editResult = z.object({ revision: z.string().min(1), duration });

export type Edit = z.infer<typeof editInput>;
export type Commit = z.infer<typeof commitInput>;
