'use client';

import Link from 'next/link';
import { AppIcon } from '../../_blog/AppIcon';
import { appPath } from '../../_blog/format';
import { APP_KIND_LABELS } from '../../_blog/labels';
import { useApps } from '../../_blog/live';
import type { AdminApp } from '../../_blog/types';
import { useChats, useProjects } from '../../_task/live';
import { NewTabLink } from '../../_ui/NewTabLink';
import { PROJECTS_HREF, STORE_HREF } from '../menu';
import { RepoProjectsPanel } from './RepoProjectsPanel';
import { StoreTermsNotice } from './StoreTermsNotice';

/** 카드의 한 줄 요약: 든 것의 수 (글은 앱 데이터 탭이 센다, 2026-12-02) */
function summary(app: AdminApp): string {
  const c = app.counts;
  if (!c) return '';
  return c.pages > 0 ? `페이지 ${c.pages}` : '';
}

// 프로젝트 (docs/운영.md 13.2, P1: 독의 "앱"을 넓혔다): 앱 프로젝트(만든 앱 카드, 스토어 1-5)와 그 아래 저장소 프로젝트.
// 앱마다 앱 프로젝트가 하나 있고(서버가 맞춘다) 카드의 "지도"가 그 프로젝트 화면이다. 공개 앱은 "열기"(공개 주소), 모든 앱은 "관리".
// 카드에 승인 대기 수 (스토어 2단계: 대화 목록의 앱 · 상태, 최근 대화 100개 안에서).
// 만들기는 스토어(앱 종류 고르기)에서, 대화에서도 제안 → 승인으로 만들 수 있다.
export function AppsPanel() {
  const apps = useApps();
  const chats = useChats();
  const projects = useProjects();
  const projectOf = (app: AdminApp) => projects.data?.items.find((p) => p.appId === app.id);
  const list = apps.data?.apps ?? null;
  const waiting = (app: AdminApp) =>
    (chats.data?.chats ?? []).filter((c) => c.appId === app.id && c.state === 'waiting_approval')
      .length;
  const open = list?.filter((a) => a.visibility === 'public').length ?? 0;

  return (
    <>
      <header className="page-head">
        <div>
          <h1>프로젝트</h1>
          <p>{list ? `앱 ${list.length}개 · 공개 ${open}` : '앱과 저장소'}</p>
        </div>
        <Link className="cta small" href={`${STORE_HREF}/new`}>
          앱 만들기
        </Link>
      </header>
      <p className="note">
        대화에서 "요리 블로그 만들어 줘"처럼 맡겨도 돼요. 제안 카드를 승인하면 비공개로 만들어져요
      </p>
      <StoreTermsNotice />
      <div className="sec-title flat">
        <h2>앱</h2>
      </div>
      {apps.error && <p className="error">{apps.error}</p>}
      {list === null ? (
        !apps.error && <p className="label-mono loading">불러오는 중…</p>
      ) : list.length === 0 ? (
        <p className="rows-empty">앱 없음</p>
      ) : (
        <ul className="list" aria-label="앱 프로젝트">
          {list.map((a) => (
            <li key={a.id} className="list-cell app-row">
              <AppIcon app={a} size="small" />
              <div className="item-main">
                <b>
                  {a.name}{' '}
                  {a.community && <span className="pill">{APP_KIND_LABELS.community}</span>}{' '}
                  <span className="pill">{a.visibility === 'public' ? '공개' : '비공개'}</span>
                  {waiting(a) > 0 && <span className="pill on">승인 대기 {waiting(a)}</span>}
                </b>
                <small>
                  {[a.domainCheckedAt ? a.domain : appPath(a.slug), summary(a)]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </div>
              <div className="row">
                {a.visibility === 'public' && (
                  <NewTabLink className="ghost" href={a.url}>
                    열기
                  </NewTabLink>
                )}
                {projectOf(a) && (
                  <Link className="ghost" href={`${PROJECTS_HREF}/${projectOf(a)?.id}`}>
                    지도
                  </Link>
                )}
                <Link className="ghost" href={`${STORE_HREF}/${a.id}`}>
                  관리
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      <RepoProjectsPanel />
    </>
  );
}
