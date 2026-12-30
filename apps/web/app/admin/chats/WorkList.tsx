'use client';

import Link from 'next/link';
import { type ReactNode, useState } from 'react';
import { useTeam } from '../../_account/team';
import type { DirectSession } from '../../_hub/types';
import type { ChatSummary, ProjectList } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { PROJECTS_HREF } from '../menu';
import { type DirectOpen, DirectSessionItem } from './DirectSessionItem';
import { WorkRow, type WorkRowKind } from './WorkRow';
import { seatOf, type WorkSeat, workLists } from './work-list';
import { computerName, railShown, type WorkPlace } from './work-rail';

/** 세션이 없는 프로젝트는 이만큼만 편다 */
const IDLE_SHOWN = 4;

// 왼쪽 목록의 기본 모양 (2026-12-30, 앱의 작업 목록과 같게): 데스크톱 작업, 그 아래 프로젝트마다 코드 작업, 끝에 서버의 대화.
// 앱은 그 컴퓨터 하나를 보고 여기는 모든 컴퓨터를 보므로 줄마다 컴퓨터 이름을 적는다. 묶는 규칙은 work-list.ts
export function WorkList({
  chats,
  direct,
  hubs,
  projects,
  finding,
  at,
  open,
  onPick,
  directs,
  onNew,
  onAddProject,
}: {
  /** 찾는 글로 이미 거른 세션 */
  chats: readonly ChatSummary[];
  direct: readonly DirectSession[];
  hubs: readonly WorkPlace[];
  projects: ProjectList['items'];
  /** 찾는 중이면 맞는 것만 보인다 (빈 프로젝트를 빼고 끝난 것도 편다) */
  finding: boolean;
  at: string | null;
  open: readonly string[];
  onPick: (id: string) => void;
  directs: DirectOpen;
  onNew: (kind: 'desk' | 'code' | 'talk', seat?: WorkSeat) => void;
  /** 프로젝트 더하기 (관리자). 팀원은 자기 컴퓨터의 폴더에서 바로 시작한다 */
  onAddProject: (() => void) | null;
}) {
  const team = useTeam();
  const [more, setMore] = useState<readonly string[]>([]);
  const lists = workLists(chats, projects, direct);
  const busy = lists.projects.filter((p) => p.rows.length + p.direct.length > 0);
  const idle = finding ? [] : lists.projects.filter((p) => !busy.includes(p));
  const shownIdle = more.includes('idle') ? idle : idle.slice(0, IDLE_SHOWN);
  const mine = hubs.filter((h) => team.mine(h.ownerId));

  const rows = (key: string, all: readonly ChatSummary[], as: WorkRowKind) => {
    const shown = finding || more.includes(key) ? all : railShown(all, at);
    const hidden = all.length - shown.length;
    return (
      <>
        <ul>
          {shown.map((c) => (
            <li key={c.id}>
              <WorkRow
                chat={c}
                as={as}
                place={as === 'talk' ? null : computerName(c.targetHubId, hubs)}
                owner={team.ownerOf(c.ownerId)}
                on={c.id === at}
                open={open.includes(c.id)}
                onPick={() => onPick(c.id)}
              />
            </li>
          ))}
        </ul>
        {hidden > 0 && (
          <button type="button" className="work-more" onClick={() => setMore((m) => [...m, key])}>
            지난 일 {hidden}개 더 보기
          </button>
        )}
      </>
    );
  };

  return (
    <>
      <section className="work-list">
        <ListHead name="데스크톱 작업" label="새 데스크톱 작업" onNew={() => onNew('desk')} />
        {lists.desk.length > 0 ? (
          rows('desk', lists.desk, 'desk')
        ) : (
          <p className="rows-empty">{finding ? '찾는 작업이 없어요' : '아직 맡긴 일이 없어요'}</p>
        )}
      </section>
      <section className="work-list">
        <ListHead
          name="프로젝트"
          label={onAddProject ? '프로젝트 추가' : '새 코드 작업'}
          onNew={onAddProject ?? (() => onNew('code'))}
        />
        {busy.length + idle.length === 0 && (
          <p className="rows-empty">
            {finding ? '찾는 작업이 없어요' : '폴더에서 일을 시작하면 여기에 보여요'}
          </p>
        )}
        {[...busy, ...shownIdle].map((p) => (
          <div key={p.key}>
            <h4>
              <Icon name="folder" />
              {p.id ? (
                <Link className="clamp-1" href={`${PROJECTS_HREF}/${p.id}`} title="프로젝트 열기">
                  {p.name}
                </Link>
              ) : (
                <span className="clamp-1" title={p.rows[0]?.workDir ?? undefined}>
                  {p.name}
                </span>
              )}
              <PlusButton
                label={`${p.name}에서 새 작업`}
                onClick={() => onNew('code', seatOf(p, mine))}
              />
            </h4>
            {rows(p.key, p.rows, 'code')}
            {p.direct.length > 0 && (
              <ul>
                {p.direct.map((s) => (
                  <li key={`${s.hubId}/${s.tool}/${s.session}`}>
                    <DirectSessionItem session={s} as="row" directs={directs} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {idle.length > shownIdle.length && (
          <button
            type="button"
            className="work-more"
            onClick={() => setMore((m) => [...m, 'idle'])}
          >
            프로젝트 {idle.length - shownIdle.length}개 더 보기
          </button>
        )}
      </section>
      {(team.admin || lists.talk.length > 0) && (
        <section className="work-list">
          <ListHead
            name="대화"
            label="새 대화"
            onNew={team.admin ? () => onNew('talk') : undefined}
          />
          {lists.talk.length > 0 ? (
            rows('talk', lists.talk, 'talk')
          ) : (
            <p className="rows-empty">{finding ? '찾는 대화가 없어요' : '아직 대화가 없어요'}</p>
          )}
        </section>
      )}
    </>
  );
}

function ListHead({ name, label, onNew }: { name: string; label: string; onNew?: () => void }) {
  return (
    <div className="work-list-head">
      <h3>{name}</h3>
      {onNew && <PlusButton label={label} onClick={onNew} />}
    </div>
  );
}

function PlusButton({ label, onClick }: { label: string; onClick: () => void }): ReactNode {
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <Icon name="plus" />
    </button>
  );
}
