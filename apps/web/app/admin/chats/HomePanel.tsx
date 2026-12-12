'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useChats, usePendingApprovals, useProjects } from '../../_task/live';
import { ModaFace, type ModaMood } from '../../_ui/ModaFace';
import { APPROVALS_HREF, CHATS_HREF } from '../menu';
import { ChatNewPanel } from './ChatNewPanel';
import { HomeFind } from './HomeFind';
import { HomeProjects } from './HomeProjects';
import { HomeToday } from './HomeToday';
import { RecentChats } from './RecentChats';
import './console-home.css';

/** 첫 화면에 보이는 최근 대화 수 (나머지는 "모두 보기") */
const RECENT = 4;
/** 찾기를 시작하는 글자 수 · 치는 동안 기다리는 시간 */
const FIND_FROM = 2;
const FIND_WAIT_MS = 250;

// 콘솔 첫 화면 (2026-12-09 첫 화면 개편): 대화로 시작한다. 가운데 O.D와 입력 하나, 아래 오늘(캘린더 C2) · 최근 대화 · 프로젝트 카드.
// 대화는 프로젝트 없이 열리고, 디자인 · 코드 · 영상으로 이어지면 Moda가 "프로젝트로 열까요?"를 묻는다 (project_offer).
// 입력 아래 "프로젝트 없이 ▾"에서 있는 프로젝트를 고르면 그 프로젝트의 대화가 된다.
// 찾기 칸 (2026-12-12): 같은 입력으로 내 것을 바로 찾는다 (HomeFind). 찾는 글은 주소 ?q=에 두고, /를 누르면 입력으로 간다
export function HomePanel({ initialQ = '' }: { initialQ?: string }) {
  const [typed, setTyped] = useState(initialQ);
  const [q, setQ] = useState(initialQ.trim());
  const approvals = usePendingApprovals();
  const chats = useChats();
  const projects = useProjects();
  const [projectId, setProjectId] = useState('');
  const waiting = approvals.data?.approvals.length ?? 0;
  const live = (projects.data?.items ?? []).filter((p) => !p.archivedAt);
  // Moda가 일하는 동안 큰 얼굴이 움직이고, 무엇을 하는지 한 줄로 그 대화에 잇는다 (2026-12-10)
  const working = chats.data?.chats.filter((c) => c.state === 'working') ?? [];
  const asking = chats.data?.chats.filter((c) => c.state === 'waiting_approval') ?? [];
  const mood: ModaMood = working.length > 0 ? 'work' : asking.length > 0 ? 'wait' : 'idle';
  const now = working[0] ?? asking[0] ?? null;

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
        <span className="home-logo">
          <ModaFace size={22} plate={false} />
          <b>Moida</b>
        </span>
        <Link className={waiting > 0 ? 'home-pill on' : 'home-pill'} href={APPROVALS_HREF}>
          승인 {approvals.data ? `${waiting}${approvals.data.next ? '+' : ''}` : '–'}
        </Link>
      </header>
      <section className="home-hero" aria-labelledby="home-title">
        <ModaFace size={88} mood={mood} />
        {now && (
          <Link className="home-now" href={`${CHATS_HREF}/${now.id}`}>
            <span className={mood === 'work' ? 'dot run' : 'dot'} aria-hidden="true" />
            {mood === 'work' ? '일하는 중' : '승인 기다리는 중'} ·{' '}
            <b className="clamp-1">{now.title}</b>
            {working.length > 1 && <small>외 {working.length - 1}개</small>}
          </Link>
        )}
        <h1 id="home-title">무엇을 할까요?</h1>
        <p>치면 내 것을 찾고, Enter면 Moda에게 맡겨요. 주소면 서버 브라우저로 열어요</p>
        <ChatNewPanel
          bare
          projectId={projectId || null}
          draft={{ text: initialQ, refs: [] }}
          onTyped={setTyped}
          placeholder="찾거나 맡기기 — 예: 가격표, naver.com, 경쟁 서비스 세 곳 가격표 정리해줘"
          chips={
            <label className="home-pick">
              <select
                aria-label="프로젝트"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
              >
                <option value="">프로젝트 없이</option>
                {live.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          }
        />
        {q.length >= FIND_FROM && <HomeFind q={q} />}
      </section>
      <HomeToday />
      <RecentChats limit={RECENT} />
      <HomeProjects />
    </div>
  );
}
