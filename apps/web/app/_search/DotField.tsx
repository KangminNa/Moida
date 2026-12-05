'use client';

import { useEffect, useRef } from 'react';

/** 점 사이 간격(px) */
const GAP = 28;

// 첫 화면 뒤의 점 판 (E안): 천천히 숨 쉬는 점들. 움직임 줄이기를 켠 기기는 멈춘 그림만 그린다.
// 색은 판의 글자색(--fg)을 읽어 옅게 쓴다
export function DotField() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const color = getComputedStyle(canvas).color;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    const draw = (t: number) => {
      const ratio = window.devicePixelRatio || 1;
      const { width, height } = canvas.getBoundingClientRect();
      if (canvas.width !== Math.round(width * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = color;
      for (let x = GAP / 2; x < width; x += GAP)
        for (let y = GAP / 2; y < height; y += GAP) {
          const wave = Math.sin(x * 0.012 + y * 0.018 + t / 1800);
          ctx.globalAlpha = 0.06 + 0.1 * (wave + 1) * (1 - y / height);
          ctx.beginPath();
          ctx.arc(x, y, 1.1, 0, Math.PI * 2);
          ctx.fill();
        }
      if (!still) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div className="search-dots" aria-hidden="true">
      <canvas ref={ref} />
    </div>
  );
}
