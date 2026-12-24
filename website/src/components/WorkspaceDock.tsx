import { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { WORKSPACES } from '../content/showcase';

export function WorkspaceDock() {
  const [activeId, setActiveId] = useState(WORKSPACES[0].id);
  const current = WORKSPACES.find((w) => w.id === activeId) ?? WORKSPACES[0];

  return (
    <section id="workspaces" className="relative z-10 mx-auto max-w-6xl px-6 py-20">
      <div className="max-w-2xl">
        <h2 className="text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
          六大独立空间工作区，覆盖求职完整闭环
        </h2>
        <p className="mt-3 text-base text-slate-400">
          以下画面均截取自 Nexstep v1.4.2 脱敏示范环境实机界面，点击下方工作区即可实时切换查看。
        </p>
      </div>

      {/* Motion Tab Dock */}
      <div className="mt-8 flex flex-wrap gap-2" role="tablist" aria-label="六大工作区切换">
        {WORKSPACES.map((ws) => {
          const isActive = ws.id === activeId;
          return (
            <button
              key={ws.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveId(ws.id)}
              className={`relative rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
                isActive ? 'text-white' : 'border border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
              }`}
            >
              {isActive && (
                <motion.span
                  layoutId="ws-dock-pill"
                  transition={{ type: 'spring', stiffness: 320, damping: 28 }}
                  className="absolute inset-0 rounded-xl bg-blue-600 shadow-lg shadow-blue-600/25"
                />
              )}
              <span className="relative z-10">{ws.tab}</span>
            </button>
          );
        })}
      </div>

      {/* Unified Studio Presentation Frame */}
      <div className="mt-6 grid items-center gap-8 rounded-3xl border border-slate-800/90 bg-[#0B111E]/95 p-6 lg:grid-cols-[360px_1fr] lg:p-8">
        <div>
          <h3 className="text-xl font-bold text-white sm:text-2xl">{current.title}</h3>
          <p className="mt-3 text-sm leading-relaxed text-slate-400">{current.desc}</p>
          <ul className="mt-5 space-y-3">
            {current.points.map((pt) => (
              <li key={pt} className="flex items-start gap-2.5 text-sm leading-relaxed text-slate-200">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-500" />
                <span>{pt}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative flex aspect-[16/10] w-full items-center justify-center overflow-hidden rounded-2xl border border-slate-800 bg-[#05080F]">
          <AnimatePresence mode="wait">
            <motion.div
              key={current.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.22 }}
              className="flex h-full w-full items-center justify-center p-2"
            >
              {current.isMobile ? (
                <div className="h-[92%] overflow-hidden rounded-[28px] border-2 border-slate-700 bg-slate-950 p-1.5 shadow-2xl">
                  <img
                    src={current.img}
                    alt={current.title}
                    className="h-full w-auto rounded-[22px] object-contain"
                  />
                </div>
              ) : (
                <img
                  src={current.img}
                  alt={current.title}
                  className="h-full w-full rounded-xl object-contain"
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}
