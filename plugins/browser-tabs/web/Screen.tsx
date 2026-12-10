import { useCallback, useEffect, useRef, useState } from 'react';
import type { Call } from './browser-types';
import { ScreenBar } from './ScreenBar';
import { ScreenClear } from './ScreenClear';
import { ScreenFiles } from './ScreenFiles';
import { type ScreenCursor, ScreenPicture } from './ScreenPicture';
import type { ScreenArea } from './ScreenPoint';
import { ScreenStatus } from './ScreenStatus';
import { deviceWidthOf, type Tab, useScreenFeed } from './screen-feed';
import { type ScreenBody, ScreenQueue } from './screen-queue';
import { type TabMark, TabStrip } from './TabStrip';

// 서버 브라우저 화면 (2026-11-14): 영상 없이 HTTPS로 화면 그림을 받고, 클릭 · 글자 · 키를 보낸다.
// 그림은 SSE 하나로 밀려온다 (2026-11-29, screen-feed.ts. 안 되면 긴 물음). 그림 폭은 이 화면의 폭에 맞춘다.
// 열려 있고 이 탭이 보일 때만 받는다. 지금 상태와 반응 속도를 한 줄로 보인다: 보는 중 · 멈춤(이 창이 가려짐) · 꺼짐(이유).
// 그림과 입력은 ScreenPicture.tsx. 보내기는 차례대로 하고, 밀린 움직임 · 글자는 합친다 (screen-queue.ts).
//
// 두 자리에서 쓴다:
//   콘솔의 브라우저 화면 (pin 없음): 탭을 고르고 주소로 간다. 보는 중에 페이지가 새 탭을 열면 그 탭으로 옮기고
//     "새 탭으로 옮겼어요"를 잠깐 보인다 (2026-11-29). 쿠키 · 캐시 지우기 (ScreenClear.tsx)
//   브라우저 창 (full, B2-2 2026-12-05): 콘솔 독의 브라우저. 설명 · 열고 닫기 없이 탭 줄 · 주소 · 화면만 창 가득
//   승인 카드 (pin, 2026-11-17 대화에서 바로 로그인): 로그인하라고 열어 둔 탭(pin.url과 같은 사이트)에 묶인다.
//     탭 고르기 · 주소 칸은 없고, 페이지 전체를 카드 폭에 맞춰 보이며 "크게 보기"로 화면을 채운다

/** 위 · 아래 버튼 한 번에 굴리는 양 (CSS 픽셀) */
const SCROLL = 400;
/** 보낸 뒤 화면이 바뀌는 동작 (반응 속도를 잰다) */
const REACTS = new Set([
  'click',
  'release',
  'text',
  'key',
  'scroll',
  'navigate',
  'back',
  'forward',
  'reload',
]);

/**
 * pin: 카드 · 옆 칸의 화면. url이면 그 사이트의 탭(승인 카드), tab이면 그 탭만(대화 옆 칸, 2026-11-30).
 * open이면 처음부터 연다. cursor면 AI가 누른 자리를 그린다 (대화 옆 칸, 2026-12-05)
 */
export function Screen({
  call,
  pin,
  full = false,
  onTab,
  marks,
  point = null,
}: {
  call: Call;
  pin?: { url?: string; tab?: string | null; open?: boolean; cursor?: ScreenCursor | null };
  /** 브라우저 창: 처음부터 열고 화면만 창 가득 (pin과 함께 쓰지 않는다) */
  full?: boolean;
  /** 지금 보는 탭이 바뀔 때 (브라우저 창의 "이 화면" 칩, B3). 탭이 없으면 null */
  onTab?: (tab: Tab | null) => void;
  /** 브라우저 창: 에이전트가 쓰는 탭의 표시 (U4b) */
  marks?: ReadonlyMap<string, TabMark>;
  /** 브라우저 창: 가리키기 중이면 끌어 고른 영역을 받는다 (U4b). null이면 누르기 */
  point?: ((area: ScreenArea, preview: string) => void) | null;
}) {
  const [open, setOpen] = useState(pin?.open === true || full);
  // 카드: 화면을 가득 채워 보는 중인가
  const [large, setLarge] = useState(false);
  // 그림이 그려질 폭 (기기 픽셀, 160 단위). 재기 전에는 null (받기를 기다린다), 재지 못하면 0
  const [width, setWidth] = useState<number | null>(null);
  const feed = useScreenFeed(call, open, pin?.url ?? null, width, pin?.tab ?? null);
  const here = feed.tabs.find((t) => t.id === feed.current) ?? null;
  // 지금 탭을 알린다 (B3): 그림마다 새로 읽은 목록이라 탭 id · 주소 · 제목이 바뀔 때만
  const told = useRef<string | null>(null);
  useEffect(() => {
    if (!onTab) return;
    const key = here ? `${here.id}\n${here.url}\n${here.title}` : '';
    if (key === told.current) return;
    told.current = key;
    onTab(here);
  }, [onTab, here]);
  const { tab, setProblem, pressed, retarget } = feed;
  const box = useRef<HTMLDivElement>(null);

  // 화면 폭을 따라간다 (창 크기 · 크게 보기 · 폰 돌리기)
  useEffect(() => {
    const target = box.current;
    if (!open || !target) return;
    setWidth(deviceWidthOf(target.getBoundingClientRect().width) ?? 0);
    const watch = new ResizeObserver(([entry]) => {
      const next = entry ? deviceWidthOf(entry.contentRect.width) : null;
      if (next) setWidth(next);
    });
    watch.observe(target);
    return () => watch.disconnect();
  }, [open]);

  // 크게 보는 중에는 Esc로 작게
  useEffect(() => {
    if (!large) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target instanceof HTMLTextAreaElement)) setLarge(false);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [large]);

  const queue = useRef<ScreenQueue | null>(null);
  if (!queue.current)
    queue.current = new ScreenQueue(async (body) => {
      if (!tab.current) return;
      const reply = await call('POST', 'screen/control', { tab: tab.current, ...body });
      if (!reply.ok) setProblem(reply.message);
    });

  /** 동작을 줄에 넣는다. 바뀐 화면은 흘려받기로 곧 온다 */
  const send = useCallback(
    (body: ScreenBody) => {
      if (REACTS.has(String(body.type))) pressed();
      queue.current?.send(body);
    },
    [pressed],
  );

  function pick(id: string) {
    retarget(id);
    send({ type: 'activate' });
  }

  /** 새 탭을 열고 그 탭으로 옮긴다 (2026-11-28) */
  const openTab = useCallback(
    (address: string | null) => {
      queue.current?.after(async () => {
        if (!tab.current) return;
        const body = { tab: tab.current, type: 'newTab', ...(address ? { url: address } : {}) };
        const reply = await call('POST', 'screen/control', body);
        if (!reply.ok) return setProblem(reply.message);
        const opened = (reply.data as { tab?: string | null }).tab;
        if (opened) retarget(opened);
      });
    },
    [call, tab, setProblem, retarget],
  );

  /** 지금 탭을 닫는다. 서버가 남은 맨 앞 탭을 고른다 */
  function closeTab() {
    send({ type: 'closeTab' });
    queue.current?.after(async () => retarget(null));
  }

  function scroll(way: -1 | 1) {
    const picture = feed.picture;
    if (!picture) return;
    const dy = way * SCROLL;
    send({
      type: 'scroll',
      x: Math.round(picture.width / 2),
      y: Math.round(picture.height / 2),
      dy,
    });
  }

  function toggle() {
    if (open) setLarge(false);
    setOpen(!open);
  }

  // 사람이 누른 파일 칸이 파일을 기다리면 그 위에 "파일 고르기" 줄 (2026-12-10, ScreenFiles.tsx)
  const status = open && (
    <>
      <ScreenStatus
        problem={feed.problem}
        hidden={feed.hidden}
        speed={feed.speed}
        way={feed.way}
        retry={feed.retry}
      />
      {feed.chooser && (
        <ScreenFiles
          key={feed.chooser.id}
          call={call}
          chooser={feed.chooser}
          onClose={feed.closeChooser}
        />
      )}
    </>
  );
  const toggler = (
    <button type="button" className="cta small fit" onClick={toggle}>
      {open ? '화면 닫기' : '화면 열기'}
    </button>
  );
  const shown = feed.picture && feed.current;
  const address = here?.url ?? '';
  const picture = feed.picture && (
    <ScreenPicture
      shot={feed.picture}
      send={send}
      onDrawn={feed.drawn}
      cursor={pin?.cursor ?? null}
      point={point}
    />
  );

  if (pin)
    return (
      <div className={large ? 'screen-embed large' : 'screen-embed'}>
        {status}
        {open && feed.lost && (
          <p className="note">
            {pin.tab ? '일의 탭을 찾는 중이에요' : '열어 둔 탭을 찾지 못해 맨 앞 탭을 보여요'}
          </p>
        )}
        {open && shown && (
          <ScreenBar
            send={send}
            scroll={scroll}
            extra={
              <button type="button" className="ghost" onClick={() => setLarge(!large)}>
                {large ? '작게 보기' : '크게 보기'}
              </button>
            }
          />
        )}
        {open && <div ref={box}>{shown && picture}</div>}
        {toggler}
      </div>
    );

  const bar = shown && (
    <>
      <div className="row">
        <TabStrip tabs={feed.tabs} current={feed.current} pick={pick} marks={marks} />
        {feed.followed === feed.current && (
          <p className="note" role="status">
            앞 탭으로 옮겼어요
          </p>
        )}
      </div>
      <ScreenBar
        send={send}
        current={address}
        scroll={scroll}
        openTab={openTab}
        closeTab={closeTab}
      />
    </>
  );

  if (full)
    return (
      <section className="screen-live screen-window" aria-label="브라우저 화면">
        {bar && <div className="screen-window-bar">{bar}</div>}
        {status}
        <div ref={box} className="screen-window-picture">
          {shown && picture}
        </div>
      </section>
    );

  return (
    <section className="panel screen-live" aria-label="브라우저 화면">
      <b>화면</b>
      <p className="note">
        화면을 누르면 그 자리를 클릭하고 이어서 키보드로 치면 서버 브라우저에 들어가요 (한글 · 붙여
        넣기 · Enter · Tab · Ctrl+A 포함). 끌어서 밀기 · 고르기, 두 번 눌러 더블클릭, 마우스를 올려
        메뉴 열기, 휠로 스크롤해요. Alt+← · → 로 뒤로 · 앞으로, Ctrl+R · F5로 새로고침. 사이트
        로그인과, 승인된 클릭이 바뀌어 누르지 못한 것은 여기서 직접 해요. 파일 칸을 누르면 화면 위에
        "파일 고르기"가 떠서 내 컴퓨터의 파일을 넣어요
      </p>
      {status}
      {open && shown && (
        <>
          {bar}
          {feed.current && <ScreenClear call={call} tab={feed.current} url={address} />}
        </>
      )}
      {open && <div ref={box}>{shown && picture}</div>}
      {toggler}
    </section>
  );
}
