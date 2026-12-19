import { test } from "node:test";
import assert from "node:assert/strict";
import { executeFlow } from "./flow.js";
const source = { id: "s", op: "source", value: "https://source.example.org" };
const side = { id: "x", op: "source", value: "https://other.example.org" };
const branch = { id: "p", op: "prefix", value: "New", inputs: ["s"] };
const merge = { id: "m", op: "merge", inputs: ["p", "s"] };
const out = { id: "out", op: "output", inputs: ["m"], value: "uri" };
const ref = { id: "ref", op: "ref", value: "out" };
const final = { id: "final", op: "output", inputs: ["ref"], value: "base64" };
const flow = {
  output: "final",
  nodes: [source, side, branch, merge, out, ref, final],
};
test("isolated branches, cached shared source, disconnected source skipped and nested output", async () => {
  const calls = [];
  const r = await executeFlow({ flow }, async (url) => {
    calls.push(url);
    return "trojan://demo@a.example.org:443#Demo";
  });
  assert.deepEqual(calls, [source.value]);
  assert.deepEqual(r.labels, ["NewDemo", "Demo"]);
  assert.equal(r.counts.m, 2);
  assert.match(atob(r.text), /NewDemo/);
});
test("refuse cyclic graph and missing inputs", async () => {
  const run = (nodes) =>
    executeFlow({ flow: { nodes, output: "final" } }, () => {});
  await assert.rejects(run([final, { ...ref, value: "final" }]), /循环/);
  await assert.rejects(run([{ ...final, inputs: [] }]), /连线/);
});
