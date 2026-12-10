import { useCallback, useEffect, useRef, useState } from 'react';
import type { Call } from './browser-types';
import { type FrameTiming, ScreenSpeed, type SpeedView } from './screen-speed';
import { TabFollow } from './tab-follow';

// 서버 브라우저 화면의 그림 받기 (Screen.tsx가 쓴다).
// 먼저 SSE 하나(GET screen/stream, 2026-11-29)로 받는다: Chrome이 그림을 보내면 서버가 바로 밀어 준다 (묻고 답하는 왕복 없음).
// 열리지 않으면(앞단이 막음 · 옛 서버) 예전 긴 물음(GET screen?after=)으로 돌아간다: 답을 받으면 0.1초 뒤 다시 묻는다.
// 그림을 그릴 폭(기기 픽셀)을 서버에 알려 그 폭에 맞춘 그림을 받는다 (폰 · 카드는 작게). 느린 연결이면 화질을 낮춘다.
// 이 창이 가려지면 끊고, 다시 보이면 다시 연다. 서버 브라우저에 닿지 않으면 10초 뒤 다시 연다.
//
// 승인 카드(pinUrl): 처음 받은 탭 목록에서 로그인하라고 열어 둔 탭(pinUrl과 같은 주소, 없으면 같은 사이트)을 찾아 앞으로 가져온다
//
// 앞 탭 따라가기 (2026-12-05, 브라우저가 중심 B1): 콘솔의 화면(pinUrl 없음)은 Chrome의 앞 탭이 바뀌면 그 탭으로 옮긴다
// (새 탭 · Chrome에서 바꾼 탭 · AI가 연 탭). 흘려받기는 서버가(follow=1), 긴 물음은 여기서(tab-follow.ts) 옮기고,
// 옮겼으면 followed에 그 탭을 잠깐 둔다 (화면의 "앞 탭으로 옮겼어요"). 화면에서 탭을 고르면 그 탭을 앞으로 올린다.
// 승인 카드는 로그인 탭에 묶여 따라가지 않는다
//
// 대화 옆 칸 (pinTab, 2026-11-30): 그 대화의 사이트 일이 쓰는 탭(러너가 알린 탭 id) 하나만 본다. 다른 탭으로 옮기지 않고,
// 일이 다른 탭으로 옮기면(pinTab이 바뀜) 그 탭으로 다시 연다.
// 그 일의 탭을 처음 볼 때 · 일이 다른 탭으로 옮길 때 서버 브라우저에서 그 탭을 앞으로 가져온다 (activate, 2026-12-01:
// 뒤에 있는 탭은 그림이 멈추거나 눌러도 반응하지 않았다)
//
// 다시 붙기 (2026-12-01): 흘려받기가 끊기면 1 · 3 · 10초로 늘려 가며 다시 열고(그림을 받으면 처음부터), 긴 물음으로 내려갔어도
// RESTREAM_MS마다 · 창이 다시 보일 때 흘려받기를 다시 해 본다

export type Tab = { id: string; title: string; url: string };
export type Picture = { image: string; width: number; height: number };
/** 긴 물음의 답: 새 그림이 없으면(화면 그대로) seq · image · 크기가 null */
type PollReply = {
  tabs: Tab[];
  tab: string;
  seq: number | null;
  image: string | null;
  width: number | null;
  height: number | null;
};
/** 흘려받기의 사건 (서버 screen-stream.ts) */
type TabsEvent = { tabs: Tab[]; tab: string; followed?: string | null };
type FrameEvent = Picture & FrameTiming & { tab: string; seq: number };
/** 사람이 누른 파일 칸이 파일을 기다린다 (2026-12-10, 서버 screen-files.ts). id null이면 끝남 */
export type Chooser = { tab: string; id: number; multiple: boolean };
type ChooserEvent = { tab: string; id: number | null; multiple: boolean };

const STREAM = '/api/p/browser-tabs/screen/stream';
/** 이 창이 가려져 있을 때 다시 볼 간격 · 그림을 받은 뒤 다음 물음까지 · 서버 브라우저에 닿지 않을 때 다시 열 간격 */
const HIDDEN_MS = 1000;
const MIN_MS = 100;
const OFF_MS = 10_000;
/** 끊긴 흘려받기를 다시 열 간격 (실패가 이어지면 다음 칸, 그림을 받으면 처음부터) */
const RETRY_MS = [1_000, 3_000, OFF_MS];
/** 긴 물음으로 내려간 뒤 흘려받기를 다시 해 보는 간격 */
const RESTREAM_MS = 60_000;
/** 흘려받기가 열렸는데 이만큼 그림이 없으면 긴 물음으로 (앞단이 모아 두거나 흘려보내기가 멈춘 곳) */
const FIRST_FRAME_MS = 6_000;
/** 그림 폭을 끊는 단위 (서버 ScreenCastGateway와 같게: 창을 조금 바꿀 때마다 다시 열지 않게) */
const WIDTH_STEP = 160;
/** "새 탭으로 옮겼어요"를 보이는 동안 */
const FOLLOWED_MS = 4_000;

/** 묶을 탭: 주소가 같은 탭, 없으면 같은 사이트(호스트)의 탭. 없으면 null */
function pinnedTab(tabs: readonly Tab[], url: string): Tab | null {
  const host = (value: string) => {
    try {
      return new URL(value).host;
    } catch {
      return null;
    }
  };
  const wanted = host(url);
  return (
    tabs.find((t) => t.url === url) ??
    (wanted ? tabs.find((t) => host(t.url) === wanted) : undefined) ??
    null
  );
}

/** 그림이 그려질 CSS 폭 → 서버에 알릴 폭 (기기 픽셀, 160 단위로 올림) */
export function deviceWidthOf(cssWidth: number): number | null {
  if (cssWidth <= 0) return null;
  const pixels = cssWidth * (window.devicePixelRatio || 1);
  return Math.ceil(pixels / WIDTH_STEP) * WIDTH_STEP;
}

/** 느린 연결인가 (브라우저가 알려 줄 때만: 데이터 절약 · 3G 이하) */
function slowLink(): boolean {
  const link = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } })
    .connection;
  return link?.saveData === true || ['slow-2g', '2g', '3g'].includes(link?.effectiveType ?? '');
}

/**
 * width: 그림이 그려질 폭 (기기 픽셀). null이면 아직 재지 않아 기다린다, 0이면 모름 (서버가 가장 크게)
 */
export function useScreenFeed(
  call: Call,
  open: boolean,
  pinUrl: string | null,
  width: number | null,
  pinTab: string | null = null,
) {
  const fixed = pinUrl !== null || pinTab !== null;
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [picture, setPicture] = useState<Picture | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  const [lost, setLost] = useState(false);
  const [way, setWay] = useState<'stream' | 'poll'>('stream');
  // 다시 열기 (탭을 바꿈 · 다시 보기 · 닿지 않아 쉼이 끝남)
  const [round, setRound] = useState(0);
  const [speed, setSpeed] = useState<SpeedView | null>(null);
  // 방금 따라간 앞 탭 (잠깐만)
  const [followed, setFollowed] = useState<string | null>(null);
  // 파일 고르기 (흘려받기에서만 온다)
  const [chooser, setChooser] = useState<Chooser | null>(null);
  // 고른 탭. 비우면 서버가 맨 앞 탭을 고른다. 대화 옆 칸이면 그 일의 탭
  const tab = useRef<string | null>(pinTab);
  // 긴 물음: 받은 마지막 그림의 번호 (탭을 바꾸면 0: 그 탭의 첫 그림부터)
  const seen = useRef(0);
  const pinned = useRef(false);
  // 앞으로 가져온 일의 탭 (대화 옆 칸): 탭마다 한 번
  const activated = useRef<string | null>(null);
  // 이어서 실패한 수 (다시 열 간격)
  const fails = useRef(0);
  const meter = useRef(new ScreenSpeed());
  const slow = useRef(false);
  const follower = useRef(new TabFollow());

  useEffect(() => {
    slow.current = slowLink();
    const watch = () => {
      setHidden(document.hidden);
      // 다시 보이면 흘려받기부터 (긴 물음으로 내려가 있었어도)
      if (!document.hidden) {
        fails.current = 0;
        setWay('stream');
      }
    };
    watch();
    document.addEventListener('visibilitychange', watch);
    return () => document.removeEventListener('visibilitychange', watch);
  }, []);

  /** 받은 탭 목록을 둔다. 승인 카드면 처음 한 번 로그인 탭으로 옮긴다: 옮겼으면 true (다시 열어야 한다) */
  const takeTabs = useCallback(
    async (list: Tab[], at: string): Promise<boolean> => {
      if (pinTab) {
        const there = list.some((t) => t.id === pinTab);
        setLost(!there);
        if (there && activated.current !== pinTab) {
          activated.current = pinTab;
          void call('POST', 'screen/control', { tab: pinTab, type: 'activate' });
        }
        if (there && at !== pinTab) {
          tab.current = pinTab;
          seen.current = 0;
          return true;
        }
      } else if (pinUrl && !pinned.current) {
        pinned.current = true;
        const found = pinnedTab(list, pinUrl);
        setLost(found === null);
        if (found && found.id !== at) {
          tab.current = found.id;
          seen.current = 0;
          await call('POST', 'screen/control', { tab: found.id, type: 'activate' });
          return true;
        }
      }
      if (at !== tab.current) seen.current = 0;
      tab.current = at;
      setCurrent(at);
      setTabs(list);
      return false;
    },
    [call, pinUrl, pinTab],
  );

  // 대화 옆 칸: 일이 다른 탭으로 옮겼다
  useEffect(() => {
    if (!pinTab || tab.current === pinTab) return;
    tab.current = pinTab;
    seen.current = 0;
    setRound((n) => n + 1);
  }, [pinTab]);

  // 따라간 새 탭은 잠깐만 알린다
  useEffect(() => {
    if (!followed) return;
    const timer = setTimeout(() => setFollowed(null), FOLLOWED_MS);
    return () => clearTimeout(timer);
  }, [followed]);

  const takeFrame = useCallback((frame: Picture, timing: FrameTiming) => {
    fails.current = 0;
    setPicture({ image: frame.image, width: frame.width, height: frame.height });
    setSpeed(meter.current.frame(frame.image, timing));
    setProblem(null);
  }, []);

  /** 주소의 ?값: 고른 탭 · 그림 폭 · 느린 연결 */
  const queryOf = useCallback(
    (extra: Record<string, string> = {}) => {
      const query = new URLSearchParams(extra);
      if (tab.current) query.set('tab', tab.current);
      if (width) query.set('width', String(width));
      if (slow.current) query.set('slow', '1');
      return query;
    },
    [width],
  );

  // 흘려받기 (SSE). 열리기 전에 실패하면 긴 물음으로
  // round가 바뀌면 다시 연다
  useEffect(() => {
    if (!open || hidden || way !== 'stream' || width === null) return;
    if (typeof EventSource === 'undefined') {
      setWay('poll');
      return;
    }
    // 콘솔의 화면만 새 탭을 따라간다. 연 탭을 적어 두고, 끊겼을 때 그사이 탭이 바뀌었으면 지금 탭으로 다시 연다
    const source = new EventSource(`${STREAM}?${queryOf(fixed ? {} : { follow: '1' })}`);
    const openedTab = tab.current;
    let opened = false;
    let framed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watchdog = setTimeout(() => {
      if (framed) return;
      source.close();
      setWay('poll');
    }, FIRST_FRAME_MS);
    source.onopen = () => {
      opened = true;
    };
    source.addEventListener('tabs', (e) => {
      const data = JSON.parse(e.data) as TabsEvent;
      if (data.followed) setFollowed(data.followed);
      void takeTabs(data.tabs, data.tab).then((moved) => moved && setRound((n) => n + 1));
    });
    source.addEventListener('frame', (e) => {
      const data = JSON.parse(e.data) as FrameEvent;
      framed = true;
      if (data.tab === tab.current) takeFrame(data, data);
    });
    source.addEventListener('chooser', (e) => {
      const data = JSON.parse(e.data) as ChooserEvent;
      setChooser(data.id === null ? null : { tab: data.tab, id: data.id, multiple: data.multiple });
    });
    source.addEventListener('problem', (e) => {
      setProblem((JSON.parse(e.data) as { message: string }).message);
      source.close();
      const wait = RETRY_MS[Math.min(fails.current++, RETRY_MS.length - 1)];
      timer = setTimeout(() => setRound((n) => n + 1), wait);
    });
    // 열린 뒤 끊기면 브라우저가 저절로 다시 붙는다 (연 주소 그대로). 그사이 탭이 바뀌었으면(새 탭 따라가기 · 닫힘) 지금 탭으로
    // 다시 연다. 열리지 않았거나 포기했으면(로그인 끝남 등) 긴 물음으로
    source.onerror = () => {
      if (!opened || source.readyState === EventSource.CLOSED) {
        source.close();
        setWay('poll');
      } else if (tab.current !== openedTab) {
        source.close();
        setRound((n) => n + 1);
      }
    };
    return () => {
      source.close();
      clearTimeout(timer);
      clearTimeout(watchdog);
    };
  }, [open, hidden, way, round, width, fixed, queryOf, takeTabs, takeFrame]);

  // 긴 물음: 답을 받자마자 다시 묻는다. 가려져 있으면 쉬고, 닿지 않으면 길게 쉰다
  const poll = useCallback(async () => {
    const reply = await call('GET', `screen?${queryOf({ after: String(seen.current) })}`);
    if (!reply.ok) {
      setProblem(reply.message);
      return false;
    }
    const next = reply.data as PollReply;
    const moved = fixed ? null : follower.current.next(next.tabs);
    if (moved && moved !== next.tab) {
      tab.current = moved;
      seen.current = 0;
      setFollowed(moved);
      return true;
    }
    if (await takeTabs(next.tabs, next.tab)) return true;
    const { image, width: w, height: h, seq } = next;
    if (image !== null && w !== null && h !== null && seq !== null) {
      seen.current = seq;
      takeFrame({ image, width: w, height: h }, {});
    } else setProblem(null);
    return true;
  }, [call, fixed, queryOf, takeTabs, takeFrame]);

  // round가 바뀌면 다시 묻기 시작한다
  useEffect(() => {
    if (!open || way !== 'poll' || width === null) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const loop = async () => {
      // 긴 물음으로 내려간 지 오래면 흘려받기를 다시 해 본다
      if (Date.now() - started > RESTREAM_MS && typeof EventSource !== 'undefined') {
        setWay('stream');
        return;
      }
      if (document.hidden) {
        if (!stopped) timer = setTimeout(loop, HIDDEN_MS);
        return;
      }
      const reached = await poll();
      const wait = reached ? MIN_MS : RETRY_MS[Math.min(fails.current++, RETRY_MS.length - 1)];
      if (reached) fails.current = 0;
      if (!stopped) timer = setTimeout(loop, wait);
    };
    void loop();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [open, way, round, width, poll]);

  /** 다른 탭으로 (null이면 서버가 맨 앞 탭을 고른다). 흘려받기는 그 탭으로 다시 연다 */
  const retarget = useCallback((id: string | null) => {
    tab.current = id;
    seen.current = 0;
    setRound((n) => n + 1);
  }, []);

  /** 다시 보기: 흘려받기부터 다시 */
  const retry = useCallback(() => {
    setProblem(null);
    setWay('stream');
    setRound((n) => n + 1);
  }, []);

  return {
    tabs,
    current,
    picture,
    problem,
    setProblem,
    hidden,
    lost,
    way,
    speed,
    followed,
    /** 지금 탭의 파일 고르기 (없으면 null) */
    chooser: chooser && chooser.tab === current ? chooser : null,
    /** 파일 고르기를 끝냈다 (넣음 · 그만둠: 서버의 끝남 사건을 기다리지 않고 닫는다) */
    closeChooser: useCallback(() => setChooser(null), []),
    tab,
    retarget,
    retry,
    /** 화면이 바뀔 동작을 보냈다 (반응 속도 재기) */
    pressed: useCallback(() => meter.current.pressed(), []),
    /** 받은 그림이 화면에 그려졌다 */
    drawn: useCallback(() => setSpeed(meter.current.drawn()), []),
  };
}
