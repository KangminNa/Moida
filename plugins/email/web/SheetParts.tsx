import type { CSSProperties, ReactNode } from 'react';

// 메일 알림 › 사람 탭의 옆 시트 틀 (2026-12-01): 시트 · 칸 · 스위치. 색 · 그림자 · 둥글기는 콘솔 토큰(globals.css)으로

/** 서버에 한 번 보내고 다시 읽는다 (ask: 먼저 물을 글) */
export type Act = (path: string, body: object, done: string, ask?: string) => Promise<boolean>;

const SHEET: CSSProperties = {
  position: 'fixed',
  top: 12,
  right: 12,
  bottom: 12,
  zIndex: 40,
  width: 'min(440px, calc(100% - 24px))',
  overflowY: 'auto',
  padding: 20,
  borderRadius: 'var(--radius-sheet)',
  background: 'var(--bg)',
  boxShadow: 'var(--float-2)',
};
const SCRIM: CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 39,
  background: 'rgba(0,0,0,.28)',
};
const BLOCK: CSSProperties = {
  background: 'var(--raised)',
  borderRadius: 'var(--radius)',
  padding: 14,
};

/** 시트 틀: 머리(이름 · 종류 · 닫기)와 Esc · 바깥 누르기로 닫기 */
export function Sheet({
  title,
  kind,
  onClose,
  children,
}: {
  title: string;
  kind?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <>
      <div style={SCRIM} onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={SHEET}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <div className="row" style={{ alignItems: 'center', marginBottom: 16 }}>
          <b>{title}</b>
          {kind && <span className="pill">{kind}</span>}
          <button type="button" className="ghost" style={{ marginLeft: 'auto' }} onClick={onClose}>
            닫기
          </button>
        </div>
        <div className="stack">{children}</div>
      </aside>
    </>
  );
}

export function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section style={BLOCK} className="stack" aria-label={title}>
      <small className="note">{title}</small>
      {children}
    </section>
  );
}

export function Switch({
  on,
  label,
  disabled,
  flip,
}: {
  on: boolean;
  label: string;
  disabled?: boolean;
  flip: () => void;
}) {
  return (
    <label className="row" style={{ gap: 6, alignItems: 'center' }}>
      <small>{label}</small>
      <button
        type="button"
        role="switch"
        className="switch"
        aria-checked={on}
        aria-label={label}
        disabled={disabled}
        onClick={flip}
      />
    </label>
  );
}
