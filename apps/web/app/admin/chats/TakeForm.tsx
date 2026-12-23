'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useTeam } from '../../_account/team';
import { useHubFolders, useHubRepo, useHubs } from '../../_hub/live';
import { useTakeover } from '../../_task/live';
import type { Takeover } from '../../_task/types';
import { HUBS_HREF } from '../menu';
import { ChatNewPanel } from './ChatNewPanel';
import { FolderPick } from './FolderPick';
import { startTarget } from './start-target';
import { brings, canBring, codeNote, sameFolder, type TakeFrom, takeBody } from './take-place';
import { NO_PLACE, placeNote, placeWaiting } from './work-place';

type Props = {
  from: TakeFrom;
  owner: string | null;
  onClose: () => void;
  onStarted: (id: string) => void;
};

// 이어받기 카드 (O5c 2026-12-23, docs/팀.md 8장): 어느 회차까지 · 내 어느 컴퓨터의 어느 폴더에서 · 코드도 받을지를 고르고 첫 말을 적는다.
// 원본의 컴퓨터에 한 번 물어 빠지는 것의 수를 먼저 보인다. 막는 일은 서버와 앱이 한다
export function TakeForm(props: Props) {
  const look = useTakeover(props.from);
  if (!look.data)
    return look.error ? (
      <p className="error">{look.error}</p>
    ) : (
      <p className="label-mono loading">원본을 살펴보는 중…</p>
    );
  if (look.data.last === null)
    return <p className="note">아직 끝난 회차가 없어요. 첫 답이 끝나면 이어받을 수 있어요</p>;
  return <TakeReady {...props} card={look.data} last={look.data.last} />;
}

function TakeReady({
  from,
  owner,
  onClose,
  onStarted,
  card,
  last,
}: Props & { card: Takeover; last: number }) {
  const { admin, mine } = useTeam();
  const hubs = (useHubs().data?.hubs ?? []).filter((h) => mine(h.ownerId));
  const [wanted, setWanted] = useState<string | null>(null);
  // 내 켜진 컴퓨터가 먼저다: 코드는 서버가 아니라 내 폴더로 받는다
  const first = hubs.find((h) => h.online) ?? hubs[0];
  const target = startTarget(wanted ?? first?.id ?? 'server', hubs, admin);
  const hubId = target === 'server' ? null : target;
  const repo = canBring(card.code) ? card.code.repo : null;
  const folders = useHubFolders(hubId, repo);
  const list = folders.data?.folders ?? [];
  // 고른 폴더는 그 컴퓨터의 것이다. 고르지 않았으면 같은 저장소의 폴더
  const [picked, setPicked] = useState<{ hubId: string | null; dir: string | null } | null>(null);
  const dir = picked?.hubId === hubId ? picked.dir : sameFolder(list);
  const [turn, setTurn] = useState(last);
  const [story, setStory] = useState(false);
  const bring = brings(card.code, story, dir, list);
  const place = { ...NO_PLACE, workDir: dir };
  const look = useHubRepo(bring ? null : hubId, bring ? null : dir);
  // 폰에서는 카드가 화면 아래로 내려간다: 열면 입력 칸까지 보이게
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'end' });
  }, []);
  const searching = hubId !== null && repo !== null && !folders.data && !folders.error;

  if (!target)
    return (
      <p className="note">
        이어받으려면 내 컴퓨터가 있어야 해요 · <Link href={HUBS_HREF}>컴퓨터 연결하기</Link>
      </p>
    );

  /** 어디에서 어떻게 시작하는지 한 줄 */
  const where = (): string | null => {
    if (searching) return '같은 저장소의 폴더를 찾는 중…';
    if (bring)
      return `${card.code?.branch} 브랜치를 받아 새 브랜치의 사본에서 시작해요. 원본의 브랜치에는 올리지 않아요`;
    if (repo && !hubId) return '서버에서는 이야기만 이어받아요. 코드도 받으려면 컴퓨터를 고르세요';
    if (repo && !dir)
      return '코드도 받으려면 같은 저장소의 폴더를 고르세요. 고르지 않으면 이야기만 이어받아요';
    return placeNote(place, look);
  };

  return (
    <div ref={box} className="take-form">
      <ChatNewPanel
        bare
        target={target}
        place={takeBody({ ...from, turn }, dir, bring, card.code, look)}
        waiting={searching || (!bring && placeWaiting(place, look))}
        placeholder="이어서 할 일을 적어 주세요 (Enter로 시작)"
        onStarted={onStarted}
        above={
          <section className="take-pick" aria-label="이어받기">
            <header>
              <b>{owner ? `${owner}의 세션 이어받기` : '이어받기'}</b>
              <button type="button" className="ghost small" onClick={onClose}>
                닫기
              </button>
            </header>
            <label>
              <span>어디까지</span>
              <select
                className="pick"
                value={turn}
                onChange={(e) => setTurn(Number(e.target.value))}
              >
                {card.turns
                  .filter((t) => t.done)
                  .reverse()
                  .map((t) => (
                    <option key={t.n} value={t.n}>
                      {t.n}회차까지 · {t.ask}
                    </option>
                  ))}
              </select>
            </label>
            {card.working && (
              <p className="note">원본은 아직 일하는 중이에요. 그 뒤의 일은 들어오지 않아요</p>
            )}
            <p className={card.code?.state === 'part' ? 'note take-left' : 'note'}>
              {codeNote(card.code)}
              {bring && turn !== last && '. 코드는 고른 회차가 아니라 지금 올라가 있는 상태예요'}
            </p>
            <p className="note" aria-live="polite">
              {where()}
            </p>
          </section>
        }
        tools={
          <>
            <select
              className="pick"
              aria-label="일할 컴퓨터"
              value={target}
              onChange={(e) => setWanted(e.target.value)}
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
                repo={repo}
                value={dir}
                onPick={(path) => {
                  setPicked({ hubId, dir: path });
                  return true;
                }}
              />
            )}
            {repo && dir && (
              <select
                className="pick"
                aria-label="코드도 받을지"
                value={bring ? 'code' : 'story'}
                onChange={(e) => setStory(e.target.value === 'story')}
              >
                <option value="code" disabled={!brings(card.code, false, dir, list)}>
                  올라간 코드까지
                </option>
                <option value="story">이야기만</option>
              </select>
            )}
          </>
        }
      />
    </div>
  );
}
