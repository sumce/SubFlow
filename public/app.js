import { evaluate, matches } from "./rules.js";
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}) =>
  Object.assign(document.createElement(tag), props);
let key = "",
  delay;
function toast(s) {
  clearTimeout(delay);
  $("toast").textContent = s;
  $("toast").hidden = false;
  delay = setTimeout(() => ($("toast").hidden = true), 5000);
}
function act(fn) {
  return async () => {
    try {
      await fn();
    } catch (e) {
      toast(e.message);
    }
  };
}
function on(id, fn) {
  $(id).onclick = act(fn);
}
function button(textContent, fn) {
  return el("button", { textContent, onclick: act(fn) });
}
function select(items, value) {
  const box = el("select");
  for (const [v, t] of Object.entries(items)) box.add(new Option(t, v));
  box.value = value;
  return box;
}
function ask(title, items) {
  $("question").textContent = title;
  $("fields").replaceChildren();
  const inputs = items.map(([text, type = "text", value = ""]) => {
    const field = Array.isArray(type)
      ? select(Object.fromEntries(type.map((t) => [t, t])), type[0])
      : el("input", { type, value, required: true, autocomplete: "off" });
    const label = el("label", { textContent: text });
    label.append(field);
    $("fields").append(label);
    return field;
  });
  const dialog = $("modal");
  dialog.showModal();
  return new Promise((resolve) => {
    $("cancel").onclick = () => dialog.close();
    $("form").onsubmit = (e) => {
      e.preventDefault();
      resolve(inputs.map((x) => x.value));
      dialog.close();
    };
    dialog.onclose = () => {
      $("fields").replaceChildren();
      resolve(null);
    };
  });
}
async function login() {
  const v = await ask("管理员密钥", [["仅保存在当前页面内存", "password"]]);
  if (v) key = v[0];
}
on("auth", login);
let approved = new Set();
async function api(action, data = {}) {
  if (!key) await login();
  if (!key) throw Error("操作已取消");
  const res = await fetch("/api/" + action, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });
  if (res.status === 401) key = "";
  const v = await res.json();
  if (
    v.approvalHost &&
    ["preview", "publish", "update", "discover"].includes(action)
  ) {
    const host = v.approvalHost;
    if (
      data.trustedHosts.includes(host) ||
      !confirm(
        "允许此工作流从以下域名获取订阅吗？\n\n" +
          host +
          "\n\n发布后，定时刷新也会访问该域名。仅确认你信任的来源。",
      )
    )
      throw Error("未授权该域名，已停止获取");
    (data.desk ? deskHosts : data.flow ? flowApproved : approved).add(host);
    data.trustedHosts.push(host);
    return api(action, data);
  }
  if (!res.ok) throw Error(v.error || "操作失败");
  return v;
}
function clear() {
  queueMicrotask(draw);
  $("out").value = "";
  $("stats").textContent = "等待运行";
  $("names").textContent = "";
  $("count").textContent = "0 个节点";
}
$("work").oninput = clear;
function source(value = "") {
  clear();
  const row = el("div", { className: "source" });
  row.append(
    el("textarea", {
      value,
      spellcheck: false,
      placeholder: "粘贴订阅地址、Clash YAML、Base64 或节点链接…",
    }),
    button("×", () => {
      row.remove();
      clear();
    }),
  );
  $("sources").append(row);
}
function step({ op = "include", value = "" } = {}) {
  clear();
  const row = el("div", { className: "row" });
  const box = select(
    {
      unique: "去重",
      include: "包含名称",
      exclude: "排除名称",
      prefix: "名称前缀",
      rename: "替换名称",
      sort: "按名称排序",
    },
    op,
  );
  const input = el("input", { value, className: "grow" });
  box.onchange = () => {
    input.disabled = ["unique", "sort"].includes(box.value);
    input.placeholder = input.disabled
      ? "无需参数"
      : box.value === "rename"
        ? "旧名称=>新名称"
        : "输入文本";
  };
  box.onchange();
  const grip = el("span", {
    className: "grip",
    textContent: "⠿",
    title: "拖动排序",
    draggable: true,
  });
  grip.ondragstart = (e) => {
    drag = row;
    e.dataTransfer.setData("text/plain", "step");
  };
  grip.ondragend = () => (drag = null);
  row.ondragover = (e) => {
    if (drag) e.preventDefault();
  };
  row.ondrop = (e) => {
    e.preventDefault();
    if (drag && drag !== row) {
      if (e.clientY > row.getBoundingClientRect().top + row.offsetHeight / 2)
        row.after(drag);
      else row.before(drag);
      clear();
    }
  };
  row.append(
    grip,
    box,
    input,
    button("↑", () => {
      if (row.previousElementSibling) row.previousElementSibling.before(row);
      clear();
    }),
    button("×", () => {
      row.remove();
      clear();
    }),
  );

  $("steps").append(row);
}
function group({ type = "chain", name = "", members = [] } = {}) {
  clear();
  $("advanced").open = true;
  const row = el("div", { className: "row" });
  row.append(
    select(
      {
        chain: "代理链",
        select: "手动选择",
        "url-test": "自动测速",
        fallback: "故障转移",
        "load-balance": "负载均衡",
      },
      type,
    ),
    el("input", { value: name, placeholder: "策略名称", className: "grow" }),
    button("×", () => {
      row.remove();
      clear();
    }),
    el("textarea", {
      rows: 2,
      value: members.join("\n"),
      placeholder: "每行填写一个节点名或策略名",
    }),
  );
  $("groups").append(row);
}
function load({
  trustedHosts = [],
  sources = [""],
  steps = [{ op: "unique" }],
  groups = [],
  target = "mihomo",
} = {}) {
  clear();
  approved = new Set(trustedHosts);
  for (const id of ["sources", "steps", "groups"]) $(id).replaceChildren();
  $("advanced").open = false;
  sources.forEach(source);
  steps.forEach(step);
  groups.forEach(group);
  $("target").value = target;
}
let drag = null;
function draw() {
  const { sources, groups, target } = config();
  const graph = $("graph");
  graph.replaceChildren();
  function line(labels, separator) {
    const flow = el("div", { className: "flow" });
    labels.forEach((textContent, i) => {
      if (i) flow.append(separator);
      flow.append(el("span", { textContent }));
    });
    graph.append(flow);
  }
  const names = (id) =>
    [...$(id).querySelectorAll("select")].map(
      (x) => x.selectedOptions[0]?.textContent,
    );
  line(
    [
      sources.length + " 个来源",
      ...names("steps"),
      $("target").selectedOptions[0].textContent,
    ],
    " → ",
  );
  const types = names("groups");
  groups.forEach(({ name, members, type }, i) => {
    graph.append(
      el("small", {
        textContent:
          (name || "未命名") +
          " · " +
          types[i] +
          (i === groups.length - 1 ? " · 默认出口" : ""),
      }),
    );
    line(members, type === "chain" ? " → " : "  /  ");
  });
  if (groups.length && target !== "mihomo")
    graph.append("此拓扑需要 Mihomo 输出");
}
function config() {
  const rows = (id) =>
    [...$(id).children].map((r) =>
      [...r.querySelectorAll("select,input,textarea")].map((x) => x.value),
    );
  const sources = rows("sources")
    .map(([s]) => s)
    .filter((s) => s.trim());
  const hosts = new Set();
  for (const s of sources)
    if (/^https:\/\/\S+$/i.test(s.trim()))
      try {
        hosts.add(new URL(s.trim()).hostname);
      } catch {}
  return {
    sources,
    trustedHosts: [...approved].filter((h) => hosts.has(h)),
    steps: rows("steps").map(([op, value]) => ({ op, value })),
    groups: rows("groups").map(([type, name, text]) => ({
      type,
      name,
      members: text
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
    })),
    target: $("target").value,
  };
}
on("sample", () => {
  if (config().sources.length && !confirm("替换当前工作区？")) return;
  load({
    sources: [
      "trojan://demo@hk.example.org:443#香港入口\ntrojan://demo@jp.example.org:443#日本入口",
      "trojan://demo@us.example.org:443#美国出口",
    ],
    groups: [
      { type: "url-test", name: "优选入口", members: ["香港入口", "日本入口"] },
      { type: "chain", name: "美国线路", members: ["优选入口", "美国出口"] },
    ],
  });
});
on("add", () => source());
on("step", () => step());
on("group", () => group());
on("upload", () => $("files").click());
$("files").onchange = act(async () => {
  for (const f of $("files").files) {
    if (f.size > 800000) throw Error("文件超过 800 KB");
    source(await f.text());
  }
  $("files").value = "";
});
on("manual", async () => {
  const v = await ask("新建节点", [
    ["协议", ["trojan", "vless", "vmess", "ss", "hysteria2"]],
    ["名称"],
    ["服务器"],
    ["端口", "number", "443"],
    ["密码或 UUID", "password"],
  ]);
  if (!v) return;
  const [type, name, server, port, password] = v;
  const n = {
    type,
    name,
    server,
    port: Number(port),
    [["vless", "vmess"].includes(type) ? "uuid" : "password"]: password,
  };
  if (type === "ss") {
    const x = await ask("Shadowsocks", [["加密方式", "text", "aes-256-gcm"]]);
    if (!x) return;
    n.cipher = x[0];
  }
  source(JSON.stringify({ proxies: [n] }, null, 2));
});
async function preview() {
  clear();
  const data = config();
  $("stats").textContent = "正在转换…";
  try {
    const result = await api("preview", data);
    if (JSON.stringify(data) !== JSON.stringify(config()))
      throw Error("输入已改变，请重新运行");
    $("out").value = result.text;
    $("stats").textContent = result.reports
      .map((x) =>
        x.replace(
          /^[a-z]+(?= ·)/,
          (k) =>
            ({
              unique: "去重",
              sort: "排序",
              include: "保留",
              exclude: "排除",
              prefix: "前缀",
              rename: "替换",
            })[k] || k,
        ),
      )
      .join(" → ");
    $("count").textContent = result.labels.length + " 个节点";
    $("names").textContent = result.labels.join("\n");
  } catch (e) {
    clear();
    throw e;
  }
}
on("run", preview);
async function copy(s) {
  await navigator.clipboard.writeText(s);
  toast("已复制");
}
on("copy", async () => {
  if (!$("out").value) await preview();
  await copy($("out").value);
});
on("download", async () => {
  if (!$("out").value) await preview();
  const href = URL.createObjectURL(
    new Blob([$("out").value], { type: "text/plain" }),
  );
  el("a", {
    href,
    download:
      "subflow." +
      ({ mihomo: "yaml", clash: "yaml", singbox: "json", sip008: "json" }[
        $("target").value
      ] || "txt"),
  }).click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
});
function page(list) {
  hideDesk();
  $("editor").hidden = true;
  $("studio").classList.remove("active");
  $("work").hidden = list;
  $("releases").hidden = !list;
  $("home").classList.toggle("active", !list);
  $("manage").classList.toggle("active", list);
}
async function manage() {
  const entries = await api("list");
  page(true);
  $("list").replaceChildren();
  if (!entries.length) $("list").textContent = "暂无已发布的订阅";
  for (const { name, token, updated, failed } of entries) {
    const card = el("section"),
      row = el("div", { className: "row" });
    row.append(
      el("h2", { textContent: name }),
      el("small", {
        textContent:
          (failed ? "刷新失败 · 已保留 " : "更新于 ") +
          new Date(updated).toLocaleString(),
      }),
    );
    card.append(
      row,
      el("input", {
        value: location.origin + "/s/" + token,
        readOnly: true,
        className: "linkField",
      }),
    );
    const actions = el("div", { className: "row" });
    actions.append(
      button("复制链接", () => copy(location.origin + "/s/" + token)),
      button("加载", async () => {
        const cfg = await api("load", { token });
        if (cfg.desk) return loadDesk(cfg, token);
        if (cfg.flow) return openFlow(cfg, token);
        load(cfg);
        page(false);
      }),
      button("刷新", async () => {
        try {
          await api("refresh", { token });
        } finally {
          await manage();
        }
      }),
      button("撤销", async () => {
        if (confirm("撤销此订阅并删除保存的配置？")) {
          await api("delete", { token });
          if (token === deskToken) {
            deskToken = null;
            deskDirty();
          }
          for (const [id, t] of links) if (t === token) links.delete(id);
          await manage();
        }
      }),
    );
    card.append(actions);
    $("list").append(card);
  }
}
on("home", () => page(false));
on("manage", manage);
on("publish", async () => {
  const v = await ask("发布为独立订阅", [
    ["订阅名称", "text", "SubFlow · " + $("target").value],
  ]);
  if (!v) return;
  await api("publish", { ...config(), name: v[0] });
  await manage();
  toast("发布成功，请复制链接");
});
load();

// Canvas state is a serializable graph. The Worker is the only execution engine.
const kinds = {
  source: "订阅来源",
  ref: "子工作流",
  merge: "合并",
  unique: "去重",
  include: "保留名称",
  exclude: "排除名称",
  prefix: "添加前缀",
  rename: "替换名称",
  sort: "名称排序",
  policy: "代理策略",
  output: "订阅输出",
};
const targets = Object.fromEntries(
  [...$("target").options].map((o) => [o.value, o.textContent]),
);
const policies = {
  chain: "代理链",
  select: "手动选择",
  "url-test": "自动测速",
  fallback: "故障转移",
  "load-balance": "负载均衡",
};
const uid = () => crypto.randomUUID();
const stage = $("stage");
let sheets = [{ id: "main", name: "主流程" }],
  sheet = "main",
  nodes = [],
  selected = "a",
  sink = "out",
  counts = {},
  pending = null,
  offset = { x: 0, y: 0 },
  scale = 1,
  move = null,
  links = new Map(),
  flowApproved = new Set(),
  revision = 0;
const findNode = (id) => nodes.find((n) => n.id === id);
const visible = () => nodes.filter((n) => n.sheet === sheet);
const outputs = () => visible().filter((n) => n.op === "output");
function addBlock(op, x, y, id = uid(), inputs = [], name = kinds[op]) {
  const node = {
    op,
    x,
    y,
    id,
    sheet,
    name,
    inputs,
    value: op === "output" ? "mihomo" : "",
    strategy: "chain",
  };
  nodes.push(node);
  return node;
}
addBlock("source", 0, 0, "a", [], "订阅 A");
addBlock("source", 0, 152, "b", [], "订阅 B");
addBlock("merge", 222, 76, "merge", ["a", "b"]);
addBlock("unique", 444, 76, "dedup", ["merge"]);
addBlock("output", 666, 76, "out", ["dedup"], "主订阅");
function dirty() {
  revision++;
  counts = {};
  $("previewFlow").hidden = true;
  $("linkBox").hidden = true;
  $("resultLine").textContent =
    "有未运行的更改 · Worker 只处理连接到当前输出的节点";
}
function showStudio() {
  hideDesk();
  $("work").hidden = $("releases").hidden = true;
  $("editor").hidden = false;
  $("home").classList.remove("active");
  $("manage").classList.remove("active");
  $("studio").classList.add("active");
  renderCanvas();
  fit();
}
on("studio", showStudio);
function openFlow(cfg, token) {
  const f = cfg.flow;
  sheets = f.sheets;
  nodes = f.nodes;
  sink = f.output;
  sheet = findNode(sink)?.sheet || sheets[0].id;
  links = token ? new Map([[sink, token]]) : new Map();
  flowApproved = new Set(cfg.trustedHosts || []);
  selected = sink;
  pending = null;
  dirty();
  showStudio();
  $("resultLine").textContent = token
    ? "已打开发布版本，可更新原链接或另发新链接。"
    : "已载入云端草稿";
}
function switchSheet(id) {
  sheet = id;
  selected = visible()[0]?.id;
  sink = outputs()[0]?.id;
  pending = null;
  dirty();
  renderCanvas();
  fit();
}
function view() {
  $("plane").style.transform =
    "translate(" + offset.x + "px," + offset.y + "px) scale(" + scale + ")";
}
function fit() {
  if (!stage.clientWidth) return;
  const ns = visible();
  if (!ns.length) {
    scale = 1;
    offset = { x: 0, y: 0 };
    view();
    return;
  }
  const xs = ns.map((n) => n.x),
    ys = ns.map((n) => n.y);
  const left = Math.min(...xs),
    top = Math.min(...ys),
    width = Math.max(...xs) - left + 172,
    height = Math.max(...ys) - top + 84;
  scale = Math.max(
    0.21,
    Math.min(
      1.2,
      (stage.clientWidth - 54) / width,
      (stage.clientHeight - 130) / height,
    ),
  );
  offset = {
    x: (stage.clientWidth - width * scale) / 2 - left * scale,
    y: (stage.clientHeight - height * scale) / 2 - top * scale,
  };
  view();
}
function zoom(mult, x = stage.clientWidth / 2, y = stage.clientHeight / 2) {
  const next = Math.max(0.2, Math.min(scale * mult, 2));
  offset = {
    x: x - ((x - offset.x) * next) / scale,
    y: y - ((y - offset.y) * next) / scale,
  };
  scale = next;
  view();
}
on("fit", fit);
on("minus", () => zoom(0.8));
on("plus", () => zoom(1.25));
stage.onwheel = (e) => {
  e.preventDefault();
  const r = stage.getBoundingClientRect();
  zoom(e.deltaY > 0 ? 0.9 : 1.1, e.clientX - r.left, e.clientY - r.top);
};
function point(e) {
  const r = stage.getBoundingClientRect();
  return {
    x: (e.clientX - r.left - offset.x) / scale,
    y: (e.clientY - r.top - offset.y) / scale,
  };
}
function addKind(op, pos) {
  const p = pos || {
    x: (stage.clientWidth / 2 - offset.x) / scale - 86,
    y: (stage.clientHeight / 2 - offset.y) / scale - 42,
  };
  while (
    visible().some((n) => Math.abs(n.x - p.x) < 160 && Math.abs(n.y - p.y) < 90)
  )
    p.y += 105;
  const n = addBlock(op, p.x, p.y);
  selected = n.id;
  if (op === "output") sink = n.id;
  if (pending && op !== "source" && op !== "ref") n.inputs.push(pending);
  pending = null;
  dirty();
  renderCanvas();
  if (!pos) fit();
}
for (const [op, label] of Object.entries(kinds)) {
  const category = { source: "输入", merge: "处理", policy: "编排与发布" }[op];
  if (category) $("palette").append(el("small", { textContent: category }));
  const btn = button(label, () => addKind(op));
  btn.draggable = true;
  btn.ondragstart = (e) => e.dataTransfer.setData("application/x-subflow", op);
  $("palette").append(btn);
}
stage.ondragover = (e) => e.preventDefault();
stage.ondrop = (e) => {
  e.preventDefault();
  const op = e.dataTransfer.getData("application/x-subflow");
  if (Object.hasOwn(kinds, op)) {
    const p = point(e);
    addKind(op, { x: p.x - 86, y: p.y - 42 });
  }
};
function line(a, b, remove) {
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  const x = a.x + 172,
    y = a.y + 42,
    x2 = b.x,
    y2 = b.y + 42,
    c = Math.max(32, Math.abs(x2 - x) * 0.45);
  path.setAttribute(
    "d",
    "M" +
      x +
      " " +
      y +
      " C" +
      (x + c) +
      " " +
      y +
      " " +
      (x2 - c) +
      " " +
      y2 +
      " " +
      x2 +
      " " +
      y2,
  );
  if (remove) path.onclick = remove;
  else path.style.pointerEvents = "none";
  $("wires").append(path);
}
function unlink(n, id) {
  n.inputs = n.inputs.filter((x) => x !== id);
  dirty();
  renderCanvas();
}
function wires() {
  $("wires").replaceChildren();
  for (const n of visible())
    for (const id of n.inputs) {
      const a = findNode(id);
      if (a) line(a, n, () => unlink(n, id));
    }
}
function connect(to) {
  const n = findNode(to),
    from = findNode(pending);
  pending = null;
  if (!from || !n || ["source", "ref"].includes(n.op) || from.sheet !== n.sheet)
    return renderCanvas();
  const seen = new Set();
  function reaches(a) {
    if (!a || seen.has(a.id)) return false;
    seen.add(a.id);
    return (
      a.id === to ||
      a.inputs.some((id) => reaches(findNode(id))) ||
      (a.op === "ref" && reaches(findNode(a.value)))
    );
  }
  if (reaches(from)) {
    toast("不能形成循环，请调整连线");
    return renderCanvas();
  }
  if (n.op !== "merge") n.inputs = [];
  if (!n.inputs.includes(from.id)) n.inputs.push(from.id);
  selected = n.id;
  dirty();
  renderCanvas();
}
function subtitle(n) {
  if (counts[n.id] !== undefined)
    return counts[n.id] + " 个节点 · " + (targets[n.value] || kinds[n.op]);
  if (n.op === "source")
    return n.value.trim()
      ? /^https?:/.test(n.value.trim())
        ? "Worker 远程拉取"
        : "静态内容"
      : "点击填写地址";
  if (n.op === "output") return targets[n.value];
  if (n.op === "policy") return policies[n.strategy];
  if (n.op === "ref") return findNode(n.value)?.name || "选择画布输出";
  return n.op === "merge"
    ? n.inputs.length + " 路输入"
    : n.value || kinds[n.op];
}
function blocks() {
  $("blocks").replaceChildren();
  for (const n of visible()) {
    const box = el("div", {
      className: "block" + (n.id === selected ? " selected" : ""),
    });
    box.dataset.id = n.id;
    box.dataset.kind = n.op;
    box.style.left = n.x + "px";
    box.style.top = n.y + "px";
    const title = el("strong");
    title.append(
      el("i", {
        textContent:
          {
            source: "↓",
            output: "↗",
            merge: "⋈",
            unique: "≠",
            policy: "⇄",
            ref: "↪",
          }[n.op] || "ƒ",
      }),
      n.name || kinds[n.op],
    );
    box.append(title, el("small", { textContent: subtitle(n) }));
    for (const side of ["left", "right"]) {
      if (
        side === "left" ? ["source", "ref"].includes(n.op) : n.op === "output"
      )
        continue;
      const port = el("button", {
        className:
          "port " +
          side +
          (side === "right" && pending === n.id ? " pending" : ""),
        title: side === "left" ? "输入端" : "输出端",
      });
      port.onpointerdown = (e) => {
        e.stopPropagation();
        e.preventDefault();
        if (side === "left") {
          if (pending) connect(n.id);
          else toast("先选上游节点右端的圆点");
          return;
        }
        pending = n.id;
        move = { type: "wire", n };
        port.classList.add("pending");
      };
      box.append(port);
    }
    box.onpointerdown = (e) => {
      e.stopPropagation();
      pending = null;
      selected = n.id;
      if (n.op === "output" && sink !== n.id) {
        sink = n.id;
        dirty();
      }
      move = {
        type: "block",
        n,
        box,
        x: e.clientX,
        y: e.clientY,
        origin: { x: n.x, y: n.y },
      };
      for (const item of $("blocks").children)
        item.classList.toggle("selected", item === box);
      inspector();
      toolbar();
    };
    $("blocks").append(box);
  }
  wires();
}
stage.onpointerdown = (e) => {
  if (e.target.closest("button,path")) return;
  pending = null;
  move = { type: "pan", x: e.clientX, y: e.clientY, origin: { ...offset } };
  blocks();
};
window.addEventListener("pointermove", (e) => {
  if (!move) return;
  const { type, n, box, x, y, origin } = move;
  if (type === "pan") {
    offset = { x: origin.x + e.clientX - x, y: origin.y + e.clientY - y };
    view();
  } else if (type === "block") {
    n.x = origin.x + (e.clientX - x) / scale;
    n.y = origin.y + (e.clientY - y) / scale;
    box.style.left = n.x + "px";
    box.style.top = n.y + "px";
    wires();
  } else {
    const p = point(e);
    wires();
    line(n, { x: p.x, y: p.y - 42 });
  }
});
window.addEventListener("pointerup", (e) => {
  if (move?.type === "wire") {
    const end = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest(".block");
    if (end && end.dataset.id !== pending) connect(end.dataset.id);
    else blocks();
  }
  move = null;
});
window.addEventListener("pointercancel", () => {
  move = null;
  pending = null;
  blocks();
});
function toolbar() {
  $("tabs").replaceChildren();
  for (const s of sheets) {
    const b = button(s.name, () => switchSheet(s.id));
    b.classList.toggle("active", s.id === sheet);
    $("tabs").append(b);
  }
  $("sink").replaceChildren(
    ...outputs().map(
      (n) => new Option(n.name + " · " + targets[n.value], n.id),
    ),
  );
  $("sink").value = sink || "";
  $("sendFlow").textContent = links.has(sink)
    ? "更新原订阅链接"
    : "发布订阅链接";
}
$("sink").onchange = () => {
  sink = $("sink").value;
  selected = sink;
  dirty();
  renderCanvas();
};
on("newSheet", async () => {
  const v = await ask("新建画布", [
    ["名称", "text", "画布 " + (sheets.length + 1)],
  ]);
  if (!v) return;
  sheet = uid();
  sheets.push({ id: sheet, name: v[0] });
  const a = addBlock("source", 0, 0);
  addBlock("output", 270, 0, uid(), [a.id]);
  switchSheet(sheet);
});
on("renameSheet", async () => {
  const s = sheets.find((x) => x.id === sheet),
    v = await ask("修改画布名称", [["名称", "text", s.name]]);
  if (v) {
    s.name = v[0];
    toolbar();
  }
});
function inspector() {
  const panel = $("inspect"),
    n = findNode(selected);
  panel.replaceChildren();
  if (!n) {
    panel.append("从组件栏添加节点");
    return;
  }
  panel.append(el("h2", { textContent: kinds[n.op] + " · 设置" }));
  function field(label, key, input) {
    const l = el("label", { textContent: label });
    l.append(input);
    panel.append(l);
    input.value = n[key] || "";
    input.oninput = () => {
      n[key] = input.value;
      dirty();
      blocks();
      toolbar();
    };
  }
  field("名称", "name", el("input"));
  if (n.op === "source") {
    field(
      "订阅地址或节点内容",
      "value",
      el("textarea", {
        rows: 6,
        spellcheck: false,
        placeholder: "https://…\n或粘贴 YAML、Base64、URI",
      }),
    );
    panel.append(
      el("p", {
        textContent:
          "每个来源填写一个订阅地址。空白来源自动跳过。首次拉取时请确认域名。",
      }),
    );
  } else if (n.op === "output")
    field("客户端格式", "value", select(targets, n.value));
  else if (n.op === "policy") {
    field("策略类型", "strategy", select(policies, n.strategy));
    field("成员名称，每行一个", "value", el("textarea", { rows: 5 }));
    panel.append(
      el("p", {
        textContent:
          "仅支持 Mihomo。先处理节点，再串联策略。链按入口到出口填写，最后一组为默认出口。",
      }),
    );
  } else if (n.op === "ref") {
    const options = { "": "选择其他画布的输出" };
    for (const o of nodes.filter((x) => x.op === "output" && x.sheet !== sheet))
      options[o.id] =
        sheets.find((s) => s.id === o.sheet).name + " / " + o.name;
    field("引用输出前的节点集合", "value", select(options, n.value));
  } else if (["include", "exclude", "prefix", "rename"].includes(n.op))
    field(n.op === "rename" ? "旧名称=>新名称" : "文本", "value", el("input"));
  if (n.inputs.length) {
    panel.append(el("p", { textContent: "上游连接 · 点击断开" }));
    for (const id of n.inputs)
      panel.append(
        button((findNode(id)?.name || "缺失") + " ×", () => unlink(n, id)),
      );
  }
  const actions = el("div");
  actions.append(
    button("复制节点", () => {
      const other = {
        ...n,
        id: uid(),
        inputs: [...n.inputs],
        name: n.name + " 副本",
        y: n.y + 115,
      };
      nodes.push(other);
      selected = other.id;
      if (other.op === "output") sink = other.id;
      dirty();
      renderCanvas();
      fit();
    }),
  );
  const remove = button("删除节点", () => {
    if (n.op === "source" && n.value && !confirm("删除此来源及其连线？"))
      return;
    nodes = nodes.filter((x) => x !== n);
    for (const item of nodes) {
      item.inputs = item.inputs.filter((id) => id !== n.id);
      if (item.op === "ref" && item.value === n.id) item.value = "";
    }
    selected = visible()[0]?.id;
    if (n.id === sink) sink = outputs()[0]?.id;
    dirty();
    renderCanvas();
  });
  remove.className = "remove";
  actions.append(remove);
  panel.append(actions);
  if (links.has(sink))
    panel.append(button("另发新链接", () => publishFlow(true)));
}
function renderCanvas() {
  toolbar();
  blocks();
  inspector();
  view();
}
function workflow() {
  const trustedHosts = [
    ...new Set(
      nodes
        .filter((n) => n.op === "source")
        .map((n) => {
          try {
            return new URL(n.value.trim()).hostname;
          } catch {
            return "";
          }
        })
        .filter((h) => flowApproved.has(h)),
    ),
  ];
  return structuredClone({
    flow: { nodes, sheets, output: sink },
    trustedHosts,
    name: findNode(sink)?.name || "SubFlow",
  });
}
on("save", async () => {
  await api("save", workflow());
  toast("已保存全部画布至 Worker 草稿");
});
on("restore", async () => {
  const cfg = await api("draft");
  if (!cfg.flow) return toast("没有云端草稿");
  if (confirm("用云端草稿替换当前工作区？")) openFlow(cfg);
});
async function executeStudio(action, data) {
  if (!sink) throw Error("请添加并选择订阅输出");
  $("resultLine").textContent = "Worker 正在执行…";
  const version = revision;
  $("tryFlow").disabled = $("sendFlow").disabled = true;
  try {
    const result = await api(action, data);
    if (version !== revision)
      throw Error(
        action === "preview"
          ? "画布已变化，请重新运行"
          : "已发布操作时的版本，请到发布管理查看",
      );
    return result;
  } catch (e) {
    $("resultLine").textContent = e.message;
    throw e;
  } finally {
    $("tryFlow").disabled = $("sendFlow").disabled = false;
  }
}
on("tryFlow", async () => {
  const r = await executeStudio("preview", workflow());
  counts = r.counts;
  blocks();
  $("resultLine").textContent =
    "Worker 运行成功 · " +
    r.labels.length +
    " 个节点 · " +
    r.labels.slice(0, 8).join(" / ");
  $("previewFlow").hidden = false;
  $("flowText").value = r.text;
});
async function publishFlow(fresh = false) {
  const update = !fresh && links.has(sink);
  if (
    update &&
    !confirm("用当前配置更新原链接？现有客户端下次刷新会读取新结果。")
  )
    return;
  const data = workflow();
  if (update) data.token = links.get(sink);
  const { token } = await executeStudio(update ? "update" : "publish", data);
  links.set(sink, token);
  toolbar();
  inspector();
  $("resultLine").textContent =
    "已发布 · 将下方地址粘贴到客户端。Worker 每 6 小时尝试刷新远程订阅。";
  $("urlResult").value = location.origin + "/s/" + token;
  $("linkBox").hidden = false;
  $("linkBox").scrollIntoView({ block: "nearest" });
}
on("sendFlow", () => publishFlow());
on("copyResult", () => copy($("urlResult").value));
window.addEventListener("resize", fit);

let desk = {
  sources: [],
  filters: [],
  groups: [],
  routes: [],
  disabled: [],
  defaultTo: "",
};
let deskHosts = new Set(),
  deskToken = null,
  items = [],
  reports = [],
  deskPage = 0,
  deskName = "我的订阅",
  busy = false;
const dest = $("dest");
for (const [id, name] of Object.entries(targets))
  dest.add(new Option(name, id));
function hideDesk() {
  $("desk").hidden = true;
  $("deskTab").classList.remove("active");
}
function showDesk() {
  page(false);
  $("work").hidden = true;
  $("home").classList.remove("active");
  $("desk").hidden = false;
  $("deskTab").classList.add("active");
  drawDesk();
}
on("deskTab", showDesk);
function note(text, bad = false) {
  $("fetchNote").textContent = text;
  $("fetchNote").classList.toggle("bad", bad);
}
function deskDirty() {
  $("deskLink").hidden = true;
  $("publishDesk").textContent = deskToken ? "更新原订阅链接" : "发布订阅链接";
}
function deskConfig(data = desk) {
  return structuredClone({
    desk: data,
    target: dest.value,
    name: deskName,
    trustedHosts: [...deskHosts],
  });
}
function withBusy(fn) {
  return async (...args) => {
    if (busy) return;
    busy = true;
    const buttons = [
      "addFeed",
      "reloadDesk",
      "publishDesk",
      "checkDesk",
      "demoDesk",
      "importDesk",
    ];
    buttons.forEach((k) => ($(k).disabled = true));
    try {
      await fn(...args);
    } catch (e) {
      note(e.message, true);
      toast(e.message);
    } finally {
      busy = false;
      buttons.forEach((k) => ($(k).disabled = false));
    }
  };
}
async function retrieve(sources) {
  if (!sources.length) return { items: [], reports: [] };
  note("Worker 正在获取并识别节点…");
  const data = deskConfig({ ...desk, sources });
  return api("discover", data);
}
function applyData(sources, result) {
  desk.sources = sources;
  items = result.items;
  reports = result.reports;
  deskPage = 0;
  $("place").value = "";
  $("lookup").value = "";
  const extra = reports.reduce((sum, r) => sum + r.count - r.added, 0);
  note(
    items.length
      ? "已识别 " +
          items.length +
          " 个节点，自动去重 " +
          extra +
          " 个。地区按名称推断。"
      : "粘贴地址即可获取节点。",
  );
  deskDirty();
  drawDesk();
}
const addInput = withBusy(async () => {
  const raw = $("paste").value.trim();
  if (!raw) return;
  const lines = raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const batch = lines.every((s) => /^https?:\/\/\S+$/i.test(s)) ? lines : [raw];
  const sources = [...desk.sources];
  for (const value of batch) {
    if (sources.some((s) => s.value === value)) continue;
    let name = "手动节点 " + (sources.length + 1);
    if (/^https?:\/\//i.test(value)) {
      try {
        name = new URL(value).hostname;
      } catch {
        throw Error("订阅地址格式错误");
      }
    }
    sources.push({ id: uid(), name, value });
  }
  if (sources.length === desk.sources.length) throw Error("此来源已经添加");
  const result = await retrieve(sources);
  applyData(sources, result);
  if ($("paste").value.trim() === raw) $("paste").value = "";
});
$("paste").onpaste = () => setTimeout(addInput, 0);
$("paste").onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    addInput();
  }
};
on("addFeed", addInput);
on(
  "reloadDesk",
  withBusy(async () => applyData(desk.sources, await retrieve(desk.sources))),
);
on(
  "demoDesk",
  withBusy(async () => {
    const sample = [
      "香港 HK 01",
      "香港 HK 02",
      "东京 JP",
      "新加坡 SG",
      "美国 US",
      "剩余流量 20GB",
    ]
      .map(
        (s, i) =>
          "trojan://demo@demo" +
          i +
          ".example.org:443#" +
          encodeURIComponent(s),
      )
      .join("\n");
    if (
      desk.sources.length &&
      !confirm("示例会替换当前编辑内容，不影响已发布的订阅。继续吗？")
    )
      return;
    const sources = [{ id: uid(), value: sample, name: "示例节点 · 仅供体验" }];
    const result = await retrieve(sources);
    desk = {
      sources,
      disabled: [],
      groups: [],
      routes: [],
      filters: [],
      defaultTo: "",
    };
    deskHosts.clear();
    deskToken = null;
    deskName = "示例订阅";
    applyData(sources, result);
  }),
);
async function loadDesk(cfg, token) {
  desk = cfg.desk;
  deskName = cfg.name;
  deskToken = token;
  deskHosts = new Set(cfg.trustedHosts || []);
  dest.value = cfg.target;
  items = [];
  reports = [];
  showDesk();
  deskDirty();
  await withBusy(async () =>
    applyData(desk.sources, await retrieve(desk.sources)),
  )();
}
function options(list) {
  return Object.fromEntries([...new Set(list)].map((t) => [t, t]));
}
function choices(active) {
  const result = { DIRECT: "直连 DIRECT", REJECT: "拒绝 REJECT" };
  for (const g of desk.groups) result[g.id] = "组 · " + g.name;
  for (const n of active) result[n.id] = n.name;
  return result;
}
function infoRow(title, detail, ...buttons) {
  const row = el("div", { className: "ruleRow" }),
    body = el("div", { textContent: title });
  body.append(el("small", { textContent: detail }));
  row.append(body, ...buttons);
  return row;
}
function mutate() {
  deskDirty();
  drawDesk();
}
function drawDesk() {
  const feeds = $("feeds");
  feeds.replaceChildren();
  desk.sources.forEach((s, i) => {
    const r = reports[i];
    feeds.append(
      infoRow(
        s.name,
        r ? r.kind + " · " + r.count + " 个节点" : "等待刷新",
        button(
          "编辑",
          withBusy(async () => {
            const remote = /^https?:\/\/\S+$/i.test(s.value);
            const change = await ask("编辑订阅来源", [
              ["来源名称", "text", s.name],
              ...(remote ? [["订阅地址", "password", s.value]] : []),
            ]);
            if (!change) return;
            if (remote && s.value !== change[1]) {
              const sources = desk.sources.map((x) =>
                x === s
                  ? { ...s, name: change[0], value: change[1].trim() }
                  : x,
              );
              return applyData(sources, await retrieve(sources));
            }
            s.name = change[0];
            mutate();
          }),
        ),
        button(
          "移除",
          withBusy(async () => {
            const sources = desk.sources.filter((x) => x !== s);
            applyData(sources, await retrieve(sources));
          }),
        ),
      ),
    );
  });
  const place = $("place"),
    old = place.value;
  place.replaceChildren(
    new Option("全部地区", ""),
    ...[...new Set(items.map((n) => n.region))].map((v) => new Option(v, v)),
  );
  place.value = [...place.options].some((o) => o.value === old) ? old : "";
  const { active, hits, groups } = evaluate(items, desk);
  const to = choices(active);
  $("nodeTotal").textContent = active.length + " / " + items.length + " 个保留";
  $("deskTitle").textContent = deskName;
  const by = {
    name: "名称包含",
    type: "协议",
    region: "地区",
    source: "来源",
    ids: "手动勾选",
    all: "所有节点",
  };
  const describe = (r) =>
    by[r.by] +
    " " +
    (r.by === "source"
      ? desk.sources.find((s) => s.id === r.term)?.name || "来源已移除"
      : r.term || "");
  function rows(id, key, empty, render) {
    const list = desk[key],
      box = $(id);
    box.replaceChildren();
    if (!list.length)
      box.append(el("div", { className: "blank", textContent: empty }));
    list.forEach((r, i) => {
      const [name, detail] = render(r, i);
      box.append(
        infoRow(
          name,
          detail,
          ...(i
            ? [
                button("↑", () => {
                  [list[i - 1], list[i]] = [list[i], list[i - 1]];
                  mutate();
                }),
              ]
            : []),
          button("编辑", () => build(key, i)),
          button("×", () => {
            if (
              key === "groups" &&
              (desk.defaultTo === r.id ||
                desk.routes.some((route) => route.to === r.id))
            )
              return toast("请先更改使用此组的分流目标");
            list.splice(i, 1);
            mutate();
          }),
        ),
      );
    });
  }
  rows(
    "filters",
    "filters",
    "默认保留所有节点。可按地区、名称、来源或协议筛选。",
    (r, i) => [
      (r.action === "include" ? "只保留 · " : "排除 · ") + describe(r),
      "此步移除 " + hits[i] + " 个",
    ],
  );
  rows(
    "groupList",
    "groups",
    "选择一批节点，设置自动测速、故障转移或代理链。",
    (r, i) => [
      r.name + " · " + policies[r.type],
      describe(r) + " · " + groups[i].members.length + " 个节点",
    ],
  );
  rows(
    "routeList",
    "routes",
    "例如让 example.com 和它的子域名走香港节点。",
    (r) => [
      routeKinds[r.kind] + " · " + r.value,
      "→ " + (to[r.to] || "目标失效，请编辑"),
    ],
  );
  const fallback = $("fallbackDesk");
  fallback.replaceChildren(new Option("客户端手选节点", ""));
  for (const [id, name] of Object.entries(to))
    fallback.add(new Option(name, id));
  if (desk.defaultTo && !to[desk.defaultTo])
    fallback.add(new Option("目标失效，请重新选择", desk.defaultTo));
  fallback.value = desk.defaultTo;
  showNodes();
}
$("fallbackDesk").onchange = () => {
  desk.defaultTo = $("fallbackDesk").value;
  mutate();
};
dest.onchange = deskDirty;
function showNodes() {
  const enabled = new Set(evaluate(items, desk).active.map((n) => n.id));
  const search = $("lookup").value.toLowerCase().trim(),
    area = $("place").value;
  const visible = items.filter(
    (n) =>
      (!area || area === n.region) &&
      [n.name, n.type, n.region].join(" ").toLowerCase().includes(search),
  );
  const pool = $("pool");
  pool.replaceChildren();
  if (!visible.length)
    pool.append(
      el("div", {
        className: "blank",
        textContent: items.length
          ? "没有符合搜索条件的节点"
          : "添加订阅后，在这里查看节点并勾选要保留的线路。",
      }),
    );
  deskPage = Math.min(
    deskPage,
    Math.max(0, Math.ceil(visible.length / 10) - 1),
  );
  for (const n of visible.slice(deskPage * 10, deskPage * 10 + 10)) {
    const filtered = !enabled.has(n.id) && !desk.disabled.includes(n.id);
    const check = el("input", {
      type: "checkbox",
      checked: enabled.has(n.id),
      disabled: filtered,
    });
    check.onchange = () => {
      desk.disabled = check.checked
        ? desk.disabled.filter((v) => v !== n.id)
        : [...desk.disabled, n.id];
      mutate();
    };
    const row = el("label", {
      className: "nodeRow" + (check.checked ? "" : " off"),
    });
    const body = el("div", { textContent: n.name });
    body.append(
      el("small", {
        textContent: desk.sources.find((s) => s.id === n.source)?.name,
      }),
    );
    row.append(
      check,
      body,
      el("span", { textContent: n.region }),
      el("em", { textContent: n.type.toUpperCase() }),
      el("small", {
        textContent: filtered ? "规则排除" : check.checked ? "保留" : "已禁用",
      }),
    );
    pool.append(row);
  }
  $("pages").replaceChildren();
  if (visible.length > 10) {
    const prev = button("上一页", () => {
        deskPage--;
        showNodes();
      }),
      next = button("下一页", () => {
        deskPage++;
        showNodes();
      });
    prev.disabled = !deskPage;
    next.disabled = (deskPage + 1) * 10 >= visible.length;
    $("pages").append(
      prev,
      deskPage + 1 + " / " + Math.ceil(visible.length / 10),
      next,
    );
  }
}
$("lookup").oninput = $("place").onchange = () => {
  deskPage = 0;
  showNodes();
};
on("enableAll", () => {
  desk.disabled = [];
  mutate();
  if (desk.filters.length) toast("已解除手动禁用，筛选规则仍生效");
});
const routeKinds = {
  "DOMAIN-SUFFIX": "域名及子域名",
  DOMAIN: "完整域名",
  "DOMAIN-KEYWORD": "域名含关键词",
};
function build(key, index = -1, preset = {}) {
  const current = desk[key][index] || preset;
  const fields = $("buildFields"),
    hits = $("hits");
  fields.replaceChildren();
  hits.replaceChildren();
  $("buildTitle").textContent = {
    filters: "筛选节点",
    groups: "创建策略组",
    routes: "域名分流规则",
  }[key];
  const group = key === "groups",
    route = key === "routes";
  const available = evaluate(items, desk).active;
  function field(label, input) {
    const wrap = el("label", { textContent: label });
    wrap.append(input);
    fields.append(wrap);
    return input;
  }
  const text = (value = "", placeholder = "") =>
    el("input", { value, required: true, placeholder });
  let action,
    name,
    kind,
    value,
    to,
    by,
    term,
    type,
    ids = [...(current.ids || [])];
  if (route) {
    kind = field(
      "匹配方式",
      select(routeKinds, current.kind || "DOMAIN-SUFFIX"),
    );
    value = field("域名或关键词", text(current.value, "例如 example.com"));
    to = field(
      "走哪条线路",
      select(choices(available), current.to || desk.groups[0]?.id || "DIRECT"),
    );
    to.required = true;
    const describe = () => {
      hits.textContent =
        (value.value || "example.com") +
        (kind.value === "DOMAIN-SUFFIX" ? " 及其子域名" : "") +
        " → " +
        (to.selectedOptions[0]?.textContent || "请选择目标");
    };
    value.oninput = kind.onchange = to.onchange = describe;
    describe();
  } else {
    const choicesBy = {
      region: "地区为",
      name: "名称包含",
      type: "协议为",
      source: "订阅来源为",
    };
    if (group) {
      name = field("组名", text(current.name, "例如 香港自动选择"));
      type = field("策略", select(policies, current.type || "url-test"));
      choicesBy.all = "全部保留节点";
      choicesBy.ids = "手动勾选节点";
    } else
      action = field(
        "操作",
        select(
          { exclude: "排除", include: "只保留" },
          current.action || "exclude",
        ),
      );
    by = field(
      "选择条件",
      select(choicesBy, current.by || (group ? "all" : "name")),
    );
    const holder = el("div");
    fields.append(holder);
    const refresh = () => {
      if (by.value === "ids") {
        hits.replaceChildren();
        const filter = term.value.trim().toLowerCase();
        const ordered = ids
          .map(
            (id) =>
              available.find((n) => n.id === id) || {
                id,
                name: "已失效，请取消勾选",
              },
          )
          .concat(available.filter((n) => !ids.includes(n.id)));
        for (const n of ordered.filter((n) =>
          n.name.toLowerCase().includes(filter),
        )) {
          const row = el("label", { className: "member" }),
            check = el("input", {
              type: "checkbox",
              checked: ids.includes(n.id),
            });
          check.onchange = () => {
            ids = check.checked
              ? [...ids, n.id]
              : ids.filter((id) => id !== n.id);
            refresh();
          };
          row.append(
            check,
            el("span", {
              textContent:
                (check.checked ? ids.indexOf(n.id) + 1 + ". " : "") + n.name,
            }),
          );
          hits.append(row);
        }
        if (!hits.children.length) hits.textContent = "暂无可选节点";
        return;
      }
      const candidates = group
        ? available
        : evaluate(items, {
            ...desk,
            groups: [],
            filters: desk.filters.slice(
              0,
              index < 0 ? desk.filters.length : index,
            ),
          }).active;
      const found = candidates.filter((n) =>
        matches(n, { by: by.value, term: term.value }),
      );
      hits.textContent =
        "匹配 " +
        found.length +
        " / " +
        candidates.length +
        " 个 · " +
        found
          .slice(0, 6)
          .map((n) => n.name)
          .join("、");
    };
    function condition() {
      holder.replaceChildren();
      const list = {
        region: options(items.map((n) => n.region)),
        type: options(items.map((n) => n.type)),
        source: Object.fromEntries(desk.sources.map((s) => [s.id, s.name])),
      }[by.value];
      const original = current.by === by.value ? current.term || "" : "";
      term = list
        ? select(list, original || Object.keys(list)[0])
        : text(
            original,
            by.value === "ids"
              ? "搜索节点，按勾选顺序排列"
              : "多个关键词用逗号分开",
          );
      term.required = !["all", "ids"].includes(by.value);
      if (by.value !== "all") holder.append(term);
      term.oninput = refresh;
      if (by.value === "ids")
        holder.append(
          el("p", {
            textContent:
              "按勾选顺序排列。代理链从入口到出口，至少选择两个节点。",
          }),
        );
      refresh();
    }
    by.onchange = condition;
    if (group) {
      type.onchange = () => {
        by.disabled = type.value === "chain";
        if (by.disabled) {
          by.value = "ids";
          condition();
        }
      };
      type.onchange();
    }
    condition();
  }
  $("builderForm").onsubmit = (e) => {
    e.preventDefault();
    const id = current.id || uid();
    let r;
    if (route) {
      const v = value.value.trim();
      if (!v || /[\s,*\/:?#]/.test(v)) {
        hits.textContent = "请只填域名或关键词，例如 example.com";
        return;
      }
      r = { id, kind: kind.value, value: v, to: to.value };
    } else {
      r = {
        id,
        by: by.value,
        term: ["ids", "all"].includes(by.value) ? "" : term.value.trim(),
      };
      if (group) {
        Object.assign(r, {
          type: type.value,
          name: name.value.trim(),
          ids: by.value === "ids" ? ids : [],
        });
        if (
          !r.name ||
          desk.groups.some((g) => g.name === r.name && g.id !== id) ||
          !available.some((n) => matches(n, r)) ||
          (r.type === "chain" && ids.length < 2)
        ) {
          hits.textContent =
            "请使用唯一组名并选择有效成员，代理链至少两个节点。";
          return;
        }
      } else r.action = action.value;
    }
    if (index < 0) desk[key].push(r);
    else desk[key][index] = r;
    if (group || route) dest.value = "mihomo";
    $("builder").close();
    mutate();
  };
  $("builder").showModal();
}
on("cancelBuild", () => $("builder").close());
on("newFilter", () => build("filters"));
on("newGroup", () => build("groups"));
on("newRoute", () => build("routes"));
on("chainDesk", () =>
  build("groups", -1, { name: "代理链", type: "chain", by: "ids" }),
);
on("fast", () =>
  build("groups", -1, { name: "自动选择", by: "all", type: "url-test" }),
);
on("noise", () => {
  desk.filters.push({
    id: uid(),
    by: "name",
    term: "流量,到期,过期,剩余,套餐,重置",
    action: "exclude",
  });
  mutate();
});
on("hk", () => {
  desk.filters.push({
    id: uid(),
    by: "region",
    term: "香港",
    action: "include",
  });
  mutate();
});
on("closeContents", () => $("contents").close());
async function deskRun(publish) {
  if (!items.length) throw Error("请先添加订阅来源");
  if ($("paste").value.trim())
    throw Error("输入框还有未添加的内容，请先添加或清空");
  if (!evaluate(items, desk).active.length)
    throw Error("没有保留的节点，请调整筛选条件");
  if (
    dest.value !== "mihomo" &&
    (desk.groups.length || desk.routes.length || desk.defaultTo)
  )
    throw Error("策略组和分流规则需要选择 Mihomo 格式");
  if (publish) {
    const answer = await ask(deskToken ? "更新原订阅链接" : "发布订阅链接", [
      ["订阅名称", "text", deskName],
    ]);
    if (!answer) return;
    deskName = answer[0];
  }
  const data = deskConfig();
  if (publish && deskToken) data.token = deskToken;
  note("Worker 正在生成配置…");
  const result = await api(
    !publish ? "preview" : deskToken ? "update" : "publish",
    data,
  );
  if (!publish) {
    $("deskText").value = result.text;
    $("contents").showModal();
    note("生成成功，共 " + result.labels.length + " 个节点");
    return;
  }
  deskToken = result.token;
  deskDirty();
  $("deskUrl").value = location.origin + "/s/" + deskToken;
  $("deskLink").hidden = false;
  $("deskTitle").textContent = deskName;
  note("已发布，把链接添加到客户端即可。Worker 每 6 小时尝试刷新。");
}
on(
  "publishDesk",
  withBusy(() => deskRun(true)),
);
on(
  "checkDesk",
  withBusy(() => deskRun(false)),
);
on("copyDesk", () => copy($("deskUrl").value));
showDesk();

on(
  "importDesk",
  withBusy(async () => {
    const entries = await api("list");
    if (!entries.length) return toast("还没有发布记录，请直接粘贴地址");
    const options = entries.map((e, i) => i + 1 + " · " + e.name);
    const choice = await ask("只导入来源，保留当前规则", [
      ["选择已发布的订阅", options],
    ]);
    if (!choice) return;
    const cfg = await api("load", {
      token: entries[options.indexOf(choice[0])].token,
    });
    const sources = [...desk.sources];
    function append(value, name) {
      if (value?.trim() && !sources.some((s) => s.value === value))
        sources.push({
          id: uid(),
          name: name || "来源 " + (sources.length + 1),
          value,
        });
    }
    if (cfg.flow) {
      const seen = new Set();
      function visit(id) {
        if (seen.has(id)) return;
        seen.add(id);
        const n = cfg.flow.nodes.find((v) => v.id === id);
        if (!n) return;
        if (n.op === "source") append(n.value, n.name);
        else if (n.op === "ref") visit(n.value);
        else for (const parent of n.inputs || []) visit(parent);
      }
      visit(cfg.flow.output);
    } else if (cfg.desk)
      cfg.desk.sources.forEach((s) => append(s.value, s.name));
    else cfg.sources.forEach((s) => append(s));
    if (sources.length === desk.sources.length)
      return toast("没有新的订阅来源");
    applyData(sources, await retrieve(sources));
  }),
);
