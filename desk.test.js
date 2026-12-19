import test from "node:test";
import assert from "node:assert/strict";
import { parse } from "yaml";
import { buildDesk } from "./desk.js";
const a = "trojan://demo@hk.example.org:443#香港";
const b = "trojan://demo@jp.example.org:443#东京";
const cfg = {
  target: "mihomo",
  desk: {
    sources: [{ id: "a" }],
    filters: [],
    groups: [],
    disabled: [],
    routes: [],
    defaultTo: "",
  },
};
test("node discovery, metadata only, dedup and persistent manual exclusions", async () => {
  const { items } = await buildDesk(cfg, [a + "\n" + a + "\n" + b], true);
  assert.equal(items.length, 2);
  assert(!JSON.stringify(items).includes("demo"));
  const copy = structuredClone(cfg);
  copy.desk.disabled = [items[0].id];
  assert.deepEqual((await buildDesk(copy, [b + "\n" + a])).labels, ["东京"]);
});
test("rules update dynamically, while fallback stays independent", async () => {
  const copy = structuredClone(cfg);
  copy.desk.groups = [
    { id: "hk", name: "香港组", type: "url-test", by: "region", term: "香港" },
  ];
  copy.desk.routes = [
    { kind: "DOMAIN-SUFFIX", value: "example.com", to: "hk" },
  ];
  let result = parse((await buildDesk(copy, [a + "\n" + b])).text);
  assert.deepEqual(result.rules, [
    "DOMAIN-SUFFIX,example.com,香港组",
    "MATCH,SubFlow",
  ]);
  assert.deepEqual(result["proxy-groups"][0].proxies, ["香港"]);
  result = parse(
    (
      await buildDesk(copy, [
        a + "\n" + b + "\n" + a.replace("hk.", "new.").replace("香港", "香港2"),
      ])
    ).text,
  );
  assert.deepEqual(result["proxy-groups"][0].proxies, ["香港", "香港2"]);
  await assert.rejects(buildDesk(copy, [b]), /没有可用节点/);
  copy.target = "uri";
  await assert.rejects(buildDesk(copy, [a]), /Mihomo/);
});
test("manual chain ordering and missing targets", async () => {
  const copy = structuredClone(cfg);
  const { items } = await buildDesk(cfg, [a + "\n" + b], true);
  copy.desk.groups = [
    {
      id: "chain",
      type: "chain",
      name: "出口",
      by: "ids",
      ids: items.map((n) => n.id).reverse(),
    },
  ];
  copy.desk.defaultTo = "chain";
  const result = parse((await buildDesk(copy, [a + "\n" + b])).text);
  assert.equal(result.proxies.at(-1)["dialer-proxy"], "东京");
  assert.deepEqual(result.rules, ["MATCH,出口"]);
  await assert.rejects(buildDesk(copy, [b]), /失效节点/);
});
