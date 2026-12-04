import { TrialsPanel } from './TrialsPanel';

// 설정 견주기 (docs/운영.md 13.5 P7 · D27): 엔진 · 모델 · 커넥터 · 지시문 틀 하나를 골든 과제로 견주고, 이기면 시범 뒤 반영한다
export default function TrialsPage() {
  return (
    <section className="console-inner wide" aria-label="설정 견주기">
      <header className="page-head">
        <h1>설정 견주기</h1>
      </header>
      <TrialsPanel />
    </section>
  );
}
