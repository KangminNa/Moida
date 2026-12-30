'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useTeam } from '../../_account/team';
import { useHubRepo } from '../../_hub/live';
import type { Hub } from '../../_hub/types';
import { useLead, useProjects } from '../../_task/live';
import { Icon } from '../../_ui/Icon';
import { ModaFace } from '../../_ui/ModaFace';
import { NewTabLink } from '../../_ui/NewTabLink';
import { APP_URL } from '../../_ui/source';
import { HUBS_HREF } from '../menu';
import type { ChatMessageBody } from './ChatForm';
import { ChatNewPanel } from './ChatNewPanel';
import { FolderPick } from './FolderPick';
import { checkPlace, RivalPick, RivalToggle } from './RivalPick';
import { type RivalWish, rivalProblem } from './rival-wish';
import type { WorkSeat } from './work-list';
import { NO_PLACE, placeBody, placeNote, placeWaiting } from './work-place';
import { pickComputer, readSlash, WORK_SLASH } from './work-slash';

/** 고르기의 특별한 값: 사본을 원본의 지금 커밋에서 */
const NOW = '';

/** 무엇을 할지 묻는 말과 눌러 채우는 예 (앞의 둘은 앱의 새 작업과 같다, apps/hub/app/talk.js) */
const HELLO = {
  code: {
    title: '어떤 코드를 고칠까요?',
    placeholder: '이 프로젝트에서 할 일',
    tries: [
      '이 폴더가 어떤 프로젝트인지 설명해줘',
      '테스트 돌려보고 깨진 것 고쳐줘',
      'README를 지금 코드에 맞게 고쳐줘',
    ],
  },
  desk: {
    title: '화면에서 무엇을 할까요?',
    placeholder: '이 컴퓨터에서 할 일',
    tries: ['다운로드 폴더 정리해줘', '크롬에서 메일 열어줘', '다운로드에서 제일 큰 파일 뭐야?'],
  },
  talk: {
    title: '무엇을 할까요?',
    placeholder: '무엇을 할까요?',
    tries: ['이번 주에 한 일 정리해줘', '지난번에 하던 일 이어서 해줘', '무엇을 맡길 수 있어?'],
  },
} as const;

// 작업 화면의 새 세션 칸 (C2, O2 2026-12-22): 일할 컴퓨터 → 폴더 → 사본 · 원본 → 시작할 브랜치를 입력 상자에서 고르고 바로 적는다.
// git 저장소면 사본이 기본이다: 세션마다 자기 브랜치라 여럿이 함께 돌아도 파일이 섞이지 않는다 (docs/허브.md 5n)
export function WorkFresh({
  hubs,
  target,
  seat,
  onTarget,
  onStarted,
}: {
  /** 목록의 + 가 고른 프로젝트 · 폴더. 바뀌면 부르는 쪽이 key를 바꿔 새로 그린다 */
  seat: WorkSeat;
  hubs: readonly Hub[];
  /** 일할 컴퓨터 ("server"나 허브 id). 팀원이 아직 컴퓨터를 연결하지 않았으면 null (O5a) */
  target: string | null;
  onTarget: (target: string) => void;
  onStarted: (id: string) => void;
}) {
  const { admin } = useTeam();
  // 고른 자리는 그 컴퓨터의 것이다: 컴퓨터를 바꾸면 처음부터 고른다
  const [picked, setPicked] = useState({
    target,
    place: { ...NO_PLACE, workDir: seat.dir },
  });
  const place = picked.target === target ? picked.place : NO_PLACE;
  const setPlace = (next: typeof NO_PLACE) => setPicked({ target, place: next });
  const hubId = target === 'server' ? null : target;
  const hub = hubs.find((h) => h.id === hubId);
  const look = useHubRepo(hubId, place.workDir);
  const repo = place.workDir ? look.data : null;
  const note = placeNote(place, look);
  const body = placeBody(place, look);
  // 같은 일을 후보 여럿에게 (O4b): 사본에서 시작할 때만
  const [wished, setRivals] = useState<RivalWish[] | null>(null);
  const rivals = body.copy ? wished : null;
  const lead = useLead().data?.lead?.tool ?? null;
  const [projectId, setProjectId] = useState(seat.projectId);
  const project = useProjects().data?.items.find((p) => p.id === projectId) ?? null;
  const hello = HELLO[place.workDir || projectId ? 'code' : hubId ? 'desk' : 'talk'];
  /** 예를 누르면 입력 칸을 그 글로 새로 그린다. 쓰기 시작하면 예를 거둔다 */
  const [draft, setDraft] = useState({ text: '', n: 0 });
  const [typed, setTyped] = useState('');
  const tryOut = (text: string) => {
    setDraft((d) => ({ text, n: d.n + 1 }));
    setTyped(text);
    setTimeout(
      () => document.querySelector<HTMLTextAreaElement>('.work-fresh textarea')?.focus(),
      0,
    );
  };

  /** 빗금 명령: /pc는 컴퓨터만 고르고, /new 글은 그 글로 시작 */
  async function prepare(body: ChatMessageBody): Promise<ChatMessageBody | null> {
    const slash = readSlash(body.message);
    if (slash?.cmd === 'pc') {
      const to = pickComputer(slash.name, hubs);
      if (to) onTarget(to);
      return null;
    }
    if (slash?.cmd === 'new') return slash.text ? { ...body, message: slash.text } : null;
    return body;
  }

  if (!target)
    return (
      <div className="work-fresh">
        <div className="work-hello">
          <ModaFace size={60} />
          <h1>먼저 컴퓨터를 연결해요</h1>
          <p>
            내 컴퓨터에 Moida 앱을 설치하고 이 주소로 로그인하면 여기서 바로 일을 맡길 수 있어요
          </p>
          <NewTabLink className="cta small fit" href={APP_URL}>
            앱 내려받기
          </NewTabLink>
          <p>
            팀의 세션은 왼쪽 목록에서, 팀의 컴퓨터는 <Link href={HUBS_HREF}>컴퓨터</Link>에서 볼 수
            있어요
          </p>
        </div>
      </div>
    );

  return (
    <div className="work-fresh">
      <div className="work-hello">
        <ModaFace size={60} />
        <h1>{hello.title}</h1>
        {typed === '' && (
          <div className="work-tries">
            {hello.tries.map((text) => (
              <button key={text} type="button" onClick={() => tryOut(text)}>
                {text}
              </button>
            ))}
          </div>
        )}
      </div>
      <ChatNewPanel
        key={draft.n}
        bare
        draft={{ text: draft.text, refs: [] }}
        projectId={projectId}
        onTyped={setTyped}
        above={
          rivals && (
            <RivalPick
              rows={rivals}
              place={checkPlace(hubId, place.workDir)}
              onChange={setRivals}
            />
          )
        }
        target={target}
        place={rivals ? { ...body, rivals } : body}
        waiting={placeWaiting(place, look)}
        problem={rivals && rivalProblem(rivals)}
        slash={WORK_SLASH.filter((c) => c.cmd === 'new' || c.cmd === 'pc')}
        placeholder={hello.placeholder}
        prepare={prepare}
        onStarted={onStarted}
        tools={
          <>
            {projectId && (
              <button
                type="button"
                className="pick work-project"
                title="프로젝트 없이 하기"
                onClick={() => setProjectId(null)}
              >
                {project?.name ?? '프로젝트'}
                <Icon name="x" />
              </button>
            )}
            <select
              className="pick"
              aria-label="일할 컴퓨터"
              value={target}
              onChange={(e) => onTarget(e.target.value)}
            >
              {admin && <option value="server">이 서버</option>}
              {hubs.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.online ? h.name : `${h.name} · 꺼짐`}
                </option>
              ))}
            </select>
            {hubId && (
              <FolderPick
                key={hubId}
                hubId={hubId}
                value={place.workDir}
                onPick={(workDir) => {
                  setPlace({ ...NO_PLACE, workDir });
                  return true;
                }}
              />
            )}
            {repo?.git && (
              <select
                className="pick"
                aria-label="사본에서 할지 원본에서 할지"
                value={place.copy ? 'copy' : 'source'}
                onChange={(e) => setPlace({ ...place, copy: e.target.value === 'copy' })}
              >
                <option value="copy">사본에서</option>
                <option value="source">원본에서</option>
              </select>
            )}
            {repo?.git && place.copy && (
              <select
                className="pick"
                aria-label="시작할 브랜치"
                value={place.from ?? NOW}
                onChange={(e) => setPlace({ ...place, from: e.target.value || null })}
              >
                <option value={NOW}>{repo.branch ? `${repo.branch}에서` : '지금 커밋에서'}</option>
                {repo.branches
                  .filter((b) => b !== repo.branch)
                  .map((b) => (
                    <option key={b} value={b}>
                      {b}에서
                    </option>
                  ))}
              </select>
            )}
            {body.copy && <RivalToggle rows={wished} tool={lead} onChange={setRivals} />}
          </>
        }
      />
      {!admin && hub && !hub.online && (
        <p className="note">
          {hub.name}의 Moida 앱을 켜고 내 Claude 로그인을 넣으면 시작해요. 그 전에 보낸 일은
          기다려요
        </p>
      )}
      {note && (
        <p className="note" aria-live="polite">
          {note}
        </p>
      )}
    </div>
  );
}
