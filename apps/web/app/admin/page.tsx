import { redirect } from 'next/navigation';
import { serverGet } from '../_lib/server-api';
import type { SessionSource } from '../_session/types';
import { DirectWaiting } from './chats/DirectWaiting';
import { directLink } from './chats/direct-rail';
import { WorkPanel } from './chats/WorkPanel';
import { readTabs } from './chats/work-tabs';
import { PROJECTS_HREF } from './menu';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const metadata = { title: 'Moida', robots: { index: false } };

// 콘솔의 첫 화면 = 작업 화면 (C2 2026-12-18, 2026-12-12의 검색창 첫 화면을 바꿨다): 왼쪽 목록 · 열린 작업 · 오른쪽 칸 (2026-12-30부터 앱과 같은 배치).
// 열린 탭 · 보는 것 · 나란히는 주소 ?open=a,b&at=a&split=1&view=board&session=&pane=changes&part=&file= (work-tabs). 내 것 찾기는 ⌘K 고르기 안에 있다
// ?direct=<도구>:<세션>은 휴대폰 알림의 길 (허브.md 5p-8): 도구의 세션 번호로 모인 세션을 찾아 ?session=으로 보낸다
// ?pc=<허브>는 허브 앱에서 로그인한 채로 연 콘솔: 그 컴퓨터를 먼저 (허브.md 5f)
// ?ask=<글>은 새 작업의 입력 칸을 그 글로 채워 연다. 보내는 것은 사람이 누른다 (연결 화면의 "Moda에게 맡기기")
// 예전 주소 ?project=<id>(U4d의 프로젝트 줄)는 그 프로젝트 화면으로 보낸다
export default async function ModaHome({
  searchParams,
}: {
  searchParams: Promise<{
    project?: string;
    open?: string;
    at?: string;
    split?: string;
    view?: string;
    session?: string;
    pane?: string;
    part?: string;
    file?: string;
    pc?: string;
    add?: string;
    direct?: string;
    ask?: string;
  }>;
}) {
  const { project, open, at, split, view, session, pane, part, file, pc, add, direct, ask } =
    await searchParams;
  if (project && UUID.test(project)) redirect(`${PROJECTS_HREF}/${project}`);
  const wanted = directLink(direct);
  if (wanted) {
    const query = new URLSearchParams(wanted);
    const source = await serverGet<SessionSource>(`/api/sessions/source?${query}`);
    if (source?.id) redirect(`/admin?session=${source.id}`);
    return <DirectWaiting tool={wanted.tool} />;
  }
  const params = new URLSearchParams();
  if (open) params.set('open', open);
  if (at) params.set('at', at);
  if (split) params.set('split', split);
  if (view) params.set('view', view);
  if (session) params.set('session', session);
  if (pane) params.set('pane', pane);
  if (part) params.set('part', part);
  if (file) params.set('file', file);
  // ?pc=<허브>: 허브 앱에서 연 콘솔 (허브.md 5f). 그 컴퓨터를 먼저 보인다
  return (
    <WorkPanel
      initial={readTabs(params)}
      pc={pc && UUID.test(pc) ? pc : null}
      add={add === 'project'}
      ask={typeof ask === 'string' ? ask.slice(0, 500) : undefined}
    />
  );
}
