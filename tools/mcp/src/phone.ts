import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { request, type IncomingMessage } from "node:http";
import { isIPv4 } from "node:net";
import { connect } from "node:tls";
import { z } from "zod";
import type { Replacement } from "./scenes.js";
import type { Commit, Edit } from "./edits.js";

export function settings(env: NodeJS.ProcessEnv) {
  const address = env.TAKES_URL ?? "";
  const url = URL.canParse(address) ? new URL(address) : undefined;
  if (!url || url.protocol !== "https:" || !isIPv4(url.hostname) ||
      !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/.test(url.hostname) ||
      url.username || url.password || url.search || url.hash ||
      !["/", "/get-api-doc"].includes(url.pathname)) {
    throw new Error("Set TAKES_URL to the local HTTPS URL from Takes AI Server.");
  }
  const pin = env.TAKES_PIN ?? "";
  if (!/^sha256\/\/[A-Za-z0-9+/]{43}=$/.test(pin)) {
    throw new Error("Set TAKES_PIN to the sha256// pin from Takes AI Server.");
  }
  return { host: url.hostname, port: Number(url.port || 443), pin };
}

type Settings = ReturnType<typeof settings>;
type Command = { requestID: string } & (Edit | Commit | { revision: string; time?: number });
const sessionHelp = "Restart AI Server, update TAKES_URL and TAKES_PIN and restart the MCP server.";

// Takes presents a fresh self-signed certificate. Authenticate its public key
// before handing the socket to HTTP, even for requests carrying the cookie.
async function exchange(config: Settings, path: string, cookie?: string, body?: Buffer) {
  const { host, port, pin } = config;
  const signal = AbortSignal.timeout(45_000);
  const socket = connect({ host, port, rejectUnauthorized: false });
  try {
    await once(socket, "secureConnect", { signal });
    const key = socket.getPeerX509Certificate()?.publicKey.export({ type: "spki", format: "der" });
    if (!key || "sha256//" + createHash("sha256").update(key).digest("base64") !== pin) {
      throw new Error("Takes TLS pin mismatch. Check the current phone instructions.");
    }

    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = request({
        host, port, path, signal,
        method: !body ? "GET" : path === "/scenes" ? "PUT" : "POST",
        createConnection: () => socket,
        headers: {
          Connection: "close",
          ...(cookie && { Cookie: cookie }),
          ...(body && { "Content-Type": "application/json", "Content-Length": body.length }),
        },
      }, resolve);
      req.on("error", reject);
      req.end(body);
    });
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of response) {
      length += chunk.length;
      if (length > 16 * 1024 * 1024) throw new Error("Takes response exceeds 16 MiB.");
      chunks.push(chunk);
    }
    const data = Buffer.concat(chunks);
    const status = response.statusCode;
    if (status === 401) throw new Error("Takes session unavailable. " + sessionHelp);
    if (path === "/scenes" && status === 403) {
      throw new Error("Check the open project and approve teleprompter access when connecting on the phone.");
    }
    if (path === "/scenes" && status === 404) {
      throw new Error("Update the phone app to use teleprompter scenes.");
    }
    if (status === 403) {
      throw new Error(cookie ? "Access denied. Check the approved project on the phone." : "Connection declined on the phone.");
    }
    if (status === 404 && path === "/sources") {
      throw new Error("This Takes app lacks GET /sources. Update the phone app to use sources and takes.");
    }
    if (status === 409 || status === 422 || status === 404) {
      // RemoteReply.error supplies actionable reasons such as an active editor tool
      // or a cut inside a transition. Never forward a raw HTTP body.
      let reason: string | undefined;
      try {
        const reply = JSON.parse(data.toString("utf8"));
        if (typeof reply?.error === "string") reason = reply.error.slice(0, 256);
      } catch { /* Use the status if there was no JSON error. */ }
      const fallback = path === "/scenes" ? "Read scenes again." : status === 409 ? "Check the phone and read timeline again." : "Check the selection or draft.";
      throw new Error(`Takes (HTTP ${status}): ${reason || fallback}`);
    }
    if (status !== 200) throw new Error(`Takes rejected the request (HTTP ${status}).`);
    return { headers: response.headers, data };
  } catch (error) {
    if (signal.aborted) throw new Error("Takes timed out. Check Wi-Fi and approval on the phone.");
    if (error instanceof Error && "code" in error) {
      throw new Error("Cannot reach Takes. Check the Wi-Fi network and the current AI Server URL.");
    }
    throw error;
  } finally {
    socket.destroy();
  }
}

export class Phone {
  private session?: Promise<string>;

  constructor(private readonly config: Settings) {}

  private async approve() {
    const { headers } = await exchange(this.config, "/get-api-doc");
    const cookie = headers["set-cookie"]?.map(value => value.split(";")[0])
      .find(value => /^YouRecSession=[a-f0-9-]{36}$/i.test(value));
    if (!cookie) throw new Error("Missing Takes session cookie. " + sessionHelp);
    return cookie;
  }

  private async send(path: string, command?: Command | Replacement) {
    const body = command && Buffer.from(JSON.stringify(command));
    // RemoteEditorHttp.kt truncates the body at 4 MiB.
    if (body && body.length > 4 * 1024 * 1024) {
      throw new Error("Command exceeds the 4 MiB request limit. Reduce the input.");
    }
    // A second approval prompt cancels the first one on Android.
    this.session ??= this.approve().catch(error => {
      this.session = undefined;
      throw error;
    });
    return exchange(this.config, path, await this.session, body);
  }

  async json(path: string, command?: Command | Replacement) {
    const { data } = await this.send(path, command);
    try {
      return JSON.parse(data.toString("utf8")) as unknown;
    } catch {
      throw new Error("Invalid JSON from Takes.");
    }
  }

  playback(action: "play" | "pause" | "seek", revision: string, time?: number) {
    return this.json("/" + action, { requestID: randomUUID(), revision, time });
  }

  edit(action: "draft" | "edits", input: Edit): Promise<unknown>;
  edit(action: "commit", input: Commit): Promise<unknown>;
  edit(action: "draft" | "edits" | "commit", input: Edit | Commit) {
    return this.json("/" + action, { ...input, requestID: randomUUID() });
  }

  async jpeg(path: string) {
    const { data, headers } = await this.send(path);
    if (headers["content-type"] !== "image/jpeg") throw new Error("Expected a JPEG from Takes.");
    return { type: "image", mimeType: "image/jpeg", data: data.toString("base64") } as const;
  }

  // The phone retains only the latest sheet. Fetch its image before requesting another.
  private previousSheet: Promise<void> = Promise.resolve();

  sheet(path: string) {
    const result = this.previousSheet.then(async () => {
      const sheet = z.object({
        image: z.string().regex(/^\/sheet-image\?id=[a-f0-9-]{36}$/i),
        tiles: z.array(z.object({
          index: z.number(), time: z.number(), start: z.number(), end: z.number(),
        })),
      }).safeParse(await this.json(path));
      if (!sheet.success) throw new Error("Invalid contact sheet from Takes.");
      return { tiles: sheet.data.tiles, image: await this.jpeg(sheet.data.image) };
    });
    this.previousSheet = result.then(() => {}, () => {});
    return result;
  }
}
