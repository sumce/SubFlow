import { check, read, transform, render } from "./engine.js";

// Only resolve the selected output and its dependencies. Never fetch disconnected sources.
export async function executeFlow(config, getSource) {
  const { nodes, output } = config.flow;
  check(Array.isArray(nodes) && nodes.length <= 120, "工作流最多 120 个步骤");
  const map = new Map(nodes.map((n) => [n.id, n])),
    active = new Set(),
    cache = new Map(),
    counts = {};
  check(
    map.size === nodes.length && map.get(output)?.op === "output",
    "请选择有效的输出节点",
  );
  let index = 0,
    bytes = 0,
    volume = 0;
  async function visit(id) {
    const n = map.get(id);
    check(n, "节点或子工作流不存在");
    if (cache.has(id)) return cache.get(id);
    check(!active.has(id), "存在循环连线或子工作流循环引用");
    active.add(id);
    const { op, value = "", inputs = [] } = n;
    let items = [],
      groups = [];
    if (op === "source") {
      if (value.trim()) {
        check(++index <= 12, "最多 12 个来源");
        const s = await getSource(value.trim(), index);
        bytes += s.length;
        check(bytes <= 800000, "输入总量超过上限");
        try {
          items = read(s).nodes;
        } catch {
          throw Error("来源 " + index + " 格式或协议不支持，请检查订阅内容");
        }
      }
    } else if (op === "ref") {
      check(map.get(value)?.op === "output", "子工作流需要选择输出");
      const result = await visit(value);
      items = result.items;
      groups = result.groups;
    } else {
      check(
        inputs.length > 0 && (op === "merge" || inputs.length === 1),
        "请检查连线，多个输入先经过合并",
      );
      for (const prev of inputs) {
        check(map.get(prev)?.op !== "output", "跨画布请使用子工作流引用");
        const result = await visit(prev);
        check(
          !result.groups.length || op === "policy" || op === "output",
          "代理策略后只能接策略或输出",
        );
        items.push(...result.items);
        groups.push(...result.groups);
        check(items.length <= 3000, "节点数量超过 3000");
      }
      if (op === "policy")
        groups.push({
          type: n.strategy,
          name: n.name,
          members: value
            .split("\n")
            .map((x) => x.trim())
            .filter(Boolean),
        });
      else if (!["merge", "output"].includes(op))
        items = transform(
          items.map((x) => ({ ...x })),
          [{ op, value }],
          [],
        );
    }
    volume += items.length;
    check(volume <= 90000 && groups.length <= 40, "流程过大");
    counts[id] = items.length;
    active.delete(id);
    const result = { items, groups };
    cache.set(id, result);
    return result;
  }
  const { items, groups } = await visit(output);
  const result = render(
    items.map((n) => ({ ...n })),
    groups,
    map.get(output).value,
    [],
  );
  return { ...result, counts };
}
