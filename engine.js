import { parse, stringify } from "yaml";
export function encode(s) {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 8192)
    bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(bin);
}
function decode(s) {
  return new TextDecoder("utf-8", { fatal: true }).decode(
    Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
      c.charCodeAt(0),
    ),
  );
}
export function check(ok, message) {
  if (!ok) throw new Error(message);
}
function only(obj, list) {
  for (const k of Object.keys(obj))
    check(list.includes(k), "目标不支持字段 " + k + "，请检查原始配置");
}
const supported = [
  "ss",
  "vmess",
  "vless",
  "trojan",
  "hysteria2",
  "http",
  "socks5",
];
const base = ["type", "server", "port", "name"];
function auth(t) {
  return t === "vmess" || t === "vless" ? "uuid" : "password";
}
function fields(t) {
  return [
    ...base,
    ...({
      ss: ["cipher", "password"],
      vmess: ["uuid", "cipher", "alterId"],
      vless: ["uuid"],
      http: ["username", "password"],
      socks5: ["username", "password"],
    }[t] || ["password"]),
  ];
}
function normalize(n) {
  check(n && supported.includes(n.type), "未支持的节点协议");
  check(
    typeof n.server === "string" && n.server && !/[\s/?#@\[\]]/.test(n.server),
    "服务器无效",
  );
  n.port = Number(n.port);
  check(Number.isInteger(n.port) && n.port > 0 && n.port <= 65535, "端口无效");
  n.name = String(n.name || n.server);
  if (!["http", "socks5"].includes(n.type))
    check(
      typeof n[auth(n.type)] === "string" && n[auth(n.type)],
      "缺少认证字段",
    );
  if (n.type === "ss") check(n.cipher, "缺少加密方式");
  if (n.type === "vmess") {
    n.cipher ??= "auto";
    n.alterId ??= 0;
  }
  return n;
}
function uri(line) {
  if (line.startsWith("vmess://")) {
    const v = JSON.parse(decode(line.slice(8)));
    only(v, [
      "v",
      "ps",
      "add",
      "port",
      "id",
      "aid",
      "scy",
      "net",
      "type",
      "host",
      "path",
      "tls",
      "sni",
      "alpn",
      "fp",
    ]);
    check(!v.type || v.type === "none", "不支持 VMess 伪装");
    check(!v.tls || ["none", "tls"].includes(v.tls), "TLS 类型不支持");
    const n = {
      type: "vmess",
      name: v.ps,
      server: v.add,
      port: v.port,
      uuid: v.id,
      alterId: Number(v.aid || 0),
      cipher: v.scy || "auto",
    };
    if (v.tls === "tls") n.tls = true;
    if (v.sni) n.servername = v.sni;
    if (v.fp) n["client-fingerprint"] = v.fp;
    if (v.alpn) n.alpn = v.alpn.split(",");
    return transport(n, v.net, v.path, v.host);
  }
  if (line.startsWith("ss://") && !line.split("#")[0].includes("@")) {
    const [data, tag = ""] = line.slice(5).split("#"),
      raw = decode(data),
      at = raw.lastIndexOf("@");
    check(at > 0, "SS 地址无效");
    line =
      "ss://" + encode(raw.slice(0, at)) + "@" + raw.slice(at + 1) + "#" + tag;
  }
  const u = new URL(line),
    type = u.protocol.slice(0, -1).replace(/^hy2$/, "hysteria2");
  const n = {
    type,
    name: decodeURIComponent(u.hash.slice(1)),
    server: u.hostname.replace(/^\[|\]$/g, ""),
    port: u.port,
  };
  const user = decodeURIComponent(u.username),
    q = Object.fromEntries(u.searchParams);
  check(!u.password || type === "ss", "用户名格式错误");
  if (type === "ss") {
    only(q, []);
    const s = u.password
        ? user + ":" + decodeURIComponent(u.password)
        : decode(user),
      i = s.indexOf(":");
    check(i > 0, "SS 凭据无效");
    n.cipher = s.slice(0, i);
    n.password = s.slice(i + 1);
    return n;
  }
  check(["trojan", "vless", "hysteria2"].includes(type), "不支持该链接协议");
  n[auth(type)] = user;
  only(
    q,
    type === "hysteria2"
      ? ["sni", "insecure", "alpn"]
      : [
          "sni",
          "security",
          "flow",
          "fp",
          "type",
          "host",
          "path",
          "alpn",
          "pbk",
          "sid",
          "encryption",
          "serviceName",
          "allowInsecure",
        ],
  );
  check(!q.encryption || q.encryption === "none", "不支持此加密方式");
  check(type === "vless" || (!q.flow && !q.pbk && !q.sid), "协议参数不匹配");
  check(type !== "trojan" || q.security !== "none", "Trojan 需要 TLS");
  if (q.sni) n[type === "vless" ? "servername" : "sni"] = q.sni;
  if (q.insecure === "1" || q.allowInsecure === "1")
    n["skip-cert-verify"] = true;
  if (q.alpn) n.alpn = q.alpn.split(",");
  if (q.fp) n["client-fingerprint"] = q.fp;
  if (q.flow) n.flow = q.flow;
  check(
    !q.security || ["none", "tls", "reality"].includes(q.security),
    "安全类型不支持",
  );
  if (type === "vless" && ["tls", "reality"].includes(q.security)) n.tls = true;
  if (q.security === "reality") {
    check(type === "vless" && q.pbk, "Reality 参数错误");
    n["reality-opts"] = { "public-key": q.pbk, "short-id": q.sid || "" };
  }
  return transport(n, q.type, q.path, q.host, q.serviceName);
}
function transport(n, t, path, host, service) {
  if (t === "ws") {
    n.network = t;
    n["ws-opts"] = {
      path: path || "/",
      ...(host ? { headers: { Host: host } } : {}),
    };
  } else if (t === "grpc") {
    n.network = t;
    n["grpc-opts"] = { "grpc-service-name": service || path || "" };
  } else check(!t || t === "tcp", "不支持此传输方式");
  return n;
}
function fromSing(v) {
  const {
    type,
    tag,
    server,
    server_port,
    method,
    security,
    alter_id,
    tls,
    transport: tr,
    ...rest
  } = v;
  const n = {
    name: tag,
    server,
    port: server_port,
    type: { shadowsocks: "ss", socks: "socks5" }[type] || type,
    ...rest,
  };
  only(n, [...fields(n.type), ...(type === "vless" ? ["flow"] : [])]);
  if (type === "shadowsocks") n.cipher = method;
  if (type === "vmess") {
    n.cipher = security;
    n.alterId = alter_id;
  }
  if (tls) {
    only(tls, [
      "enabled",
      "server_name",
      "insecure",
      "alpn",
      "utls",
      "reality",
    ]);
    if (tls.utls) {
      only(tls.utls, ["enabled", "fingerprint"]);
      if (tls.utls.enabled)
        n["client-fingerprint"] = tls.utls.fingerprint || "chrome";
    }
    if (tls.reality) {
      only(tls.reality, ["enabled", "public_key", "short_id"]);
      if (tls.reality.enabled) {
        check(tls.enabled && tls.reality.public_key, "Reality 需要 TLS 和公钥");
        n["reality-opts"] = {
          "public-key": tls.reality.public_key,
          "short-id": tls.reality.short_id || "",
        };
      }
    }
    if (tls.enabled) n.tls = true;
    if (tls.server_name)
      n[["vmess", "vless"].includes(type) ? "servername" : "sni"] =
        tls.server_name;
    if (tls.insecure) n["skip-cert-verify"] = true;
    if (tls.alpn) n.alpn = tls.alpn;
  }
  if (["trojan", "hysteria2"].includes(type)) {
    check(n.tls, "需要 TLS");
    delete n.tls;
  }
  if (tr) {
    only(tr, ["type", "path", "headers", "service_name"]);
    only(tr.headers || {}, ["Host"]);
    transport(n, tr.type, tr.path, tr.headers?.Host, tr.service_name);
  }
  return n;
}
export function read(text) {
  let s = text.trim();
  check(s, "来源为空");
  if (/^[a-zA-Z0-9+/=_\s-]+$/.test(s)) s = decode(s).trim();
  let nodes, kind;
  if (/^[\w+-]+:\/\//.test(s)) {
    kind = "URI";
    nodes = s
      .split(/\r?\n/)
      .filter((x) => x.trim())
      .map((x) => uri(x.trim()));
  } else {
    const v = parse(s, { maxAliasCount: 20, merge: true });
    if (v?.proxies) {
      kind = "Clash";
      nodes = v.proxies;
    } else if (v?.outbounds) {
      kind = "sing-box";
      nodes = v.outbounds.map(fromSing);
    } else if (v?.servers) {
      kind = "SIP008";
      nodes = v.servers.map((x) => {
        only(x, [
          "server",
          "server_port",
          "method",
          "password",
          "remarks",
          "id",
          "plugin",
          "plugin_opts",
        ]);
        check(!x.plugin && !x.plugin_opts, "不支持 SS 插件");
        return {
          type: "ss",
          name: x.remarks,
          server: x.server,
          port: x.server_port,
          cipher: x.method,
          password: x.password,
        };
      });
    }
  }
  check(Array.isArray(nodes) && nodes.length, "没有可识别的节点");
  return { kind, nodes: nodes.map((n) => normalize({ ...n })) };
}
function extras(n) {
  only(n, [
    ...fields(n.type),
    "tls",
    "network",
    "ws-opts",
    "grpc-opts",
    "servername",
    "sni",
    "skip-cert-verify",
    "alpn",
    "client-fingerprint",
    "flow",
    "reality-opts",
  ]);
  const w = n["ws-opts"],
    g = n["grpc-opts"],
    r = n["reality-opts"];
  only(w || {}, ["path", "headers"]);
  only(w?.headers || {}, ["Host"]);
  only(g || {}, ["grpc-service-name"]);
  only(r || {}, ["public-key", "short-id"]);
  check(
    ["tcp", "ws", "grpc"].includes(n.network || "tcp") &&
      (!w || n.network === "ws") &&
      (!g || n.network === "grpc"),
    "传输配置不兼容",
  );
  return {
    w,
    g,
    r,
    sni: n.servername || n.sni,
    fp: n["client-fingerprint"],
    insecure: n["skip-cert-verify"],
  };
}
function link(n) {
  const { w, g, r, sni, fp, insecure } = extras(n);
  const end =
    "@" +
    (n.server.includes(":") ? "[" + n.server + "]" : n.server) +
    ":" +
    n.port +
    "#" +
    encodeURIComponent(n.name);
  if (n.type === "ss") {
    only(n, fields("ss"));
    return (
      "ss://" +
      encode(n.cipher + ":" + n.password)
        .replaceAll("/", "_")
        .replaceAll("+", "-")
        .replace(/=+$/, "") +
      end
    );
  }
  if (n.type === "vmess") {
    check(!insecure && !r && !n.flow, "VMess 参数不兼容");
    return (
      "vmess://" +
      encode(
        JSON.stringify({
          v: "2",
          ps: n.name,
          add: n.server,
          port: String(n.port),
          id: n.uuid,
          aid: String(n.alterId),
          scy: n.cipher,
          net: n.network || "tcp",
          type: "none",
          tls: n.tls ? "tls" : "",
          host: w?.headers?.Host,
          path: w?.path || g?.["grpc-service-name"],
          sni,
          fp,
          alpn: n.alpn?.join(","),
        }),
      )
    );
  }
  check(["vless", "trojan", "hysteria2"].includes(n.type), "没有对应 URI 输出");
  const q = new URLSearchParams();
  if (n.type === "vless") {
    q.set("encryption", "none");
    q.set("security", r ? "reality" : n.tls ? "tls" : "none");
  }
  for (const [k, v] of Object.entries({
    sni,
    fp,
    flow: n.flow,
    type: n.network,
    path: w?.path,
    host: w?.headers?.Host,
    serviceName: g?.["grpc-service-name"],
    pbk: r?.["public-key"],
    sid: r?.["short-id"],
    alpn: n.alpn?.join(","),
  }))
    if (v) q.set(k, v);
  if (insecure)
    q.set(n.type === "hysteria2" ? "insecure" : "allowInsecure", "1");
  return (
    n.type +
    "://" +
    encodeURIComponent(n[auth(n.type)]) +
    end.replace("#", (q.size ? "?" + q : "") + "#")
  );
}
function sing(n) {
  const { w, g, r, sni, fp, insecure } = extras(n);
  const v = {
    type: { ss: "shadowsocks", socks5: "socks" }[n.type] || n.type,
    tag: n.name,
    server: n.server,
    server_port: n.port,
    uuid: n.uuid,
    username: n.username,
    password: n.password,
    flow: n.flow,
  };
  if (n.type === "vmess") {
    v.security = n.cipher;
    v.alter_id = n.alterId;
  }
  if (n.type === "ss") v.method = n.cipher;
  if (n.tls || ["trojan", "hysteria2"].includes(n.type))
    v.tls = {
      enabled: true,
      server_name: sni,
      insecure,
      alpn: n.alpn,
      utls: fp ? { enabled: true, fingerprint: fp } : undefined,
      reality: r
        ? {
            enabled: true,
            public_key: r["public-key"],
            short_id: r["short-id"],
          }
        : undefined,
    };
  if (n.network === "ws")
    v.transport = { type: "ws", path: w?.path, headers: w?.headers };
  if (n.network === "grpc")
    v.transport = { type: "grpc", service_name: g?.["grpc-service-name"] };
  return v;
}
function stable(v) {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, stable(v[k])]),
    );
  return v;
}
function topology(nodes, groups, target) {
  const names = new Set(nodes.map((n) => n.name));
  const strategies = [];
  const exits = [];
  check(
    !nodes.some((n) => n["dialer-proxy"]),
    "导入节点包含已有代理关系，请使用源码编辑",
  );
  check(
    !groups.length || target === "mihomo",
    "当前仅 Mihomo 完整配置可保留代理拓扑",
  );
  for (const { name, type, members } of groups) {
    check(
      name &&
        name.trim() === name &&
        !names.has(name) &&
        !["DIRECT", "REJECT", "GLOBAL"].includes(name) &&
        !name.includes(","),
      "策略名称无效或重复",
    );
    check(
      members.length <= 500 &&
        members.length &&
        members.every((m) => names.has(m)),
      "请按顺序引用已有节点或策略组",
    );
    if (type === "chain") {
      check(
        members.length >= 2 && new Set(members).size === members.length,
        "链需要至少两个不同节点",
      );
      let previous = members[0];
      for (let i = 1; i < members.length; i++) {
        const node = nodes.find((n) => n.name === members[i]);
        check(node, "中转和出口必须是具体节点");
        const next = i === members.length - 1 ? name : name + " · " + i;
        check(!names.has(next), "链名称冲突");
        nodes.push({ ...node, name: next, "dialer-proxy": previous });
        names.add(next);
        previous = next;
      }
    } else {
      check(
        ["select", "url-test", "fallback", "load-balance"].includes(type),
        "未知策略",
      );
      strategies.push({
        name,
        type,
        proxies: members,
        ...(type === "select"
          ? {}
          : { url: "https://www.gstatic.com/generate_204", interval: 300 }),
      });
      names.add(name);
    }
    exits.push(name);
  }
  return strategies;
}
export function run(sources, steps = [], groups = [], target = "mihomo") {
  const reports = [];
  let nodes = [];
  sources.forEach((s, i) => {
    try {
      const r = read(s);
      nodes.push(...r.nodes);
      reports.push(r.kind + " · " + r.nodes.length);
    } catch (e) {
      throw new Error(
        "来源 " +
          (i + 1) +
          "：" +
          (e.message.startsWith("目标不支持字段")
            ? "存在未适配字段"
            : "格式、协议或参数不受支持，请检查节点"),
      );
    }
  });
  return render(transform(nodes, steps, reports), groups, target, reports);
}
export function transform(nodes, steps, reports) {
  check(nodes.length <= 3000, "最多 3000 个节点");
  for (const { op, value = "" } of steps) {
    if (op === "unique") {
      const seen = new Set();
      nodes = nodes.filter(({ name, ...rest }) => {
        const key = JSON.stringify(stable(rest));
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    } else if (op === "sort")
      nodes.sort((a, b) => a.name.localeCompare(b.name, "zh"));
    else if (op === "prefix") nodes.forEach((n) => (n.name = value + n.name));
    else if (op === "include" || op === "exclude") {
      if (value)
        nodes = nodes.filter(
          (n) => n.name.includes(value) === (op === "include"),
        );
    } else if (op === "rename") {
      const [a, b = ""] = value.split("=>");
      if (a) nodes.forEach((n) => (n.name = n.name.replaceAll(a, () => b)));
    } else throw new Error("未知处理步骤");
    reports.push(op + " · " + nodes.length);
  }
  return nodes;
}
export function render(
  nodes,
  groups,
  target,
  reports,
  routes = [],
  defaultTo = null,
) {
  check(nodes.length, "没有可输出的节点，请填写来源或检查过滤条件");
  const used = new Set(["DIRECT", "REJECT", "GLOBAL"]);
  for (const n of nodes) {
    const label = n.name;
    let i = 1;
    while (used.has(n.name)) n.name = label + " " + ++i;
    used.add(n.name);
  }
  const labels = nodes.map((n) => n.name);
  check(
    !groups.length ||
      nodes.every((n) => n.name.trim() === n.name && !/[\r\n]/.test(n.name)),
    "请先清理节点名称中的空白符",
  );
  const policies = topology(nodes, groups, target);
  let text;
  if (target === "mihomo") {
    if (!groups.length || defaultTo === "") {
      for (const n of nodes) used.add(n.name);
      for (const g of groups) used.add(g.name);
      let name = "SubFlow";
      while (used.has(name)) name += "+";
      if (defaultTo === "") defaultTo = name;
      policies.push({
        name,
        type: "select",
        proxies: [...labels, ...groups.map((g) => g.name)],
      });
    }
    text = stringify(
      {
        proxies: nodes,
        "proxy-groups": policies,
        rules: [
          ...routes,
          "MATCH," + (defaultTo || groups.at(-1)?.name || policies[0].name),
        ],
      },
      { lineWidth: 0 },
    );
  } else if (target === "clash") {
    check(
      nodes.every(
        (n) =>
          ["ss", "vmess", "trojan", "http", "socks5"].includes(n.type) &&
          !n["reality-opts"],
      ),
      "传统 Clash 不兼容，请选择 Mihomo",
    );
    text = stringify({ proxies: nodes }, { lineWidth: 0 });
  } else if (target === "singbox")
    text = JSON.stringify({ outbounds: nodes.map(sing) }, null, 2);
  else if (target === "sip008")
    text = JSON.stringify(
      {
        version: 1,
        servers: nodes.map((n) => {
          check(n.type === "ss", "SIP008 只支持 SS");
          only(n, fields("ss"));
          return {
            remarks: n.name,
            server: n.server,
            server_port: n.port,
            method: n.cipher,
            password: n.password,
          };
        }),
      },
      null,
      2,
    );
  else if (target === "base64" || target === "uri") {
    text = nodes.map(link).join("\n");
    if (target === "base64") text = encode(text);
  } else throw new Error("未知输出格式");
  return { text, reports, labels };
}
