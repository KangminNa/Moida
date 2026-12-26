import type { AppBridge } from '../app-bridge';
import type { AppCommands } from '../app-commands';
import type { Buddy } from '../buddy/buddy';
import { DeskBrowser } from '../desktop/desk-browser';
import type { DeskClient } from '../desktop/desk-client';
import { ChatReader } from './chat-reader';
import { ReplyWatches } from './reply-watches';

const CONSENT_MS = 120_000;

/** 지켜보기 한 벌 (V5b): 손가락 · 모델 · 앱 화면을 잇는다. 손가락이 없는 컴퓨터에는 없다 */
export function openWatch(needs: {
  readonly desk: DeskClient | null;
  readonly model: string;
  readonly env: () => NodeJS.ProcessEnv;
  readonly ready: () => boolean;
  readonly bridge: AppBridge;
  readonly buddy: Buddy;
}): {
  readonly watches: ReplyWatches | undefined;
  readonly commands: Pick<AppCommands, 'answer' | 'watchOff'>;
} {
  const { desk, bridge } = needs;
  if (!desk) return { watches: undefined, commands: { answer: () => {}, watchOff: () => {} } };
  const browser = new DeskBrowser(desk);
  let shown = '';
  const watches = new ReplyWatches({
    desk,
    reader: new ChatReader(desk, ChatReader.claude(needs.model, 'claude', needs.env)),
    ready: needs.ready,
    siteOf: async (w) => {
      const url = await browser.url(w, AbortSignal.timeout(5000));
      return url && URL.canParse(url) ? new URL(url).hostname : null;
    },
    consent: (ask, site) =>
      bridge.askWatch(
        {
          title: `${ask.partner} 님의 답장을 지켜볼까요?`,
          fields: [
            { label: '앱', value: site ? `${ask.app} · ${site}` : ask.app },
            { label: '동안', value: `${ask.hours}시간, 답장 ${ask.max}번까지` },
            { label: '보내기', value: '답장마다 이 앱에서 직접 눌러야 나가요' },
          ],
        },
        CONSENT_MS,
      ),
    show: (items) => {
      bridge.watches(items);
      // 새 답이 왔을 때만 앱 창을 띄운다
      const drafts = items.filter((i) => i.draft);
      const ids = drafts.map((i) => i.draft?.id).join();
      if (ids && ids !== shown) bridge.answerReady();
      shown = ids;
      needs.buddy.asks(drafts[0] ? `${drafts[0].partner} 님에게 답장` : null);
    },
  });
  return {
    watches,
    commands: {
      answer: (id, send, text) => watches.answer(id, send, text),
      watchOff: (id) => watches.stop(id, 'person'),
    },
  };
}
