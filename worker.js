import { buildDesk } from "./desk.js";
import { executeFlow } from "./flow.js";
import { check, run } from "./engine.js";
const limit = 800000;
async function body(response) {
  const reader = response.body?.getReader();
  check(reader, "内容为空");
  let size = 0,
    text = "";
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.length;
      check(size <= limit, "内容超过 800 KB");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
}
class ApprovalRequired extends Error {
  constructor(host, index) {
    super(
      "来源 " +
        index +
        " 尚未授权域名 " +
        host +
        "，请刷新页面后重新运行并确认域名",
    );
    this.host = host;
  }
}

async function remote(source, index, config, env) {
  const label = "来源 " + index + "：";
  let url;
  try {
    url = new URL(source);
  } catch {
    throw Error(label + "订阅地址无效");
  }
  check(url.protocol === "https:", label + "只支持 HTTPS 地址");
  check(
    !url.username && !url.password && !url.port,
    label + "不支持内嵌用户名、密码或非 443 端口",
  );
  const host = url.hostname;
  check(
    host.length <= 253 &&
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) &&
      !/(^|\.)(localhost|internal|local|invalid|onion|test|arpa|home|lan)$/.test(
        host,
      ),
    label + "请使用公网域名",
  );
  const allowed = (env.ALLOWED_HOSTS || "")
    .toLowerCase()
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  if (allowed.length)
    check(
      allowed.includes(host),
      label + "域名不在管理员配置的 ALLOWED_HOSTS 中",
    );
  else if (
    !Array.isArray(config.trustedHosts) ||
    !config.trustedHosts.includes(host)
  )
    throw new ApprovalRequired(host, index);
  // Cloudflare cannot reliably route a Worker fetch back to the same service.
  if (env.SELF_HOST === host) {
    check(
      /^\/s\/[a-f0-9-]{36}$/.test(url.pathname),
      label + "请使用本站已发布的订阅链接",
    );
    const row = await env.DB.prepare(
      "SELECT content FROM releases WHERE token=?",
    )
      .bind(url.pathname.slice(3))
      .first();
    check(row, label + "本站订阅不存在或已撤销");
    return row.content;
  }
  const signal = AbortSignal.timeout(8000);
  let response;
  try {
    response = await fetch(url, { redirect: "manual", signal });
  } catch {
    throw Error(
      label +
        (signal.aborted
          ? "上游请求超时（8 秒）"
          : "无法连接上游，请检查域名和 TLS 证书"),
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw Error(
      label +
        (response.status >= 300 && response.status < 400
          ? "上游返回重定向，请填写最终 HTTPS 订阅地址"
          : "上游返回 HTTP " + response.status),
    );
  }
  try {
    const text = await body(response);
    check(text.trim(), "内容为空");
    return text;
  } catch (e) {
    throw Error(
      label +
        (signal.aborted
          ? "上游读取超时"
          : ["内容为空", "内容超过 800 KB"].includes(e.message)
            ? e.message
            : "读取上游内容失败"),
    );
  }
}
async function compile(config, env, inspect = false) {
  if (config.desk) {
    config.sources = config.desk.sources.map((s) => s.value);
    config.steps = [];
    config.groups = [];
  }
  if (config.flow) {
    const result = await executeFlow(config, (s, i) =>
      /^https?:\/\/\S+$/i.test(s) ? remote(s, i, config, env) : s,
    );
    check(
      new TextEncoder().encode(result.text).length <= limit,
      "输出超过 800 KB",
    );
    return result;
  }
  check(
    Array.isArray(config.sources) &&
      config.sources.length <= 12 &&
      config.steps.length <= 40 &&
      config.groups.length <= 40,
    "请检查流程规模",
  );
  const sources = [];
  for (const value of config.sources) {
    const s = value.trim();
    if (/^https?:\/\/\S+$/i.test(s)) {
      sources.push(await remote(s, sources.length + 1, config, env));
    } else sources.push(s);
    check(sources.reduce((a, b) => a + b.length, 0) <= limit, "总内容过大");
  }
  if (config.desk) {
    delete config.sources;
    delete config.steps;
    delete config.groups;
  }
  const result = config.desk
    ? await buildDesk(config, sources, inspect)
    : run(sources, config.steps, config.groups, config.target);
  if (inspect) return result;
  check(
    new TextEncoder().encode(result.text).length <= limit,
    "输出超过 800 KB",
  );
  return result;
}
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
const reply = (data, status = 200) => Response.json(data, { status, headers });
async function table(db) {
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS releases (token TEXT PRIMARY KEY, name TEXT, config TEXT, content TEXT, updated INTEGER, failed INTEGER DEFAULT 0)",
    )
    .run();
}
async function refresh(env, row) {
  try {
    const result = await compile(JSON.parse(row.config), env);
    await env.DB.prepare(
      "UPDATE releases SET content=?,updated=?,failed=0 WHERE token=? AND updated=?",
    )
      .bind(result.text, Date.now(), row.token, row.updated)
      .run();
  } catch {
    await env.DB.prepare(
      "UPDATE releases SET failed=1 WHERE token=? AND updated=?",
    )
      .bind(row.token, row.updated)
      .run();
    throw new Error("更新失败，已保留上次结果");
  }
}
async function route(request, env) {
  const { pathname } = new URL(request.url);
  const db = env.DB;
  if (request.method === "GET" && /^\/s\/[a-f0-9-]{36}$/.test(pathname)) {
    const row = await db
      .prepare("SELECT content FROM releases WHERE token=?")
      .bind(pathname.slice(3))
      .first();
    return row
      ? new Response(row.content, {
          headers: { ...headers, "content-type": "text/plain;charset=utf-8" },
        })
      : reply({}, 404);
  }
  if (request.method !== "POST" || !pathname.startsWith("/api/"))
    return reply({}, 404);
  if (
    !env.ADMIN_PASSWORD ||
    request.headers.get("Authorization") !== "Bearer " + env.ADMIN_PASSWORD
  )
    return reply({ error: "管理员密钥不正确或未设置" }, 401);
  const input = JSON.parse(await body(request));
  if (pathname === "/api/discover") {
    check(input.desk && !input.flow, "缺少订阅来源");
    return reply(await compile(input, env, true));
  }
  if (pathname === "/api/preview") return reply(await compile(input, env));
  if (pathname === "/api/draft" || pathname === "/api/save") {
    await db
      .prepare(
        "CREATE TABLE IF NOT EXISTS drafts (id TEXT PRIMARY KEY, config TEXT)",
      )
      .run();
    if (pathname === "/api/save") {
      check(Array.isArray(input.flow?.nodes), "画布无效");
      await db
        .prepare(
          "INSERT OR REPLACE INTO drafts(id,config) VALUES('workspace',?)",
        )
        .bind(JSON.stringify(input))
        .run();
      return reply({ ok: true });
    }
    const row = await db
      .prepare("SELECT config FROM drafts WHERE id='workspace'")
      .first();
    return reply(row ? JSON.parse(row.config) : {});
  }
  await table(db);
  if (pathname === "/api/update") {
    const { token, ...config } = input;
    const { text } = await compile(config, env);
    const result = await db
      .prepare(
        "UPDATE releases SET config=?,name=?,content=?,updated=?,failed=0 WHERE token=?",
      )
      .bind(
        JSON.stringify(config),
        String(config.name || "SubFlow").slice(0, 80),
        text,
        Date.now(),
        token,
      )
      .run();
    check(result.meta.changes, "原链接已撤销");
    return reply({ token });
  }
  if (pathname === "/api/publish") {
    const { text } = await compile(input, env),
      token = crypto.randomUUID();
    await db
      .prepare(
        "INSERT INTO releases(token,name,config,content,updated) VALUES(?,?,?,?,?)",
      )
      .bind(
        token,
        String(input.name || input.target).slice(0, 80),
        JSON.stringify(input),
        text,
        Date.now(),
      )
      .run();
    return reply({ token });
  }
  if (pathname === "/api/list")
    return reply(
      (
        await db
          .prepare(
            "SELECT name,token,updated,failed FROM releases ORDER BY updated DESC",
          )
          .all()
      ).results,
    );
  if (pathname === "/api/delete") {
    await db
      .prepare("DELETE FROM releases WHERE token=?")
      .bind(input.token)
      .run();
    return reply({});
  }
  const row = await db
    .prepare("SELECT config,token,updated FROM releases WHERE token=?")
    .bind(input.token)
    .first();
  if (!row) return reply({}, 404);
  if (pathname === "/api/load") return reply(JSON.parse(row.config));
  if (pathname === "/api/refresh") {
    await refresh(env, row);
    return reply({});
  }
  return reply({}, 404);
}
export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (e) {
      if (e instanceof ApprovalRequired)
        return reply({ error: e.message, approvalHost: e.host }, 400);
      return reply(
        {
          error: /^[\u4e00-\u9fff]/.test(e.message)
            ? e.message
            : "操作失败，请检查输入、配置或 D1 绑定",
        },
        400,
      );
    }
  },
  async scheduled(event, env) {
    await table(env.DB);
    const rows = await env.DB.prepare(
      "SELECT config,token,updated FROM releases WHERE instr(config,?)>0 ORDER BY updated LIMIT 20",
    )
      .bind("https://")
      .all();
    for (const row of rows.results)
      try {
        await refresh(env, row);
      } catch {}
  },
};
