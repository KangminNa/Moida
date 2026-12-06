import type { Props } from './browser-types';
import { Clicks } from './Clicks';
import { Integrations } from './Integrations';
import { Reads } from './Reads';
import { Sites } from './Sites';

// browser-tabs의 콘솔 화면 (설정 › 기능 › 브라우저). 서버 브라우저의 설정을 한곳에서 본다.
//   화면 자체는 콘솔 U2(2026-12-06)부터 독의 "브라우저" 옆 칸(BrowserAside.tsx)과 브라우저 창(/admin/browser)에서 본다.
//   로그인 · 바뀌어 누르지 못한 버튼은 그 화면에서 직접
//   사이트: 에이전트가 일할 곳(로그인된 프로필). 사이트마다 세션 지우기 (Sites.tsx)
//   승인된 클릭: 멈춘 버튼과 누른 결과. 직접 한 것을 기록한다 (Clicks.tsx)
//   사이트 도구: 되풀이하는 읽기 일을 코드로 굳히고 켜고 고친다 (Integrations.tsx, 2026-11-16 MCP 2단계)
//   탭 읽기: 주소를 넣으면 러너가 탭으로 열어 글자만 읽는다 (Reads.tsx, AI 없음)
// 화면은 react와 이 폴더만 가져온다: 서버 호출(call)과 알림(notify)은 콘솔이 넘겨 준다.
export default function BrowserPage({ call, notify }: Props) {
  return (
    <div className="stack">
      <p className="note">
        화면은 독의 브라우저(옆 칸)나 <a href="/admin/browser">브라우저 창</a>에서 봐요
      </p>
      <Sites call={call} notify={notify} />
      <Integrations call={call} notify={notify} />
      <Clicks call={call} notify={notify} />
      <Reads call={call} notify={notify} />
    </div>
  );
}
