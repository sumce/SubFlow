import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.js";
const host = "source.example.org";
const source = "https://" + host + "/private?token=never-log-this";
async function preview(trustedHosts = [], url = source, allowed = "") {
  const r = await worker.fetch(
    new Request("https://subflow.example.org/api/preview", {
      method: "POST",
      headers: { Authorization: "Bearer demo" },
      body: JSON.stringify({
        sources: [url],
        steps: [],
        groups: [],
        target: "mihomo",
        trustedHosts,
      }),
    }),
    { ADMIN_PASSWORD: "demo", ALLOWED_HOSTS: allowed },
  );
  const v = await r.json();
  assert(!JSON.stringify(v).includes("never-log-this"));
  return v;
}
test("approval before any fetch, scoped to exact hostname", async (t) => {
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("trojan://demo@edge.example.org:443#Demo"),
  );
  assert.equal((await preview()).approvalHost, host);
  assert.equal((await preview(["other.example.org"])).approvalHost, host);
  assert.match(
    (await preview([host], source, "other.example.org")).error,
    /ALLOWED_HOSTS/,
  );
  assert.match((await preview([], "http://source.example.org")).error, /HTTPS/);
  assert.match(
    (await preview(["127.0.0.1"], "https://127.0.0.1")).error,
    /公网/,
  );
  assert.equal(mock.mock.callCount(), 0);
  assert.match((await preview([host])).text, /Demo/);
  assert.match((await preview([], source, host)).text, /Demo/);
  assert.equal(mock.mock.callCount(), 2);
});
test("safe upstream diagnostics", async (t) => {
  for (const status of [302, 403, 500]) {
    const m = t.mock.method(
      globalThis,
      "fetch",
      async () => new Response("never-log-this", { status }),
    );
    assert.match(
      (await preview([host])).error,
      status === 302 ? /重定向/ : new RegExp("HTTP " + status),
    );
    m.mock.restore();
  }
});
test("a public URI fixture is readable over HTTPS", async (t) => {
  const { readFile } = await import("node:fs/promises");
  const data = await readFile(
    new URL("./fixtures/demo.txt", import.meta.url),
    "utf8",
  );
  t.mock.method(globalThis, "fetch", async () => new Response(data));
  assert.deepEqual((await preview([host])).labels, ["Demo"]);
});
