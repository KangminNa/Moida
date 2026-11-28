import { ProjectsPanel } from './ProjectsPanel';
import { TidyPanel } from './TidyPanel';

// 세션 정리 설정 (2026-11-28 보관함 정리): 자동 정리 켜고 끄기 · 쌓인 세션 정리 요청과 프로젝트별 원문 모으기.
// 보관함 › 세션 목록 위에 있던 것을 설정으로 옮겼다 (보관함은 보는 곳, 설정은 바꾸는 곳)
export default function SessionTidyPage() {
  return (
    <section className="console-inner" aria-label="세션 정리">
      <header className="page-head">
        <h1>세션 정리</h1>
      </header>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <TidyPanel />
        <ProjectsPanel />
      </div>
    </section>
  );
}
