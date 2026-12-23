# Security Policy / 安全策略

## Supported Versions / 支持版本

| Version | Supported |
| --- | --- |
| `1.4.x` | ✅ |
| `< 1.4.0` | ❌（建议升级至最新 `1.4.x`） |

## Reporting a Vulnerability / 漏洞报告方式

请勿在公开 Issue 中披露包含真实密钥、个人简历、令牌或可被滥用的安全漏洞细节。

请通过 GitHub **Security → Report a vulnerability**（Private Vulnerability Reporting）或向仓库维护者私信提交以下信息：

- 受影响版本与组件（如 Python 后端、Electron 壳、浏览器扩展或 Cloudflare Worker）
- 最小复现步骤与影响评估
- 建议的修复方式（可选）

我们将在收到报告后尽快确认并评估修复。

## Security Architecture Highlights / 安全设计要点

- **本地优先**：简历原件、SQLite 数据库、API Key 与 `.env` 全部保存在用户本机，默认由 `.gitignore` 严格隔离。
- **零知识手机审阅（v2）**：采用 `AES-256-GCM` + `PBKDF2-HMAC-SHA256`（600,000 轮 + 每信封随机 16 字节盐），信封元数据纳入 GCM AAD；读写 API 全部要求派生 Bearer 鉴权，扫码二维码绝不包含加密密码。
- **本机 API 防护**：桌面端注入随机会话令牌 `X-JobAuto-Token`，对所有写操作与敏感读取接口进行 Origin 与令牌校验。
