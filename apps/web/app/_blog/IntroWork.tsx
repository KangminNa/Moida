import { StoryText } from './StoryText';

// 첫 화면 소개의 03 ECC에서 가져온 틀 · 04 자라는 에이전트 · 05 넘기기 전에 (IntroStory).
// 04 · 05의 내용은 실제 기록이 아니라 모양을 보이는 예시라 "예시"로 적는다

const ROLE_PARTS = [
  '하는 일',
  '일하는 순서',
  '결과 형식',
  '끝내기 전에 확인',
  '하지 않는 것',
] as const;

export function IntroEcc() {
  return (
    <section className="st-sec" aria-labelledby="st-ecc">
      <StoryText
        id="st-ecc"
        label="03 · ECC에서 가져온 일하는 틀"
        title={['역할은 정의 파일로,', '기준은 먼저 묻고 고정']}
        lead="Claude Code 에이전트 묶음 ECC의 방식 가운데 원칙과 맞는 것만 가져왔어요. 역할은 코드 밖 정의 파일에 같은 형식으로 적고, 일을 시작하기 전에 결과를 가를 것만 물어 계획을 고정해요."
      >
        <ul className="st-chips">
          {['목표 확인 질문', '계획 고정', '조건마다 1~5점', '피드백에서 배우기'].map((name) => (
            <li key={name} className="st-chip" style={{ padding: '8px 12px' }}>
              {name}
            </li>
          ))}
        </ul>
      </StoryText>
      <div className="st-stack">
        <div className="st-code">
          <div className="st-code-head">task/agent-roles.json › 검토자</div>
          <div className="st-code-body">
            <div>
              <span className="is-key">언제 맡기나 </span>다 만든 결과를 다른 눈으로 확인할 때
            </div>
            {ROLE_PARTS.map((part) => (
              <div key={part} className="is-key">
                {part} · · ·
              </div>
            ))}
            <div>+ 스킬의 교훈</div>
          </div>
        </div>
        <div className="st-paper">
          <span className="st-tag">대표의 질문 · 예시</span>
          <strong style={{ fontSize: '0.9375rem' }}>누가 주로 보나요?</strong>
          <div className="st-answers">
            <span className="st-answer is-on">카페를 찾는 방문자 · 추천</span>
            <span className="st-answer">나 혼자</span>
          </div>
          <span className="st-paper-btn">추천대로 진행</span>
        </div>
      </div>
    </section>
  );
}

export function IntroGrow() {
  return (
    <section className="st-sec" aria-labelledby="st-grow">
      <StoryText
        id="st-grow"
        label="04 · 에이전트는 일할수록 자라요"
        title={['잘 된 방법은 스킬로,', '틀린 방법은 규칙으로']}
        lead="역할마다 맞는 스킬을 점수로 골라 쓰고, 잘 된 방법은 스킬 고침으로 제안해요. 승인하면 새 버전이 되고 버전마다 성적이 남아요. 내가 고친 것에서 배운 교훈은 그 스킬에 붙어 다음 일에 도움이 됐는지 세요."
      />
      <div className="st-board" style={{ gap: 18 }}>
        <span className="st-tag">스킬 moida-make · 버전이 쌓여요 (예시)</span>
        <div className="st-versions">
          <div className="st-version">
            <b>v1</b>
            <span className="st-dim">처음 버전</span>
          </div>
          <div className="st-hwire" aria-hidden="true" />
          <div className="st-version">
            <b>v2</b>
            <span className="st-dim">폰 화면 확인 더함</span>
          </div>
          <div className="st-hwire" aria-hidden="true" />
          <div className="st-version is-paper st-glow">
            <b>v3</b>
            <span>승인 대기</span>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span className="st-tag">스킬의 교훈 · 도움 / 해로움</span>
          <div className="st-rule">
            <span>결론을 첫 줄에</span>
            <span className="st-tag" style={{ color: 'inherit' }}>
              ▲ 도움
            </span>
          </div>
          <div className="st-rule">
            <span>표는 세 칸까지</span>
            <span className="st-tag">▼ 해로움 → 빼기 제안</span>
          </div>
        </div>
        <div className="st-grid2 st-small">
          <div className="st-tile">
            <span className="st-tag">성적표</span>첫 검토 통과 · 고친 횟수 · 반려 · 토큰
          </div>
          <div className="st-tile">
            <span className="st-tag">매주</span>대표가 팀 설정 고침을 제안
          </div>
        </div>
      </div>
    </section>
  );
}

const LOGS: readonly { tag: string; text: string; kind?: 'past' | 'left' }[] = [
  { tag: '1차', text: 'QA 떨어짐 · 즐겨찾기가 저장되지 않음 → 고침', kind: 'past' },
  { tag: 'QA ✓', text: '기능 모두 통과 · 지도는 테스트용 응답으로 확인' },
  { tag: '검토 ✓', text: '다른 엔진 · 조건마다 4점 이상과 근거' },
  { tag: '대표 ✓', text: '완료 조건 모두 확인' },
  { tag: '남은 것', text: '배포 뒤 확인: 실제 지도 표시', kind: 'left' },
];

export function IntroGate() {
  return (
    <section className="st-sec" aria-labelledby="st-gate">
      <StoryText
        id="st-gate"
        label="05 · 넘기기 전에"
        title={['세 번 확인하고 나서야', '나에게 와요']}
        lead={
          'QA가 기능을 직접 눌러 보고, 다른 엔진의 검토자가 다시 보고, 대표가 처음 정한 조건과 맞춰요. 확인 못 한 조건은 실패로 세고, "직접 확인해 주세요"라는 답은 넘기지 않아요.'
        }
      >
        <div className="st-grid2">
          <div className="st-tile">
            <span className="st-tag">QA가 보는 것</span>테스트 회원 A · B와 관리자로, 데이터를 직접
            넣는지 함수로 넣는지
          </div>
          <div className="st-tile">
            <span className="st-tag">Deno</span>앱 함수는 운영과 같은 런타임으로 실제 실행
          </div>
        </div>
      </StoryText>
      <div className="st-paper" style={{ padding: 22, gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong>카페 지도 앱 · 결과 카드</strong>
          <span className="st-tag">예시</span>
        </div>
        <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 8 }}>
          {LOGS.map((log) => (
            <li key={log.tag} className={log.kind ? `st-log is-${log.kind}` : 'st-log'}>
              <b>{log.tag}</b>
              <span>{log.text}</span>
            </li>
          ))}
        </ol>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <span className="st-paper-btn">수정 요청</span>
          <span className="st-paper-btn is-dark">승인</span>
        </div>
      </div>
    </section>
  );
}
