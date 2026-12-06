// 브라우저 내려받기 (검색 S8 (b), 2026-12-05, docs/검색.md 11장 (b)): 사이트 일의 관문이 내려받기 자리를 정하고
// 이 일의 탭에서 시작한 내려받기만 센다 (AI 없음). 파일은 브라우저와 러너가 함께 보는 폴더에 Chromium이 guid 이름으로 쓰고,
// 일이 끝나면 러너가 그 파일을 결과물로 올린다 (BrowserDownloads). 자리가 없으면(설정 없음) 내려받기를 막는다.
// 자리는 브라우저 하나에 하나다 (Chromium의 기본 컨텍스트 설정): 동시에 도는 사이트 일끼리는 guid로 나눈다.

type Message = {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  sessionId?: string;
};

/** 내려받기 자리: 브라우저가 쓰는 경로와 러너가 읽는 경로 (같은 폴더를 두 컨테이너에 붙인다) */
export class DownloadPlace {
  constructor(
    /** 러너가 읽는 폴더 (MOIDA_BROWSER_DOWNLOADS) */
    readonly runnerDir: string,
    /** Chromium이 쓰는 폴더 (MOIDA_BROWSER_DOWNLOADS_AT, 비우면 runnerDir) */
    readonly browserDir: string,
  ) {}
}

/** 이 일에서 시작한 내려받기 하나 */
export class SeenDownload {
  constructor(
    readonly guid: string,
    /** 사이트가 권한 이름 (그대로 쓰지 않고 BrowserDownloads가 다듬는다) */
    readonly suggested: string,
    public state: 'inProgress' | 'completed' | 'canceled' = 'inProgress',
  ) {}
}

export class GateDownloads {
  /** guid → 내려받기 (이 일의 탭에서 시작한 것만) */
  private readonly seen = new Map<string, SeenDownload>();

  constructor(private readonly place: DownloadPlace | null) {}

  /** 연결이 열릴 때 관문이 먼저 보낼 설정 (사건이 이 연결로 오게) */
  opening(id: number, context: string | null = null): string {
    const params = { ...this.behavior(), ...(context ? { browserContextId: context } : {}) };
    return JSON.stringify({ id, method: 'Browser.setDownloadBehavior', params });
  }

  /** Playwright의 내려받기 설정은 관문의 자리로 바꿔 보낸다 (그 경로는 러너 쪽이라 브라우저에 없다) */
  rewrite(message: Message): string {
    const context = message.params?.browserContextId;
    return JSON.stringify({
      ...message,
      params: {
        ...this.behavior(),
        ...(typeof context === 'string' ? { browserContextId: context } : {}),
      },
    });
  }

  /**
   * 브라우저 단위 사건 하나. 내려받기 사건이 아니면 null, 이면 내려 보낼지.
   * 시작은 그 탭(frameId = 탭의 첫 프레임)이 이 일의 것일 때만 센다
   */
  saw(message: Message, targets: ReadonlySet<string>): boolean | null {
    const params = message.params ?? {};
    const guid = typeof params.guid === 'string' ? params.guid : '';
    if (message.method === 'Browser.downloadWillBegin') {
      if (!guid || !targets.has(String(params.frameId ?? ''))) return false;
      this.seen.set(guid, new SeenDownload(guid, String(params.suggestedFilename ?? '')));
      return true;
    }
    if (message.method === 'Browser.downloadProgress') {
      const found = this.seen.get(guid);
      if (!found) return false;
      if (params.state === 'completed' || params.state === 'canceled') found.state = params.state;
      return true;
    }
    return null;
  }

  /** 다 받은 내려받기 */
  completed(): SeenDownload[] {
    return [...this.seen.values()].filter((d) => d.state === 'completed');
  }

  private behavior(): Record<string, unknown> {
    if (this.place === null) return { behavior: 'deny' };
    return { behavior: 'allowAndName', downloadPath: this.place.browserDir, eventsEnabled: true };
  }
}
