import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

import { FastMCP } from "./FastMCP.js";
import { getTestPort } from "./getTestPort.js";

// Proof only (not for upstream): the README's health example states the
// default body; a server with no `health.message` must return exactly that.
test("README states the default /health body", async () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const documented = readme.match(
    /Body returned by the endpoint \(default: '([^']*)'\)/,
  )?.[1];
  expect(documented).toBeDefined();

  const port = await getTestPort();
  const server = new FastMCP({ name: "Test", version: "1.0.0" });
  await server.start({ httpStream: { port }, transportType: "httpStream" });
  try {
    const health = await fetch(`http://localhost:${port}/health`);
    expect(health.status).toBe(200);
    expect(await health.text()).toBe(documented);
  } finally {
    await server.stop();
  }
});
