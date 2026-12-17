import { HubsPanel } from './HubsPanel';

export const metadata = { title: '컴퓨터 · Moida', robots: { index: false } };

// 설정 › 컴퓨터 (H1, 2026-12-17): 허브 앱을 깐 컴퓨터마다 권한 · 멈춤 · 최근 스크립트. 읽기 · 쓰기는 패널이 한다.
export default function HubsPage() {
  return (
    <section className="console-inner narrow" aria-label="컴퓨터">
      <header className="page-head">
        <h1>컴퓨터</h1>
      </header>
      <HubsPanel />
    </section>
  );
}
