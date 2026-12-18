'use client';

import { useEffect, useRef, useState } from 'react';
import { SAMPLE_SIGNATURE_HEX } from './sig';

/**
 * Hero visual: a "verifier" panel that shows what the vault does on chain.
 * Top: a lattice plane (dots and lines in perspective) with a wave running
 * through it. Middle: a real ML-DSA-87 signature streaming by. Bottom: the
 * check steps of __check_auth lighting up one after another.
 */

const STEPS = ['Hash the authorization payload', 'Load the vault public key', 'verify_sig_ml_dsa_65', 'Authorize the transfer'];

function LatticePlane() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    let w = 0;
    let h = 0;
    let dpr = 1;
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const N = 17; // points per side
    const draw = (t: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const pts: { x: number; y: number; k: number }[][] = [];
      for (let i = 0; i < N; i++) {
        const row: { x: number; y: number; k: number }[] = [];
        for (let j = 0; j < N; j++) {
          // plane coordinates in -1..1
          const px = (j / (N - 1)) * 2 - 1;
          const pz = (i / (N - 1)) * 2 - 1;
          const d = Math.hypot(px, pz);
          const wave = Math.sin(d * 7 - t * 2.2) * Math.exp(-d * 1.2);
          const py = wave * 0.28;
          // camera tilted down at the plane: rotate around the x axis, then project
          const a = 0.95;
          const X = px * 1.55;
          const yr = py * Math.cos(a) - pz * Math.sin(a);
          const zr = py * Math.sin(a) + pz * Math.cos(a) + 3.1;
          const f = Math.min(h * 1.45, w * 0.7);
          const x = w / 2 + (X / zr) * f;
          const y = h * 0.56 - (yr / zr) * f;
          row.push({ x, y, k: (wave + 1) / 2 });
        }
        pts.push(row);
      }
      ctx.lineWidth = 1;
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          const p = pts[i][j];
          const depth = i / (N - 1);
          ctx.strokeStyle = `rgba(94,234,212,${0.06 + 0.16 * depth})`;
          if (j + 1 < N) {
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(pts[i][j + 1].x, pts[i][j + 1].y);
            ctx.stroke();
          }
          if (i + 1 < N) {
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(pts[i + 1][j].x, pts[i + 1][j].y);
            ctx.stroke();
          }
        }
      }
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          const p = pts[i][j];
          const depth = i / (N - 1);
          const glow = Math.pow(p.k, 3);
          ctx.fillStyle = glow > 0.55 ? `rgba(204,251,241,${0.5 + 0.5 * depth})` : `rgba(94,234,212,${0.25 + 0.5 * depth})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 0.8 + depth * 1.4 + glow * 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    let visible = true;
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
    io.observe(canvas);
    const start = performance.now();
    const loop = (now: number) => {
      if (visible) draw((now - start) / 1000);
      raf = requestAnimationFrame(loop);
    };
    if (reduced) draw(1.2);
    else raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
    };
  }, []);

  return <canvas ref={ref} aria-hidden="true" className="h-full w-full" />;
}

function useStep() {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setStep(STEPS.length);
      return;
    }
    const id = setInterval(() => setStep((s) => (s + 1) % (STEPS.length + 3)), 900);
    return () => clearInterval(id);
  }, []);
  return step;
}

export function VerifierPanel() {
  const step = useStep();
  const hex = SAMPLE_SIGNATURE_HEX.match(/.{1,64}/g) ?? [];
  const done = step >= STEPS.length;

  return (
    <div className="relative overflow-hidden rounded-2xl border border-black/10 bg-[#0a0f12] text-white shadow-[0_40px_100px_-40px_rgba(10,15,18,0.7)]">
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
        <span className="font-mono text-[13px] text-white/70">vault.__check_auth()</span>
        <span
          className={`flex items-center gap-1.5 rounded-md px-2 py-0.5 font-mono text-[12px] transition-colors ${
            done ? 'bg-emerald-400/15 text-emerald-300' : 'bg-white/5 text-white/50'
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${done ? 'bg-emerald-300' : 'animate-pulse bg-white/50'}`} />
          {done ? 'authorized' : 'verifying'}
        </span>
      </div>

      <div className="h-[210px] border-b border-white/10 sm:h-[240px]">
        <LatticePlane />
      </div>

      <div className="grid gap-0 sm:grid-cols-[1.15fr_1fr]">
        <div className="border-b border-white/10 p-5 sm:border-r sm:border-b-0">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[12px] font-medium text-white/50">ML-DSA-87 signature</span>
            <span className="font-mono text-[12px] text-white/40">4,627 bytes</span>
          </div>
          <div className="relative h-[150px] overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,black_18%,black_82%,transparent)]">
            <div className="animate-[sigscroll_40s_linear_infinite] font-mono text-[11px] leading-[1.55] break-all text-teal-200/70 motion-reduce:animate-none">
              {[...hex, ...hex].map((line, i) => (
                <div key={i}>{line}</div>
              ))}
            </div>
          </div>
        </div>
        <ol className="flex flex-col gap-2.5 p-5">
          {STEPS.map((s, i) => {
            const on = step > i;
            return (
              <li key={s} className={`flex items-center gap-2.5 text-[13px] transition-colors ${on ? 'text-white' : 'text-white/35'}`}>
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] ${
                    on ? 'border-emerald-300 bg-emerald-300 text-[#0a0f12]' : 'border-white/20'
                  }`}
                >
                  {on ? '✓' : ''}
                </span>
                <span className={i === 2 ? 'font-mono text-[12.5px]' : ''}>{s}</span>
              </li>
            );
          })}
          <li className="mt-auto pt-2 font-mono text-[11.5px] text-white/40">context steq/v1 · ~4.8M CPU instructions on chain</li>
        </ol>
      </div>
    </div>
  );
}
