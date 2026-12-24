import { useEffect, useRef } from 'react';

/**
 * Interactive high-FPS ambient WebGL/Canvas Aurora Shader backdrop
 * Inspired by Scrolltide Shaders & React Bits Aurora, without heavy runtime bundle cost.
 */
export function ShaderHeroBg() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let rafId = 0;
    let mouseX = 0.5;
    let mouseY = 0.3;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const onMouseMove = (e: MouseEvent) => {
      mouseX = e.clientX / Math.max(1, width);
      mouseY = e.clientY / Math.max(1, height);
    };

    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('mousemove', onMouseMove, { passive: true });

    const blobs = [
      { bx: 0.22, by: 0.2, r: 0.48, color: 'rgba(59, 130, 246, 0.19)', sx: 0.00028, sy: 0.0002 },
      { bx: 0.78, by: 0.24, r: 0.42, color: 'rgba(16, 185, 129, 0.12)', sx: -0.00022, sy: 0.00025 },
      { bx: 0.5, by: 0.78, r: 0.44, color: 'rgba(245, 158, 11, 0.09)', sx: 0.00018, sy: -0.00021 },
    ];

    let t = 0;
    const drawFrame = () => {
      t += 16;
      ctx.clearRect(0, 0, width, height);
      const maxDim = Math.max(width, height);

      for (const b of blobs) {
        const cx = (b.bx + Math.sin(t * b.sx) * 0.08 + (mouseX - 0.5) * 0.04) * width;
        const cy = (b.by + Math.cos(t * b.sy) * 0.06 + (mouseY - 0.5) * 0.04) * height;
        const rad = b.r * maxDim;
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
        g.addColorStop(0, b.color);
        g.addColorStop(1, 'rgba(5, 8, 15, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
      }

      if (!reduced) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    drawFrame();

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('mousemove', onMouseMove);
    };
  }, []);

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
      <canvas ref={canvasRef} className="h-full w-full opacity-90" />
      <div
        className="absolute inset-0 opacity-[0.18]"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(148,163,184,0.12) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.12) 1px, transparent 1px)',
          backgroundSize: '64px 64px',
          maskImage: 'radial-gradient(ellipse 75% 55% at 50% 15%, #000 20%, transparent 100%)',
          WebkitMaskImage: 'radial-gradient(ellipse 75% 55% at 50% 15%, #000 20%, transparent 100%)',
        }}
      />
    </div>
  );
}
