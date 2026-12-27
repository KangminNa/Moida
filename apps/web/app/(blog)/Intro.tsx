import { ModaFace, type ModaMood } from '../_ui/ModaFace';

const GITHUB = 'https://github.com/KangminNa/Moida';

/** 어디까지 연결했는지에 따라 Moda가 하는 일 */
const LINKS = [
  {
    title: 'Moida 앱만',
    body: '앱이나 화면에 떠 있는 O.D에게 말해요. Moda가 그 컴퓨터의 파일 · 명령 · 브라우저 · 앱으로 일해요',
  },
  {
    title: '앱 + Claude Code · Codex',
    body: '쓰던 도구의 첫 질문에 지난 세션을 붙여 줘요. 그 도구에서 "Moda에게 맡겨"라고 해도 돼요',
  },
  {
    title: '앱 없이 MCP만',
    body: '서버의 Moda에게 일을 맡기고 허락하면 지난 세션도 읽어요. 그 컴퓨터를 직접 다루지는 못해요',
  },
];

/** 쿠폰 버그 하나가 도구와 컴퓨터를 옮겨 가는 예 */
const DAY = [
  { where: '회사 · Codex', what: '쿠폰 버그를 고쳐요', moda: '그 세션을 내 서버에 모아 둬요' },
  {
    where: '회사 · Claude Code',
    what: '"화면 확인은 Moda에게 맡겨"',
    moda: '이 노트북의 브라우저를 열어 확인해요',
  },
  {
    where: '집 · Moida 앱',
    what: '"쿠폰 작업 어디까지 했지?"',
    moda: '회사에서 한 일을 찾아 이어 가요',
  },
];

const RULES = [
  { title: '허락한 만큼만', body: '폴더와 앱 권한을 컴퓨터마다 따로 줘요. 언제든 끄고 멈춰요' },
  { title: '내 AI 구독으로', body: '그 컴퓨터에 로그인한 Claude나 Codex로 일해요' },
  {
    title: '위험한 일은 사람이',
    body: '머지 · 결제는 사람이 해요. 컴퓨터에서 지우거나 보낼 때는 먼저 물어요',
  },
  {
    title: '비밀번호는 따로',
    body: '비밀번호와 인증 번호는 사람이 직접 넣어요. AI를 거치지 않아요',
  },
];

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

// 소개 화면 (2026-12-08, 디자인 시안 C안 "O.D 캐릭터". 2026-12-27 글을 "내 작업을 기억하고 허락한 컴퓨터에서 일하는 에이전트"로): 공통 도메인(MOIDA_APPS_URL, apps.moida.ai.kr)의 첫 화면.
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
        <h1>나만의 모이다</h1>
        <p className="intro-lead">
          어떤 AI를 쓰든 내 작업을 기억하고 내가 허락한 컴퓨터에서 이어서 일하는 에이전트, Moda를
          만나요.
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

      <section className="intro-white">
        <div className="intro-split">
          <div className="intro-copy">
            <h2>컴퓨터마다 같은 Moda가 있어요</h2>
            <p>
              Moda의 기억은 내 서버에 있어요. Moida 앱을 깐 컴퓨터에서는 그 앱이 Moda를 실행하고
              거기서 바로 일해요.
            </p>
            <p>회사에서 하던 일을 집에서 물어도 같은 기억으로 답해요.</p>
          </div>
          <div className="intro-map">
            <div className="intro-map-server">
              <b>내 Moida 서버</b>
              <span>지난 세션 · 할 일 · 진행 상황</span>
            </div>
            <div className="intro-map-line" aria-hidden="true" />
            <div className="intro-map-pcs">
              <div className="intro-map-pc">
                <ModaFace size={44} mood="work" />
                <b>회사 노트북</b>
                <span>화면 확인 중</span>
              </div>
              <div className="intro-map-pc">
                <ModaFace size={44} />
                <b>집 컴퓨터</b>
                <span>말을 기다려요</span>
              </div>
            </div>
            <small>예시</small>
          </div>
        </div>
      </section>

      <section className="intro-band">
        <h2>연결한 만큼 함께 일해요</h2>
        <div className="intro-cards">
          {LINKS.map((l) => (
            <div key={l.title} className="intro-card">
              <b>{l.title}</b>
              <span>{l.body}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="intro-white">
        <div className="intro-inner">
          <h2>도구와 컴퓨터가 바뀌어도 이어져요</h2>
          <ol className="intro-day">
            {DAY.map((d) => (
              <li key={d.where}>
                <small>{d.where}</small>
                <b>{d.what}</b>
                <span>{d.moda}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="intro-band">
        <h2>내 컴퓨터는 내가 정해요</h2>
        <div className="intro-cards">
          {RULES.map((r) => (
            <div key={r.title} className="intro-card">
              <b>{r.title}</b>
              <span>{r.body}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="intro-band intro-last">
        <h2>점을 보면 지금이 보여요</h2>
        <div className="intro-cards">
          {MOODS.map((m) => (
            <div key={m.mood} className="intro-card">
              <ModaFace size={72} mood={m.mood} />
              <b>{m.title}</b>
              <span>{m.body}</span>
            </div>
          ))}
        </div>
      </section>

      <section id="start" className="intro-start">
        <h2>서버 하나, 그다음 앱</h2>
        <p className="intro-lead">
          내 서버에 Moida를 띄우고 일할 컴퓨터마다 Moida 앱을 깔아요. 초대받은 팀원은 앱만 깔면
          돼요.
        </p>
        <pre>{`git clone https://github.com/KangminNa/moida.git && cd moida
cp .env.example .env
docker compose up -d --build`}</pre>
        <a className="intro-more" href={`${GITHUB}#시작하기`}>
          설치 순서 자세히 보기
        </a>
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
