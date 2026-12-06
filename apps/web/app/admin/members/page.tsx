import { MembersPanel } from './MembersPanel';
import { TermsPanel } from './TermsPanel';

// 회원 (docs/작업장.md 12.1): 메일 코드로 가입한 작업장 회원 · 약관 새 버전. 약관 둘이 있어야 가입(/w/signin)을 받는다
export default function MembersPage() {
  return (
    <section className="console-inner wide" aria-label="회원">
      <header className="page-head">
        <h1>회원</h1>
      </header>
      <MembersPanel />
      <TermsPanel />
    </section>
  );
}
