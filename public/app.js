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
  if (v.approvalHost && ["preview", "publish", "update"].includes(action)) {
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
    (data.flow ? flowApproved : approved).add(host);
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
showStudio();
