# SubFlow

面向个人的 Cloudflare Workers 订阅转换器。管理界面使用原生 JavaScript，Worker 处理配置，D1 保存发布记录。代理流量由客户端处理。

## 快速体验

使用 Node.js 22.12+（本地测试版本 24）和 npm。在项目根目录执行以下命令。

```sh
npm ci
printf 'ADMIN_PASSWORD=%s\n' "$(openssl rand -hex 32)" > .dev.vars
npm run dev
```

打开本地开发地址，选择「载入示例 → 运行转换」，在对话框输入本机 .dev.vars 中的密钥值。示例域名和凭据仅用于演示。管理密钥只存于页面内存。

- 每个来源填写一份完整订阅或单个 HTTPS 地址。也可导入多个文件，或通过表单生成可继续编辑的节点。
- 按顺序应用去重、包含、排除、前缀、替换和排序。拖动手柄或点 ↑ 调整步骤。去重比较除名称外的全部字段。
- 代理链从入口写到出口，每行一个处理后的节点名。第一跳也可引用前面定义的组，其余跳使用具体节点。并行策略可引用已定义的链。最后一行策略决定默认出口。避免使用重名节点，自动编号会随来源顺序变化。
- 发布会创建一个独立快照及随机订阅地址。加载可以恢复该工作流，重新发布创建新链接。刷新沿用旧链接，失败时保留旧内容。撤销会删除对应配置和快照。

## 当前格式范围

| 格式 | 读取 | 生成 |
| --- | --- | --- |
| Clash / Mihomo YAML | proxies 节点 | Clash 节点列表或 Mihomo 节点、策略组和 MATCH 规则 |
| URI / V2Ray Base64 | 常见分享链接 | 常见分享链接 |
| sing-box JSON | 部分 outbounds | 出站配置片段 |
| SIP008 | 无插件 SS | 无插件 SS |

支持 SS、VMess、VLESS、Trojan、Hysteria2 的部分参数，HTTP / SOCKS5 仅支持部分结构化格式。VLESS 包含常用 WS、gRPC、TLS 和 Reality 参数。Mihomo 支持代理链、手选、测速、负载均衡、故障转移。其他目标遇到自定义拓扑会拒绝生成。

输入解析只提取节点，原有策略、规则、DNS 等不会继承。完整客户端配置请保留原文件。未做所有协议字段或各客户端版本的验证，使用前检查预览和实际出口。当前每次转换一个目标，尚无多画布、组件库、持久覆盖、完整源码编辑器、自适应链接或 Surge / Loon / Quantumult X 等专用适配器。[设计目标](DESIGN.md)

## 部署到 Cloudflare

1. 运行 `npx wrangler login` 和 `npx wrangler d1 create subflow`。把 wrangler.jsonc 中全零的 database_id 替换为新库 ID，保留 DB 绑定。表在首次管理操作时创建。
2. 运行 `npm run deploy`，再用 `npx wrangler secret put ADMIN_PASSWORD` 交互输入独立的高强度随机十六进制密钥。未配置时管理接口拒绝请求。
3. 未设置 ALLOWED_HOSTS 时，管理员首次运行或发布需在页面确认每个来源域名。授权仅保留在当前工作流，发布后随配置保存。若要固定域名范围，使用 `npx wrangler secret put ALLOWED_HOSTS` 设置逗号分隔的域名。设置后仅允许清单内的域名，页面无法追加。只支持 HTTPS 公网域名和默认端口，不跟随跳转。
4. 在部署地址运行示例。真实订阅只交给自己控制的实例。不要将 .dev.vars、订阅地址、节点或生成内容提交到仓库。

**隐私与限制** 管理页面静态资源公开，操作需要密钥。发布链接持有者可以读取输出中的全部节点凭据。D1 中保存来源、凭据、链接令牌和内容，未加应用层加密。请限制数据库和日志访问，避免记录请求路径。建议增加平台限流。单次最多 12 个来源、3000 个输入节点，请求与输出各限 800 KB。定时任务每 6 小时尝试刷新最多 20 条包含 HTTPS 地址的记录，受 Worker 运行预算约束。大规模部署尚未验证。

## 验证

```sh
npm test
npm run check
# 在另一个终端中启动本地 Worker 后运行
set -a
. ./.dev.vars
set +a
node scripts/smoke.js
```

集成检查只访问本机，创建并撤销临时发布。测试使用虚构数据，不连接实际代理。

可选变量 SELF_HOST 填写本站域名（不含协议和路径）。引用本站 /s/ 发布时直接读取对应快照。fixtures/demo.txt 只含虚构测试节点。
