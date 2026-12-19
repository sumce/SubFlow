import { read, check, render } from "./engine.js";
import { region, evaluate } from "./public/rules.js";

function stable(x) {
  if (Array.isArray(x)) return x.map(stable);
  if (x && typeof x === "object")
    return Object.fromEntries(
      Object.keys(x)
        .sort()
        .map((k) => [k, stable(x[k])]),
    );
  return x;
}
async function idFor(key) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(key),
  );
  return Array.from(new Uint8Array(hash).slice(0, 16), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export async function buildDesk(config, sources, inspect = false) {
  const d = config.desk;
  check(
    d.sources.length === sources.length && sources.length > 0,
    "请先添加订阅",
  );
  const used = new Set(["DIRECT", "REJECT", "GLOBAL"]),
    unique = new Set(),
    rows = [],
    reports = [];
  for (const [i, s] of sources.entries()) {
    let data;
    try {
      data = read(s);
    } catch {
      throw Error("来源 " + (i + 1) + " 无法识别，请检查订阅格式和协议");
    }
    const count = rows.length;
    for (const node of data.nodes) {
      const { name, ...rest } = node;
      const key = JSON.stringify(stable(rest));
      if (unique.has(key)) continue;
      unique.add(key);
      check(unique.size <= 3000, "最多 3000 个节点");
      let label = name,
        j = 1;
      while (used.has(label)) label = name + " " + ++j;
      used.add(label);
      rows.push({
        name: label,
        type: node.type,
        source: d.sources[i].id,
        region: region(name),
        node: { ...node, name: label },
        key,
      });
    }
    reports.push({
      kind: data.kind,
      count: data.nodes.length,
      added: rows.length - count,
    });
  }
  const items = await Promise.all(
    rows.map(async ({ node, key, ...meta }) => ({
      ...meta,
      id: await idFor(key),
    })),
  );
  if (inspect) return { items, reports };
  check(
    d.filters.length <= 60 && d.groups.length <= 40 && d.routes.length <= 100,
    "规则数量超过上限",
  );
  for (const f of d.filters)
    check(
      f.term.trim() && ["include", "exclude"].includes(f.action),
      "请填写筛选条件",
    );
  const { active, groups } = evaluate(items, d);
  check(active.length, "没有可用的节点，请调整筛选规则");
  const selected = new Set(active.map((n) => n.id));
  const nodes = rows
    .filter((_, i) => selected.has(items[i].id))
    .map((r) => r.node);
  const destinations = new Map([
    ["DIRECT", "DIRECT"],
    ["REJECT", "REJECT"],
  ]);
  for (const n of active) destinations.set(n.id, n.name);
  const policies = groups.map((g) => {
    check(g.members.length, "策略组「" + g.name + "」没有可用节点");
    if (g.by === "ids")
      check(
        g.members.length === g.ids.length,
        "策略组「" + g.name + "」中有失效节点，请重新选择",
      );
    check(g.type !== "chain" || g.by === "ids", "请按顺序选择链式代理节点");
    check(!/[\r\n,]/.test(g.name) && g.name.trim(), "请填写有效的策略组名称");
    destinations.set(g.id, g.name);
    return {
      name: g.name,
      type: g.type,
      members: g.members.map((n) => n.name),
    };
  });
  const destination = (id) => {
    const t = destinations.get(id);
    check(t && !/[,\r\n]/.test(t), "分流目标已失效或名称不合法，请重新选择");
    return t;
  };
  const rules = d.routes.map((r) => {
    check(
      ["DOMAIN-SUFFIX", "DOMAIN", "DOMAIN-KEYWORD"].includes(r.kind),
      "不支持该规则",
    );
    const value = r.value.trim();
    check(
      value && !/[\s,*\/:?#]/.test(value),
      "请填写域名或关键词，不要包含 https://、路径或通配符",
    );
    return r.kind + "," + value + "," + destination(r.to);
  });
  check(
    config.target === "mihomo" ||
      (!rules.length && !policies.length && !d.defaultTo),
    "策略组和域名分流需要 Mihomo 输出",
  );
  return render(
    nodes,
    policies,
    config.target,
    [],
    rules,
    d.defaultTo ? destination(d.defaultTo) : "",
  );
}
