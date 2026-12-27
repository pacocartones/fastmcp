import type { Hono } from "hono";
import { readFile } from "node:fs/promises";
import http from "node:http";

import { OAuthProxy } from "./src/auth/OAuthProxy.js";
import { FastMCP } from "./src/FastMCP.js";
import { getTestPort } from "./src/getTestPort.js";

const quiet = { debug() {}, error() {}, info() {}, log() {}, warn() {} };
const send = (port: number, path: string, method = "GET", body?: string) =>
  new Promise<string>((resolve) => {
    const req = http.request({ port, path, method, headers: body === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(body) }, timeout: 3000 }, (res) => {
      let t = "";
      res.on("data", (c) => (t += c));
      res.on("end", () => resolve(`${res.statusCode} ${JSON.stringify(t.slice(0, 50))}`));
      res.on("error", () => resolve("dropped"));
    });
    req.on("timeout", () => { resolve("NO ANSWER in 3 s"); req.destroy(); });
    req.on("error", () => resolve("connection error"));
    req.on("close", () => setTimeout(() => resolve("closed without an end"), 500));
    req.end(body);
  });
const file = async () => (await readFile("package.json", "utf8")).slice(0, 5).trim();
const setups: Record<string, (app: Hono) => void> = {
  "sync page": (a) => a.notFound((c) => c.html("app")),
  "guard c.notFound(), page 200": (a) => { a.use("*", async (c, n) => (c.req.header("x-none") ? n() : c.notFound())); a.notFound((c) => c.html("app")); },
  "guard c.notFound(), redirect": (a) => { a.use("*", async (c, n) => (c.req.header("x-none") ? n() : c.notFound())); a.notFound((c) => c.redirect("/login")); },
  "guard c.notFound(), custom 404": (a) => { a.use("*", async (c, n) => (c.req.header("x-none") ? n() : c.notFound())); a.notFound((c) => c.html("app", 404)); },
  "guard c.notFound(), default 404": (a) => a.use("*", async (c, n) => (c.req.header("x-none") ? n() : c.notFound())),
  "guard answers 401 itself, page 200": (a) => { a.use("*", async (c, n) => (c.req.header("x-none") ? n() : c.text("no", 401))); a.notFound((c) => c.html("app")); },
  "handler sets c.res, returns nothing": (a) => a.notFound(((c: any) => { c.res = new Response("app"); }) as any),
  "async handler sets c.res, behind middleware": (a) => { a.use("*", async (_c, n) => { await n(); }); a.notFound((async (c: any) => { await file(); c.res = new Response("app"); }) as any); },
  "handler clones the request": (a) => a.notFound((c) => { c.req.raw.clone(); return c.html("app"); }),
  "handler logs the body, no await": (a) => a.notFound((c) => { void c.req.text().catch(() => {}); return c.html("app"); }),
  "handler listens to the Node request": (a) => a.notFound((c) => { (c.env as any).incoming.on("data", () => {}); return c.html("app"); }),
  "handler awaits the body": (a) => a.notFound(async (c) => { await c.req.text(); return c.html("app"); }),
  "guard with the status of the handler": (a) => { a.use("*", async (c, n) => { await n(); if (c.req.path === "/ready") c.res = c.json({ db: "down" }); }); a.notFound((c) => c.html("app")); },
  "middleware as a route group": (a) => { a.use("/health", async (c) => c.notFound()); a.notFound((c) => c.html("app")); },
  "sub-app route calls c.notFound()": (a) => { a.route("/health", new (a.constructor as any)().get("/", (c: any) => c.notFound())); a.notFound((c) => c.html("app")); },
  "route with middleware that calls c.notFound()": (a) => { a.get("/health", async (c, _n) => c.notFound(), (c) => c.text("own")); a.notFound((c) => c.html("app")); },
  "no app code": () => {},
  "own /health route that calls next() and returns": (a) => { a.get("/health", async (c, n) => { await n(); return c.text("own"); }); },
  "handler reads the Node request to its end": (a) => a.notFound(async (c) => { for await (const _ of (c.env as any).incoming); return c.html("app"); }),
  "handler checks the body and leaves it": (a) => a.notFound((c) => c.html(c.req.raw.body ? "app+body" : "app")),
};
for (const [name, set] of Object.entries(setups)) {
  const port = await getTestPort();
  const proxy = new OAuthProxy({ baseUrl: "https://example.com", upstreamAuthorizationEndpoint: "https://a.example.com/a", upstreamClientId: "i", upstreamClientSecret: "s", upstreamTokenEndpoint: "https://a.example.com/t" });
  const server = new FastMCP({ logger: quiet as any, name: "n", version: "1.0.0", oauth: { enabled: true, authorizationServer: proxy.getAuthorizationServerMetadata(), proxy } } as any);
  set(server.getApp());
  await server.start({ transportType: "httpStream", httpStream: { port } });
  for (const [path, method, body] of [["/health"], ["/health", "HEAD"], ["/health", "OPTIONS"], ["/ready"], ["/other"], ["/oauth/register", "POST", "{}"], ["/oauth/register", "POST", JSON.stringify({ a: "x".repeat(200000) })], ["/other", "POST", "hi"], ["/mcp"], ["/sse"]] as [string, string?, string?][])
    console.log(`${name}: ${method ?? "GET"} ${path}${body && body.length > 99 ? " (200 kB)" : ""}\t${await send(port, path, method, body)}`);
  await Promise.race([server.stop(), new Promise((r) => setTimeout(r, 2000))]);
}
// The body arrives after the headers.
for (const [name, set] of Object.entries(setups).filter(([n]) => n.startsWith("handler ") || n === "sync page")) {
  const port = await getTestPort();
  const proxy = new OAuthProxy({ baseUrl: "https://example.com", upstreamAuthorizationEndpoint: "https://a.example.com/a", upstreamClientId: "i", upstreamClientSecret: "s", upstreamTokenEndpoint: "https://a.example.com/t" });
  const server = new FastMCP({ logger: quiet as any, name: "n", version: "1.0.0", oauth: { enabled: true, authorizationServer: proxy.getAuthorizationServerMetadata(), proxy } } as any);
  set(server.getApp());
  await server.start({ transportType: "httpStream", httpStream: { port } });
  console.log(`${name}: late body\t${await new Promise<string>((resolve) => {
    const req = http.request({ port, path: "/oauth/register", method: "POST", headers: { "content-length": 2 }, timeout: 3000 }, (res) => { let t = ""; res.on("data", (c) => (t += c)); res.on("end", () => resolve(`${res.statusCode} ${t.slice(0, 40)}`)); });
    req.on("timeout", () => { resolve("NO ANSWER in 3 s"); req.destroy(); });
    req.on("error", () => resolve("connection error"));
    req.on("close", () => setTimeout(() => resolve("closed without an end"), 500));
    req.flushHeaders();
    setTimeout(() => req.end("{}"), 200);
  })}`);
  await Promise.race([server.stop(), new Promise((r) => setTimeout(r, 2000))]);
}
// getApp().request() has no Node request.
{
  const app = new FastMCP({ logger: quiet as any, name: "n", version: "1.0.0" }).getApp();
  app.get("/r", (c) => c.notFound());
  app.notFound((c) => c.text("app"));
  for (const p of ["/r", "/x"]) { const r = await app.request(p); console.log(`app.request ${p}\t${r.status} ${await r.text()}`); }
}
process.exit(0);
