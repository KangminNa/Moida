import { Icon } from '../_ui/Icon';
import { StoryText } from './StoryText';

// 첫 화면 소개의 06 칸마다 문 하나 · 07 바꾸지 않는 약속 (IntroStory)

const WALLS: readonly { name: string; does: string; door: string }[] = [
  { name: '서버 브라우저', does: '사이트를 대신 읽고 채워요', door: '문 · 허용 출처' },
  { name: '코드 작업 칸', does: '셸로 만들고 빌드 · 테스트', door: '문 · 허용 목록' },
  { name: '앱 함수 · Deno', does: '호출마다 프로세스 하나', door: '문 · 선언한 주소' },
];

export function IntroGuard() {
  return (
    <section className="st-sec" aria-labelledby="st-walls">
      <StoryText
        id="st-walls"
        label="06 · 안전하게 일하는 법"
        title={['위험한 일은 칸 안에서,', '칸마다 문은 하나']}
        lead="DB에 닿는 건 서버뿐이에요. 브라우저 · 코드 · 앱 함수는 각자 칸에 갇혀 있고, 바깥으로는 정해 둔 문으로만 나가요."
      >
        <ul className="st-lead st-small" style={{ paddingLeft: 18, display: 'grid', gap: 6 }}>
          <li>비밀번호는 내가 칸에 넣고, AI를 거치지 않아요</li>
          <li>마지막 클릭은 승인 뒤 AI 없는 러너가 눌러요</li>
          <li>GitHub 토큰은 AI에게 가지 않아요</li>
        </ul>
      </StoryText>
      <div className="st-board" style={{ gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className="st-node is-paper" style={{ flex: 1, justifyContent: 'center' }}>
            <span>
              서버<span className="st-tag">AI 없음</span>
            </span>
          </div>
          <div className="st-hwire" aria-hidden="true" />
          <div className="st-node" style={{ flex: 'none' }}>
            <span>
              DB<span className="st-tag">Postgres</span>
            </span>
          </div>
        </div>
        <div className="st-row3">
          {WALLS.map((wall) => (
            <div key={wall.name} className="st-wall">
              <strong>{wall.name}</strong>
              <span className="st-dim">{wall.does}</span>
              <span className="st-door">{wall.door}</span>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className="st-hwire" aria-hidden="true" />
          <span className="st-tag">인터넷</span>
          <div className="st-hwire" aria-hidden="true" />
        </div>
      </div>
    </section>
  );
}

const PROMISES: readonly { icon: string; text: string }[] = [
  { icon: 'database', text: '원본은 내 서버의 Postgres' },
  { icon: 'post', text: '들어온 기록은 버리지 않아요' },
  { icon: 'check', text: '공개 · 전송 · 삭제는 승인 뒤' },
  { icon: 'lock', text: '비밀은 AI를 거치지 않아요' },
];

export function IntroPromise() {
  return (
    <section
      className="st-sec"
      aria-labelledby="st-rules"
      style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 28 }}
    >
      <div className="st-text">
        <p className="st-mono">07 · 바꾸지 않는 약속</p>
        <h2 id="st-rules" className="st-h2">
          한 일은 전부 내 서버에 모여요
        </h2>
      </div>
      <ul
        className="st-grid2"
        style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 10 }}
      >
        {PROMISES.map((p) => (
          <li key={p.text} className="st-promise">
            <Icon name={p.icon} />
            <span>{p.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
