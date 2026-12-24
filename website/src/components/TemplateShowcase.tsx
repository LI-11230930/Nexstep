import { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Check, Sparkles, Link2 } from 'lucide-react';
import { RESUME_TEMPLATES, type TemplateId } from '../content/showcase';

export function TemplateShowcase() {
  const [selected, setSelected] = useState<TemplateId>('obsidian');
  const [compactSkills, setCompactSkills] = useState(true);
  const spec = RESUME_TEMPLATES.find((t) => t.id === selected) ?? RESUME_TEMPLATES[0];

  const groupedSkills = [
    { cat: '数据与建模', items: 'Python（Pandas / NumPy）、SQL、Excel 透视表、Tableau' },
    { cat: '工程与工具', items: 'Git、Linux 基础、Jupyter、Markdown 自动化报告' },
    { cat: '业务能力', items: '漏斗归因分析、A/B 实验设计、需求拆解（PRD）' },
    { cat: '语言与认证', items: 'CET-6（586）、计算机二级 Python、全国数学建模二等奖' },
  ];

  const rawSkills =
    'Python · Pandas · NumPy · SQL · MySQL · Excel · 数据透视表 · Tableau · Git · Linux · Jupyter · Markdown · 漏斗分析 · 用户留存 · 异常归因 · A/B测试 · 需求拆解 · PRD · CET-6 · 建模竞赛';

  return (
    <section id="templates" className="relative z-10 mx-auto max-w-6xl px-6 py-20">
      <div className="mb-10 flex flex-col justify-between gap-6 md:flex-row md:items-end">
        <div className="max-w-2xl">
          <h2 className="text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
            4 套单页 A4 模板，所见即所得实时切换
          </h2>
          <p className="mt-3 text-base text-slate-400">
            告别 AI 乱改排版导致的「两页半尴尬溢页」与满屏散乱关键词。点击切换模板样式或试看技能自动归纳效果。
          </p>
        </div>

        {/* Toggle Compact Skill Grouping Demo */}
        <button
          type="button"
          onClick={() => setCompactSkills((v) => !v)}
          className="inline-flex items-center gap-2 self-start rounded-xl border border-slate-700/80 bg-slate-900/90 px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:border-blue-500/60 hover:bg-slate-800/90"
        >
          <Sparkles className="h-4 w-4 text-amber-400" />
          <span>{compactSkills ? '已开启：技能自动 4 行紧凑归纳' : '点击对比：关闭技能紧凑归纳'}</span>
        </button>
      </div>

      {/* Template Selector Pills */}
      <div className="mb-8 flex flex-wrap gap-2.5" role="tablist" aria-label="简历模板切换">
        {RESUME_TEMPLATES.map((tpl) => {
          const isActive = tpl.id === selected;
          return (
            <button
              key={tpl.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setSelected(tpl.id)}
              className={`relative rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
                isActive ? 'text-white' : 'bg-slate-900/70 text-slate-400 hover:text-slate-200'
              }`}
            >
              {isActive && (
                <motion.span
                  layoutId="template-active-pill"
                  transition={{ type: 'spring', stiffness: 320, damping: 28 }}
                  className="absolute inset-0 rounded-xl bg-blue-600 shadow-lg shadow-blue-600/25"
                />
              )}
              <span className="relative z-10">{tpl.name}</span>
            </button>
          );
        })}
      </div>

      <div className="grid gap-8 rounded-3xl border border-slate-800/90 bg-[#0B111E]/90 p-6 md:grid-cols-[360px_1fr] md:p-8">
        {/* Left Details */}
        <div className="flex flex-col justify-between gap-6">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-slate-700/70 bg-slate-900 px-3 py-1 text-xs font-semibold text-slate-300">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: spec.accentHex }}
              />
              {spec.audience}
            </div>
            <h3 className="mt-4 text-2xl font-bold text-white">{spec.name}模板</h3>
            <p className="mt-3 text-sm leading-relaxed text-slate-400">{spec.summary}</p>
            <ul className="mt-6 space-y-3">
              {spec.features.map((f) => (
                <li key={f} className="flex items-center gap-2.5 text-sm text-slate-200">
                  <Check className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>{f}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-950/75 p-4 text-xs leading-relaxed text-slate-400">
            在 Nexstep 桌面端「人工审阅台」中，点击任意文字即可像编辑文档一样直接微调，点击右上角「保存并生成 PDF」按严格 <code className="text-slate-200">1122px</code> 单页等比导出。
          </div>
        </div>

        {/* Right Interactive Live A4 Preview */}
        <div className="flex items-center justify-center rounded-2xl border border-slate-800/90 bg-[#05080F] p-5 sm:p-7">
          <AnimatePresence mode="wait">
            <motion.div
              key={selected}
              initial={{ opacity: 0, y: 12, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.985 }}
              transition={{ duration: 0.22 }}
              className="w-full max-w-[540px] overflow-hidden rounded-xl bg-white text-slate-900 shadow-2xl"
            >
              {selected === 'obsidian' ? (
                <div className="grid grid-cols-[175px_1fr] text-[11px] leading-snug">
                  <div className="bg-zinc-900 p-4 text-zinc-100">
                    <div className="text-base font-extrabold tracking-tight">张三（示例）</div>
                    <div className="mt-0.5 text-[10px] text-zinc-400">2026 届本科 · 信息管理</div>
                    <div className="mt-3 text-[10px] text-zinc-400">demo@example.com</div>
                    <div className="text-[10px] text-zinc-400">意向城市：北京 / 上海</div>

                    <div className="mt-4 border-t border-zinc-800 pt-3">
                      <div className="text-[10px] font-bold text-amber-400">教育背景</div>
                      <div className="mt-1 font-semibold">北京大学</div>
                      <div className="text-[10px] text-zinc-400">信息管理与信息系统</div>
                    </div>

                    <div className="mt-4 border-t border-zinc-800 pt-3">
                      <div className="text-[10px] font-bold text-amber-400">资质与证书</div>
                      <div className="mt-1 text-[10px] text-zinc-300">CET-6（586）</div>
                      <div className="text-[10px] text-zinc-300">计算机二级 Python</div>
                    </div>
                  </div>
                  <div className="p-4">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                      <span className="font-bold text-slate-900">实习与自研项目</span>
                      <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[9.5px] font-bold text-blue-700">
                        目标：数据分析 · 94 分
                      </span>
                    </div>
                    <div className="mt-2.5 space-y-2 text-[10.5px] text-slate-700">
                      <div>
                        <div className="font-bold text-slate-900">星河数据研究小组 · 实习助理</div>
                        <p>• 清洗 50,000+ 行业务日志，构建周度留存看板并定位 4 处转化异常节点。</p>
                      </div>
                      <div>
                        <div className="flex items-center gap-1.5 font-bold text-slate-900">
                          <span>Nexstep 本地化求职工具实践</span>
                          <span className="inline-flex items-center gap-0.5 text-[9.5px] text-blue-600">
                            <Link2 className="h-2.5 w-2.5" />
                            Demo
                          </span>
                        </div>
                        <p>• 自动汇总日常投递指标，人工复核耗时从 3 小时压缩至 20 分钟。</p>
                      </div>
                    </div>

                    <div className="mt-3 border-t border-slate-200 pt-2">
                      <div className="font-bold text-slate-900">专业技能</div>
                      {compactSkills ? (
                        <div className="mt-1 space-y-0.5 text-[10px] text-slate-600">
                          {groupedSkills.map((g) => (
                            <div key={g.cat}>
                              <span className="font-semibold text-slate-800">{g.cat}：</span>
                              {g.items}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-1 text-[10px] leading-relaxed text-slate-500">
                          {rawSkills}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-[11px] leading-snug">
                  {/* Top Header by Template */}
                  {selected === 'banner' ? (
                    <div className="bg-gradient-to-r from-slate-900 to-blue-800 px-5 py-4 text-white">
                      <div className="flex items-baseline justify-between">
                        <span className="text-lg font-extrabold">张三（示例档案）</span>
                        <span className="text-[10px] text-blue-200">求职目标：商业数据分析 / 产品运营</span>
                      </div>
                      <div className="mt-1 text-[10px] text-slate-200">
                        北京大学 · 信息管理与信息系统（2026 届） · demo@example.com
                      </div>
                    </div>
                  ) : selected === 'classic' ? (
                    <div className="border-t-4 border-blue-900 px-5 pt-4 pb-2.5">
                      <div className="flex items-baseline justify-between">
                        <span className="text-lg font-extrabold text-slate-900">张三（示例档案）</span>
                        <span className="text-[10px] font-semibold text-blue-900">综合管理管培生定制页</span>
                      </div>
                      <div className="mt-1 border-b border-blue-900/40 pb-2 text-[10px] text-slate-600">
                        北京大学 | 信息管理与信息系统（本科） | 北京 / 上海 | demo@example.com
                      </div>
                    </div>
                  ) : (
                    <div className="border-b border-slate-200 px-5 py-4 text-center">
                      <div className="text-lg font-bold tracking-wide text-slate-900">张三（示例）</div>
                      <div className="mt-1 text-[10px] text-slate-500">
                        北京大学 · 信息管理与信息系统 · CET-6（586）· demo@example.com
                      </div>
                    </div>
                  )}

                  {/* Unified Clean Body */}
                  <div className="space-y-3 p-5 pt-3 text-[10.5px] text-slate-700">
                    <div>
                      <div className="font-bold text-slate-900">
                        {selected === 'classic' ? '一、教育背景与核心能力' : '教育背景'}
                      </div>
                      <p className="mt-0.5">
                        北京大学 · 信息管理与信息系统本科（2022.09 - 2026.06）· 主修统计学、数据库与商业分析
                      </p>
                    </div>
                    <div>
                      <div className="font-bold text-slate-900">
                        {selected === 'classic' ? '二、实习与项目经历' : '精选经历'}
                      </div>
                      <p className="mt-0.5">
                        • <strong>星河数据研究小组</strong>：搭建留存漏斗看板，清洗 50,000+ 行日志，报表效率提升 60%。
                      </p>
                      <p className="mt-0.5">
                        • <strong>自动化异常预警项目</strong>（附在线 Demo）：利用 Pandas + SQL 自动定位异常节点，节省 70% 人工耗时。
                      </p>
                    </div>
                    <div>
                      <div className="font-bold text-slate-900">
                        {selected === 'classic' ? '三、专业技能总结' : '专业技能'}
                      </div>
                      {compactSkills ? (
                        <div className="mt-1 space-y-0.5 text-[10px] text-slate-600">
                          {groupedSkills.map((g) => (
                            <div key={g.cat}>
                              <span className="font-semibold text-slate-800">{g.cat}：</span>
                              {g.items}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-1 text-[10px] leading-relaxed text-slate-500">
                          {rawSkills}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}
