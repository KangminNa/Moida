'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useChats, usePendingApprovals, useProjects } from '../../_task/live';
import { ModaFace, type ModaMood } from '../../_ui/ModaFace';
import { APPROVALS_HREF, CHATS_HREF } from '../menu';
import { ChatNewPanel } from './ChatNewPanel';
import { HomeProjects } from './HomeProjects';
import { HomeToday } from './HomeToday';
import { RecentChats } from './RecentChats';
import './console-home.css';

/** 첫 화면에 보이는 최근 대화 수 (나머지는 "모두 보기") */
const RECENT = 4;

// 콘솔 첫 화면 (2026-12-09 첫 화면 개편): 대화로 시작한다. 가운데 O.D와 입력 하나, 아래 오늘(캘린더 C2) · 최근 대화 · 프로젝트 카드.
// 대화는 프로젝트 없이 열리고, 디자인 · 코드 · 영상으로 이어지면 Moda가 "프로젝트로 열까요?"를 묻는다 (project_offer).
// 입력 아래 "프로젝트 없이 ▾"에서 있는 프로젝트를 고르면 그 프로젝트의 대화가 된다
export function HomePanel() {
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
        <p>대화로 시작해요. 디자인 · 코드 · 영상까지 이어지면 프로젝트로 열어요</p>
        <ChatNewPanel
          bare
          projectId={projectId || null}
          placeholder="Moda에게 말하기 — 예: 경쟁 서비스 세 곳 가격표 정리해줘"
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
      </section>
      <HomeToday />
      <RecentChats limit={RECENT} />
      <HomeProjects />
    </div>
  );
}
