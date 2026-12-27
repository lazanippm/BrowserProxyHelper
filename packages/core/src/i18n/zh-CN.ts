// English source messages double as keys. Numbered placeholders may move in translation.
export const zhCN = {
  'Requires a custom protocol unavailable to browser extensions (COMPAT §1.2).':
    '需要自定义协议，浏览器扩展无法实现（COMPAT §1.2）',
  'Reserved for the mihomo core.': '内核内部用途',
  'Requires ASN data.': '需要 ASN 数据',
  'Browsers lack this information. The extension skips the rule and reports it.':
    '浏览器中没有这些信息，跳过并提示',
  Unsupported: '不支持',
  '{0} — {1}': '{0}：{1}',
  'Unknown proxy type {0}': '未知类型 {0}',
  '(empty)': '(空)',
  'Missing server address': '缺少 server',
  'Invalid port': '端口无效',
  'Browsers do not support SOCKS5 over TLS': '浏览器不支持 TLS 上的 SOCKS5',
  'Chromium does not support SOCKS5 username and password authentication':
    'Chromium 不支持带用户名和密码的 SOCKS5 代理',
  'Group {0} has no usable proxies. Traffic is blocked to avoid an unintended direct connection.':
    '策略组 {0} 没有浏览器可用的节点，已阻断（避免误直连）',
  'Group {0} has no usable proxies. Connecting directly.':
    '策略组 {0} 没有浏览器可用的节点，已改为直连',
  'Filtering removed all members of group {0}. Using {1}.': '策略组 {0} 过滤后为空，使用 {1}',
  'The selection {1} in group {0} is unavailable. Using {2}.': '{0} 选中的 {1} 不可用，改用 {2}',
  'Invalid DOMAIN-REGEX pattern {1} ({0})': 'DOMAIN-REGEX 无效（{0}）：{1}',
  'Invalid IP-CIDR value {0}': 'IP-CIDR 无效：{0}',
  'Rule {0}': '规则 {0}',
  'Rules are inactive until these rule sets finish downloading — {0}':
    '规则集尚未下载，相关规则暂不生效：{0}',
  'Invalid bypass entry {0}': '绕过列表中的条目无效：{0}',
  'The bypass list does not support an asterisk in the middle of {0}':
    '绕过列表不支持中间带 * 的写法：{0}',
  'The mrs rule set has the behavior {0}, but the profile says {1}':
    'mrs 规则集的 behavior 是 {0}，但配置中写的是 {1}',
  'The mrs rule set is damaged or uses an unknown version': 'mrs 规则集已损坏，或版本无法识别',
  'The YAML rule set is missing a payload array': 'YAML 规则集缺少 payload 数组',
  'The rule set contains no valid entries for {0}': '规则集缺少有效的 {0} 条目',
  'Empty rule': '空规则',
  'Missing comma-separated fields': '缺少逗号分隔的字段',
  'Unbalanced parentheses or invalid conditions in a logical rule':
    '逻辑规则括号不匹配或子条件无效',
  'Missing rule target (TARGET)': '缺少策略（TARGET）',
  'SUB-RULE is currently unsupported': 'SUB-RULE 暂不支持',
  'Missing match value (PAYLOAD)': '缺少匹配内容（PAYLOAD）',
  'Missing server address or hostname': '缺少服务器地址',
  'Enter a host name or IP address, such as proxy.example.com':
    '请填写主机名或 IP 地址，例如 proxy.example.com',
  'Enter a port number from 1 to 65535': '请填写 1 到 65535 之间的端口',
  'Another manual proxy is already named {0}': '已有同名的手动节点：{0}',
  'Missing server address or port': '缺少服务器地址或端口',
  'Cannot decode the SS link': 'ss 链接无法解码',
  'Invalid SS link': 'ss 链接格式无效',
  'The SS link is missing a cipher, password or port': 'ss 链接缺少加密方式、密码或端口',
  'Cannot decode the VMess link': 'vmess 链接无法解码',
  'The VMess link does not contain JSON': 'vmess 链接不是 JSON',
  'The VMess link is missing a server address or port': 'vmess 链接缺少服务器地址或端口',
  'The {0} link is missing a server address or port': '{0} 链接缺少服务器地址或端口',
  'Invalid link format': '链接格式无效',
  'Line {0}': '第 {0} 行',
  'Skipped an unrecognized line': '无法识别的行，已跳过',
  'Settings that Mihomo has no counterpart for: {0}. Links: {1}':
    'Mihomo 中没有对应项的链接设置：{0}。涉及 {1} 条链接',
  'The subscription is empty': '订阅内容为空',
  'The subscription returned a web page. The link may have expired, require a login or be blocked.':
    '订阅返回的是网页（可能是链接失效、需要登录或被拦截）',
  'Unrecognized subscription format. Expected a Clash configuration or a list of share links.':
    '无法识别订阅格式（既不是 Clash 配置，也不是分享链接）',
  'The input contains {0} characters and exceeds the limit of {1}':
    '内容过大（{0} 字符），上限 {1}',
  'YAML syntax error — {0}': 'YAML 语法错误：{0}',
  'Could not expand YAML aliases — {0}': 'YAML 别名展开失败：{0}',
  'The configuration is empty': '配置为空',
  'The root of the configuration must be a mapping': '配置顶层必须是键值对象',
  'proxy-groups must be an array': 'proxy-groups 必须是数组',
  'Proxy groups require both name and type': '策略组必须有 name 与 type',
  'Group name {0} is a duplicate or conflicts with a built-in outbound':
    '策略组名称重复或与内置出站冲突：{0}',
  'rules must be an array': 'rules 必须是数组',
  '{0} must be a mapping': '{0} 必须是键值对象',
  'Unknown mode {0}. Using rule mode.': '未知的 mode：{0}，按 rule 处理',
  '{0} must be an array': '{0} 必须是数组',
  'Proxies require both name and type': '节点必须有 name 与 type',
  'Skipped proxy {0} because the name is a duplicate or conflicts with a built-in outbound':
    '节点名称重复或与内置出站冲突，已跳过：{0}',
  'Site rules': '站点规则',
  'Custom rules': '自定义规则',
  'Skipped duplicate proxy {0}': '节点名称重复，已跳过：{0}',
  'Renamed a duplicate proxy to {0}': '节点名称与已有节点重复，已改名为 {0}',
  'A proxy provider must be a mapping': '代理集合必须是键值对象',
  'The HTTP proxy provider is missing its URL': 'http 类型的代理集合缺少 url',
  'Manual proxy[{0}]': '手动节点[{0}]',
  'Invalid rule {1} ({0})': '规则无效（{0}）：{1}',
  'Skipped rule {1} in the browser ({0})': '规则在浏览器中不生效（{0}）：{1}',
  'Target {0} does not exist': '策略 {0} 不存在',
  'Unknown rule target {0}': '规则的策略不存在：{0}',
  'PASS skips this top-level rule': 'PASS：在主规则中等价于跳过',
  'Invalid identity binding pattern {0}': '身份绑定的正则无效：{0}',
  'Invalid filter — {0}': 'filter 无效：{0}',
  'Invalid exclude-filter — {0}': 'exclude-filter 无效：{0}',
  'The browser cannot use groups of type {0}. Treating this group as empty.':
    '策略组类型 {0} 在浏览器中不支持，按空组处理',
  'Using consistent hashing instead of the requested load-balancing strategy {0}':
    '负载均衡策略 {0} 降级为 consistent-hashing',
  'Ignored an invalid filter — {0}': 'filter 无效，已忽略：{0}',
  'Ignored an invalid exclude-filter — {0}': 'exclude-filter 无效，已忽略：{0}',
  'Group {0} cannot include itself': '策略组不能包含自己：{0}',
  'Unknown group member {0}': '策略组成员不存在：{0}',
  'Unknown proxy provider {0}': '代理集合不存在：{0}',
  'Removed member {1} to break a reference cycle in group {0}':
    '策略组之间存在环引用：{0} → {1}，已移除该成员',
  'A rule provider must be a mapping': '规则集必须是键值对象',
  'Invalid rule provider behavior {0}': '规则集 behavior 无效：{0}',
  'The HTTP rule provider is missing its URL': 'http 类型的规则集缺少 url',
  'Import the contents of file-based rule sets through the extension UI':
    '扩展没有文件路径：file 类型的规则集需要在界面中导入内容',

  'Unknown rule type {0}': '未知规则类型 {0}',
  'The src parameter requires a source IP, which browsers do not expose':
    'src 参数：浏览器中没有来源 IP',
  'Rule set {0} does not exist': '规则集 {0} 不存在',
  'Unsupported child condition — {0}': '子条件不支持：{0}',
  'Smart routing (GFW list)': '智能（GFW 列表）',
  'Proxy only sites on the GFW list and connect directly to all others':
    '只有 GFW 列表中的网站走代理，其余直连',
  'Bypass mainland China': '绕过大陆',
  'Connect directly to mainland Chinese sites and local networks and proxy all other traffic':
    '国内网站和局域网直连，其余走代理',
  'The ungreedy mode flag (?U) is unsupported': '不支持非贪婪模式标志 (?U)',
  'Inline flags such as (?i) must appear at the start of the pattern':
    '只支持写在开头的内联标志，如 (?i)',
  'Nested quantifiers may cause excessive backtracking in the browser':
    '包含嵌套量词，在浏览器中可能造成灾难性回溯',
  'Invalid regular expression — {0}': '正则无效：{0}',
  'The backup contains no proxies or rules': '备份中没有代理和规则',
  'Profile “{0}” in the backup refers to itself': '备份中的情景模式“{0}”引用了自身',
  'The backup produces more than {0} rules': '这份备份会产生超过 {0} 条规则',
  'Rule “{0}” for “{1}” was left out. Rules can only match hosts, addresses and ports.':
    '未导入发往“{1}”的规则“{0}”。规则只能匹配主机名、IP 地址和端口。',
  '{0} of {1} rules in list “{2}” were left out. Rules can only match hosts, addresses and ports.':
    '规则列表“{2}”共 {1} 条，有 {0} 条未导入。规则只能匹配主机名、IP 地址和端口。',
  'Rule list “{0}” is empty in the backup, so all sites take its default route. Add its address as a rule provider instead.':
    '备份中的规则列表“{0}”是空的，所有网站都会走它的默认线路。请改用规则提供者（rule-providers）添加它的网址。',
  'Proxy “{0}” uses other servers for some protocols. The rules use only the one for HTTPS sites.':
    '代理“{0}”为不同协议设置了不同的服务器。规则只使用 HTTPS 网站对应的那一个。',
  '“{0}” ({1}) cannot be converted. Its sites stay blocked until you choose an exit for this group in the popup.':
    '无法转换“{0}”（{1}）。请在弹窗中为这个分组选择出口，在此之前会拦截它的网站。',
  '“{0}” ({1}) cannot be converted and was left out.': '无法转换“{0}”（{1}），未导入。',
  'Direct connections to “{0}” in proxy “{1}” were left out. The bypass list applies to all proxies and takes hosts and addresses only.':
    '未导入代理“{1}”中直连“{0}”的设置。绕过列表对所有代理生效，并且只支持主机名和 IP 地址。',
} as const;
