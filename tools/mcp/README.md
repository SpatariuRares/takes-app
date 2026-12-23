# Takes MCP server

Connect a desktop MCP client to the open Takes project over local Wi-Fi. You can
inspect clips, read subtitles, view frames and control playback. This version
does not edit the project or change teleprompter scenes.

## Build on the computer

Use Node.js 22 or later with npm. From the repository root, run

```sh
cd tools/mcp
npm ci
npm run build
node -p "require('node:path').resolve('dist/index.js')"
```

Save the absolute path printed by the last command.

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
   the computer's IP address and tap **Allow**. Keep the editor open.
5. Try “Show a 3 by 3 contact sheet of the first ten seconds, then seek to
   the first frame where I appear.” Use **Disconnect** on the phone to finish.

The bridge runs over stdio and opens no listening port. It checks the SHA-256
pin of the phone's TLS public key before each HTTP request and holds the
approved session cookie in memory. Tool results can include project titles,
speech and video frames. Your MCP client may send them to a model provider.
Use a client you trust and only share material you intend it to process.

## Tools

All times are in seconds on the edited timeline.

| Tool | Arguments | Result |
| --- | --- | --- |
| `timeline` | None | Tracks, playhead, duration and current revision |
| `transcript` | Optional `start`, `end` | Overlapping subtitle cues, empty if there are no subtitles |
| `frame` | `time`, optional `size` set to `full`, optional `draft` UUID | JPEG preview |
| `sheet` | Optional `start`, `end`, `size` (2–8, default 4), `draft` UUID | Tile timestamps and JPEG grid |
| `seek` | `revision`, `time` | New playhead time |
| `play`, `pause` | `revision` | Playback time |

Pass the exact `revision` from `timeline` for playback. If the project changes,
read it again before retrying. The bridge never retries playback automatically.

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

The desktop tool uses the official MCP TypeScript SDK and Zod (both MIT).
Neither dependency ships in the Android app.
