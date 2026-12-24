/* fastmcp-BP1: the same requests against a custom route, one line per case. */
import { stream, streamSSE } from "hono/streaming";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";

import { FastMCP } from "./src/FastMCP.js";
import { getTestPort } from "./src/getTestPort.js";

const CHUNK = 64 * 1024;
const TOTAL = 1024;
const quiet = { debug() {}, error() {}, info() {}, log() {}, warn() {} };
let state = { cancelled: 0, produced: 0 };

const big = () => {
  const mine = state;
  return new ReadableStream<Uint8Array>({
    cancel() {
      mine.cancelled++;
    },
    pull(c) {
      if (mine.produced === TOTAL) return c.close();
      mine.produced++;
      c.enqueue(new Uint8Array(CHUNK));
    },
  });
};

async function start() {
  state = { cancelled: 0, produced: 0 };
  const port = await getTestPort();
  const server = new FastMCP({ logger: quiet, name: "T", version: "1.0.0" });
  const app = server.getApp();
  app.get("/json", (c) => c.json({ ok: true }));
  app.post("/echo", async (c) => c.text(await c.req.text()));
  app.get("/empty", (c) => c.body(null, 204));
  app.get("/buffer", () => new Response(new Uint8Array(20 << 20)));
  app.get("/big", () => new Response(big()));
  app.get("/events", (c) =>
    streamSSE(c, async (s) => {
      for (let i = 0; i < 3; i++) await s.writeSSE({ data: `${i}` });
    }),
  );
  app.get("/writer", (c) => {
    const mine = state;
    return stream(c, async (s) => {
      for (let i = 0; i < TOTAL; i++) {
        await s.write(new Uint8Array(CHUNK));
        mine.produced++;
      }
    });
  });
  await server.start({ httpStream: { port }, transportType: "httpStream" });
  return { port, server };
}

const open = (port: number, path: string) =>
  new Promise<http.IncomingMessage>((resolve, reject) =>
    http.get({ agent: false, host: "localhost", path, port }, resolve).on("error", reject),
  );

async function settled() {
  let before;
  do {
    before = state.produced;
    await delay(300);
  } while (before !== state.produced);
  return before === TOTAL ? "all chunks taken from the route" : "the route is paused before its end";
}

async function size(r: http.IncomingMessage, pause = 0) {
  let n = 0;
  let since = 0;
  for await (const d of r) {
    n += d.length;
    since += d.length;
    if (pause && since > 2 << 20) {
      since = 0;
      await delay(pause);
    }
  }
  return `${n} bytes`;
}

const url = (p: number, path: string) => `http://localhost:${p}${path}`;
const cases: Record<string, (port: number) => Promise<string>> = {
  "JSON route": async (p) => (await fetch(url(p, "/json"))).text(),
  "POST echo": async (p) => (await fetch(url(p, "/echo"), { body: "hi", method: "POST" })).text(),
  "204": async (p) => `${(await fetch(url(p, "/empty"))).status}`,
  "20 MiB in one buffer": async (p) => size(await open(p, "/buffer")),
  "64 MiB stream, client reads at once": async (p) => size(await open(p, "/big")),
  "client reads 2 MiB each 50 ms": async (p) => size(await open(p, "/big"), 50),
  "server-sent events, three events": async (p) => JSON.stringify(await (await fetch(url(p, "/events"))).text()),
  "Hono stream() writer, client reads at once": async (p) => size(await open(p, "/writer")),
  "client does not read": async (p) => {
    const r = await open(p, "/big");
    const out = await settled();
    r.destroy();
    return out;
  },
  "client does not read, Hono stream() writer": async (p) => {
    const r = await open(p, "/writer");
    const out = await settled();
    r.destroy();
    return out;
  },
  "does not read, then reads all": async (p) => {
    const r = await open(p, "/big");
    await settled();
    return size(r);
  },
  "does not read, then disconnects": async (p) => {
    const r = await open(p, "/big");
    await settled();
    r.destroy();
    await delay(500);
    return `cancel() ran ${state.cancelled} times`;
  },
};

for (const [name, run] of Object.entries(cases)) {
  const { port, server } = await start();
  const out = await Promise.race([run(port).catch((e) => `threw ${e.message}`), delay(12000, "NO ANSWER in 12 s")]);
  console.log(`${name}\t${out}`);
  await Promise.race([server.stop().catch(() => {}), delay(1500)]);
}
process.exit(0);
