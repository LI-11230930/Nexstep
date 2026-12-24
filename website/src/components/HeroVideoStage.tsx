import { useEffect, useRef, useState } from 'react';
import { motion, useScroll, useTransform } from 'motion/react';
import { Play, Pause, Volume2, VolumeX, ExternalLink } from 'lucide-react';
import { VIDEO_CHAPTERS } from '../content/showcase';

export function HeroVideoStage() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);

  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ['start end', 'center center'],
  });

  const rotateX = useTransform(scrollYProgress, [0, 1], [10, 0]);
  const scale = useTransform(scrollYProgress, [0, 1], [0.95, 1]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    const onTimeUpdate = () => {
      const t = vid.currentTime;
      let idx = 0;
      VIDEO_CHAPTERS.forEach((ch, i) => {
        if (t >= ch.time) idx = i;
      });
      setActiveIdx(idx);
    };
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    vid.addEventListener('timeupdate', onTimeUpdate);
    vid.addEventListener('play', onPlay);
    vid.addEventListener('pause', onPause);
    return () => {
      vid.removeEventListener('timeupdate', onTimeUpdate);
      vid.removeEventListener('play', onPlay);
      vid.removeEventListener('pause', onPause);
    };
  }, []);

  const jumpTo = (time: number, idx: number) => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.currentTime = time;
    void vid.play();
    setActiveIdx(idx);
  };

  const togglePlay = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      void vid.play();
    } else {
      vid.pause();
    }
  };

  const toggleMute = () => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.muted = !vid.muted;
    setIsMuted(vid.muted);
  };

  return (
    <div id="showcase" ref={containerRef} className="mt-12" style={{ perspective: '1600px' }}>
      <motion.div
        style={{ rotateX, scale }}
        className="beam-border rounded-[22px] p-[1.5px] shadow-[0_38px_100px_rgba(0,0,0,0.72)]"
      >
        <div className="relative z-10 overflow-hidden rounded-[21px] bg-[#0B111E]">
          {/* Window Bar */}
          <div className="flex items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-950/70 px-4 py-2.5 sm:px-5 sm:py-3">
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-500/80" />
              <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
            </div>
            <div className="truncate text-xs font-semibold text-slate-400">
              Nexstep v1.4.2 实机全景演示（40 秒）
            </div>
            <div className="flex shrink-0 items-center gap-2 sm:gap-3">
              <button
                type="button"
                onClick={togglePlay}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-700/70 bg-slate-900/90 px-2 py-1 text-xs font-medium text-slate-200 transition hover:border-slate-500 sm:px-2.5"
              >
                {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">{isPlaying ? '暂停' : '播放'}</span>
              </button>
              <button
                type="button"
                onClick={toggleMute}
                aria-label={isMuted ? '开启声音' : '静音'}
                className="inline-flex items-center rounded-md border border-slate-700/70 bg-slate-900/90 p-1.5 text-slate-300 transition hover:border-slate-500"
              >
                {isMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              </button>
              <a
                href="https://github.com/LINK01LI/Nexstep/releases/latest"
                target="_blank"
                rel="noreferrer"
                className="hidden items-center gap-1 whitespace-nowrap text-xs font-semibold text-blue-400 hover:text-blue-300 sm:inline-flex"
              >
                <span>下载同款应用</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>

          {/* 16:9 Cinema Frame */}
          <div className="relative aspect-video w-full bg-[#04060B]">
            <video
              ref={videoRef}
              controls
              playsInline
              preload="metadata"
              poster="./video-poster.jpg"
              className="h-full w-full object-contain"
            >
              <source src="./nexstep-showcase.mp4" type="video/mp4" />
            </video>
          </div>

          {/* Chapter Navigation Bar */}
          <div className="flex flex-wrap items-center justify-center gap-2 border-t border-slate-800/80 bg-slate-950/75 px-4 py-3">
            {VIDEO_CHAPTERS.map((ch, idx) => {
              const active = idx === activeIdx;
              return (
                <button
                  key={ch.label}
                  type="button"
                  onClick={() => jumpTo(ch.time, idx)}
                  title={ch.desc}
                  className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
                    active
                      ? 'border-blue-500/60 bg-blue-500/20 text-blue-200 shadow-sm'
                      : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                >
                  {ch.label}
                </button>
              );
            })}
          </div>
        </div>
      </motion.div>
    </div>
  );
}
