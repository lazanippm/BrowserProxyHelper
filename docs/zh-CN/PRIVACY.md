# 隐私政策 / Privacy Policy

[English](../PRIVACY.md)

最后更新：2026-11-24 · Last updated: 2026-11-24

ProxyHelper 是开源（GPL-3.0）的浏览器代理扩展。

**我们不收集任何数据。** 扩展没有统计、遥测或崩溃上报，也没有自己的服务器；所有配置、订阅内容、规则集、测速结果和请求日志都只保存在你的浏览器本地（`storage` 与 IndexedDB），卸载扩展即全部删除。

扩展只在以下情况发出网络请求，全部由你的配置触发：

| 请求 | 目的地 | 何时 |
|---|---|---|
| 下载订阅 | 你填写的订阅地址 | 添加订阅、手动更新、按订阅的更新间隔自动更新 |
| 下载规则集 | 配置里的 `rule-providers` 地址；GEOSITE / GEOIP 默认来自 jsDelivr 上的 MetaCubeX/meta-rules-dat（可在设置中更换） | 规则用到时、定时更新 |
| 节点测速 | 策略组的 `url`，默认 `http://www.gstatic.com/generate_204` | 手动测速、自动选择（经对应节点发出） |
| 认证预热 | 同上 | 下发路由后，经带认证的节点各发一次，避免浏览器弹出认证框 |
| 出口 IP 查询（可选，默认关闭） | `http://ip-api.com/json/` | 开启“经出口节点查询 IP 所在地”且识别不出出口所在地时；请求经出口节点发出，对方看到的是节点的 IP，结果缓存 24 小时 |

你访问网站的流量按你的规则直连或经你配置的代理发出，ProxyHelper 不会复制、记录到本地以外的地方或转发给任何第三方。

**权限用途**：`proxy` 设置代理；`webRequest`、`webRequestAuthProvider` / `webRequestBlocking` 代理认证与本地请求日志；`declarativeNetRequest` 设置订阅下载的 User-Agent 与 Accept-Language；`scripting` 注册时区 / 语言补丁；`privacy` 设置 WebRTC 防泄漏策略；`storage`、`unlimitedStorage` 保存配置与规则集；`alarms` 定时更新与测速；`contextMenus` 右键菜单；访问所有网站的权限用于代理认证、请求日志与在网页中注入补丁。

联系：在项目仓库提交 issue。
