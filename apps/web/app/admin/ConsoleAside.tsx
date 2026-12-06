'use client';

import { useEffect, useRef, useState } from 'react';
import type { PackageEntry } from '../_plugins/package-types';
import { callFor } from '../_plugins/packages';
import { Icon } from '../_ui/Icon';
import { useNotify } from '../_ui/notify';
import { BROWSER_HREF } from './menu';

// 콘솔 옆 칸 (콘솔 U2 2026-12-06): 기능 패키지의 옆 칸 화면(목록 파일 menu.aside, 지금은 서버 브라우저)을
// 어느 화면에서든 창의 오른쪽에 연다. 열림 · 너비는 주소가 아니라 이 브라우저(localStorage)에 둔다:
// 화면을 옮겨도 그대로 따라오는 도구 칸이라 뒤로 가기가 닫으면 안 된다 (.claude/rules/web.md).
// 너비는 왼쪽 끝을 끌어 320~560px. 1100px보다 좁으면 카드 위에 떠 있고, 폰 폭(760px)에서는 /admin/browser로 간다.
// 닫으면 화면이 사라져 패키지 화면의 흘려받기(SSE) · 묻기도 끝난다

const KEY = 'moida_aside';
const MIN = 320;
const MAX = 560;
const WIDTH = 380;
/** 이 폭부터는 칸 대신 브라우저 창으로 간다 (globals.css 폰 폭) */
const PHONE = '(max-width: 760px)';

const clamp = (w: number) => Math.min(MAX, Math.max(MIN, Math.round(w)));

function save(open: boolean, width: number) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ open, width }));
  } catch {
    // 기억하지 못해도 지금 화면에서는 그대로
  }
}

/** 옆 칸의 열림 · 너비 (콘솔 틀이 들고 있는다) */
export function useConsoleAside() {
  const [open, setOpen] = useState(false);
  const [width, setWidth] = useState(WIDTH);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as {
        open?: unknown;
        width?: unknown;
      } | null;
      if (saved?.open === true && !window.matchMedia(PHONE).matches) setOpen(true);
      if (typeof saved?.width === 'number') setWidth(clamp(saved.width));
    } catch {
      // 기억이 없거나 막혀 있으면 닫힌 채로
    }
  }, []);
  return {
    open,
    width,
    toggle() {
      if (window.matchMedia(PHONE).matches) {
        window.location.href = BROWSER_HREF;
        return;
      }
      setOpen(!open);
      save(!open, width);
    },
    resize(next: number, done: boolean) {
      setWidth(clamp(next));
      if (done) save(open, clamp(next));
    },
  };
}

export function ConsoleAside({
  entry,
  width,
  onResize,
  onClose,
}: {
  entry: PackageEntry;
  width: number;
  onResize: (width: number, done: boolean) => void;
  onClose: () => void;
}) {
  const notify = useNotify();
  const call = useRef(callFor(entry.plugin)).current;
  const Aside = entry.Aside;

  /** 왼쪽 끝을 끌어 너비를 바꾼다 (오른쪽에 붙은 칸이라 왼쪽으로 끌면 넓어진다) */
  function drag(e: React.PointerEvent<HTMLButtonElement>) {
    const startX = e.clientX;
    const startWidth = width;
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => onResize(startWidth + startX - ev.clientX, false);
    const up = (ev: PointerEvent) => {
      onResize(startWidth + startX - ev.clientX, true);
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  }

  /** 키보드로도 너비를 바꾼다 (← 넓게 · → 좁게) */
  function key(e: React.KeyboardEvent) {
    if (e.key === 'ArrowLeft') onResize(width + 20, true);
    if (e.key === 'ArrowRight') onResize(width - 20, true);
  }

  if (!Aside) return null;
  return (
    <aside className="console-aside" style={{ width }} aria-label={entry.name}>
      <button
        type="button"
        className="console-aside-grip"
        aria-label="옆 칸 너비 (← 넓게, → 좁게)"
        onPointerDown={drag}
        onKeyDown={key}
      />
      <div className="console-aside-head">
        <Icon name={entry.icon} />
        <b className="clamp-1">{entry.name}</b>
        <a className="ghost small" href={BROWSER_HREF}>
          크게
        </a>
        <button type="button" className="icon-button" aria-label="옆 칸 닫기" onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <Aside call={call} notify={notify} />
    </aside>
  );
}
