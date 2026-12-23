# Takes MCP server

Connect a desktop MCP client to the open Takes project over local Wi-Fi. You can
inspect clips, read subtitles, edit the timeline and prepare teleprompter scenes.
Start with a draft to review your cuts before changing the project.

## Build on the computer

Use Node.js 22 or later with npm. From the repository root, run

```sh
cd tools/mcp
npm ci
npm run build
node -p "require('node:path').resolve('dist/index.js')"
```

Save the absolute path printed by the last command.

## Try Skills over MCP without a phone

After `npm ci`, run `npm run demo:skills` from the directory containing
`package.json`. This starts a local stdio client and server, lists the bundled
skills and prints the verified rough-cut instructions. It makes no calls to the phone.
Only the demo client prints to stdout. Point your MCP host at `dist/index.js`.

This preview uses the official [Skills extension](https://modelcontextprotocol.io/extensions/skills/overview)
with SDK v2.6. Keep the reviewed `skills/` directory next to `dist/`.
The server loads that directory on startup. Restart it after editing a file.
A compatible host can load [takes-rough-cut](skills/takes-rough-cut/SKILL.md),
[takes-select](skills/takes-select/SKILL.md) or [takes-script](skills/takes-script/SKILL.md)
on demand. The host decides whether to approve and activate a skill.

Try asking your host to “Prepare a 30-second interview cut using takes-rough-cut.
Show me the proposed cut and wait for my approval.” Hosts that only support tools
can still use all fifteen tools. Review the skill you want and give its
instructions to the host manually if needed.
Loading instructions grants no project access. Keep confirmation enabled for
`commit`, `edits` and `update_scenes` because instructions alone cannot enforce approval.

## Connect a phone

1. Put the phone and computer on the same trusted Wi-Fi network. Open a project
   in Takes and start **Tools → AI Server**. Leave the dialog open until you
   approve the connection.
2. Copy the HTTPS URL and the full `sha256//` pin from the phone's instructions.
   You can also show the pin in the details panel. Keep these values in your
   local configuration.
3. In Claude Desktop, open **Settings → Developer → Edit Config** and add
   `takes` under `mcpServers`. Replace the path, URL and pin below. Other local
   stdio clients can use the same command, arguments and environment variables.
   Use an absolute path to Node if your client cannot find it.

```json
{
  "mcpServers": {
    "takes": {
      "command": "node",
      "args": ["/absolute/path/to/takes-app/tools/mcp/dist/index.js"],
      "env": {
        "TAKES_URL": "https://192.168.1.20:45678/get-api-doc",
        "TAKES_PIN": "sha256//REPLACE_WITH_THE_BASE64_VALUE_FROM_TAKES"
      }
    }
  }
}
```

4. Restart the desktop client and ask it to **read the Takes timeline**.
   Listing tools works offline. The first call prompts on the phone. Check
   the computer's IP address. If you want this computer to read and change the
   shared teleprompter, check the optional box before tapping **Allow**. Keep
   the editor open.
5. Try “Show a 3 by 3 contact sheet of the first ten seconds, then seek to
   the first frame where I appear.” Use **Disconnect** on the phone to finish.

The bridge runs over stdio and opens no listening port. It checks the SHA-256
pin of the phone's TLS public key before each HTTP request and holds the
approved session cookie in memory. Tool results can include project titles,
source names, recording times, speech, scripts and video frames. Your MCP client may send them to a model provider.
Use a client you trust and only share material you intend it to process.

## Tools

Timeline positions and durations are in seconds. Source `recordedAt` uses Unix milliseconds.

| Tool | Arguments | Result |
| --- | --- | --- |
| `timeline` | None | Tracks, playhead, duration and current revision |
| `sources` | None | Project media, original names, recording times, durations and video placements |
| `takes` | None | Video takes grouped by scene, including the segments of paused recordings |
| `split_script` | `script`, optional `prefix` | Local preview of numbered scenes, no phone needed |
| `scenes` | None | Shared scenes, camera selection, enabled state and script revision |
| `update_scenes` | Script `revision` and `change` | Saves one change and returns the resulting script |
| `transcript` | Optional `start`, `end` | Overlapping subtitle cues, empty if there are no subtitles |
| `frame` | `time`, optional `size` set to `full`, optional `draft` UUID | JPEG preview |
| `sheet` | Optional `start`, `end`, `size` (2–8, default 4), `draft` UUID | Tile timestamps and JPEG grid |
| `seek` | `revision`, `time` | New playhead time |
| `play`, `pause` | `revision` | Playback time |
| `draft` | `revision`, `operations`, optional `name` | Draft UUID and duration. Leaves the project unchanged. |
| `commit` | `revision`, `draft` | Applies a draft and returns the new revision and duration |
| `edits` | Same as `draft` | Applies the operations immediately and returns the new revision and duration |

## Write a teleprompter script

Try “Split this script into scenes, keep the Italian text, and show me the
result before saving.” `split_script` splits at lines containing only `---` or,
when there are none, at blank lines. Use `prefix: "Scena"` for Italian names.

**Scenes are shared across projects. Saving is immediate and cannot be undone
through the editor.** The phone must run a build with `GET /scenes` and
`PUT /scenes`. Access is off by default. To change it, start a new AI Server
session and approve the teleprompter option on the phone.

Read `scenes` before editing. Review the existing script and proposed changes.
For example, to append a scene, pass this to `update_scenes` after approval.

```json
{
  "revision": "REPLACE_WITH_REVISION_FROM_SCENES",
  "change": { "op": "add", "scene": { "name": "Finale", "text": "Grazie per la visione!" } }
}
```

All indices start at zero. Use the latest **scene** revision for each change.
If the phone reports a conflict, reread and review before trying again.

| `change.op` | Fields |
| --- | --- |
| `replace` | Nonempty `scenes` array of name/text pairs, optional `current` (defaults to 0). Replaces the entire script. |
| `add` | `scene` with `name` and `text`, appended at the end |
| `edit` | `index` and either or both of `name`, `text` |
| `move` | `from`, `to`. Selection follows the moved list. |
| `select` | `index` to use on camera |
| `remove` | `index`. Removing the only scene clears its text. |

The server saves the script and selection only. `current` is the selected
index. `shown` skips scenes without text and is null if the teleprompter is off
or all scenes are empty. Finish editing before switching to the camera. Enable
the teleprompter on the phone if needed.

## Compare takes

Use an Android build with `GET /sources` for these two tools. Older builds can
still use the original ten tools and local script splitting. Try “Compare the takes for Intro and show me a draft
with your pick. Wait for approval.”

- `takes` recognizes video names ending in ` – Take 2` or ` – Prova 2` (any
  positive take number). Groups use the saved scene name, in first appearance
  order. Identical full names are treated as segments, oldest first. This is
  inferred from labels. Duplicate or truncated names can be ambiguous.
- `ungrouped` counts other media. Use `sources` to see them, including audio,
  photos and unnamed recordings. The source ID matches `timeline.sourceID`
  on each corresponding video item.
- Preview a segment using its `video` placements. To draft a cut, pass the
  returned revision and the desired placements' `start` and `end` to
  `assemble`. Ranges include every overlapping track. An empty `video` list
  means the source has no picture on the current timeline. Its full duration
  cannot be used as a timeline range.

## Review an edit

The phone's **Allow** prompt authorizes the session. It does not ask again for
each edit. Configure your MCP client to require confirmation for `commit` and
`edits`. Both change the project in one undo step. The optional `name` labels
that step. Use `edits` only when you want to skip the draft.

1. Read `timeline` and copy its exact `revision`. For a project at least eight
   seconds long, try this input to `draft`, replacing the placeholder revision.

```json
{
  "revision": "REPLACE_WITH_TIMELINE_REVISION",
  "name": "Opening cut",
  "operations": [
    { "op": "assemble", "ranges": [{ "start": 6, "end": 8 }, { "start": 1, "end": 4 }] },
    { "op": "mark", "time": 2, "text": "Second passage" }
  ]
}
```

2. Pass the returned `draft` UUID to `sheet` or `frame` to check the five-second
   cut. Takes samples source frames at draft times. These previews show cut
   order and timing, but omit crops, color effects, audio and markers.
3. After review, call `commit` with that UUID and the **original** revision.
   To discard the proposal, leave it uncommitted. Drafts expire with the session.

If the project changed, read `timeline` again and recreate the draft against
the new revision. For a timeout during a write, check the project before doing
anything else. The write may have succeeded. The bridge never retries commands.

### Operations

Supply at least one operation. Each runs on the result of the previous one.
Times use the current edited timeline. For `items`, use a nonempty array of
video or audio item IDs from `timeline`. Where optional, omission selects all
applicable items. Cuts can change IDs, so reread the timeline after a commit.

| `op` | Fields |
| --- | --- |
| `assemble` | `ranges` of 1–128 passages in playback order, each with inclusive `start` and exclusive `end` |
| `split` | Interior `time`, optional `items` |
| `move` | Required `items` and signed `delta` in seconds (up to one week either way) |
| `volume` | `db` from −60 to 12, optional `muted` and `items` |
| `speed` | `rate` from 0.05 to 10 (1 resets speed), optional `items` |
| `reframe` | `shape` of `portrait`, `landscape`, `square` or `feed`. Optional `items`, `x` and `y` (0–1, default 0.5), `zoom` (1–8, default 1) |
| `grade` | Built-in `look` such as `warm` or `goldenHour`. Optional `items`, `amount` (0–1), `range` with `start` and `end`, positive fade-in `rise` within that range |
| `mark` | `time` and optional `text` (up to 120 UTF-16 code units) |

## Troubleshooting

- **Connection declined** — call the tool again and approve on the phone.
- **Timeout** — check Wi-Fi, local network permissions and the approval prompt.
  Each HTTP request times out after 45 seconds. Try smaller contact sheets.
- **Pin mismatch or session unavailable** — Takes allows one approved computer
  per session. Restart AI Server if you lost the cookie (for example after
  restarting your desktop client). Copy the current URL and pin and restart
  the MCP client. The key and port can change every time AI Server starts.

## Tests

Run `npm test` in this directory with OpenSSL on your PATH. The tests build
the server and connect an MCP client over stdio to a local HTTPS fixture
using an ephemeral self-signed certificate. No phone or Android SDK is needed.

The desktop tool uses the MCP TypeScript SDK v2 (Apache-2.0) and Zod (MIT).
Neither dependency ships in the Android app.
