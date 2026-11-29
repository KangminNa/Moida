import type { ReactNode } from 'react';

/** 첫 화면 소개를 내린 칸(IntroStory) 하나의 글 쪽: 번호 · 이름, 제목(두 줄), 설명, 덧붙임 */
export function StoryText({
  id,
  label,
  title,
  lead,
  children,
}: {
  id: string;
  label: string;
  title: readonly [string, string];
  lead: string;
  children?: ReactNode;
}) {
  return (
    <div className="st-text">
      <p className="st-mono">{label}</p>
      <h2 id={id} className="st-h2">
        {title[0]}
        <br />
        {title[1]}
      </h2>
      <p className="st-lead">{lead}</p>
      {children}
    </div>
  );
}
