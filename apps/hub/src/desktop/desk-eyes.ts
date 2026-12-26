import { ClaudeTalk } from '../claude-talk';

// 화면의 흐름(그사이 바뀐 장면들 + 지금 화면)을 보고 다음 동작을 정하는 모델 (V1 2026-12-22, docs/허브.md 5m장). 이 컴퓨터의 claude를 쓴다.
// 일마다 프로세스 하나라 앞의 사진 · 동작을 기억하고, 다른 일의 화면은 섞이지 않는다. 처음은 빠른 모델, 막히면(FlightPace) 다음 모델.
// 서버의 빠른 모델(ServerL2)은 글만 받아 여기에 쓰지 않는다. 도는 동안의 사진은 Moida 서버로 가지 않고 마지막 한 장만 결과에 실린다

/** 한 가지 일을 하는 동안의 대화 */
export interface EyesTalk {
  /** 그사이 지나간 장면들(시간 순) · 지금 화면 · 글(· 크게 본 부분) → 답 글. 답하지 못했으면 null */
  look(
    text: string,
    scenes: readonly string[],
    now: string,
    signal: AbortSignal,
    /** 크게 본 부분 (V5a). 읽기만 하고 좌표는 지금 화면의 것이다 */
    close?: string | null,
  ): Promise<string | null>;
  close(): void;
}

export interface Eyes {
  readonly ready: boolean;
  /** 싼 것부터. 막히면 다음 것 */
  readonly models: readonly string[];
  open(model: string): EyesTalk;
}

/** 일 하나의 눈. 모델은 뜨는 데 시간이 걸린다: 창을 여는 동안 첫 모델을 먼저 띄워 둔다 */
export class EarlyEyes implements Eyes {
  private early: EyesTalk | null;

  constructor(private readonly eyes: Eyes) {
    const [first] = eyes.models;
    this.early = first ? eyes.open(first) : null;
  }

  get ready(): boolean {
    return this.eyes.ready;
  }

  get models(): readonly string[] {
    return this.eyes.models;
  }

  open(model: string): EyesTalk {
    const { early } = this;
    if (!early || model !== this.models[0]) return this.eyes.open(model);
    this.early = null;
    return early;
  }

  /** 쓰지 못하고 끝난 것을 끈다 (창을 열지 못했다) */
  close(): void {
    this.early?.close();
    this.early = null;
  }
}

export class ClaudeEyes implements Eyes {
  constructor(
    readonly models: readonly string[],
    private readonly on: () => boolean,
    private readonly command = 'claude',
    private readonly env: () => NodeJS.ProcessEnv = () => ({}),
  ) {}

  get ready(): boolean {
    return this.on();
  }

  open(model: string): EyesTalk {
    const talk = new ClaudeTalk(
      model,
      ClaudeTalk.prompt('pilot-prompt.md', 'prompts-hub-pilot.md', 'hub-pilot'),
      { command: this.command, args: ['--effort', 'low'], env: this.env() },
    );
    return {
      look: (text, scenes, now, signal, close) =>
        talk.ask(
          [
            ...scenes.flatMap((jpeg, i) => [
              { type: 'text', text: `지나간 장면 ${i + 1}` },
              ClaudeEyes.image(jpeg),
            ]),
            { type: 'text', text: '지금 화면' },
            ClaudeEyes.image(now),
            ...(close
              ? [
                  { type: 'text', text: '크게 본 부분 (읽기만. 좌표는 "지금 화면"의 것)' },
                  ClaudeEyes.image(close),
                ]
              : []),
            { type: 'text', text },
          ],
          signal,
        ),
      close: () => talk.close(),
    };
  }

  static image(data: string): Readonly<Record<string, unknown>> {
    return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } };
  }
}
