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
  if (v.approvalHost && ["preview", "publish"].includes(action)) {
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
    approved.add(host);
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
    card.append(row);
    const actions = el("div", { className: "row" });
    actions.append(
      button("复制链接", () => copy(location.origin + "/s/" + token)),
      button("加载", async () => {
        load(await api("load", { token }));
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
