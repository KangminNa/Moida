import { PenpotPanel } from './PenpotPanel';

export const metadata = { title: 'Penpot · Moida', robots: { index: false } };

// 설정 › Penpot (작업장 W2c, docs/작업장.md 13.7): 디자인 작업을 여는 Penpot의 접근 토큰 · 연결 확인 · 회원마다 맞추기 상태.
// 주소는 서버 env(MOIDA_PENPOT_URL), 로그인(OIDC)의 비밀은 서버 키에서 (`pnpm run penpot secret`)
export default function PenpotPage() {
  return (
    <section className="console-inner narrow" aria-label="Penpot">
      <header className="page-head">
        <h1>Penpot</h1>
      </header>
      <PenpotPanel />
    </section>
  );
}
