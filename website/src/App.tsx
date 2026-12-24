import { useEffect, useState } from 'react';
import { Download, ShieldCheck, KeyRound, Lock, Chrome, Star, Github, Sparkles } from 'lucide-react';
import { ShaderHeroBg } from './components/ShaderHeroBg';
import { HeroVideoStage } from './components/HeroVideoStage';
import { TemplateShowcase } from './components/TemplateShowcase';
import { WorkspaceDock } from './components/WorkspaceDock';

export function App() {
  const [stars, setStars] = useState<number | null>(null);
  const latestTag = 'v1.4.2';

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('https://api.github.com/repos/LINK01LI/Nexstep');
        if (res.ok) {
          const data = await res.json();
          if (!cancelled && typeof data.stargazers_count === 'number') {
            setStars(data.stargazers_count);
          }
        }
      } catch {
        // Offline / rate-limit fallback silently keeps default Star CTA
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="relative min-h-screen bg-[#05080F] text-slate-100">
      <ShaderHeroBg />

      {/* Top Sticky Navbar */}
      <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#05080F]/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6">
          <a href="#top" className="flex shrink-0 items-center gap-2 whitespace-nowrap">
            <img src="./icon.png" alt="Nexstep" className="h-7 w-7 rounded-lg sm:h-8 sm:w-8" />
            <span className="text-base font-extrabold tracking-tight text-white sm:text-lg">Nexstep</span>
            <span className="hidden border-l border-slate-700 pl-2.5 text-xs font-medium text-slate-400 sm:inline">
              下一站
            </span>
          </a>

          <nav className="hidden items-center gap-7 text-sm font-medium text-slate-400 md:flex" aria-label="主导航">
            <a href="#showcase" className="whitespace-nowrap transition hover:text-white">实机视频</a>
            <a href="#templates" className="whitespace-nowrap transition hover:text-white">4 套简历模板</a>
            <a href="#workspaces" className="whitespace-nowrap transition hover:text-white">六大工作区</a>
            <a href="#guarantees" className="whitespace-nowrap transition hover:text-white">隐私与零门槛</a>
            <a href="#download" className="whitespace-nowrap transition hover:text-white">免费下载</a>
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <a
              href="https://github.com/LINK01LI/Nexstep"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-700/80 bg-slate-900/70 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-500 sm:px-3"
            >
              <Github className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">GitHub</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-bold text-amber-300 sm:px-2">
                <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                {stars !== null ? stars : 'Star'}
              </span>
            </a>
            <a
              href="#download"
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-blue-600 px-3 py-2 text-xs font-bold text-white shadow-lg shadow-blue-600/25 transition hover:bg-blue-500 sm:px-3.5"
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              <span>下载客户端</span>
            </a>
          </div>
        </div>
      </header>

      <main id="top" className="relative z-10">
        {/* Hero Section */}
        <section className="mx-auto max-w-6xl px-6 pt-16 pb-14 sm:pt-20">
          <div className="mx-auto max-w-3xl text-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-blue-500/35 bg-blue-500/10 px-4 py-1.5 text-xs font-semibold text-blue-300">
              <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_10px_#34d399]" />
              <span>{latestTag} 开源发布 · Windows 免环境独立桌面版 · MITNC-1.0</span>
            </div>

            <h1 className="mt-6 text-[32px] leading-[1.16] font-black tracking-tight text-white sm:text-6xl sm:leading-[1.12]">
              把简历留在本地，
              <br />
              把时间留给面试本身。
            </h1>

            <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-slate-400 sm:text-lg">
              告别按次收费、简历上传云端与 AI 瞎编经历。Nexstep 把多源采岗、本地确定性初筛、4 套单页 A4 所见即所得编辑器、投递日历与零知识加密手机审阅整合进一个开源桌面软件。
            </p>

            <div className="mt-8 flex flex-wrap items-center justify-center gap-3.5">
              <a
                href="https://github.com/LINK01LI/Nexstep/releases/latest"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-6 py-3.5 text-sm font-bold text-white shadow-xl shadow-blue-600/30 transition hover:-translate-y-0.5 hover:bg-blue-500"
              >
                <Download className="h-4 w-4" />
                <span>下载 Windows 安装包（免配 Python）</span>
              </a>
              <a
                href="https://github.com/LINK01LI/Nexstep"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/75 px-6 py-3.5 text-sm font-semibold text-slate-100 transition hover:border-slate-500 hover:bg-slate-800/80"
              >
                <Star className="h-4 w-4 text-amber-400" />
                <span>前往 GitHub 点一颗 Star</span>
              </a>
            </div>

            <p className="mt-4 text-xs text-slate-500">
              无需 API Key 即可使用采岗、初筛、4 套简历排版与投递日历 · 配套独立 Edge / Chrome 伴侣扩展
            </p>
          </div>

          <HeroVideoStage />
        </section>

        {/* Asymmetric Architecture Bento Grid */}
        <section className="mx-auto max-w-6xl px-6 py-12">
          <div className="grid gap-5 md:grid-cols-12">
            <div className="rounded-3xl border border-slate-800/90 bg-[#0B111E]/90 p-7 md:col-span-7">
              <div className="flex items-center gap-2.5 text-xs font-bold text-blue-400">
                <Sparkles className="h-4 w-4" />
                <span>确定性反幻觉事实核验</span>
              </div>
              <h3 className="mt-3 text-2xl font-bold text-white">
                15 岗并发定制约 35 秒，严格对齐个人母版零虚构
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-slate-400">
                支持一次批量上传多份 PDF/Word 旧简历自动融合为主档案，删档实时重算。定制时由确定性核验模块逐条校验数字、证书与专有名词，绝不杜撰未获得的经历；同时强力保障实习经历与核心项目均衡呈现。
              </p>
            </div>

            <div className="rounded-3xl border border-slate-800/90 bg-[#0B111E]/90 p-7 md:col-span-5">
              <div className="flex items-center gap-2.5 text-xs font-bold text-emerald-400">
                <KeyRound className="h-4 w-4" />
                <span>零门槛即可起步</span>
              </div>
              <h3 className="mt-3 text-2xl font-bold text-white">
                0 Key 用好 70% 核心功能
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-slate-400">
                多渠道采岗、本地初筛打分、4 套模板排版导出、投递月历与 HR 邮箱直投全部免 API Key 可用；需要 AI 深度定制时，内置智谱 <code className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">glm-4-flash</code> 30 秒免费指引，也支持复制提示词到豆包/Kimi 网页版。
              </p>
            </div>

            <div className="rounded-3xl border border-slate-800/90 bg-[#0B111E]/90 p-7 md:col-span-5">
              <div className="flex items-center gap-2.5 text-xs font-bold text-amber-400">
                <ShieldCheck className="h-4 w-4" />
                <span>合规安全边界</span>
              </div>
              <h3 className="mt-3 text-2xl font-bold text-white">
                辅助预填网申，绝不代点提交
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-slate-400">
                配套 Edge / Chrome 伴侣扩展在 Boss 直聘、智联、51job、国聘与北森网申页面辅助采岗及填入个人基础字段，严格禁止绕过验证码、绕过登录墙或无人值守自动提交。
              </p>
            </div>

            <div className="rounded-3xl border border-slate-800/90 bg-[#0B111E]/90 p-7 md:col-span-7">
              <div className="flex items-center gap-2.5 text-xs font-bold text-blue-400">
                <Lock className="h-4 w-4" />
                <span>Local-First 与零知识中转</span>
              </div>
              <h3 className="mt-3 text-2xl font-bold text-white">
                SQLite 留在电脑，手机远程审批全程 AES-256-GCM 密文流转
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-slate-400">
                主简历、岗位数据库、API 密钥与导出的单页简历均存在本机目录中，客户端无任何第三方数据统计埋点。需要外出在手机上审阅岗位时，通过 Cloudflare Worker 零知识密文信箱实现端到端加密同步，服务端绝不接触明文。
              </p>
            </div>
          </div>
        </section>

        {/* Interactive 4-Template Resume Studio Showcase */}
        <TemplateShowcase />

        {/* Interactive 6-Workspace Switcher */}
        <WorkspaceDock />

        {/* Guarantees Strip */}
        <section id="guarantees" className="mx-auto max-w-6xl px-6 py-12">
          <div className="grid gap-5 rounded-3xl border border-slate-800/80 bg-slate-900/40 p-7 md:grid-cols-3">
            <div>
              <h3 className="text-base font-bold text-white">全球开源协议 MITNC-1.0</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">
                全仓库前后端、Electron 打包脚本、Cloudflare Worker 与浏览器扩展源码完全透明公开，支持自由克隆定制。
              </p>
            </div>
            <div>
              <h3 className="text-base font-bold text-white">93+ 自动化测试与 CI 发布</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">
                每次发布由 GitHub Actions 自动跑通 WebCrypto 互通测试、Ruff 静态检查与客户端打包，并随 Release 公开 SHA-256 校验码。
              </p>
            </div>
            <div>
              <h3 className="text-base font-bold text-white">面向新手持续进化</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">
                欢迎在 GitHub Issue 功能许愿池反馈你想接入的新招聘网站或新的 A4 简历排版样式。
              </p>
            </div>
          </div>
        </section>

        {/* 3-Channel Download Section */}
        <section id="download" className="mx-auto max-w-6xl px-6 py-16 pb-24">
          <div className="rounded-3xl border border-slate-800 bg-gradient-to-b from-[#0E1628] to-[#080C16] p-8 sm:p-10">
            <div className="max-w-2xl">
              <h2 className="text-3xl font-extrabold tracking-tight text-white">
                免费下载，双击即刻使用
              </h2>
              <p className="mt-3 text-sm text-slate-400">
                Windows 用户无需配置任何 Python 或 Node.js 运行环境。下载后如遇 Edge 插件需求，安装向导可一步指引自动部署。
              </p>
            </div>

            <div className="mt-8 grid gap-5 md:grid-cols-3">
              <div className="flex flex-col justify-between rounded-2xl border border-blue-500/45 bg-[#05080F]/85 p-6 shadow-xl shadow-blue-950/30">
                <div>
                  <span className="inline-block rounded-full bg-blue-500/20 px-3 py-1 text-xs font-bold text-blue-300">
                    推荐安装版
                  </span>
                  <h3 className="mt-4 text-lg font-bold text-white">Windows 安装向导 (.exe)</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-400">
                    内置全套桌面端与本地后端引擎，安装完成时可选一键释放并引导开启 Nexstep Edge 伴侣插件。
                  </p>
                </div>
                <a
                  href="https://github.com/LINK01LI/Nexstep/releases/latest"
                  target="_blank"
                  rel="noreferrer"
                  className="mt-6 inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white transition hover:bg-blue-500"
                >
                  <Download className="h-4 w-4" />
                  <span>前往 Releases 下载</span>
                </a>
              </div>

              <div className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-[#05080F]/85 p-6">
                <div>
                  <span className="inline-block rounded-full bg-slate-800 px-3 py-1 text-xs font-bold text-slate-300">
                    免安装绿色版
                  </span>
                  <h3 className="mt-4 text-lg font-bold text-white">Windows 便携版 (.exe)</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-400">
                    双击直接启动，所有求职记录与简历保存在同目录 <code className="text-slate-200">Nexstep-Data</code> 文件夹中，支持随身 U 盘携带。
                  </p>
                </div>
                <a
                  href="https://github.com/LINK01LI/Nexstep/releases/latest"
                  target="_blank"
                  rel="noreferrer"
                  className="mt-6 inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm font-semibold text-slate-100 transition hover:border-slate-500"
                >
                  <Download className="h-4 w-4" />
                  <span>下载便携单文件版</span>
                </a>
              </div>

              <div className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-[#05080F]/85 p-6">
                <div>
                  <span className="inline-block rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-300">
                    独立附属插件
                  </span>
                  <h3 className="mt-4 text-lg font-bold text-white">Edge / Chrome 扩展 (.zip)</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-400">
                    无需重装客户端即可单独下载更新。支持招聘页实时采岗，以及北森 / Moka 网申系统的一键字段回填。
                  </p>
                </div>
                <a
                  href="https://github.com/LINK01LI/Nexstep/releases/latest"
                  target="_blank"
                  rel="noreferrer"
                  className="mt-6 inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm font-semibold text-slate-100 transition hover:border-slate-500"
                >
                  <Chrome className="h-4 w-4" />
                  <span>单独下载扩展包</span>
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="relative z-10 border-t border-slate-800/80 py-8 text-sm text-slate-400">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6">
          <div className="flex items-center gap-2.5">
            <img src="./icon.png" alt="Nexstep" className="h-5 w-5 rounded" />
            <span>Nexstep（下一站） · MITNC-1.0 Open Source</span>
          </div>
          <div className="flex flex-wrap gap-6">
            <a href="https://github.com/LINK01LI/Nexstep" target="_blank" rel="noreferrer" className="hover:text-white">
              GitHub 仓库
            </a>
            <a href="https://github.com/LINK01LI/Nexstep/releases" target="_blank" rel="noreferrer" className="hover:text-white">
              发行版本与校验
            </a>
            <a href="https://github.com/LINK01LI/Nexstep/issues" target="_blank" rel="noreferrer" className="hover:text-white">
              功能许愿 / 反馈 Bug
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
export default App;
