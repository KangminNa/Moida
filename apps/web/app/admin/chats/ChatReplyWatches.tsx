'use client';

import { useReplyWatches } from '../../_hub/live';
import { untilLabel } from '../../_hub/share';
import type { ReplyWatch } from '../../_hub/types';
import { watchLine } from '../../_hub/watch';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import '../hubs/hubs.css';

// 이 세션이 답장을 기다리는 대화들 (V5b): 지금 모습과 멈추기. 보내기는 그 컴퓨터의 Moida 앱에서만 누른다
export function ChatReplyWatches({ chatId }: { chatId: string }) {
  const watches = useReplyWatches(chatId);
  if (watches.error) return <p className="error">{watches.error}</p>;
  const list = watches.data?.watches ?? [];
  // 끝난 것은 살아 있는 것이 없을 때 마지막 하나만
  const live = list.filter((w) => w.state !== 'stopped');
  const shown = live.length > 0 ? live : list.slice(-1);
  return shown.map((w) => <WatchCard key={w.id} watch={w} reload={watches.reload} />);
}

function WatchCard({ watch: w, reload }: { watch: ReplyWatch; reload: () => unknown }) {
  const action = useAction();
  const stop = () =>
    action.run('stop', () => api('POST', `/api/reply-watches/${w.id}/stop`), {
      done: '지켜보기를 멈췄어요',
      reload,
    });
  const live = w.state !== 'stopped';
  return (
    <section className="share-ask" aria-label={`${w.partner} 답장 지켜보기`}>
      <b>
        {w.partner}의 답장 · {w.app}
      </b>
      <p>{watchLine(w)}</p>
      <div className="row">
        <span className="item-main">
          {w.hubName} · 답장 {w.replies}/{w.max}
          {live && ` · ${untilLabel(w.until)}`}
        </span>
        {live && w.mine && (
          <button
            type="button"
            className="ghost small"
            disabled={action.busy !== null}
            onClick={() => void stop()}
          >
            멈추기
          </button>
        )}
      </div>
      {action.problem && <p className="error">{action.problem}</p>}
    </section>
  );
}
