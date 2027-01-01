import { ApiConnectorPanel } from './ApiConnectorPanel';
import { ExternalToolPanel } from './ExternalToolPanel';
import { MadeToolsPanel } from './MadeToolsPanel';
import { ServiceFinder } from './ServiceFinder';
import { SitesPanel } from './SitesPanel';

export const metadata = { title: '연결 · Moida', robots: { index: false } };

// 연결 (2차 7단계 외부 도구, API 커넥터 2026-11-24, 만든 사이트 도구 2026-11-27, 찾기 · 사이트 docs/MCP.md 13장). 페이지는 틀만 두고, 읽기·쓰기는 클라이언트 패널이 서버 API로 한다.
// OAuth 로그인(C1)에서 돌아오면 서버가 ?connected=<커넥터 id> 또는 ?oauth_error=<까닭>을 붙여 보낸다.
// API 커넥터의 로그인(2026-11-29)은 ?api_connected=<커넥터 id> (실패는 같은 ?oauth_error=). ?q=는 찾을 서비스 (앱의 "웹에서 더하기")
export default async function ExternalToolPage({
  searchParams,
}: {
  searchParams: Promise<{
    connected?: string;
    oauth_error?: string;
    api_connected?: string;
    q?: string;
  }>;
}) {
  const { connected, oauth_error: problem, api_connected: apiConnected, q } = await searchParams;
  return (
    <section className="console-inner narrow" aria-label="연결">
      <header className="page-head">
        <div>
          <h1>연결</h1>
          <p>Moda가 일할 때 쓰는 서비스와 사이트</p>
        </div>
      </header>
      <ServiceFinder initial={typeof q === 'string' ? q.slice(0, 300) : ''} />
      <ExternalToolPanel connected={connected ?? null} oauthProblem={problem ?? null} />
      <ApiConnectorPanel connected={apiConnected ?? null} />
      <SitesPanel />
      <MadeToolsPanel />
    </section>
  );
}
