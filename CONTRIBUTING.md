# 参与贡献与反馈（Contributing to Nexstep）

非常欢迎任何形式的反馈与贡献！即使你不写代码，提一条真实求职场景的建议或点一个 Star，也是对 Nexstep 最大的支持。

## 你可以如何参与
1. **提建议 / 报 Bug**：直接在 [GitHub Issues](https://github.com/LI-11230930/Nexstep/issues) 提交功能许愿或问题反馈。
2. **提交代码（Pull Request）**：
   - 后端基于 Python 3.12 + FastAPI + SQLite，提交前请确保 `ruff check src tests` 与 `pytest` 通过；
   - 前端基于 React + TypeScript + Vite，提交前请确保 `npm run typecheck`、`npm test` 与 `npm run build` 通过；
   - **隐私红线**：严禁向仓库提交任何真实个人简历、手机号、身份证号、API Key 或本地数据库（`vault/`、`data/`、`.env` 均已在 `.gitignore` 屏蔽）。
3. **合规红线**：任何数据采集或网申辅助 PR 均须遵守「不绕过验证码/反爬、仅辅助填表绝不自动提交」原则。
