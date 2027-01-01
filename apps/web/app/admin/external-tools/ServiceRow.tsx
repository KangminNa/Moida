import type { ReactNode } from 'react';

/** 연결 한 줄: 첫 글자 · 이름 · 설명 줄들 · 오른쪽 (칩 · 상태 · 버튼) */
export function ServiceRow({
  mark,
  title,
  lines,
  under,
  children,
}: {
  /** 비우면 이름의 첫 글자 */
  mark?: ReactNode;
  title: string;
  lines: readonly (string | null | false)[];
  /** 설명 아래 (입력 칸) */
  under?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="list-cell svc-row">
      <span className="svc-i" aria-hidden="true">
        {mark ?? [...title.trim()][0]?.toUpperCase()}
      </span>
      <div className="svc-w">
        <b>{title}</b>
        {lines.map((line) => line && <small key={line}>{line}</small>)}
        {under}
      </div>
      {children}
    </li>
  );
}
