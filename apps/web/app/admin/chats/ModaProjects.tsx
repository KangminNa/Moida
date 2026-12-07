'use client';

import { Icon } from '../../_ui/Icon';
import type { ProjectLine } from './moda-projects';

// Moda 화면 왼쪽의 프로젝트 줄 (콘솔 U4d 2026-12-07, docs/작업장.md 19.12). 맨 위 "새 프로젝트", 줄마다 이름과 상태
// (나를 기다림 · 일하는 중 · 마지막 대화). 폰에서는 화면 위 가로 줄이다 (globals.css). 옮겨도 다른 프로젝트의 일은 계속 돈다
export function ModaProjects({
  lines,
  current,
  onPick,
  onNew,
}: {
  lines: readonly ProjectLine[];
  /** 고른 줄의 열쇠. 새 프로젝트면 null */
  current: string | null;
  onPick: (key: string) => void;
  onNew: () => void;
}) {
  return (
    <nav className="moda-projects" aria-label="프로젝트">
      <button
        type="button"
        className="moda-project new"
        aria-current={current === null ? 'true' : undefined}
        onClick={onNew}
      >
        <Icon name="plus" />
        <span className="moda-project-name">새 프로젝트</span>
      </button>
      {lines.map((l) => (
        <button
          key={l.key}
          type="button"
          className="moda-project"
          aria-current={l.key === current ? 'true' : undefined}
          onClick={() => onPick(l.key)}
        >
          <span
            className="moda-project-dot"
            data-state={l.needsMe ? 'me' : l.working ? 'work' : 'idle'}
            aria-hidden="true"
          />
          <span className="moda-project-name clamp-1">{l.name}</span>
          <small className="moda-project-sub clamp-1">
            {l.needsMe
              ? '확인할 것 있음'
              : l.working
                ? '일하는 중'
                : (l.chats[0]?.title ?? '대화 없음')}
          </small>
        </button>
      ))}
    </nav>
  );
}

/** 옆 칸(브라우저 · Penpot)의 좁은 자리: 프로젝트 고르기 한 칸 */
export function ModaProjectPick({
  lines,
  current,
  onPick,
  onNew,
}: {
  lines: readonly ProjectLine[];
  current: string | null;
  onPick: (key: string) => void;
  onNew: () => void;
}) {
  return (
    <select
      className="input small moda-project-pick"
      aria-label="프로젝트"
      value={current ?? ''}
      onChange={(e) => (e.target.value ? onPick(e.target.value) : onNew())}
    >
      <option value="">+ 새 프로젝트</option>
      {lines.map((l) => (
        <option key={l.key} value={l.key}>
          {l.needsMe ? '● ' : l.working ? '◐ ' : ''}
          {l.name}
        </option>
      ))}
    </select>
  );
}
