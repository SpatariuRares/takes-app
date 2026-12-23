import { z } from "zod";

const scene = z.strictObject({ name: z.string(), text: z.string() });
const scenes = z.array(scene).min(1);
const index = z.number().int().nonnegative().describe("Zero-based scene index");
const revision = z.string().min(1).describe("Exact revision from scenes, independent of the project timeline");
export const sceneList = z.object({
  revision, scenes, current: index,
  enabled: z.boolean(), shown: index.nullable().describe("Camera scene after skipping empty scenes, or null when hidden"),
}).refine(value => value.current < value.scenes.length &&
  (value.shown === null || value.shown < value.scenes.length), "Invalid teleprompter selection.");

export const updateInput = z.strictObject({
  revision,
  change: z.discriminatedUnion("op", [
    z.strictObject({ op: z.literal("replace"), scenes, current: index.optional() }),
    z.strictObject({ op: z.literal("add"), scene }),
    z.strictObject({ op: z.literal("edit"), index, name: z.string().optional(), text: z.string().optional() })
      .refine(value => value.name !== undefined || value.text !== undefined, "Supply name or text."),
    z.strictObject({ op: z.literal("move"), from: index, to: index }),
    z.strictObject({ op: z.literal("select"), index }),
    z.strictObject({ op: z.literal("remove"), index }),
  ]),
});

export type Replacement = Pick<z.infer<typeof sceneList>, "revision" | "scenes" | "current">;

export function replacement(before: Replacement, input: z.infer<typeof updateInput>): Replacement {
  const { revision, change } = input;
  if (revision !== before.revision) throw new Error("Scenes changed. Read scenes and review the new script.");
  let { current } = before;
  const items = [...before.scenes];
  if (change.op === "replace") {
    const selected = change.current ?? 0;
    if (selected >= change.scenes.length) throw new Error("Current scene is out of range.");
    return { revision, scenes: change.scenes, current: selected };
  }
  if ("index" in change && change.index >= items.length) throw new Error("Scene index out of range.");
  switch (change.op) {
    case "add":
      items.push(change.scene);
      break;
    case "edit": {
      const old = items[change.index];
      items[change.index] = { name: change.name ?? old.name, text: change.text ?? old.text };
      break;
    }
    case "select":
      current = change.index;
      break;
    case "move": {
      if (change.from >= items.length || change.to >= items.length) throw new Error("Scene index out of range.");
      // Follow the selected scene even when two scenes have identical content.
      const selected = items[current];
      const [moved] = items.splice(change.from, 1);
      items.splice(change.to, 0, moved);
      current = items.indexOf(selected);
      break;
    }
    case "remove":
      // Match SceneList.remove on Android, including its non-empty list invariant.
      if (items.length === 1) items[0] = { ...items[0], text: "" };
      else {
        items.splice(change.index, 1);
        current = change.index < current ? current - 1 : Math.min(current, items.length - 1);
      }
      break;
  }
  return { revision, scenes: items, current };
}

export const splitInput = z.strictObject({
  script: z.string().trim().min(1),
  prefix: z.string().trim().min(1).optional().describe("Scene name prefix, e.g. Scena. Defaults to Scene."),
});
export const splitResult = z.object({ scenes });
export function splitScript({ script, prefix = "Scene" }: z.infer<typeof splitInput>) {
  const lines = script.replace(/\r\n?/g, "\n");
  // An explicit separator keeps paragraphs together within a scene.
  const separator = /^[ \t]*---[ \t]*$/m;
  const parts = lines.split(separator.test(lines) ? separator : /\n[ \t]*\n/);
  const blocks = parts.map(part => part.trim()).filter(Boolean);
  if (!blocks.length) throw new Error("Supply script text between separators.");
  return { scenes: blocks.map((text, i) => ({ name: `${prefix} ${i + 1}`, text })) };
}
