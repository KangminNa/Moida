'use client';

import { useState } from 'react';
import { Icon } from '../_ui/Icon';
import { INTRO_DOCS, sourceLinks } from './intro-source';
import { StoryText } from './StoryText';

// 첫 화면 소개의 08 직접 돌려 보기 (IntroStory): 서버 올리기 · 앱 만들기 명령, 구성, 문서 링크, GitHub · 앱 둘러보기.
// 명령은 저장소에 실제로 있는 것만 (README · AGENTS.md의 명령표). 소스 코드 주소가 없으면 clone 줄 · GitHub 단추 · 문서 링크를 숨긴다

type Tab = 'server' | 'app';
type Line = { mark: string; text: string; note?: boolean };

const STACK: readonly { tag: string; text: string }[] = [
  { tag: '서버 · DB', text: 'NestJS · Postgres 17' },
  { tag: '화면', text: 'Next.js' },
  { tag: '러너', text: 'Claude Code · Codex' },
  { tag: '앱 함수', text: 'Deno' },
];

/** 탭마다 명령 줄과 아래 안내 (clone 주소는 설정 값, 없으면 그 줄을 뺀다) */
function commandsOf(tab: Tab, clone: string | null): { lines: Line[]; foot: string } {
  if (tab === 'app')
    return {
      lines: [
        { mark: '$', text: 'pnpm moida app new cafe-map --use map' },
        { mark: '$', text: 'pnpm moida app check ./cafe-map' },
        { mark: '$', text: 'pnpm moida app deploy <앱 주소> ./cafe-map' },
      ],
      foot: '검사는 서버 · 러너와 같은 규칙이에요. 공개는 콘솔에서 승인해요',
    };
  return {
    lines: [
      ...(clone ? [{ mark: '$', text: `git clone ${clone}` }] : []),
      { mark: '$', text: 'cp .env.example .env' },
      { mark: '$', text: 'pnpm secret:new' },
      { mark: '#', text: '서버 키를 .env에 넣어요', note: true },
      { mark: '$', text: 'docker compose up -d --build' },
    ],
    foot: 'Docker만 있으면 돼요. 처음 뜨면 서버 로그에 설치 코드가 나와요',
  };
}

export function IntroRun({ source }: { source: string | null }) {
  const [tab, setTab] = useState<Tab>('server');
  const links = sourceLinks(source);
  const now = commandsOf(tab, links?.clone ?? null);
  const tabs: readonly [Tab, string][] = [
    ['server', '서버 올리기'],
    ['app', '앱 만들기'],
  ];
  return (
    <section className="st-sec" aria-labelledby="st-dev">
      <StoryText
        id="st-dev"
        label="08 · 직접 돌려 보기"
        title={['내 서버 하나에서', '직접 돌려요']}
        lead={
          links
            ? '코드는 GitHub에 있어요. Docker만 있으면 서버에 올리고, 앱은 CLI로 만들어 검사하고 배포해요.'
            : 'Docker만 있으면 서버에 올리고, 앱은 CLI로 만들어 검사하고 배포해요.'
        }
      >
        <ul className="st-grid2">
          {STACK.map((s) => (
            <li key={s.tag} className="st-tile">
              <span className="st-tag">{s.tag}</span>
              {s.text}
            </li>
          ))}
        </ul>
        {links?.docs && (
          <nav aria-label="문서" className="st-row" style={{ gap: 6 }}>
            {INTRO_DOCS.map((d) => (
              <a
                key={d.file}
                className="st-link"
                href={links.docs?.(d.file)}
                target="_blank"
                rel="noopener noreferrer"
              >
                {d.label} ↗
              </a>
            ))}
          </nav>
        )}
        <div className="st-row" style={{ paddingTop: 6 }}>
          {links && (
            <a
              className="st-btn is-paper"
              href={links.repo}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Icon name="code" />
              GitHub에서 보기
            </a>
          )}
          <a className="st-btn" href="?view=apps">
            앱 둘러보기
          </a>
        </div>
        {links && (
          <p className="st-mono" style={{ textTransform: 'none' }}>
            {links.label}
          </p>
        )}
      </StoryText>
      <div className="st-code">
        <div role="tablist" aria-label="명령" className="st-tabs">
          {tabs.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? 'st-tab is-on' : 'st-tab'}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <div
          className="st-code-body"
          role="tabpanel"
          style={{ fontSize: '0.84rem', padding: '20px 24px 24px' }}
        >
          {now.lines.map((line) => (
            <div key={line.text} className="st-line">
              <span className="is-mark">{line.mark}</span>
              <span className={line.note ? 'is-key' : undefined}>{line.text}</span>
            </div>
          ))}
        </div>
        <p className="st-code-foot">{now.foot}</p>
      </div>
    </section>
  );
}
