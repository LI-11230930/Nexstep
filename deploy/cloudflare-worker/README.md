# Job-auto 零知识加密云端中转（Cloudflare Worker + KV）

本目录包含可直接部署到 Cloudflare Workers 的零知识加密中转服务端代码（[`worker.js`](worker.js)）。

## 安全模型

- **端到端加密（v2: AES-256-GCM + PBKDF2-HMAC-SHA256）**：密钥由桌面端 `.env` 中的 `CLOUD_RELAY_SECRET` 经 **PBKDF2-HMAC-SHA256（600,000 轮 + 每信封随机 16 字节盐）** 本地派生，信封元数据（`v|alg|pairing_id|kdf|iterations|salt|created_at`）全部纳入 GCM AAD 校验；兼容读取旧版 v1 信封。
- **读写全链路鉴权**：`push-batch`、`pull-batch`、`ack-actions`、`pull-actions`、`ack-consumed` 均强制校验由 `PBKDF2-HMAC-SHA256(600,000 轮, sha256("job-auto-relay-auth:v2:" + pairing_id))` 派生的 Bearer 令牌；读取不会静默删除待同步队列，由桌面端确认后调用 `POST /ack-consumed` 清理。
- **安全响应头与限流建议**：`/mobile` 与 API 响应默认下发 `CSP`、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer` 与 `HSTS`，且默认不开启 `Access-Control-Allow-Origin: *`（如需跨域可配置 `ALLOWED_ORIGIN` 环境变量）。建议在 Cloudflare Dashboard → **Security → WAF → Rate limiting rules** 为 `/check-pairing` 与 `/pull-*` 配置每 IP 限流。
- **零知识中转**：Cloudflare Worker 与 KV 中**仅存放 AES-256-GCM 密文与到期 TTL**，服务端无法解密简历或岗位内容；写鉴权记录 `auth:<pairing_id>` 默认 180 天 TTL 并随写入续期。
- **手机端即时审阅**：访问 Worker 的 `/mobile` 路径（HTTPS 安全上下文），在浏览器内存中使用原生 WebCrypto (`crypto.subtle`) 本地解密审阅并加密回传审批动作。

## 部署 / 更新步骤

1. 在 Cloudflare Dashboard 创建 **Workers & Pages** → 创建一个 KV Namespace（例如 `JOB_AUTO_RELAY_KV`）。
2. 进入你的 Worker → **Settings → Bindings → Add → KV namespace**：
   - **Variable name** 必须填：`RELAY_KV`
   - **KV namespace** 选择上一步创建的 KV。
3. 将本目录 [`worker.js`](worker.js) 的完整内容粘贴覆盖部署到 Worker（或通过 Wrangler 部署）。
4. 在桌面端 `.env` 中设置你的强随机配对口令（**≥ 12 位，推荐 ≥ 16 位**）：
   ```ini
   CLOUD_RELAY_SECRET=你的强随机配对口令
   ```
5. 在桌面 App **设置 → 云端加密审阅与邮件兜底** 中填入 HTTPS Worker 地址与 `pairing_id`，点击：
   - **立即加密推送到云端**：将待审岗位列表加密推送至 `/push-batch`
   - 手机访问 `https://<你的Worker域名>/mobile?pairing_id=<pairing_id>`，输入口令即可鉴权拉取解密并勾选 `通过入队列 / 暂缓 / 不考虑`
   - 回到桌面 App 点击 **拉取手机端审批结果**：自动解密回写本地 SQLite 审批与投递队列，并调用 `POST /ack-consumed` 清理云端动作队列。

## API 路由规范

| 路由 | 方法 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| `/health` | `GET` | 公开 | 健康检查与 KV 绑定状态 |
| `/mobile` | `GET` | 公开 | 手机端零知识 WebCrypto 审阅网页（附严格 CSP/安全头） |
| `/check-pairing?pairing_id=...` | `GET` | 可选 Bearer | 校验账户名可用性或归属 |
| `/push-batch` | `POST` | 必须 Bearer | 上传 v2 加密待审包信封（附带 `ttl_days`，首次写入认领 `auth:<pid>`） |
| `/pull-batch?pairing_id=...` | `GET` | 必须 Bearer | 拉取最新加密待审包信封 |
| `/ack-actions` | `POST` | 必须 Bearer | 手机端提交加密审批结果信封 |
| `/pull-actions?pairing_id=...` | `GET` | 必须 Bearer | 桌面端非破坏性读取待同步加密动作信封 |
| `/ack-consumed` | `POST` | 必须 Bearer | 桌面端解密入库成功后显式清理已消费动作队列 |
