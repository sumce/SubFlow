// Run against a disposable local Wrangler instance only.
import assert from "node:assert/strict";
const root = "http://127.0.0.1:" + (process.env.PORT || 8787);
const key = process.env.ADMIN_PASSWORD;
assert(key);
async function api(route, input = {}, status = 200, password = key) {
  const res = await fetch(root + "/api/" + route, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + password,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });
  const v = await res.json();
  assert.equal(res.status, status, JSON.stringify(v.error));
  return v;
}
const config = {
  sources: [
    "trojan://demo@example.org:443#入口",
    "trojan://demo@exit.example.org:443#出口",
  ],
  steps: [{ op: "unique" }],
  groups: [{ type: "chain", name: "线路", members: ["入口", "出口"] }],
  target: "mihomo",
};
await api("list", {}, 401, "");
await api(
  "preview",
  { ...config, sources: ["https://not-allowed.invalid"] },
  400,
);
const { text } = await api("preview", config);
assert.match(text, /dialer-proxy/);
const { token } = await api("publish", config);
const url = root + "/s/" + token;
try {
  assert((await api("list")).some((x) => x.token === token));
  assert.deepEqual(await api("load", { token }), config);
  await api("refresh", { token });
  assert.equal(await (await fetch(url)).text(), text);
  const flow = {
    nodes: [
      { op: "source", id: "s", value: config.sources[0] },
      { op: "prefix", id: "p", inputs: ["s"], value: "New" },
      { op: "output", id: "o", inputs: ["p"], value: "uri" },
    ],
    output: "o",
  };
  await api("update", { token, name: "test", flow });
  const updated = await (await fetch(url)).text();
  assert.match(updated, /^trojan:.*#New/);
  await api("refresh", { token });
  assert.equal(await (await fetch(url)).text(), updated);
  await api("update", { token, flow: { ...flow, output: "missing" } }, 400);
  assert.equal(await (await fetch(url)).text(), updated);
} finally {
  await api("delete", { token });
}
assert.equal((await fetch(url)).status, 404);
console.log("Smoke tests passed");
