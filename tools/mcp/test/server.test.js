import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { settings } from "../dist/phone.js";

// Match RemoteEditorIdentity.kt without storing a test private key.
function identity() {
  const dir = mkdtempSync(join(tmpdir(), "takes-"));
  try {
    const path = join(dir, "key.pem");
    const cert = execFileSync("openssl", [
      "req", "-new", "-x509", "-nodes", "-newkey", "ec",
      "-pkeyopt", "ec_paramgen_curve:prime256v1", "-subj", "/CN=Takes", "-keyout", path,
    ], { stdio: ["ignore", "pipe", "ignore"] });
    const spki = new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" });
    const pin = "sha256//" + createHash("sha256").update(spki).digest("base64");
    return { key: readFileSync(path), cert, pin };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

const tls = identity();
const revision = "progetto.1.23";
const cookie = "YouRecSession=" + randomUUID();
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const tile = { index: 0, time: 1, start: 0, end: 2 };

async function setup(t, pin = tls.pin) {
  const requests = [];
  let image;
  let draft;
  let current = revision;
  const server = createServer(tls, async (req, res) => {
    req.setEncoding("utf8");
    let body = "";
    for await (const chunk of req) body += chunk;
    const url = new URL(req.url, "https://localhost");
    const command = body && JSON.parse(body);
    requests.push({ method: req.method, path: req.url, cookie: req.headers.cookie, body: command });
    res.setHeader("Connection", "close");
    if (url.pathname === "/get-api-doc") {
      if (server.decline) return res.writeHead(403).end();
      res.setHeader("Set-Cookie", cookie + "; Path=/; HttpOnly; Secure; SameSite=Strict");
      return res.end("{}");
    }
    if (req.headers.cookie !== cookie || server.expired) return res.writeHead(401).end();
    if (req.url === "/scenes") {
      if (!server.prompt) return res.writeHead(404).end();
      if (server.denied) return res.writeHead(403).end();
      if (req.method === "GET") return res.end(JSON.stringify(server.prompt));
      if (req.method !== "PUT") return res.writeHead(405).end();
      if (server.conflict || command.revision !== server.prompt.revision) {
        return res.writeHead(409).end('{"error":"Scenes changed. Read /scenes again before editing."}');
      }
      server.prompt = { ...command, revision: randomUUID(), enabled: false, shown: null };
      return res.end(JSON.stringify(server.prompt));
    }
    if (req.url === "/sources" && req.method === "GET" && server.sources) {
      return res.end(JSON.stringify({ id: "project", revision: current, sources: server.sources }));
    }
    if (url.pathname === "/timeline") return res.end(JSON.stringify({ revision: current }));
    if (url.pathname === "/transcript") return res.end('{"cues":[{"text":"Caffè ☕"}]}');
    if (url.pathname === "/sheet") {
      image = server.image ?? "/sheet-image?id=" + randomUUID();
      return res.end(JSON.stringify({ image, tiles: [tile] }));
    }
    if (url.pathname === "/frame" || req.url === image) {
      return res.writeHead(200, { "Content-Type": "image/jpeg" }).end(jpeg);
    }
    if (req.method === "POST") {
      if (command.revision !== current) return res.writeHead(409).end();
      if (["/play", "/pause", "/seek"].includes(req.url)) return res.end('{"time":2.5}');
      if (server.editError) return res.writeHead(422).end(JSON.stringify({ error: server.editError }));
      if (req.url === "/draft") {
        draft = { id: randomUUID(), revision: current };
        return res.end(JSON.stringify({ draft: draft.id, duration: 2.5 }));
      }
      if (req.url === "/commit") {
        if (command.draft !== draft?.id) return res.writeHead(404).end('{"error":"Unknown draft."}');
        if (current !== draft.revision) return res.writeHead(409).end('{"error":"Draft is stale. Reread /timeline."}');
        draft = undefined;
      }
      if (req.url === "/commit" || req.url === "/edits") {
        current = randomUUID();
        return res.end(JSON.stringify({ revision: current, duration: 2.5 }));
      }
    }
    res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode: "auto" } });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ["dist/index.js"],
    env: { TAKES_URL: `https://127.0.0.1:${server.address().port}/get-api-doc`, TAKES_PIN: pin },
  }));
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  return { client, server, call, requests };
}

test("only accepts local Takes URLs and the phone's pin format", () => {
  for (const url of ["http://10.0.0.1", "https://example.org", "https://8.8.8.8",
    "https://user@192.168.0.1", "https://192.168.1.1/other"]) {
    assert.throws(() => settings({ TAKES_URL: url, TAKES_PIN: tls.pin }), /TAKES_URL/);
  }
  assert.throws(() => settings({ TAKES_URL: "https://10.0.0.1", TAKES_PIN: "bad" }), /TAKES_PIN/);
});

test("discovery is offline and concurrent calls share one approval", async t => {
  const { client, call, requests } = await setup(t);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).sort(),
    ["commit", "draft", "edits", "frame", "pause", "play", "scenes", "seek", "sheet", "sources", "split_script", "takes", "timeline", "transcript", "update_scenes"]);
  for (const name of ["commit", "edits", "update_scenes"]) {
    assert.equal(tools.find(tool => tool.name === name).annotations.destructiveHint, true);
  }
  const schema = tools.find(tool => tool.name === "draft").inputSchema;
  assert.deepEqual(schema, tools.find(tool => tool.name === "edits").inputSchema);
  const variants = schema.properties.operations.items.oneOf;
  assert.deepEqual(variants.map(v => v.properties.op.const).sort(),
    ["assemble", "grade", "mark", "move", "reframe", "speed", "split", "volume"]);
  assert.equal(requests.length, 0);
  const [timeline, transcript] = await Promise.all([
    call("timeline"), call("transcript", { start: 0, end: 3.5 }),
  ]);
  assert.deepEqual(JSON.parse(timeline.content[0].text), { revision });
  assert.equal(JSON.parse(transcript.content[0].text).cues[0].text, "Caffè ☕");
  assert.equal(requests.length, 3);
  assert.equal(requests[0].path, "/get-api-doc");
  assert.equal(requests[0].cookie, undefined);
  assert.ok(requests.slice(1).every(req => req.cookie === cookie));
  assert.ok(requests.some(req => req.path === "/transcript?start=0&end=3.5"));
});

test("checks the pin before sending HTTP, including after approval", async t => {
  const { server, call, requests } = await setup(t);
  assert.ok(!(await call("timeline")).isError);
  server.setSecureContext(identity());
  const result = await call("timeline");
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /pin mismatch/);
  assert.equal(requests.length, 2);
});

test("a declined prompt can be retried, a lost session requires a restart", async t => {
  const { server, call, requests } = await setup(t);
  server.decline = true;
  assert.match((await call("timeline")).content[0].text, /declined/);
  server.decline = false;
  assert.ok(!(await call("timeline")).isError);
  server.expired = true;
  assert.match((await call("timeline")).content[0].text, /Restart AI Server/);
  assert.equal(requests.length, 4);
});

test("returns JPEGs and fetches each sheet before the next replaces it", async t => {
  const { call, requests, server } = await setup(t);
  const image = { type: "image", mimeType: "image/jpeg", data: jpeg.toString("base64") };
  const draft = randomUUID();
  const frame = await call("frame", { time: 1.5, size: "full", draft });
  assert.deepEqual(frame.content, [image]);
  assert.equal(requests[1].path, `/frame?time=1.5&size=full&draft=${draft}`);
  const sheets = await Promise.all([call("sheet", { size: 2 }), call("sheet")]);
  for (const result of sheets) {
    assert.deepEqual(JSON.parse(result.content[0].text), { tiles: [tile] });
    assert.deepEqual(result.content[1], image);
  }
  assert.deepEqual(requests.slice(2).map(req => req.path.split("?")[0]),
    ["/sheet", "/sheet-image", "/sheet", "/sheet-image"]);
  server.image = "https://example.org/other";
  assert.equal((await call("sheet")).isError, true);
  assert.equal(requests.length, 7);
});

test("playback sends the supplied revision and distinct IDs, without retrying conflicts", async t => {
  const { call, requests } = await setup(t);
  for (const name of ["seek", "play", "pause"]) {
    const args = name === "seek" ? { revision, time: 2.5 } : { revision };
    const result = await call(name, args);
    assert.deepEqual(JSON.parse(result.content[0].text), { time: 2.5 });
    const { path, body } = requests.at(-1);
    assert.equal(path, "/" + name);
    assert.match(body.requestID, /^[a-f0-9-]{36}$/);
    assert.deepEqual(body, { ...args, requestID: body.requestID });
  }
  assert.equal(new Set(requests.slice(1).map(req => req.body.requestID)).size, 3);
  assert.match((await call("seek", { revision: "old", time: 0 })).content[0].text, /timeline/);
  assert.equal(requests.length, 5);
});

test("invalid inputs do not contact the phone", async t => {
  const { call, requests } = await setup(t);
  assert.equal((await call("sheet", { size: 9 })).isError, true);
  assert.equal((await call("transcript", { start: 5, end: 3 })).isError, true);
  assert.equal((await call("seek", { time: -1, revision })).isError, true);
  assert.equal((await call("play")).isError, true);
  assert.equal(requests.length, 0);
});

test("the first request never reaches a phone with an unexpected key", async t => {
  const { call, requests } = await setup(t, identity().pin);
  const result = await call("timeline");
  assert.match(result.content[0].text, /pin mismatch/);
  assert.equal(requests.length, 0);
});

const batch = {
  revision, name: "Sintesi – caffè ☕",
  operations: [
    { op: "move", items: ["C1"], delta: 0.25 },
    { op: "assemble", ranges: [{ start: 6, end: 8 }, { start: 1, end: 4 }] },
    { op: "split", time: 1 },
    { op: "speed", rate: 2 },
    { op: "volume", db: -8, muted: false },
    { op: "reframe", shape: "portrait", x: 0.4, y: 0.6, zoom: 1.5 },
    { op: "grade", look: "goldenHour", amount: 0.7, range: { start: 1, end: 2 }, rise: 0.5 },
    { op: "mark", time: 0, text: "Inizio 🎬" },
  ],
};

test("draft, preview and commit preserve the ordered edits and original revision", async t => {
  const { call, requests } = await setup(t);
  const created = await call("draft", batch);
  assert.deepEqual(created.structuredContent, JSON.parse(created.content[0].text));
  const { draft, duration } = created.structuredContent;
  assert.equal(duration, 2.5);
  const draftRequest = requests.at(-1);
  assert.equal(draftRequest.path, "/draft");
  assert.match(draftRequest.body.requestID, /^[a-f0-9-]{36}$/);
  assert.deepEqual(draftRequest.body, { ...batch, requestID: draftRequest.body.requestID });
  assert.equal(JSON.parse((await call("timeline")).content[0].text).revision, revision);
  assert.equal((await call("frame", { time: 0, draft })).content[0].type, "image");
  assert.equal(requests.at(-1).path, `/frame?time=0&draft=${draft}`);
  assert.equal((await call("sheet", { draft })).content[1].type, "image");
  assert.equal(requests.at(-2).path, `/sheet?draft=${draft}`);
  const committed = await call("commit", { draft, revision });
  const { path, body } = requests.at(-1);
  assert.equal(path, "/commit");
  assert.deepEqual(body, { revision, draft, requestID: body.requestID });
  assert.notEqual(body.requestID, draftRequest.body.requestID);
  const next = committed.structuredContent.revision;
  assert.notEqual(next, revision);
  assert.equal(JSON.parse((await call("timeline")).content[0].text).revision, next);
  assert.match((await call("commit", { draft, revision: next })).content[0].text, /Unknown draft/);
});

test("direct edits use one request and conflicts never trigger an automatic retry", async t => {
  const { call, requests } = await setup(t);
  const { draft } = (await call("draft", batch)).structuredContent;
  const applied = await call("edits", batch);
  const { path, body } = requests.at(-1);
  assert.equal(path, "/edits");
  assert.deepEqual(body, { ...batch, requestID: body.requestID });
  const next = applied.structuredContent.revision;
  assert.notEqual(next, revision);
  assert.match((await call("commit", { revision: next, draft })).content[0].text, /stale/);
  assert.equal((await call("edits", batch)).isError, true);
  assert.deepEqual(requests.map(req => req.path), ["/get-api-doc", "/draft", "/edits", "/commit", "/edits"]);
});

test("invalid edit inputs never reach the phone", async t => {
  const { call, requests } = await setup(t);
  const range = { start: 1, end: 2 };
  for (const op of [
    { op: "unknown" }, { op: "move", delta: 1 }, { op: "move", items: ["C1"], delta: -604801 },
    { op: "assemble", ranges: Array(129).fill(range) },
    { op: "assemble", ranges: [{ start: 1, end: 1.000001 }] },
    { op: "split", time: 0 }, { op: "volume", db: 13 }, { op: "volume", db: 0, items: [] },
    { op: "speed", rate: 0.04 }, { op: "speed", rate: 1, item: "C1" },
    { op: "reframe", shape: "feed", zoom: 9 }, { op: "grade", look: "unknown" },
    { op: "grade", look: "warm", range, rise: 1.1 }, { op: "mark", time: 1, text: "x".repeat(121) },
  ]) {
    assert.equal((await call("draft", { revision, operations: [op] })).isError, true, op.op);
  }
  assert.equal((await call("edits", { revision, operations: [] })).isError, true);
  assert.equal((await call("commit", { revision, draft: "invalid" })).isError, true);
  assert.equal((await call("commit", { ...batch, draft: randomUUID() })).isError, true);
  assert.equal(requests.length, 0);
});

test("reports selection problems that only the editor can check", async t => {
  const { server, call } = await setup(t);
  server.editError = "No selected item spans that frame.";
  const result = await call("draft", { revision, operations: [{ op: "split", time: 20 }] });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /No selected item/);
});

test("the Android body limit counts UTF-8 bytes before requesting approval", async t => {
  const { call, requests } = await setup(t);
  const input = { ...batch, name: "è".repeat(2 * 1024 * 1024) };
  const error = await call("edits", input);
  assert.match(error.content[0].text, /4 MiB/);
  assert.equal(requests.length, 0);
});

test("sources and takes preserve segments, distinguish locales and expose only video placements for assembly", async t => {
  const { call, client, server, requests } = await setup(t);
  const clip = { id: "C1", start: 0, end: 2.5, layer: 0 };
  const segment = { id: "S1", originalName: "Caffè – Prova 2", duration: 10, recordedAt: 123, kind: "video", video: [clip] };
  const later = { ...segment, id: "S2", recordedAt: 456, video: [] };
  const tenth = { ...later, id: "S3", originalName: "Caffè – Prova 10" };
  const english = { ...later, id: "S4", originalName: "Caffè – Take 2" };
  const nested = { ...later, id: "S5", originalName: "Out – Take 1 – Take 3" };
  server.sources = [
    { ...tenth, filename: "private.mp4" }, later, segment, english, nested,
    { ...later, id: "S6", originalName: null },
    { ...later, id: "S7", kind: "audio" },
    { ...later, id: "S8", kind: "photo" },
    { ...later, id: "S9", originalName: "Caffè – Prova 01" },
    { ...later, id: "S10", originalName: "Kitchen – Take 0" },
    { ...later, id: "S11", originalName: "Caffè – Take 1.mp4" },
  ];
  const { tools } = await client.listTools();
  for (const name of ["sources", "takes"]) {
    assert.equal(tools.find(tool => tool.name === name).annotations.readOnlyHint, true);
  }
  const raw = await call("sources");
  assert.equal(raw.structuredContent.sources.length, 11);
  assert.deepEqual(raw.structuredContent.sources[0], tenth);
  const result = await call("takes");
  assert.deepEqual(result.structuredContent, {
    id: "project", revision, ungrouped: 6,
    scenes: [
      { name: "Caffè", takes: [
        { number: 2, segments: [segment, later] },
        { number: 2, segments: [english] },
        { number: 10, segments: [tenth] },
      ] },
      { name: "Out – Take 1", takes: [{ number: 3, segments: [nested] }] },
    ],
  });
  assert.deepEqual(requests.map(req => req.path), ["/get-api-doc", "/sources", "/sources"]);
  const { start, end } = result.structuredContent.scenes[0].takes[0].segments[0].video[0];
  const draft = await call("draft", {
    revision: result.structuredContent.revision,
    operations: [{ op: "assemble", ranges: [{ start, end }] }],
  });
  assert.equal(draft.structuredContent.duration, 2.5);
  assert.equal(requests.at(-1).path, "/draft");
});

test("takes distinguishes an older app, an empty project and invalid metadata", async t => {
  const { call, server } = await setup(t);
  const missing = await call("takes");
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /Update the phone app/);
  server.sources = [];
  assert.deepEqual((await call("takes")).structuredContent, { id: "project", revision, scenes: [], ungrouped: 0 });
  server.sources = [{ id: "S1" }];
  assert.equal((await call("sources")).isError, true);
  assert.equal((await call("takes")).isError, true);
  assert.equal(JSON.parse((await call("timeline")).content[0].text).revision, revision);
});

test("script splitting is local and respects explicit boundaries and paragraphs", async t => {
  const { call, requests } = await setup(t);
  const split = await call("split_script", { script: "  È qui!\r\n\r\nCaffè 🎥\r\n --- \r\nFine.", prefix: "Scena" });
  assert.deepEqual(split.structuredContent.scenes, [
    { name: "Scena 1", text: "È qui!\n\nCaffè 🎥" }, { name: "Scena 2", text: "Fine." },
  ]);
  assert.deepEqual((await call("split_script", { script: "A\nB\n \nC" })).structuredContent.scenes,
    [{ name: "Scene 1", text: "A\nB" }, { name: "Scene 2", text: "C" }]);
  assert.equal((await call("split_script", { script: "---" })).isError, true);
  assert.equal(requests.length, 0);
});

function scriptState() {
  return { revision: randomUUID(), enabled: false, shown: null, current: 0, scenes: [{ name: "Intro", text: "A" }] };
}

test("scene edits use PUT, follow the camera scene and leave phone settings alone", async t => {
  const { call, requests, server } = await setup(t);
  server.prompt = scriptState();
  let state = (await call("scenes")).structuredContent;
  assert.deepEqual(state, server.prompt);
  async function change(input) {
    const result = await call("update_scenes", { revision: state.revision, change: input });
    assert.ok(!result.isError, result.content[0].text);
    const req = requests.at(-1);
    assert.equal(req.method, "PUT");
    assert.equal(req.cookie, cookie);
    assert.equal(req.path, "/scenes");
    const { scenes, current } = result.structuredContent;
    assert.deepEqual(req.body, { revision: state.revision, scenes, current });
    assert.notEqual(result.structuredContent.revision, state.revision);
    state = result.structuredContent;
  }
  await change({ op: "add", scene: { name: "Caffè", text: "È pronto 🎥" } });
  assert.equal(state.current, 0);
  await change({ op: "select", index: 1 });
  await change({ op: "edit", index: 1, text: "Più caffè" });
  await change({ op: "move", from: 0, to: 1 });
  assert.equal(state.current, 0);
  assert.deepEqual(state.scenes[0], { name: "Caffè", text: "Più caffè" });
  await change({ op: "remove", index: 0 });
  assert.deepEqual(state.scenes, [{ name: "Intro", text: "A" }]);
  await change({ op: "remove", index: 0 });
  assert.deepEqual(state.scenes, [{ name: "Intro", text: "" }]);
  const { scenes } = (await call("split_script", { script: "Prima\n\nUltima" })).structuredContent;
  await change({ op: "replace", scenes, current: 1 });
  assert.equal(state.current, 1);
  assert.deepEqual(state.scenes, scenes);
  assert.equal(requests.filter(req => req.path === "/get-api-doc").length, 1);
});

test("incompatible phones, opt-out and invalid changes never cause a scene write", async t => {
  const { call, requests, server } = await setup(t);
  assert.match((await call("scenes")).content[0].text, /Update the phone app/);
  server.prompt = scriptState();
  server.denied = true;
  assert.match((await call("scenes")).content[0].text, /approve teleprompter/);
  assert.ok(!(await call("timeline")).isError);
  server.denied = false;
  const { revision, scenes } = server.prompt;
  for (const change of [
    { op: "add", scene: { text: "A" } }, { op: "edit", index: 0 }, { op: "remove", index: 1 },
    { op: "replace", scenes: [] }, { op: "replace", scenes, current: 1 },
    { op: "select", index: -1 }, { op: "move", from: 0, to: 2 },
  ]) assert.equal((await call("update_scenes", { revision, change })).isError, true);
  assert.equal(requests.filter(req => req.method === "PUT").length, 0);
});

test("a stale scene revision and a race during save never overwrite the new script", async t => {
  const { call, requests, server } = await setup(t);
  server.prompt = scriptState();
  const change = { op: "edit", index: 0, text: "Stale" };
  assert.equal((await call("update_scenes", { revision, change })).isError, true);
  assert.equal(requests.filter(req => req.method === "PUT").length, 0);
  server.conflict = true;
  const race = await call("update_scenes", { revision: server.prompt.revision, change });
  assert.match(race.content[0].text, /Scenes changed/);
  assert.equal(requests.filter(req => req.method === "PUT").length, 1);
  assert.equal(server.prompt.scenes[0].text, "A");
});
