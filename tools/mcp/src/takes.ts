import { z } from "zod";

const source = z.object({
  id: z.string().min(1),
  originalName: z.string().nullable(),
  duration: z.number().nonnegative(),
  recordedAt: z.number().int(),
  kind: z.enum(["video", "audio", "photo"]),
  video: z.array(z.object({
    id: z.string().min(1), start: z.number().nonnegative(), end: z.number().nonnegative(), layer: z.number().int(),
  })),
});
const project = { id: z.string().min(1), revision: z.string().min(1) };
export const inventory = z.object({ ...project, sources: z.array(source) });
const take = z.object({ number: z.number().int().positive(), segments: z.array(source) });
export const grouped = z.object({
  ...project,
  scenes: z.array(z.object({ name: z.string(), takes: z.array(take) })),
  ungrouped: z.number().int().nonnegative().describe("Other sources available through sources"),
});

export function groupTakes({ id, revision, sources }: z.infer<typeof inventory>) {
  const groups = new Map<string, Map<string, z.infer<typeof take>>>();
  let ungrouped = 0;
  for (const media of sources) {
    // TakeNames.next uses the final localized suffix. A paused recording has
    // multiple source IDs with the same name. Keep distinct labels across locales.
    const name = media.originalName;
    const match = media.kind === "video" && name && /^(.+) – (?:Take|Prova) ([1-9][0-9]*)$/s.exec(name);
    if (!match || !match[1].trim() || Number(match[2]) > 2_147_483_647) {
      ungrouped++;
      continue;
    }
    const scene = match[1];
    const byName = groups.get(scene) ?? new Map<string, z.infer<typeof take>>();
    groups.set(scene, byName);
    const recording = byName.get(name) ?? { number: Number(match[2]), segments: [] };
    recording.segments.push(media);
    byName.set(name, recording);
  }
  const scenes = Array.from(groups, ([name, byName]) => {
    const takes = Array.from(byName.values()).sort((a, b) => a.number - b.number);
    for (const recording of takes) {
      recording.segments.sort((a, b) => a.recordedAt - b.recordedAt);
    }
    return { name, takes };
  });
  return { id, revision, scenes, ungrouped };
}
