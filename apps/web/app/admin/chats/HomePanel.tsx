'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useChats, usePendingApprovals } from '../../_task/live';
import { Icon } from '../../_ui/Icon';
import { ModaFace, type ModaMood } from '../../_ui/ModaFace';
import { useFindStart } from '../find/find-start';
import { APPROVALS_HREF, BROWSER_HREF, CHATS_HREF } from '../menu';
import type { ChatMessageBody } from './ChatForm';
import { ChatNewPanel } from './ChatNewPanel';
import { addressOf, HomeFind } from './HomeFind';
import { HomeToday } from './HomeToday';
import { RecentChats } from './RecentChats';
import './console-home.css';

/** 첫 화면에 보이는 최근 대화 수 (나머지는 "모두 보기") */
const RECENT = 4;
/** 찾기를 시작하는 글자 수 · 치는 동안 기다리는 시간 */
const FIND_FROM = 2;
const FIND_WAIT_MS = 250;

// 콘솔 첫 화면 (2026-12-09 첫 화면 개편): 대화로 시작한다. 가운데 O.D · Moida와 검색창 하나, 아래 오늘(캘린더 C2) · 최근 대화.
// 대화는 프로젝트 없이 열리고, 디자인 · 코드 · 영상으로 이어지면 Moda가 "프로젝트로 열까요?"를 묻는다 (project_offer).
// 찾기 칸 (2026-12-12): 같은 입력으로 내 것을 바로 찾는다 (HomeFind). 찾는 글은 주소 ?q=에 두고, /를 누르면 입력으로 간다.
// 검색창 모양 (2026-12-12, 사용자 "구글처럼"): 둥근 막대 하나 · 찾은 것은 그 아래로 펼쳐 덮는다. 프로젝트 고르기 · 카드는 뺐다:
// 프로젝트의 일은 프로젝트 화면의 Moda 칸에서 한다.
// Enter는 웹에서 찾기다 (2026-12-12, 찾기 W3): 리서치 에이전트가 서버 브라우저로 읽어 /admin/find에 카드로 낸다.
// 주소면 서버 브라우저로 열고, 파일 · 주소를 붙였거나 "Moda에게 맡기기"를 누르면 대화다
export function HomePanel({ initialQ = '' }: { initialQ?: string }) {
  const [typed, setTyped] = useState(initialQ);
  const [q, setQ] = useState(initialQ.trim());
  const approvals = usePendingApprovals();
  const chats = useChats();
  const waiting = approvals.data?.approvals.length ?? 0;
  // Moda가 일하는 동안 큰 얼굴이 움직이고, 무엇을 하는지 한 줄로 그 대화에 잇는다 (2026-12-10)
  const working = chats.data?.chats.filter((c) => c.state === 'working') ?? [];
  const asking = chats.data?.chats.filter((c) => c.state === 'waiting_approval') ?? [];
  const mood: ModaMood = working.length > 0 ? 'work' : asking.length > 0 ? 'wait' : 'idle';
  const now = working[0] ?? asking[0] ?? null;
  const open = q.length >= FIND_FROM;
  const finder = useFindStart();
  const router = useRouter();

  /** 붙인 것이 없으면 대화 대신 찾기 (null이면 대화를 열지 않는다) */
  async function enter(body: ChatMessageBody): Promise<ChatMessageBody | null> {
    if ((body.refs ?? []).length > 0) return body;
    const address = addressOf(body.message);
    if (address) router.push(`${BROWSER_HREF}?url=${encodeURIComponent(address)}`);
    else await finder.start(body.message.trim());
    return null;
  }

  // 치기를 멈추면 찾고, 새로 고쳐도 그대로 보이게 주소를 바꿔치기한다 (기록을 쌓지 않는다)
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = typed.trim();
      setQ(next);
      const url = new URL(window.location.href);
      if (next) url.searchParams.set('q', next);
      else url.searchParams.delete('q');
      window.history.replaceState(window.history.state, '', url);
    }, FIND_WAIT_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  // 어디서든 /를 누르면 입력으로 (입력 칸 안에서는 그대로 /)
  useEffect(() => {
    function focus(e: KeyboardEvent) {
      const at = e.target as HTMLElement | null;
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (at?.closest('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      document.querySelector<HTMLTextAreaElement>('.home-composer textarea')?.focus();
    }
    window.addEventListener('keydown', focus);
    return () => window.removeEventListener('keydown', focus);
  }, []);

  return (
    <div className="home">
      <header className="home-top">
        <Link className={waiting > 0 ? 'home-pill on' : 'home-pill'} href={APPROVALS_HREF}>
          승인 {approvals.data ? `${waiting}${approvals.data.next ? '+' : ''}` : '–'}
        </Link>
      </header>
      <section className="home-hero" aria-labelledby="home-title">
        <h1 id="home-title" className="home-word">
          <ModaFace size={64} mood={mood} />
          Moida
        </h1>
        <div className={open ? 'home-search open' : 'home-search'}>
          <ChatNewPanel
            bare
            draft={{ text: initialQ, refs: [] }}
            onTyped={setTyped}
            lead={<Icon name="search" />}
            placeholder="찾거나 맡기기"
            prepare={enter}
          />
          {open && <HomeFind q={q} />}
        </div>
        {finder.problem && <p className="error">{finder.problem}</p>}
        <p className="home-hint">Enter면 웹에서 찾아요 · 주소면 서버 브라우저로 열어요</p>
        {now && (
          <Link className="home-now" href={`${CHATS_HREF}/${now.id}`}>
            <span className={mood === 'work' ? 'dot run' : 'dot'} aria-hidden="true" />
            {mood === 'work' ? '일하는 중' : '승인 기다리는 중'} ·{' '}
            <b className="clamp-1">{now.title}</b>
            {working.length > 1 && <small>외 {working.length - 1}개</small>}
          </Link>
        )}
      </section>
      <HomeToday />
      <RecentChats limit={RECENT} />
    </div>
  );
}
