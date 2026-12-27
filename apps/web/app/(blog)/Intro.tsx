import { ModaFace, type ModaMood } from '../_ui/ModaFace';

const GITHUB = 'https://github.com/KangminNa/Moida';

/** 같은 구독을 그대로 쓸 때와 Moida를 더했을 때 */
const COMPARE = [
  { what: '지난 작업', plain: '도구와 컴퓨터마다 따로 남아요', moida: '내 서버 한곳에 모여요' },
  {
    what: '새 대화',
    plain: '어디까지 했는지 다시 설명해요',
    moida: '관련된 지난 작업을 찾아 붙여 줘요',
  },
  { what: '다른 컴퓨터', plain: '그 자리에서 새로 시작해요', moida: '하던 일을 이어서 해요' },
  { what: '팀 작업', plain: '동료에게 물어봐요', moida: '팀의 지난 작업도 함께 찾아요' },
];

/** 구독 하나로 맡기는 일 */
const WORKS = [
  { title: '코드', body: '저장소를 고치고 테스트하고 GitHub PR까지 올려요' },
  { title: '브라우저와 앱', body: '내 컴퓨터의 화면을 보고 직접 누르고 입력해요' },
  { title: '파일과 명령', body: '허락한 폴더에서 파일을 정리하고 명령을 실행해요' },
  { title: '할 일 정리', body: '쪽지와 게시글을 읽고 할 일 카드로 만들어요' },
  { title: '되풀이하는 일', body: '정한 시간마다 알아서 시작해요' },
  { title: '여러 일 함께', body: '큰 일을 나눠서 나란히 하고 결과를 모아 와요' },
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
  { title: '내 구독 그대로', body: 'API 키가 없어도 돼요. 쓰던 구독의 사용 한도 안에서 일해요' },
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

// 소개 화면 (2026-12-08, 디자인 시안 C안 "O.D 캐릭터". 2026-12-27 글을 "AI 구독 하나로 최고의 에이전트를"로): 공통 도메인(MOIDA_APPS_URL, apps.moida.ai.kr)의 첫 화면.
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
          AI 구독 하나로
          <br />
          최고의 에이전트를
        </h1>
        <p className="intro-lead">
          지금 쓰는 Claude나 Codex 구독을 연결하세요. Moda가 지난 작업을 기억하고 코드부터 브라우저,
          앱까지 내 컴퓨터에서 일해요.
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
        <div className="intro-inner">
          <h2>같은 구독으로 더 많이 해요</h2>
          <table className="intro-compare">
            <thead>
              <tr>
                <td />
                <th scope="col">구독만 쓸 때</th>
                <th scope="col">Moida와 함께</th>
              </tr>
            </thead>
            <tbody>
              {COMPARE.map((c) => (
                <tr key={c.what}>
                  <th scope="row">{c.what}</th>
                  <td>{c.plain}</td>
                  <td>{c.moida}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="intro-band">
        <h2>구독 하나로 맡기는 일</h2>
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

      <section className="intro-white">
        <div className="intro-split">
          <div className="intro-copy">
            <h2>기억은 내 서버에, 일은 내 컴퓨터에서</h2>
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
