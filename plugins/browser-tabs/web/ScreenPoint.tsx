import { type PointerEvent, useRef, useState } from 'react';

// 가리키기 (콘솔 U4b 2026-12-07, docs/브라우저.md 12장): 브라우저 창에서 [가리키기]를 켜면 화면 위에 이 층이 덮여
// 누르기 대신 끌어서 영역을 고른다. 영역은 그림 크기에 대한 비율(0~1)로 넘기고, 자른 그림은 이 화면의 미리 보기로만 쓴다
// (AI에게 가지 않는다: 에이전트는 관문으로 그 탭을 직접 본다, 원칙 8). 너무 작게 끌면(그림의 2% 미만) 고르지 않는다

/** 가리킨 영역: 그림 크기에 대한 비율 0~1 */
export type ScreenArea = { x: number; y: number; w: number; h: number };

/** 이만큼보다 작게 끈 것은 잘못 누른 것으로 본다 (비율) */
const MIN = 0.02;

export function ScreenPoint({
  image,
  onArea,
}: {
  /** 지금 화면 그림 (자른 미리 보기를 만든다) */
  image: HTMLImageElement | null;
  /** 고른 영역과 그 자리의 작은 미리 보기(data URL, 만들지 못하면 빈 글) */
  onArea: (area: ScreenArea, preview: string) => void;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const [box, setBox] = useState<ScreenArea | null>(null);

  /** 누른 자리 → 층 안의 비율 (0~1로 자른다) */
  function at(e: PointerEvent<HTMLDivElement>): { x: number; y: number } {
    const rect = layer.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    const clamp = (n: number) => Math.min(1, Math.max(0, n));
    return {
      x: clamp((e.clientX - rect.left) / rect.width),
      y: clamp((e.clientY - rect.top) / rect.height),
    };
  }

  function boxOf(a: { x: number; y: number }, b: { x: number; y: number }): ScreenArea {
    return {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      w: Math.abs(a.x - b.x),
      h: Math.abs(a.y - b.y),
    };
  }

  function down(e: PointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = at(e);
    setBox(null);
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    if (start.current) setBox(boxOf(start.current, at(e)));
  }

  function up(e: PointerEvent<HTMLDivElement>) {
    const from = start.current;
    start.current = null;
    setBox(null);
    if (!from) return;
    const area = boxOf(from, at(e));
    if (area.w < MIN || area.h < MIN) return;
    onArea(area, crop(image, area));
  }

  return (
    <div
      ref={layer}
      className="screen-point"
      role="application"
      aria-label="끌어서 가리킬 영역을 골라요"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => {
        start.current = null;
        setBox(null);
      }}
    >
      {box && (
        <span
          className="screen-point-box"
          style={{
            left: `${box.x * 100}%`,
            top: `${box.y * 100}%`,
            width: `${box.w * 100}%`,
            height: `${box.h * 100}%`,
          }}
        />
      )}
    </div>
  );
}

/** 고른 자리를 긴 변 240px로 잘라 미리 보기 (이 화면에서만 보인다). 그림이 없으면 빈 글 */
function crop(image: HTMLImageElement | null, area: ScreenArea): string {
  if (!image || image.naturalWidth === 0) return '';
  const sw = area.w * image.naturalWidth;
  const sh = area.h * image.naturalHeight;
  const scale = Math.min(1, 240 / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const pen = canvas.getContext('2d');
  if (!pen) return '';
  pen.drawImage(
    image,
    area.x * image.naturalWidth,
    area.y * image.naturalHeight,
    sw,
    sh,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  return canvas.toDataURL('image/jpeg', 0.8);
}
