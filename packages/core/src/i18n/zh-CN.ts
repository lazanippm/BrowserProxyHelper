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
  'Chromium does not support SOCKS5 username and password authentication (S5)':
    'Chromium 不支持 SOCKS5 用户名密码（S5 实测）',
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
  'The mrs rule set format is unsupported. Use YAML or plain text.':
    'mrs 格式的规则集暂不支持，请改用 yaml 或 text 格式',
  'The YAML rule set is missing a payload array': 'YAML 规则集缺少 payload 数组',
  'Empty rule': '空规则',
  'Missing comma-separated fields': '缺少逗号分隔的字段',
  'Unbalanced parentheses or invalid conditions in a logical rule':
    '逻辑规则括号不匹配或子条件无效',
  'Missing rule target (TARGET)': '缺少策略（TARGET）',
  'SUB-RULE is currently unsupported': 'SUB-RULE 暂不支持',
  'Missing match value (PAYLOAD)': '缺少匹配内容（PAYLOAD）',
  'Missing server address or hostname': '缺少服务器地址',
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
  'Rules using mrs lists are inactive because the format is currently unsupported':
    'mrs 格式的规则集暂不支持，相关规则不会生效',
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
} as const;
