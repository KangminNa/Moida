'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Screen } from '../../_plugins/installed/browser-tabs/Screen';
import type { ScreenArea } from '../../_plugins/installed/browser-tabs/ScreenPoint';
import type { Tab } from '../../_plugins/installed/browser-tabs/screen-feed';
import {
  screenable,
  screenLabel,
  screenRef,
} from '../../_plugins/installed/browser-tabs/screen-here';
import type { TabMark } from '../../_plugins/installed/browser-tabs/TabStrip';
import { callFor, packageOf } from '../../_plugins/packages';
import { Icon } from '../../_ui/Icon';
import { useNotify } from '../../_ui/notify';
import { useBrowserLive } from '../chats/ChatBrowser';
import type { ChatMessageBody } from '../chats/ChatForm';
import { ModaThread } from '../chats/ModaThread';
import { BROWSER_PLUGIN } from '../menu';
import { AGENT_LABEL, BrowserAgentLine } from './BrowserAgentLine';

const browserCall = callFor(BROWSER_PLUGIN);

// 브라우저 창 (B2-2, 콘솔 U4b 2026-12-07, docs/브라우저.md 12장): 왼쪽 서버 브라우저, 오른쪽 Moda 칸(첫 화면과 같은 대화 하나).
// 탭 줄에서 에이전트가 쓰는 탭은 O.D로 표시하고, 그 탭을 보면 화면 위 한 줄에 지금 단계와 [내가 하기] · [돌려주기].
// 이 화면 (B3): Moda 칸의 칩 "이 화면"이 켜져 있으면(기본) 새 회차에 지금 탭을 참조로 붙인다.
// 가리키기: 칩 옆 [가리키기]를 누르고 화면을 끌면 그 영역(0~1 비율)이 참조의 area로 붙는다. 자른 그림은 칩의 미리 보기로만.
// openUrl (2026-12-12, 첫 화면의 찾기 칸에서 주소를 열 때 ?url=): 들어오면 그 주소로 새 탭을 한 번 열고 주소에서 지운다
export function BrowserPanel({
  chatId,
  openUrl = null,
}: {
  chatId: string | null;
  openUrl?: string | null;
}) {
  const notify = useNotify();
  const opened = useRef(false);
  useEffect(() => {
    if (!openUrl || opened.current) return;
    opened.current = true;
    // 새로 고쳐도 · 뒤로 와도 다시 열지 않게 주소에서 먼저 지운다
    const here = new URL(window.location.href);
    here.searchParams.delete('url');
    window.history.replaceState(window.history.state, '', here);
    void browserCall('POST', 'screen/control', { tab: '', type: 'newTab', url: openUrl }).then(
      (reply) => {
        if (!reply.ok) notify(reply.message);
      },
    );
  }, [openUrl, notify]);
  const live = useBrowserLive();
  const [folded, setFolded] = useState(false);
  const [here, setHere] = useState<Tab | null>(null);
  const [useHere, setUseHere] = useState(true);
  const [pointing, setPointing] = useState(false);
  const [area, setArea] = useState<{ area: ScreenArea; preview: string; tab: string } | null>(null);
  const onTab = useCallback((tab: Tab | null) => setHere(tab), []);
  const onArea = useCallback(
    (picked: ScreenArea, preview: string) => {
      if (here) setArea({ area: picked, preview, tab: here.id });
      setPointing(false);
    },
    [here],
  );
  const pointed = useHere && screenable(here) ? here : null;
  // 가리킨 영역은 그 탭에서만 (탭을 옮기면 보내지 않는다)
  const areaHere = area && pointed && area.tab === pointed.id ? area : null;

  const jobs = live.data?.jobs;
  const marks = useMemo(() => {
    const map = new Map<string, TabMark>();
    for (const j of jobs ?? [])
      if (j.tabId && !j.done) map.set(j.tabId, { label: AGENT_LABEL, help: j.help });
    return map;
  }, [jobs]);
  const job = (here && jobs?.find((j) => j.tabId === here.id && !j.done)) || null;

  /** 보내기 직전: 칩이 켜져 있으면 지금 탭(과 가리킨 영역)을 이 화면 참조로 붙인다 (사이트를 못 정하면 보내지 않는다) */
  async function prepare(body: ChatMessageBody): Promise<ChatMessageBody | null> {
    if (!pointed) return body;
    const made = await screenRef(browserCall, pointed);
    if (!made.ok) {
      notify(`이 화면을 붙이지 못했어요: ${made.message}`);
      return null;
    }
    const ref = areaHere ? { ...made.ref, area: areaHere.area } : made.ref;
    setArea(null);
    return { ...body, refs: [...(body.refs ?? []), ref] };
  }

  if (!packageOf(BROWSER_PLUGIN))
    return <p className="rows-empty">서버 브라우저 패키지가 꺼져 있어요</p>;

  const chips = screenable(here) && (
    <>
      {useHere ? (
        <span className="moda-chip" title={here.url}>
          {areaHere?.preview ? (
            <img className="moda-chip-shot" src={areaHere.preview} alt="가리킨 영역" />
          ) : (
            <Icon name="photo" />
          )}
          <span className="clamp-1">
            {areaHere ? '가리킨 영역' : '이 화면'}: {screenLabel(here)}
          </span>
          <button
            type="button"
            className="moda-chip-x"
            aria-label={areaHere ? '영역 빼기' : '이 화면 빼기'}
            title={areaHere ? '영역 빼기' : '이 화면 빼기'}
            onClick={() => (areaHere ? setArea(null) : setUseHere(false))}
          >
            <Icon name="x" />
          </button>
        </span>
      ) : (
        <button type="button" className="moda-chip ghost" onClick={() => setUseHere(true)}>
          이 화면 넣기
        </button>
      )}
      {useHere && (
        <button
          type="button"
          className="moda-chip ghost"
          aria-pressed={pointing}
          onClick={() => setPointing(!pointing)}
        >
          {pointing ? '가리키기 그만' : '가리키기'}
        </button>
      )}
    </>
  );

  return (
    <div className={folded ? 'browser-window folded' : 'browser-window'}>
      <h1 className="sr">브라우저</h1>
      <div className="browser-main">
        <BrowserAgentLine job={job} onChanged={live.take} />
        {pointing && (
          <p className="browser-agent-line note" role="status">
            화면을 끌어 Moda에게 보여 줄 영역을 골라요
          </p>
        )}
        <Screen
          call={browserCall}
          full
          onTab={onTab}
          marks={marks}
          point={pointing ? onArea : null}
        />
      </div>
      {folded ? (
        <button type="button" className="browser-chat-open" onClick={() => setFolded(false)}>
          <Icon name="chat" />
          Moda
        </button>
      ) : (
        <aside className="browser-chat" aria-label="Moda">
          <div className="browser-chat-bar">
            <b>Moda</b>
            <button
              type="button"
              className="icon-button"
              aria-label="Moda 칸 접기"
              title="Moda 칸 접기"
              onClick={() => setFolded(true)}
            >
              <Icon name="x" />
            </button>
          </div>
          <div className="browser-chat-body">
            <ModaThread
              initial={chatId ?? undefined}
              address={false}
              beside={false}
              prepare={prepare}
              newChip={chips}
            />
          </div>
        </aside>
      )}
    </div>
  );
}
