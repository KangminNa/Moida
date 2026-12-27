import { ModaFace, type ModaMood } from '../_ui/ModaFace';

const GITHUB = 'https://github.com/KangminNa/Moida';

/** 그림 위쪽: 한곳에 모이는 것 */
const SOURCES = ['내 Claude Code', '내 Codex', '팀원의 세션', 'MCP · API'];

const WORKS = [
  { title: '세션 모으기', body: 'Claude Code와 Codex에서 한 작업을 원본 그대로 한곳에 모아요' },
  { title: '지난 작업 이어 가기', body: '새 대화를 시작하면 관련된 세션을 찾아 붙여 줘요' },
  { title: '팀과 함께 쓰기', body: '팀원의 세션도 함께 찾고 허락받은 컴퓨터에 일을 맡겨요' },
  { title: '도구 연결하기', body: 'MCP와 API를 붙여 두면 Moda가 필요할 때 골라 써요' },
  { title: '내 컴퓨터에서 일하기', body: '파일과 명령은 물론 브라우저와 데스크톱 앱까지 다뤄요' },
  { title: '일 맡기기', body: '코드를 고쳐 PR을 올리고 정한 시간마다 되풀이해요' },
];

/** 다르게 만든 점 */
const WAYS = [
  {
    title: 'RAG 없이',
    body: '세션을 조각내 벡터로 바꾸지 않아요. 원본을 그대로 두고 AI가 관련된 세션을 골라 필요한 대목을 직접 읽어요',
  },
  {
    title: '하네스를 새로 만들지 않고',
    body: 'Claude Code와 Codex를 그대로 실행해요. 그 도구가 좋아지면 Moda도 함께 좋아져요',
  },
  {
    title: '오픈소스로',
    body: '코드를 모두 공개해요. 내 서버에 직접 설치하고 세션 원본도 그 서버에 보관해요',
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
  { title: '쓰던 AI 그대로', body: '그 컴퓨터에 로그인한 Claude나 Codex로 일해요' },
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

// 소개 화면 (2026-12-08, 디자인 시안 C안 "O.D 캐릭터". 2026-12-27 글을 "여러 AI와 세션을 한곳에서"로): 공통 도메인(MOIDA_APPS_URL, apps.moida.ai.kr)의 첫 화면.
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
        <p className="intro-name">나만의 모이다</p>
        <h1>
          여러 AI와 세션을
          <br />
          한곳에서
        </h1>
        <p className="intro-lead">
          쓰는 AI 도구도, 함께 일하는 사람도 늘어나요. 흩어진 세션을 내 서버에 모으고 Moda가 이어서
          일하는 오픈소스 에이전트예요.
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
            <h2>흩어진 작업을 한곳에</h2>
            <p>
              세션은 도구마다, 컴퓨터마다, 사람마다 따로 쌓여요. 새 기능이 나올 때마다 도구도 하나씩
              늘어나요.
            </p>
            <p>
              Moida는 그 세션과 도구를 내 서버에서 함께 관리해요. Moda는 거기서 필요한 것을 찾아 내
              컴퓨터에서 일해요.
            </p>
          </div>
          <div className="intro-map">
            <ul className="intro-map-from">
              {SOURCES.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
            <div className="intro-map-stem" aria-hidden="true" />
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
        <h2>할 수 있는 일</h2>
        <div className="intro-cards three">
          {WORKS.map((w) => (
            <div key={w.title} className="intro-card">
              <b>{w.title}</b>
              <span>{w.body}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="intro-white">
        <div className="intro-inner">
          <h2>이렇게 만들었어요</h2>
          <ul className="intro-day">
            {WAYS.map((w) => (
              <li key={w.title}>
                <b>{w.title}</b>
                <span>{w.body}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="intro-band">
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
