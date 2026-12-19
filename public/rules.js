export const regions = {
  香港: /🇭🇰|香港|hong\s*kong|\bHK(?=\d|\b)/i,
  日本: /🇯🇵|日本|东京|東京|大阪|japan|tokyo|\bJP(?=\d|\b)/i,
  新加坡: /🇸🇬|新加坡|狮城|singapore|\bSG(?=\d|\b)/i,
  美国: /🇺🇸|美国|美國|洛杉矶|西雅图|united states|\bUSA?(?=\d|\b)/i,
  台湾: /🇹🇼|台[湾灣北]|臺[灣北]|taiwan|\bTW(?=\d|\b)/i,
  韩国: /🇰🇷|韩国|韓國|首尔|korea|\bKR(?=\d|\b)/i,
  英国: /🇬🇧|英国|倫敦|伦敦|\b(GB|UK)(?=\d|\b)/i,
  德国: /🇩🇪|德国|法兰克福|germany|\bDE(?=\d|\b)/i,
};
export function region(name) {
  return Object.keys(regions).find((k) => regions[k].test(name)) || "其他";
}
export function matches(item, rule) {
  if (rule.by === "all") return true;
  if (rule.by === "ids") return rule.ids.includes(item.id);
  if (rule.by === "name")
    return rule.term
      .split(/[,，]/)
      .some(
        (s) =>
          s.trim() && item.name.toLowerCase().includes(s.trim().toLowerCase()),
      );
  return (
    ["region", "type", "source"].includes(rule.by) &&
    !!rule.term &&
    item[rule.by] === rule.term
  );
}
export function evaluate(items, desk) {
  const disabled = new Set(desk.disabled);
  let active = items.filter((x) => !disabled.has(x.id));
  const hits = desk.filters.map((f) => {
    const before = active.length;
    active = active.filter((x) => matches(x, f) === (f.action === "include"));
    return before - active.length;
  });
  const groups = desk.groups.map((g) => {
    const members =
      g.by === "ids"
        ? g.ids.map((id) => active.find((x) => x.id === id)).filter(Boolean)
        : active.filter((x) => matches(x, g));
    return { ...g, members };
  });
  return { active, hits, groups };
}
