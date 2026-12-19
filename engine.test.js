import test from "node:test";
import assert from "node:assert/strict";
import { parse } from "yaml";
import { run, read, encode } from "./engine.js";
const a = "trojan://one@a.example.org:443#香港",
  b = "trojan://two@a.example.org:443#香港",
  c = "trojan://three@c.example.org:443#出口";
const ss = "ss://" + encode("aes-256-gcm:demo") + "@example.org:443#测试";
const chain = { name: "线路", type: "chain", members: ["香港", "出口"] };
test("mixed sources and distinct credentials", () => {
  const y =
    "proxies:\n  - { type: trojan, name: copy, server: a.example.org, port: 443, password: one }";
  assert.deepEqual(run([a, y, encode(b)], [{ op: "unique" }]).labels, [
    "香港",
    "香港 2",
  ]);
});
for (const format of [
  "mihomo",
  "clash",
  "base64",
  "uri",
  "singbox",
  "sip008",
]) {
  test("SS roundtrip " + format, () =>
    assert.deepEqual(
      read(run([ss], [], [], format).text).nodes,
      read(ss).nodes,
    ),
  );
}
test("VLESS WS unicode and TLS", () => {
  const x =
    "vless://demo@example.org:443?security=tls&type=ws&host=test.example.org&path=%2Fws&sni=example.org#上海";
  for (const t of ["base64", "singbox"])
    assert.deepEqual(read(run([x], [], [], t).text).nodes, read(x).nodes);
});
test("VMess ws and Hysteria2", () => {
  for (const line of [
    "vmess://" +
      encode(
        JSON.stringify({
          add: "example.org",
          port: "443",
          id: "demo",
          net: "ws",
          path: "/hello",
          ps: "东京",
        }),
      ),
    "hy2://word@example.org:789?sni=a.example.org#东京",
  ]) {
    assert.deepEqual(
      read(run([line], [], [], "base64").text).nodes,
      read(line).nodes,
    );
  }
});
test("ordered transforms", () =>
  assert.deepEqual(
    run(
      [a, c],
      [
        { op: "exclude", value: "出口" },
        { op: "prefix", value: "X" },
        { op: "rename", value: "香港=>HK" },
      ],
    ).labels,
    ["XHK"],
  ));
test("parallel chains preserve original exits", () => {
  const v = parse(
    run(
      [a, b, c],
      [],
      [
        chain,
        { ...chain, name: "备用", members: ["香港 2", "出口"] },
        { name: "优选", type: "fallback", members: ["线路", "备用"] },
      ],
    ).text,
  );
  assert.equal(v.proxies[2]["dialer-proxy"], undefined);
  assert.equal(v.proxies[3]["dialer-proxy"], "香港");
  assert.equal(v.proxies[4]["dialer-proxy"], "香港 2");
  assert.deepEqual(v.rules, ["MATCH,优选"]);
});
test("fail closed for missing nodes, incompatible formats and empty input", () => {
  assert.throws(() => run([a], [], [chain]));
  assert.throws(() => run([a, c], [], [chain], "uri"));
  assert.throws(() => run([a], [{ op: "exclude", value: "香港" }]));
  assert.throws(() => run([a], [], [], "sip008"));
  assert.throws(() => run(["bad data"]));
});
test("Reality roundtrip via sing-box", () => {
  const x =
    "vless://demo@example.org:443?security=reality&flow=xtls-rprx-vision&fp=chrome&pbk=test&sid=ab#东京";
  assert.deepEqual(read(run([x], [], [], "singbox").text).nodes, read(x).nodes);
});
