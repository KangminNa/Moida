import { QuotaPanel } from './QuotaPanel';
import { ReadersPanel } from './ReadersPanel';
import { TermsPanel } from './TermsPanel';

// 검색 가입 (docs/검색.md 13b): 가입한 사람 · 약관 새 버전 · 횟수 설정
export default function SearchReadersPage() {
  return (
    <section className="console-inner wide" aria-label="가입">
      <header className="page-head">
        <h1>가입</h1>
      </header>
      <ReadersPanel />
      <QuotaPanel />
      <TermsPanel />
    </section>
  );
}
