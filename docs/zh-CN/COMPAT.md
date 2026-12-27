# Clash / Mihomo 兼容矩阵与浏览器能力边界

[English](../COMPAT.md)

> 对照版本：Mihomo 文档（MetaCubeX/Meta-Docs，2026-11-15）。
> 本文是设计稿；M1 起矩阵部分由 `core/capability` 能力注册表自动生成，避免与代码不一致。

---

## 1. 浏览器扩展能做什么

### 1.1 能做

- 为每个请求选择出口：`DIRECT`，或 HTTP / HTTPS / SOCKS5 代理服务器；
- 给 HTTP / HTTPS 代理提供用户名密码（`webRequest.onAuthRequired`）；Firefox 还能给 SOCKS5 提供；
- 按域名、IP、端口（http 请求还有完整 URL）做规则匹配：Chromium 用 PAC，Firefox 用 `proxy.onRequest`；
- 观察请求（日志）、改请求头（declarativeNetRequest）、向页面注入脚本（时区、语言）、修改浏览器隐私设置（WebRTC）。

### 1.2 做不到，因此不做

| 需求 | 原因 |
|---|---|
| ss / ssr / vmess / vless / trojan / hysteria / hysteria2 / tuic / wireguard / snell / mieru / anytls / ssh 等协议 | 扩展不能开原始 TCP/UDP 连接、不能监听本地端口、拿不到浏览器流量的字节流；浏览器只认 HTTP / HTTPS / SOCKS 代理 |
| UDP、QUIC 转发 | 同上 |
| DNS 设置、Hosts 映射、fake-ip | 扩展控制不了浏览器的解析器 |
| 代理链（`relay`、`dialer-proxy`） | 浏览器每个请求只能连一个代理 |
| MITM、改响应体、脚本改写 | MV3 不允许改响应体 |
| `PROCESS-NAME`、`SRC-IP-CIDR`、`IN-PORT` 等规则 | 浏览器里没有这些信息 |
| `skip-cert-verify`、`sni`、`fingerprint`、自定义 `headers` | 浏览器到代理这一段的 TLS 和请求头不受扩展控制 |

### 1.3 WASM 能不能补上？

不能。障碍不在“用什么语言实现协议”，而在“扩展拿不到流量”：

- MV3 扩展没有套接字 API（`chrome.sockets` 只给已经淘汰的 Chrome Apps）；
- 扩展不能当本地代理服务器（不能监听端口）；
- `chrome.proxy` 只能把请求交给浏览器认识的代理，扩展里的 JS / WASM 无法插在中间做加解密；
- WebSocket / WebTransport 只能和支持它们的服务端通信，网页的普通流量不会经过它们。

其他可能用到 WASM 的地方都有纯 JS 方案：mrs 规则集的 zstd 解压已用 JS 实现，geosite / MMDB 解析和正则引擎也可以用 JS，所以不引入 WASM（[ADR-001](../DECISIONS.md#adr-001)、[ADR-028](../DECISIONS.md#adr-028)）。

### 1.4 更好的办法（不破坏“纯扩展”）

1. **让节点本身提供 HTTPS 代理（推荐）**。浏览器原生支持“HTTPS 代理”：浏览器到代理这一段走 TLS，并带用户名密码，既加密又不需要任何本地程序。mihomo 的 `http` / `mixed` 入站支持 `certificate` / `private-key`，可以在自己的服务器上用 mihomo（或 sing-box、Caddy forwardproxy 等）把订阅节点转成一个 HTTPS 代理入口，再在 ProxyHelper 里填成 `type: http` + `tls: true`。
2. **本机已经在运行 Clash / Mihomo**：把它当成一个普通节点即可——`type: http, server: 127.0.0.1, port: 7890`（它的 mixed-port）。分流可以在扩展里做，也可以交给内核。
3. （待确认）**外部内核联动**：通过 external-controller API 在扩展里切换内核的节点、查看延迟，ss / vmess 节点也能用（流量由内核处理）。这属于“控制别的程序”，默认不做，见 [PLAN §7 Q4](../PLAN.md)。

---

## 2. 配置互通约定

- 字段名、结构、取值与 mihomo 一致；导入时未知字段原样保留，导出时原样写回。
- 扩展专属内容只放在顶层 `x-proxyhelper`。已核实：mihomo 的 `config.UnmarshalRawConfig` 使用 `go.yaml.in/yaml/v3` 的非严格 `yaml.Unmarshal`，未知顶层键会被忽略，所以导出的文件可以直接交给 mihomo。
- 支持 YAML 锚点 `&`、别名 `*`、合并键 `<<`（mihomo 配置的常见写法）；导出时展开成普通结构。
- 订阅原文按原样保存（含注释）；用户改动保存在覆写层，订阅更新不会冲掉它们。

示例（mihomo 可直接加载）：

```yaml
mode: rule
proxies:
  - name: HK-01
    type: http
    server: hk.example.com
    port: 443
    tls: true              # → 浏览器 HTTPS 代理
    username: alice
    password: secret
  - name: US-SOCKS
    type: socks5
    server: us.example.com
    port: 1080
  - name: JP-VMESS         # 浏览器不可用：保留、标灰
    type: vmess
    server: jp.example.com
    port: 443
    uuid: 00000000-0000-0000-0000-000000000000
    alterId: 0
    cipher: auto

proxy-groups:
  - name: PROXY
    type: select
    proxies: [自动选择, HK-01, US-SOCKS, JP-VMESS]
  - name: 自动选择
    type: url-test
    proxies: [HK-01, US-SOCKS]
    url: http://www.gstatic.com/generate_204
    interval: 300
    tolerance: 50

rule-providers:
  gfw:
    type: http
    behavior: domain
    format: text
    url: https://cdn.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/gfw.list
    interval: 86400

rules:
  - DOMAIN-SUFFIX,openai.com,PROXY
  - RULE-SET,gfw,PROXY
  - GEOIP,CN,DIRECT,no-resolve
  - MATCH,DIRECT

x-proxyhelper:              # mihomo 忽略此段
  version: 1
  primary-group: PROXY      # 主策略组：popup 默认展示、身份跟随它的出口
  empty-group: reject       # 策略组没有浏览器可用节点时：reject | direct
  dns:
    local-resolve: false    # true = 允许 PAC 本地解析域名以匹配 IP 规则
  bypass: ["<local>", "*.lan", "192.168.0.0/16"]
  geodata:
    base-url: https://cdn.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo
  identity:
    default: auto           # auto = 跟随出口节点；off = 不伪装
    bindings:
      - match: "(?i)香港|\\bHK\\b|🇭🇰"
        timezone: Asia/Hong_Kong
        locale: zh-HK
      - name: US-SOCKS
        timezone: America/Los_Angeles
        locale: en-US
  webrtc:
    policy: disable_non_proxied_udp
    when: proxied           # proxied | always | never
```

### 2.1 SwitchyOmega 与 ZeroOmega 的备份

“导入本地配置”也能读取 SwitchyOmega 2 和 ZeroOmega 的备份文件（`OmegaOptions.bak`），并转换成普通的 Clash YAML，见 [ADR-025](../DECISIONS.md#adr-025)。

| 备份中的内容 | 转换结果 |
|---|---|
| 代理服务器情景模式 | 一个节点，包含用户名和密码。如果为不同协议设置了不同的服务器，规则使用 HTTPS 网站对应的那一个。SOCKS4 没有对应类型 |
| 自动切换模式 | 单独的一份配置。被其他自动切换模式引用的，会在引用处展开 |
| 虚情景模式 | `select` 策略组，默认选中它原来的目标 |
| 域名通配符 | `DOMAIN`、`DOMAIN-SUFFIX` 或 `DOMAIN-WILDCARD`。`*.example.com` 包含 `example.com`，`**.example.com` 不包含。`192.168.*` 这样的地址变成 `IP-CIDR` |
| 域名正则、IP、域名层级 | `DOMAIN-REGEX`，以及带 `no-resolve` 的 `IP-CIDR` |
| 关键字 | 只匹配 80 端口的 `DOMAIN-KEYWORD`，因为原条件不作用于 HTTPS |
| 网址通配符 | 没有限定路径时可以转换，如 `*://*.example.com/*`；协议会变成端口条件 |
| 网址正则、时间、星期 | 不导入，但会列出来，并在配置的原位置留下注释 |
| 规则列表（AutoProxy 或 SwitchyOmega 格式） | 使用备份里保存的内容，之后不再更新。GFW 列表换成会自动更新的 `GEOSITE,gfw` |
| 不代理的地址列表 | `x-proxyhelper.bypass`，只保留所有在用代理都有的条目。这里的 `*.example.com` 包含 `example.com` |
| PAC 情景模式 | 不转换。对应的策略组会先拦截它的网站，直到你选择出口 |

界面设置、快捷键和同步选项不会导入。

---

## 3. 兼容矩阵

图例：✅ 支持　⚠️ 部分支持　⏭ 忽略（导入保留、导出写回、运行时不起作用）　❌ 不支持（保留并在界面标灰）　⏳ 计划中

下面 3.1–3.8 的表格由能力注册表（`packages/core/src/capability/registry.ts`）生成：改能力时只改注册表，再运行 `pnpm compat`。

<!-- capability-matrix:start（由 pnpm compat 生成，请勿手改） -->

### 3.1 顶层字段

| 字段 | Chromium | Firefox | 说明 |
|---|---|---|---|
| `mode` | ✅ | ✅ | rule / global / direct；扩展另有“关闭”（交还给系统代理设置） |
| `proxies`、`proxy-groups`、`rules`、`rule-providers`、`proxy-providers` | ✅ | ✅ |  |
| `sub-rules` | ⏳ | ⏳ |  |
| `global-ua` | ⚠️ | ⚠️ | 用作订阅、规则集下载的 User-Agent，默认 `clash.meta` |
| `x-proxyhelper` | ✅ | ✅ | ProxyHelper 专属设置，mihomo 会忽略 |
| `geox-url / geodata-mode / geo-auto-update` | ⏭ | ⏭ | GEOSITE / GEOIP 改用 meta-rules-dat 的分类文本列表，地址见 `x-proxyhelper.geodata` |
| `port / mixed-port / allow-lan / dns / tun / sniffer / listeners / external-controller 等` | ⏭ | ⏭ | 内核或系统层设置 |

### 3.2 代理类型

| `type` | Chromium | Firefox | 说明 |
|---|---|---|---|
| `http` | ✅ | ✅ | `tls: true` 时为浏览器的 HTTPS 代理，代理证书必须被系统信任（无法跳过校验） |
| `socks5` | ⚠️ | ⚠️ | Chromium：不支持用户名密码（S5 实测：握手只提供“无认证”方式）与 `tls`；域名交给代理解析；Firefox：支持用户名密码与远端 DNS；不支持 `tls` |
| `direct` | ✅ | ✅ | 等同 DIRECT |
| `dns`、`rematch` | ❌ | ❌ | 内核内部用途 |
| `ss`、`ssr`、`vmess`、`vless`、`trojan`、`hysteria`、`hysteria2`、`tuic`、`wireguard`、`snell`、`mieru`、`anytls`、`ssh`、`sudoku`、`masque`、`openvpn`、`tailscale`、`zerotier`、`easytier`、`trusttunnel`、`shadowquic` | ❌ | ❌ | 需要自定义协议，浏览器扩展无法实现（COMPAT §1.2） |

### 3.3 代理字段

| 字段 | Chromium | Firefox | 说明 |
|---|---|---|---|
| `name`、`type`、`port` | ✅ | ✅ |  |
| `server` | ✅ | ✅ | IPv6 地址输出时自动加方括号 |
| `username`、`password` | ⚠️ | ✅ | Chromium：http / https 支持；代理要按标准回 407，浏览器才会发送；Firefox：http / https / socks5 均支持，连接时直接带上（[ADR-023](../DECISIONS.md#adr-023)）。`server` 和 `port` 都相同的节点同一时间只能用一个账号（[ADR-026](../DECISIONS.md#adr-026)） |
| `tls` | ✅ | ✅ | 仅对 http 有意义 |
| `skip-cert-verify`、`name-cert-verify`、`sni`、`fingerprint` | ⏭ | ⏭ | 浏览器自己校验代理证书 |
| `headers` | ⏭ | ⏭ | 无法给 CONNECT 加自定义头 |
| `udp`、`ip-version`、`tfo`、`mptcp`、`interface-name`、`routing-mark`、`smux` | ⏭ | ⏭ |  |
| `dialer-proxy` | ❌ | ❌ | 浏览器不能链式代理 |

### 3.4 策略组

| `type` | Chromium | Firefox | 说明 |
|---|---|---|---|
| `select` | ✅ | ✅ | 选择按“配置 + 组名”记住 |
| `url-test` | ✅ | ✅ | 扩展内测速；输出“最优; 次优; …”故障切换列表（比 mihomo 多一层兜底） |
| `fallback` | ✅ | ✅ | 存活优先；浏览器原生按顺序故障切换 |
| `load-balance` | ⚠️ | ⚠️ | 只支持 consistent-hashing（按主域名哈希）；round-robin、sticky-sessions 降级为 consistent-hashing 并提示（PAC 不能有状态） |
| `relay` | ❌ | ❌ | mihomo 已弃用；浏览器不能链式代理 |

| 字段 | Chromium | Firefox | 说明 |
|---|---|---|---|
| `proxies`、`use`、`include-all`、`include-all-proxies`、`include-all-providers`、`exclude-type`、`interval`、`lazy`、`timeout`、`tolerance`、`default-selected` | ✅ | ✅ |  |
| `filter`、`exclude-filter` | ✅ | ✅ | Go 正则转 JS（如开头的 `(?i)`）；支持用反引号分隔多条 |
| `url` | ⚠️ | ✅ | Chromium 上测速必须用 http://，https:// 会自动换成同主机同路径的 http 地址 |
| `expected-status` | ✅ | ✅ | 语法同 mihomo（`200/302`、`400-503`）；未填写时，`generate_204` 地址必须返回 204 |
| `empty-fallback` | ⚠️ | ⚠️ | 过滤后为空时遵循；因浏览器不支持而为空时默认阻断（[ADR-007](../DECISIONS.md#adr-007)） |
| `strategy` | ⚠️ | ⚠️ | 见 load-balance |
| `max-failed-times` | ⏳ | ⏳ |  |
| `hidden`、`icon` | ✅ | ✅ | 仅影响界面 |
| `disable-udp`、`interface-name`、`routing-mark`、`hash-key` | ⏭ | ⏭ |  |

### 3.5 内置出站

| 出站 | Chromium | Firefox | 说明 |
|---|---|---|---|
| `DIRECT` | ✅ | ✅ |  |
| `REJECT` | ✅ | ✅ | PAC 黑洞（[ADR-005](../DECISIONS.md#adr-005)），页面显示代理连接失败 |
| `REJECT-DROP` | ✅ | ✅ | 同 REJECT |
| `PASS` | ✅ | ✅ | 主规则中等价于跳过该条 |
| `PASS-RULE` | ⏳ | ⏳ | 随 SUB-RULE 一起做 |
| `COMPATIBLE` | ✅ | ✅ | 等同 DIRECT |
| `GLOBAL` | ✅ | ✅ | 全局模式的出口 |

### 3.6 规则

| 规则 | Chromium | Firefox | 说明 |
|---|---|---|---|
| `DOMAIN`、`DOMAIN-SUFFIX`、`DOMAIN-KEYWORD`、`IP-SUFFIX` | ✅ | ✅ |  |
| `DOMAIN-WILDCARD` | ✅ | ✅ | 仅 `*`、`?` |
| `DOMAIN-REGEX` | ✅ | ✅ | Go 正则转 JS；有回溯风险的写法拒绝 |
| `GEOSITE` | ✅ | ✅ | 转成 meta-rules-dat 的分类列表（如 `geosite/cn.list`）；`名称@属性` 写法视列表是否存在 |
| `IP-CIDR`、`IP-CIDR6` | ✅ | ✅ | IP 字面量直接匹配；域名默认不在本地解析（[ADR-008](../DECISIONS.md#adr-008)） |
| `IP-ASN` | ⏳ | ⏳ | 需要 ASN 数据 |
| `GEOIP` | ✅ | ✅ | `CN` 等用分类 CIDR 列表；`LAN` / `private` 内置 |
| `DST-PORT` | ✅ | ✅ | 端口范围语法同 mihomo（`114-514/810-1919,65530`） |
| `NETWORK` | ⚠️ | ⚠️ | 浏览器请求按 tcp 处理：`NETWORK,tcp` 恒真，`NETWORK,udp` 恒假 |
| `RULE-SET` | ✅ | ✅ | 见规则集 |
| `AND`、`OR`、`NOT` | ✅ | ✅ | 子条件含不支持类型时整条不匹配并提示 |
| `SUB-RULE` | ⏳ | ⏳ |  |
| `MATCH` | ✅ | ✅ | 导入 Surge / Shadowrocket 规则时 `FINAL` 转为 `MATCH` |
| `SRC-GEOIP`、`SRC-IP-ASN`、`SRC-IP-CIDR`、`SRC-IP-SUFFIX`、`SRC-PORT`、`IN-PORT`、`IN-TYPE`、`IN-USER`、`IN-NAME`、`REMATCH-NAME`、`PROCESS-NAME`、`PROCESS-NAME-WILDCARD`、`PROCESS-NAME-REGEX`、`PROCESS-PATH`、`PROCESS-PATH-WILDCARD`、`PROCESS-PATH-REGEX`、`UID`、`DSCP` | ⏭ | ⏭ | 浏览器中没有这些信息，跳过并提示 |

| 附加参数 | Chromium | Firefox | 说明 |
|---|---|---|---|
| `no-resolve` | ✅ | ✅ |  |
| `src` | ⏭ | ⏭ | 浏览器中没有来源地址 |

### 3.7 规则集 `rule-providers`

| 字段 | Chromium | Firefox | 说明 |
|---|---|---|---|
| `type: http` | ✅ | ✅ | 按 `interval` 定时更新 |
| `type: inline`、`format: yaml / text`、`url / interval / header / size-limit` | ✅ | ✅ |  |
| `type: file` | ⚠️ | ⚠️ | 扩展没有文件路径：改为“从本地文件导入”，内容存进扩展 |
| `behavior: domain / ipcidr / classical` | ✅ | ✅ | classical 中不支持的规则跳过并提示 |
| `format: mrs` | ✅ | ✅ | 域名列表和 IP 段列表，与 mihomo 一致 |
| `proxy` | ⚠️ | ⚠️ | 下载遵循当前路由。仅符合条件的 HTTP 规则列表在连接失败时可通过主策略组重试。详见 [ADR-027](../DECISIONS.md#adr-027)。 |
| `path / path-in-bundle` | ⏭ | ⏭ |  |

### 3.8 代理集合 `proxy-providers`（即订阅）

| 字段 | Chromium | Firefox | 说明 |
|---|---|---|---|
| `type: http / inline`、`url / interval / header / size-limit`、`filter / exclude-filter / exclude-type` | ✅ | ✅ |  |
| `type: file` | ⚠️ | ⚠️ | 本地导入 |
| `override` | ⚠️ | ⚠️ | `additional-prefix`、`additional-suffix`、`proxy-name` 支持；传输层字段忽略；`override-expr` 计划中 |
| `health-check` | ✅ | ✅ | 与策略组测速共用 |
| `age-secret-key` | ⏳ | ⏳ | 可用 typage（age 的 TypeScript 实现）解密 |
| `proxy` | ⚠️ | ⚠️ | 下载跟随当前路由 |

<!-- capability-matrix:end -->

### 3.9 分享链接（URI）

| 链接 | 状态 | 转换结果 |
|---|---|---|
| `http://user:pass@host:port#名称` | ✅ | `type: http` |
| `https://…` | ✅ | `type: http` + `tls: true` |
| `socks5://…`、`socks://…`（含 v2rayN 的 Base64 用户信息写法） | ✅ | `type: socks5` |
| `ss://`、`vmess://`、`vless://`、`trojan://`、`hysteria2://`、`hy2://`、`tuic://`、`anytls://` | ✅ 仅供导出 | 账号、TLS、Reality、传输层和插件设置都转换成 mihomo 字段；这些节点在浏览器里仍不可用。传输层支持 TCP、WebSocket、HTTP upgrade、HTTP/2、gRPC 和 XHTTP，插件支持 simple-obfs 和 v2ray-plugin。没有对应项的设置（例如 mKCP、QUIC）会列在诊断信息中 |
| `ssr://` | ❌ | 目前无法识别 |

2026-12-26 实测：mihomo 1.19.36 加载了由 16 条这类链接导出的配置，并逐一连通同一台电脑上的另一个 mihomo。脱敏导出会隐藏密钥，所以其中如果有 WireGuard 节点，mihomo 会拒绝加载。

### 3.10 补充说明

- 规则集参考体量（meta-rules-dat，2026-11）：`geosite/gfw.list` 约 4.5 千行、68 KB；`geosite/cn.list` 约 11 万行、1.6 MB；`geoip/cn.list` 约 9.7 千段、154 KB。
- 订阅内容格式：Clash YAML（含 `proxies:`）✅；Base64 编码的分享链接列表 ✅；纯文本分享链接列表 ✅；返回 HTML 错误页时报错并保留上一次的内容。
- 订阅响应头：`subscription-userinfo`（已用流量、总量、到期）✅；`profile-update-interval` ✅；`content-disposition`（作为默认配置名）✅。

---

## 4. 与 mihomo 的语义差异（汇总）

1. 默认不做本地 DNS 解析，IP 类规则对域名按 `no-resolve` 处理（[ADR-008](../DECISIONS.md#adr-008)）。
2. 策略组因浏览器不支持而变空时阻断，而不是 `COMPATIBLE` 直连（[ADR-007](../DECISIONS.md#adr-007)）。
3. url-test / fallback 输出故障切换列表，节点失效时浏览器会自动尝试下一个。
4. Chromium 上 https 请求的路径对路由不可见（PAC 限制）。mihomo 规则本身不依赖路径，只影响测速地址和扩展自定义的 URL 匹配。
5. 测速时浏览器会复用到代理的连接，后续结果可能比 mihomo 略低（S2 实测：HTTPS 代理首次 9–15 ms、之后约 4 ms）。url-test 的自动切换有限频（[ADR-018](../DECISIONS.md#adr-018)），比 mihomo 稍迟钝。
6. load-balance 只有 consistent-hashing。
7. REJECT 表现为“代理连接失败”错误页（`ERR_PROXY_CONNECTION_FAILED`），而不是 mihomo 的直接拒绝。

---

## 5. Chromium 与 Firefox 的差异

| 能力 | Chromium | Firefox |
|---|---|---|
| 路由方式 | PAC（`proxy.settings`） | `proxy.onRequest`（后台逐请求决策） |
| https 路径对路由可见 | 否 | 是 |
| SOCKS5 认证 | 否（S5 实测） | 是 |
| SOCKS 远端 DNS | SOCKS5 默认远端解析 | `proxyDNS: true` |
| 按标签页 / 容器代理 | 否 | 可以（后续） |
| 隐身窗口单独设置 | `incognito_persistent` 作用域 | 按请求的 `incognito` 字段判断 |
| 彻底关闭 WebRTC | 否（只能限制 IP 策略） | `peerConnectionEnabled` |
| WebRTC 是否走代理决策 | 受 IP 策略约束 | 不经过 `proxy.onRequest`，必须靠隐私策略 |
| MAIN world 注入 | `scripting`（Chrome 102+） | `scripting`（Firefox 128+） |
| 实际出口可见性 | webRequest 只给首跳 IP，日志只显示按规则得出的路线 | `proxyInfo` 精确；实际出口与路线不同时（例如故障切换后），日志和弹窗会写明 |
| 代理认证 | 等代理回 407 后由 `onAuthRequired` + `asyncBlocking` 提供（`webRequestAuthProvider` 权限） | 第一次请求就带上，访问 http 和 https 网站都一样（[ADR-023](../DECISIONS.md#adr-023)）；代理仍回 407 时由 `onAuthRequired` + `blocking`（返回 Promise）提供 |
| 扩展启动瞬间的请求 | PAC 在浏览器重启后仍然生效 | 等第一次下发完成再决定（不会悄悄直连） |
| 订阅下载的 User-Agent | DNR 会话规则改写（[ADR-017](../DECISIONS.md#adr-017)） | 直接写在请求头里 |
| 身份补丁覆盖 `about:blank` 等继承来源的 frame | ✅（`matchOriginAsFallback`） | ✅（同左，已在 Firefox 162 验证） |
| 网站访问权限受限时 | 路由照常，网页看到真实身份 | 没有权限的网站绕过扩展直接连接，弹窗和工具栏角标会提示 |
| 端到端测试 | 本机 Edge / CI Chromium 全部通过 | 单元测试，加本机冒烟测试（`pnpm e2e:firefox`，最近一次用 Firefox 162.0.2）；CI 尚未运行 |

---

## 6. 身份一致性（时区 / 语言 / WebRTC）的覆盖范围

设计见 [ARCHITECTURE §10](../ARCHITECTURE.md#10-browser-identity)。下表是 M5 实现后网页能看到的效果。

| 接口 | 时区 | 语言 | 说明 |
|---|---|---|---|
| `Date` 构造（多参数、无时区的字符串）、`Date.parse`、`Date()` | ✅ | — | 按时间点求偏移；跳过的时刻前移、重叠的时刻取较早的一次，与原生一致 |
| 本地 getter / setter、`getTimezoneOffset` | ✅ | — | 含 LMT 的秒级偏移；`getTimezoneOffset` 按分钟截断，与 V8 一致 |
| `toString` / `toDateString` / `toTimeString` | ✅ | ✅ | 括号里的时区名称按 V8 的模型推算（[ADR-021](../DECISIONS.md#adr-021)），语言跟随目标语言 |
| `toLocale*String`、`Intl.DateTimeFormat` 及其 `resolvedOptions()` | ✅ | ✅ | 未指定 `timeZone` / `locales` 时注入 |
| 其他 `Intl` 构造器（Collator、NumberFormat、PluralRules、RelativeTimeFormat、ListFormat、Segmenter、DisplayNames、DurationFormat） | — | ✅ | 未指定 `locales` 时注入；各构造器仍按自己的数据协商（如 Collator 的日语只有 `ja`） |
| `Number` / `BigInt` / `String` 的 `toLocale*`、`localeCompare` | — | ✅ | |
| `Temporal.Now`、`Temporal.*#toLocaleString` | ✅ | ✅ | 浏览器支持 Temporal 时 |
| `navigator.language` / `languages` | — | ✅ | 保持原型上的 getter，返回同一个冻结数组 |
| 请求头 `Accept-Language` | — | ✅ | DNR 动态规则，带 q 值（`ja-JP,ja;q=0.9`）；扩展自己的请求不改 |
| `document.lastModified` | ✅ | — | |
| 同源 iframe、`about:blank` / `srcdoc` 等继承来源的 frame | ✅ | ✅ | `allFrames` + `matchOriginAsFallback`；同源 frame 互相借用 `toString` 也看到原生外观 |
| 页面还没加载完的 frame 和弹出窗口 | ✅ | ✅ | 由打开它的页面先装好补丁（[ADR-029](../DECISIONS.md#adr-029)）；通过 `window[0]` 或名称读取时不生效 |
| Dedicated / Shared / Service Worker | ❌ | ❌ | 内容脚本进不去 Worker，读到的是真实值（已知限制） |
| WebRTC 本地地址 | — | — | 经代理时 `webRTCIPHandlingPolicy = disable_non_proxied_udp`；可选隐藏 `RTCPeerConnection` 等 API |

已知差异：

1. `toString` 括号里的时区名称：全部 418 个时区在当前一年内与 Chrome 一致；在少数改过名称体系的时区（主要是俄罗斯、哈萨克斯坦的部分时区）的历史日期上，名称可能与 Chrome 不同（Chrome 用的 ICU 数据页面拿不到）。偏移和本地时间不受影响。
2. 网站可以通过错误堆栈、跨 realm 比较等手段察觉补丁存在。目标是“各接口互相一致”，不是“不可检测”。
3. 身份变化只对之后打开或刷新的页面生效；已打开的页面在弹窗里提示刷新。
4. 全局身份：规则模式下直连的网站也会看到伪装后的时区和语言，除非它在排除列表或直连规则里写明（[ADR-011](../DECISIONS.md#adr-011)）。

---

## 7. 代理错误与原因提示

请求日志和弹窗会给失败的请求附上原因提示（`background/diagnose.ts`）。依据是本机 Edge 的实测（`tests/e2e/diagnose.e2e.ts` 覆盖其中几种）：

| 情况 | 页面上的错误 | 扩展看到的错误码 | 提示 |
|---|---|---|---|
| 代理对隧道请求（CONNECT）回复 502 / 503 / 403 / 400 | ERR_TUNNEL_CONNECTION_FAILED | 同左 | 代理拒绝建立连接 |
| 节点有密码，但代理没带密码时回 403，不按标准回 407 | ERR_TUNNEL_CONNECTION_FAILED | 同左 | 代理不按标准要求认证 |
| 代理回 407，扩展给的密码被拒绝 | ERR_HTTP_RESPONSE_CODE_FAILURE | ERR_TUNNEL_CONNECTION_FAILED | 用户名或密码错误 |
| 代理回 407，节点没有填写密码 | ERR_HTTP_RESPONSE_CODE_FAILURE | ERR_TUNNEL_CONNECTION_FAILED | 节点缺少用户名密码 |
| 连不上代理（端口没开、节点失效、HTTP 代理误标为 `tls: true`） | ERR_PROXY_CONNECTION_FAILED | 同左 | 连不上代理 |
| REJECT 规则、没有可用节点的策略组（[ADR-005](../DECISIONS.md#adr-005)、[ADR-007](../DECISIONS.md#adr-007)） | ERR_PROXY_CONNECTION_FAILED | 同左 | 被规则拦截 |
| 端口不是 HTTP 代理（SOCKS 端口、需要 TLS 的端口），或代理连不上目标就断开 | ERR_EMPTY_RESPONSE | 同左 | 代理接受连接后又断开 |

说明：

1. Chrome / Edge 只在收到 407 之后才发送代理密码，扩展也没有办法让它提前发送；curl 在第一次请求时就带上密码，所以同一个代理 curl 能用、浏览器不能用。解决办法是让代理改用 IP 白名单认证，或在本机 Clash / mihomo 里添加这个节点再转接。Firefox 版在连接时就带上密码（`proxyAuthorizationHeader`，[ADR-023](../DECISIONS.md#adr-023)），这类代理在 Firefox 里可以直接用；如果在 Firefox 里代理仍回 403（`NS_ERROR_PROXY_FORBIDDEN`），提示会改成“扩展已带上密码，代理仍拒绝”，多半是密码不对或服务商限制了来源 IP。
2. 判断“代理不按标准要求认证”的依据：节点有密码，而扩展从没收到过这个代理的 407（认证情况记录在 `storage.session`，浏览器重启后清空，与浏览器自己的认证缓存同步）；认证预热请求得到的状态码会一起显示。
3. 日志里的路线按请求发生时的规则和节点记录，之后切换节点或修改规则不影响已有的记录。
