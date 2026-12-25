import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

for (const mode of ["auto", "legacy"]) {
  test(`discover and verify Takes skills without a phone (${mode})`, async t => {
    const client = new Client({ name: "takes-test", version: "1" }, {
      versionNegotiation: { mode },
    });
    t.after(() => client.close());
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL("../dist/index.js", import.meta.url))],
      cwd: tmpdir(),
      env: { TAKES_URL: "", TAKES_PIN: "" },
    }));
    assert.equal(client.getProtocolEra(), mode === "auto" ? "modern" : "legacy");
    const skills = new SkillsClient(client);
    assert.ok(skills.supported);
    const { skills: entries } = await skills.list();
    const entry = entries.find(s => s.frontmatter.name === "takes-rough-cut");
    assert.equal(entry.uri, "skill://takes-rough-cut/SKILL.md");
    const { skill } = await skills.get(entry.uri);
    assert.deepEqual(skill, entry);
    const manifest = await skills.read(skill);
    assert.ok(manifest.verified);
    assert.match(manifest.body, /explicit approval/);
    const example = await skills.read(skill, "references/assembly.md");
    assert.ok(example.verified);
    assert.match(example.text, /"assemble"/);
    await assert.rejects(skills.read(skill, "../package.json"));
    const select = entries.find(s => s.frontmatter.name === "takes-select");
    const selection = await skills.read(select);
    assert.ok(selection.verified);
    assert.match(selection.body, /explicit approval/);
    const script = await skills.read(entries.find(s => s.frontmatter.name === "takes-script"));
    assert.ok(script.verified);
    assert.match(script.body, /update_scenes/);
    assert.equal((await client.listTools()).tools.length, 15);
    t.diagnostic(`${entry.uri} and assembly.md verified over ${client.getProtocolEra()} MCP`);
  });
}
