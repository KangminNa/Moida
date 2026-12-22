import { ModaFace, type ModaMood } from '../_ui/ModaFace';

const GITHUB = 'https://github.com/KangminNa/Moida';

/** 점이 말하는 네 상태 (콘솔의 Moda 얼굴과 같다) */
const MOODS: { mood: ModaMood; title: string; body: string }[] = [
  {
    mood: 'idle',
    title: '쉬는 중',
    body: '말을 기다려요. 프로젝트를 고를 필요 없이 바로 말하면 돼요',
  },
  {
    mood: 'work',
    title: '일하는 중',
    body: '점이 뛰어요. 계획을 세우고 일을 나눠 하는 중',
  },
  {
    mood: 'wait',
    title: '승인 기다림',
    body: '점이 비어요. 바깥을 바꾸는 일이라 사람의 승인이 필요해요',
  },
  { mood: 'fail', title: '막힘', body: '점이 빨개요. 무엇에 막혔는지 대화로 말해 줘요' },
];

/** 화면 예시의 일 세 줄 */
const LANES = [
  { name: '파일 · 내 컴퓨터', state: '끝남', tone: 'done' },
  { name: '코드 · GitHub PR', state: '일하는 중', tone: 'run' },
  { name: '브라우저 · 화면 확인', state: '기다림', tone: 'wait' },
] as const;

// 소개 화면 (2026-12-08, 디자인 시안 C안 "O.D 캐릭터"): 공통 도메인(MOIDA_APPS_URL, apps.moida.ai.kr)의 첫 화면.
// 로그인 없이 보이는 정적인 글뿐이고 서버 API를 부르지 않는다. 색은 globals.css의 토큰(콘솔과 같은 C안)
export function Intro() {
  return (
    <main className="intro">
      <section id="top" className="intro-hero">
        <svg className="intro-mark" viewBox="0 0 640 220" role="img" aria-label="O.D, Moda의 얼굴">
          <circle
            cx="150"
            cy="110"
            r="78"
            fill="none"
            stroke="var(--accent-ink)"
            strokeWidth="30"
          />
          <path
            d="M400 32h56a78 78 0 0 1 0 156h-56z"
            fill="none"
            stroke="var(--accent-ink)"
            strokeWidth="30"
            strokeLinejoin="round"
          />
          <circle className="intro-dot" cx="300" cy="170" r="24" fill="var(--accent)" />
        </svg>
        <h1>점 하나가 일해요</h1>
        <p className="intro-lead">
          Moda는 Moida의 O와 D 사이에 선 점이에요. 말을 받으면 뛰기 시작해요. 코드 · 브라우저 ·
          컴퓨터 일을 끝내면 승인할 것만 들고 와요.
        </p>
        <div className="intro-actions">
          <a className="intro-primary" href="#start">
            Moda 데려오기
          </a>
          <a className="intro-secondary" href={GITHUB}>
            GitHub
          </a>
        </div>
      </section>

      <section className="intro-band">
        <h2>점을 보면 지금이 보여요</h2>
        <div className="intro-moods">
          {MOODS.map((m) => (
            <div key={m.mood} className="intro-card">
              <ModaFace size={72} mood={m.mood} />
              <b>{m.title}</b>
              <span>{m.body}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="intro-white">
        <div className="intro-split">
          <div className="intro-copy">
            <h2>모이다 → Moida</h2>
            <p>
              흩어진 AI 세션이 내 서버 한곳에 모여요. Moda는 그 세션을 읽고 이어서 일해요.
              컴퓨터마다 Moida 앱을 깔면 그 컴퓨터의 파일 · 셸 · 앱으로도 일해요.
            </p>
            <p>
              서버 본체에는 AI가 없어요. 발행 · 전송 · 삭제는 AI가 직접 하지 못하고 비밀번호도 AI를
              거치지 않아요.
            </p>
          </div>
          <div className="intro-sample">
            <div className="intro-sample-head">
              <ModaFace size={28} mood="work" />
              <b>Moda</b>
              <span>일하는 중</span>
            </div>
            {LANES.map((l) => (
              <div key={l.name} className="intro-lane">
                <span>{l.name}</span>
                <span className={`intro-lane-state ${l.tone}`}>{l.state}</span>
              </div>
            ))}
            <small>화면 예시</small>
          </div>
        </div>
      </section>

      <section id="start" className="intro-start">
        <h2>내 서버에 Moda 두기</h2>
        <pre>{`git clone https://github.com/KangminNa/moida.git && cd moida
cp .env.example .env
docker compose up -d --build`}</pre>
        <nav aria-label="바로 가기" className="intro-dock">
          <a href="#top" aria-label="맨 위로" className="intro-dock-face">
            <ModaFace size={36} />
          </a>
          <a href="#top">소개</a>
          <a href="#start">설치</a>
          <a href={GITHUB}>GitHub</a>
        </nav>
      </section>
    </main>
  );
}
