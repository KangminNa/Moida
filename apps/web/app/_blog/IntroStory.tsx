'use client';

import { useEffect, useState } from 'react';
import './intro-story.css';
import { IntroRun } from './IntroRun';
import { IntroGuard, IntroPromise } from './IntroSafety';
import { IntroEcc, IntroGate, IntroGrow } from './IntroWork';
import { StoryText } from './StoryText';

// 첫 화면 소개를 내리면 이어지는 칸들 (2026-11-29, 사용자 "소개에서 개발 구조 설계까지 보여주려고"):
// 01 구조 → 02 루프 → 03 ECC에서 가져온 틀 → 04 자라는 에이전트 → 05 넘기기 전에 → 06 칸마다 문 → 07 약속 → 08 직접 돌려 보기.
// 칸마다 왼쪽 글 · 오른쪽 도식. 문구는 지금 구현된 것에서만 가져온다 (숫자를 지어내지 않고, 보기로 든 것은 "예시"로 적는다).

const ROLES: readonly { name: string; strong?: boolean }[] = [
  { name: '기획' },
  { name: '리서치' },
  { name: '글쓰기' },
  { name: '디자인', strong: true },
  { name: '설계' },
  { name: '개발', strong: true },
  { name: '테스트', strong: true },
  { name: '브라우저' },
  { name: '검토' },
  { name: '코드 검토' },
  { name: '회고' },
  { name: '기록' },
];

function IntroHow() {
  return (
    <section className="st-sec" aria-labelledby="st-how" id="how">
      <StoryText
        id="st-how"
        label="01 · 어떻게 돌아가나요"
        title={['말은 대표 하나에게,', '일은 에이전트들이 나눠서']}
        lead="대화는 Moda 에이전트와만 해요. Moda가 완료 조건을 정하고 열두 역할 에이전트에게 나눠 맡기면, 남는 컴퓨터의 러너가 일을 빌려 가서 처리해요. 서버 본체에는 AI가 없고, 러너는 MCP로만 서버와 이야기해요."
      />
      <div className="st-board">
        <div className="st-node" style={{ justifyContent: 'flex-start' }}>
          <span className="st-me">나</span>
          <span>"서울 카페 지도 앱 만들어 줘"</span>
        </div>
        <div className="st-wire" aria-hidden="true" />
        <div className="st-node is-paper st-glow">
          <span>Moda 에이전트</span>
          <span className="st-tag">완료 조건 · 계획 · 엔진 고르기</span>
        </div>
        <div className="st-wire" aria-hidden="true" />
        <div className="st-node" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <span className="st-tag">에이전트 열두 역할 · 동시에</span>
          <ul className="st-chips">
            {ROLES.map((r) => (
              <li key={r.name} className={r.strong ? 'st-chip is-strong' : 'st-chip'}>
                {r.name}
              </li>
            ))}
          </ul>
        </div>
        <div className="st-wire" aria-hidden="true" />
        <div className="st-row3">
          {['서버', '집 컴퓨터', '회사 컴퓨터'].map((where) => (
            <div key={where} className="st-cell">
              <span className="st-tag">러너</span>
              {where}
            </div>
          ))}
        </div>
        <div className="st-wire" aria-hidden="true" />
        <div className="st-node">
          <span>결과 카드</span>
          <span className="st-pill">승인</span>
        </div>
      </div>
    </section>
  );
}

const LOOP = ['계획', '맡기기', '기다리기', '검토', '고치기'] as const;
const STOPS = [
  '고치기는 기본 3번',
  '점수가 안 오르면 나에게',
  '맴도는 에이전트는 러너가 멈춤',
  '자동화 3번 실패면 끄기',
] as const;
const LOOP_MS = 1300;

/** 원 위 다섯 단계의 자리 (판의 %) */
function loopSpot(i: number): { left: string; top: string } {
  const angle = -Math.PI / 2 + (i / LOOP.length) * Math.PI * 2;
  return {
    left: `${(50 + Math.cos(angle) * 31.8).toFixed(2)}%`,
    top: `${(50 + Math.sin(angle) * 31.8).toFixed(2)}%`,
  };
}

function IntroLoop() {
  const [step, setStep] = useState(0);
  const [round, setRound] = useState(1);

  // 1.3초마다 다음 단계에 불을 옮기고, 한 바퀴 돌면 고친 횟수를 올린다 (3번 다음은 1부터). 움직임 줄이기면 멈춘다
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => {
      setStep((s) => {
        const next = (s + 1) % LOOP.length;
        if (next === 0) setRound((r) => (r % 3) + 1);
        return next;
      });
    }, LOOP_MS);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <section className="st-sec" aria-labelledby="st-loop">
      <StoryText
        id="st-loop"
        label="02 · 루프"
        title={['끝날 때까지 돌고,', '멈출 때를 알아요']}
        lead="대표는 한 번에 끝내지 않아요. 완료 조건을 넘을 때까지 되풀이하고, 대화를 닫아도 서버가 다시 깨워 이어 가요."
      >
        <ul className="st-grid2">
          {STOPS.map((text, i) => (
            <li key={text} className="st-tile">
              <span className="st-tag">멈춤 {i + 1}</span>
              {text}
            </li>
          ))}
        </ul>
      </StoryText>
      <div className="st-board st-loop">
        <svg viewBox="0 0 440 440" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          <circle
            cx="220"
            cy="220"
            r="140"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.22"
            strokeWidth="2"
            strokeDasharray="3 7"
          />
          <path
            d="M 312 116 A 140 140 0 0 1 356 186"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
          />
          <path
            d="M 350 176 L 357 190 L 343 189"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <div className="st-loop-mid">
          <span className="st-tag">완료 조건을 넘을 때까지</span>
          <strong aria-live="off">고치기 {round} / 3</strong>
        </div>
        <ol
          aria-label="대표가 되풀이하는 순서"
          style={{ margin: 0, padding: 0, listStyle: 'none' }}
        >
          {LOOP.map((name, i) => (
            <li key={name} className={i === step ? 'st-step is-on' : 'st-step'} style={loopSpot(i)}>
              {name}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** 소개를 내리면 이어지는 01~08. source는 콘솔 › 사이트의 소스 코드 주소 (없으면 그 링크들을 숨긴다) */
export function IntroStory({ source }: { source: string | null }) {
  return (
    <div className="st-wrap">
      <div className="st-inner">
        <IntroHow />
        <IntroLoop />
        <IntroEcc />
        <IntroGrow />
        <IntroGate />
        <IntroGuard />
        <IntroPromise />
        <IntroRun source={source} />
      </div>
    </div>
  );
}
