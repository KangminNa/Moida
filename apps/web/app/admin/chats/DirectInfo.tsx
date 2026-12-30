'use client';

import { useMe } from '../../_account/live';
import { useTeam } from '../../_account/team';
import type { DirectSession, Hub } from '../../_hub/types';
import { SESSION_TOOL } from '../../_session/labels';
import { useSessionOutline } from '../../_session/live';
import type { SessionItem } from '../../_session/types';
import { useTakeLinks } from '../../_task/live';
import type { TakeLinks } from '../../_task/types';
import { CopyButton } from '../../_ui/CopyButton';
import { DirectStory } from './DirectStory';
import { DIRECT_TEXT } from './direct-rail';
import { terminalCommand } from './direct-story';
import { TakeLines } from './TakeOver';
import type { DirectView } from './use-direct';
import './direct.css';

/** 오른쪽 칸: 직접 연 세션을 보는 동안. 어디의 무엇이고 적으면 어떻게 되는지 */
export function DirectInfo({ view, hubs }: { view: DirectView; hubs: readonly Hub[] }) {
  const session = view.outline?.session;
  if (!session) return null;
  const go = view.card?.go;
  return (
    <section className="work-info">
      <h3>직접 연 세션</h3>
      <Facts
        session={session}
        computer={hubs.find((h) => h.id === go?.hubId)?.name ?? view.now?.hub ?? null}
        state={view.now && terminalNow(view.now.state)}
      />
      {go && (
        <p className="note">
          여기서 말하면 지금까지의 대화를 그대로 이어받은 새 세션에서 일해요. 터미널의 세션은 바뀌지
          않아요
        </p>
      )}
    </section>
  );
}

const terminalNow = (state: DirectSession['state']) =>
  state === 'quiet' ? DIRECT_TEXT[state] : `터미널에서 ${DIRECT_TEXT[state]}`;

/** 오른쪽 칸: 직접 연 세션에서 이어 온 대화. 자리로 돌아와 터미널에서 다시 이을 명령 */
export function DirectBack({ chatId, computer }: { chatId: string; computer: string | null }) {
  const links = useTakeLinks({ chatId }).data;
  if (!links?.from?.sessionId) return null;
  return <BackCard id={links.from.sessionId} back={links.back} computer={computer} />;
}

function BackCard({
  id,
  back,
  computer,
}: {
  id: string;
  back: TakeLinks['back'];
  computer: string | null;
}) {
  const session = useSessionOutline(id).data?.session;
  if (!session) return null;
  return (
    <section className="work-info">
      <h3>직접 연 세션</h3>
      <Facts session={session} computer={computer} state="터미널의 세션은 그대로예요" />
      {back && (
        <>
          <p className="note">
            터미널에서도 이 대화를 이어 갈 수 있어요. 명령을 복사해 그 컴퓨터에 붙여 넣으세요
          </p>
          <CopyButton
            className="ghost small fit"
            text={terminalCommand(back)}
            label="터미널 명령 복사"
          />
        </>
      )}
    </section>
  );
}

function Facts({
  session,
  computer,
  state,
}: {
  session: SessionItem;
  computer: string | null;
  state: string | null;
}) {
  const rows = [
    ['도구', SESSION_TOOL[session.tool] ?? session.tool],
    ['컴퓨터', computer],
    ['폴더', session.cwd],
    ['상태', state],
  ] as const;
  return (
    <dl className="direct-facts">
      {rows.map(
        ([name, value]) =>
          value && (
            <div key={name}>
              <dt>{name}</dt>
              <dd title={value}>{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

/** 대화 맨 위: 내가 직접 연 세션에서 이어 왔으면 그때까지의 대화와 가름줄, 아니면 이어받은 관계 한 줄 */
export function DirectBefore({
  chatId,
  mine,
  onPick,
  onShown,
}: {
  chatId: string;
  /** 내 대화인가. 남의 대화면 한 줄만 */
  mine: boolean;
  onPick?: (id: string) => void;
  onShown: () => void;
}) {
  const me = useMe().data?.name ?? '나';
  const team = useTeam();
  const from = useTakeLinks({ chatId }).data?.from;
  // 남의 세션을 이어받은 대화는 원본을 여기에 펴지 않는다 (docs/팀.md 8장)
  if (!mine || !from?.sessionId || !team.mine(from.ownerId))
    return <TakeLines from={{ chatId }} onPick={onPick} />;
  return (
    <>
      <Before id={from.sessionId} turn={from.turn} me={me} onShown={onShown} />
      <p className="direct-line">여기부터 Moida에서 이어서 해요</p>
    </>
  );
}

function Before({ id, ...rest }: { id: string; turn: number; me: string; onShown: () => void }) {
  const outline = useSessionOutline(id);
  const { session, turns = [] } = outline.data ?? {};
  if (!session) return outline.error ? <p className="error">{outline.error}</p> : null;
  return <DirectStory session={session} turns={turns} {...rest} />;
}
