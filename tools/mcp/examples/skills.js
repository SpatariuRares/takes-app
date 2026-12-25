// Read only the bundled example from the local server. No phone or model needed.
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const client = new Client({ name: "takes-demo", version: "1" }, {
  versionNegotiation: { mode: "auto" },
});
try {
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../dist/index.js", import.meta.url))],
  }));
  const skills = new SkillsClient(client);
  const { skills: entries } = await skills.list();
  const entry = entries.find(s => s.frontmatter.name === "takes-rough-cut");
  if (!entry) throw new Error("Missing bundled skill.");
  console.log("MCP", client.getNegotiatedProtocolVersion(), entry.uri);
  console.log(entry.frontmatter.description);
  const manifest = await skills.read(entry);
  if (!manifest.verified) throw new Error("Unverified skill.");
  console.log(manifest.body);
} finally {
  await client.close();
}
