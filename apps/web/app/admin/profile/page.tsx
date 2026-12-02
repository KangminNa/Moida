import { ProfilePanel } from './ProfilePanel';

// 나에 대한 기록 (Moida 2 S4b, docs/운영.md 7장): 나 · 회사 · 일하는 방식의 한 줄 사실. 모든 에이전트의 일에 실린다
export default function ProfilePage() {
  return (
    <section className="console-inner wide" aria-label="나에 대한 기록">
      <header className="page-head">
        <h1>나에 대한 기록</h1>
      </header>
      <ProfilePanel />
    </section>
  );
}
