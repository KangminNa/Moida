import { BaseRequest, type RequestFields, type Unchecked } from '../../platform';
import type { HubRow } from '../hub.tables';
import { HubMessageInput } from '../link/hub-message.input';

// 허브 묶음의 입력 모양. 값이 목록 안인지 · 길이는 Hub의 RULES가 본다 (422)

/** 허브의 hello { name, os, arch, appVersion, hands, l2: { ready, model } } (연결마다 처음 한 번) */
export class HelloInput extends BaseRequest {
  private static readonly KEYS = [
    'name',
    'os',
    'arch',
    'appVersion',
    'hands',
    'l2',
    'commandsVersion',
    'notesVersion',
    'parts',
    'checks',
    'shares',
    'takes',
    'follows',
    'featuresVersion',
    'apisVersion',
    'watches',
    'flows',
    'confirms',
  ];

  private constructor(
    readonly columns: Pick<
      Unchecked<HubRow>,
      | 'name'
      | 'os'
      | 'arch'
      | 'app_version'
      | 'hands'
      | 'l2_ready'
      | 'l2_model'
      | 'parts'
      | 'confirms'
    >,
    /** 허브가 들고 있는 명령 책의 판 (T8c). 서버의 판과 다르면 commands를 보낸다. 옛 허브 앱은 없음 */
    readonly commandsVersion: string | null = null,
    /** 든 사용법의 판 (V3b). 아직 없으면 none, 사용법을 모르는 옛 앱은 null */
    readonly notesVersion: string | null = null,
    /** 나눈 일의 사본을 만들고 합칠 줄 아는가 (O4a). 옛 앱은 false */
    readonly parts: boolean = false,
    /** 사본에서 테스트를 돌릴 줄 아는가 (O4c). 옛 앱은 false */
    readonly checks: boolean = false,
    /** 팀 사람의 허락을 동작마다 볼 줄 아는가 (O5b). 옛 앱은 false */
    readonly shares: boolean = false,
    /** 원격 브랜치에서 사본을 만들 줄 아는가 (O5c). 옛 앱은 false */
    readonly takes: boolean = false,
    /** CI 실패를 고친 커밋을 올릴 줄 아는가 (O6a). 옛 앱은 false */
    readonly follows: boolean = false,
    /** 든 기능 카드의 판 (V5c). 아직 없으면 none, 카드를 모르는 옛 앱은 null */
    readonly featuresVersion: string | null = null,
    /** 앱이 들고 있는 지켜보기들 (V5b). 옛 앱은 비어 있다 */
    readonly watches: readonly string[] = [],
    /** 든 배운 읽기 API의 판 (8o장). 모르는 옛 앱은 null */
    readonly apisVersion: string | null = null,
    /** 앱이 새것을 확인하는 사이트들 (8p장). 옛 앱은 비어 있다 */
    readonly flows: readonly string[] = [],
  ) {
    super();
  }

  private static idsOf(f: RequestFields, name: string): readonly string[] {
    const ids = f.optionalTextList(name, 20, 36) ?? [];
    if (ids.some((id) => !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)))
      f.reject(name, 'uuid 목록이어야 해요');
    return ids;
  }

  static from(raw: unknown): HelloInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, HelloInput.KEYS);
      const l2 = f.nested('l2');
      const parts = (raw as { parts?: unknown }).parts === undefined ? false : f.boolean('parts');
      const confirms = (raw as { confirms?: unknown }).confirms !== undefined;
      return new HelloInput(
        {
          name: f.text('name', 80),
          os: f.text('os', 20),
          arch: f.text('arch', 20),
          app_version: f.text('appVersion', 40),
          hands: f.optionalTextList('hands', 4, 20) ?? [],
          l2_ready: l2.boolean('ready'),
          l2_model: l2.optionalText('model', 80),
          // 표에도 둔다: 이벤트를 처리하는 에이전트 프로세스는 연결을 모른다 (HubQuery.canSplit)
          parts,
          // 새 권한을 앱에서 한 번 더 묻는가: 꺼져 있을 때 준 권한도 기다리게 표에 둔다
          confirms: confirms && f.boolean('confirms'),
        },
        f.optionalText('commandsVersion', 64),
        f.optionalText('notesVersion', 64),
        parts,
        (raw as { checks?: unknown }).checks === undefined ? false : f.boolean('checks'),
        (raw as { shares?: unknown }).shares === undefined ? false : f.boolean('shares'),
        (raw as { takes?: unknown }).takes === undefined ? false : f.boolean('takes'),
        (raw as { follows?: unknown }).follows === undefined ? false : f.boolean('follows'),
        f.optionalText('featuresVersion', 64),
        HelloInput.idsOf(f, 'watches'),
        f.optionalText('apisVersion', 64),
        HelloInput.idsOf(f, 'flows'),
      );
    });
  }
}

/** 허브에서 도는 오래 도는 명령 하나 (shell.start, H3b) */
export interface HubProc {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly startedAt: string;
}

/**
 * 허브의 state { l2: { ready, model }, procs?, user_idle_s? } (L2가 뜨거나 내려갈 때, 오래 도는 명령이 생기거나 끝날 때,
 * 그 컴퓨터의 사람이 쓰는 중인지가 바뀔 때). procs가 없으면 그대로 둔다 (옛 허브 앱). user_idle_s는 표가 아니라 HubLinks에 (5i)
 */
export class HubStateInput extends BaseRequest {
  static readonly PROCS_MAX = 10;

  private constructor(
    readonly ready: boolean,
    readonly model: string | null,
    readonly procs: readonly HubProc[] | null,
    /** 그 컴퓨터의 사람이 마지막으로 마우스 · 키보드를 만진 뒤 지난 초. 안 보내면 null */
    readonly userIdleS: number | null,
  ) {
    super();
  }

  static from(raw: unknown): HubStateInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, ['l2', 'procs', 'user_idle_s']);
      const l2 = f.nested('l2');
      const sent = typeof raw === 'object' && raw !== null && 'procs' in raw;
      const procs = f.optionalNestedList('procs', HubStateInput.PROCS_MAX).map((p, i) => {
        HubMessageInput.only(p, (raw as { procs: unknown[] }).procs[i], [
          'id',
          'name',
          'command',
          'startedAt',
        ]);
        return {
          id: p.text('id', 40),
          name: p.text('name', 80),
          command: p.optionalText('command', 300) ?? '',
          startedAt: p.optionalText('startedAt', 40) ?? '',
        };
      });
      return new HubStateInput(
        l2.boolean('ready'),
        l2.optionalText('model', 80),
        sent ? procs : null,
        f.optionalInteger('user_idle_s', 0, 2_000_000_000),
      );
    });
  }
}

/** 웹의 POST api/hubs/:id/procs/:procId/stop (H3b) */
export class HubProcStopInput extends BaseRequest {
  private constructor(
    readonly hubId: string,
    readonly procId: string,
  ) {
    super();
  }

  static from(hubId: string, procId: string): HubProcStopInput {
    return BaseRequest.read({ hubId, procId }, (f) => {
      const id = f.text('procId', 40);
      if (!/^[A-Za-z0-9_-]+$/.test(id)) f.reject('procId', '영문 · 숫자 · - · _ 만');
      return new HubProcStopInput(f.uuid('hubId'), id);
    });
  }
}

/** 멈추기 · 풀기: 허브의 pause { paused }, 웹의 POST api/hubs/:id/pause { paused } */
export class HubPauseInput extends BaseRequest {
  private constructor(
    readonly hubId: string,
    readonly paused: boolean,
  ) {
    super();
  }

  static from(hubId: string, raw: unknown): HubPauseInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, ['paused']);
      return new HubPauseInput(hubId, f.boolean('paused'));
    });
  }
}

/** 허브의 halt { reason } (H4h 2026-12-19): 그 컴퓨터의 사람이 멈춤 단축키 · 트레이로 멈췄다 */
export class HubHaltInput extends BaseRequest {
  static readonly REASONS = ['hotkey', 'tray'] as const;

  private constructor(
    readonly hubId: string,
    readonly reason: string,
  ) {
    super();
  }

  static from(hubId: string, raw: unknown): HubHaltInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, ['reason']);
      const reason = f.text('reason', 20);
      if (reason && !HubHaltInput.REASONS.some((r) => r === reason))
        f.reject('reason', `${HubHaltInput.REASONS.join(' · ')} 중 하나여야 해요`);
      return new HubHaltInput(hubId, reason);
    });
  }
}

/** PATCH api/hubs/:id { name } */
export class HubRenameInput extends BaseRequest {
  private constructor(
    readonly hubId: string,
    readonly name: string,
  ) {
    super();
  }

  static from(hubId: string, raw: unknown): HubRenameInput {
    return BaseRequest.read({ ...(raw as object), hubId }, (f) => {
      return new HubRenameInput(f.uuid('hubId'), f.text('name', 80));
    });
  }
}

/** 주소의 허브 id */
export class HubIdInput extends BaseRequest {
  private constructor(readonly hubId: string) {
    super();
  }

  static from(hubId: string): HubIdInput {
    return BaseRequest.read({ hubId }, (f) => new HubIdInput(f.uuid('hubId')));
  }
}
