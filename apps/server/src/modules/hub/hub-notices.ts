import { Injectable, type OnModuleInit } from '@nestjs/common';
import { NoticeCatalog, NoticeKind, type NoticeNew, Notices, type Sql } from '../platform';
import type { Hub } from './computer/hub';
import type { DirectHubRow, DirectSession } from './direct/hub-direct.view';
import type { SiteFlow } from './flow/site-flow';
import type { HubRow, ShareRequestRow } from './hub.tables';
import type { Script } from './script/script';
import type { ReplyWatch } from './watch/reply-watch';

/** 요청을 받은 컴퓨터와 요청한 사람의 이름 */
export interface ShareAsked {
  readonly ownerId: string | null;
  readonly name: string;
  readonly person: string;
}

// hub가 알리는 것 (H3c 2026-12-17, docs/허브.md 8g). 그 컴퓨터 화면에서 사람의 확인을 기다릴 때 바로 알린다.
// 알림에는 푸는 단추가 없다: 확인은 그 컴퓨터 앞의 사람만 한다. 확인이 끝나거나 스크립트가 끝나면 읽음으로
@Injectable()
export class HubNotices implements OnModuleInit {
  static readonly CONFIRM = 'hub.confirm';
  static readonly SHARE = 'hub.share';
  static readonly FLOW = 'hub.flow';
  static readonly DIRECT_WAIT = 'hub.direct.wait';
  static readonly DIRECT_DONE = 'hub.direct.done';
  /** 직접 연 세션의 도구 이름 (웹의 direct-rail TOOL과 같다) */
  private static readonly TOOLS: Readonly<Record<string, string>> = {
    claude_code: 'Claude Code',
    codex: 'Codex',
  };

  constructor(private readonly catalog: NoticeCatalog) {}

  onModuleInit(): void {
    this.catalog.define(
      new NoticeKind(HubNotices.CONFIRM, '컴퓨터에서 확인 기다림', NoticeKind.IMMEDIATE),
    );
    this.catalog.define(
      new NoticeKind(HubNotices.FLOW, '새것 확인이 쉼 · 멈춤', NoticeKind.IMMEDIATE),
    );
    this.catalog.define(new NoticeKind(HubNotices.SHARE, '컴퓨터 허락 요청', NoticeKind.IMMEDIATE));
    this.catalog.define(
      new NoticeKind(
        HubNotices.DIRECT_WAIT,
        '터미널 세션이 답을 기다림',
        NoticeKind.IMMEDIATE,
        '컴퓨터를 3분 동안 쓰지 않을 때만',
      ),
    );
    this.catalog.define(
      new NoticeKind(
        HubNotices.DIRECT_DONE,
        '터미널 세션이 끝남',
        NoticeKind.IMMEDIATE,
        '자리를 비운 사이 끝난 것만',
      ),
    );
  }

  /** 허브가 확인 창을 띄웠다 (사건 confirm.wait) */
  static confirming(
    tx: Sql,
    hub: HubRow,
    scriptId: string,
    data: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    // 알림은 관리자의 것이다: 팀원의 컴퓨터가 묻는 것은 그 사람의 화면에만 (O5a)
    if (hub.owner_id !== null) return Promise.resolve();
    return new Notices(tx).post(HubNotices.waitOf(hub, scriptId, data));
  }

  private static waitOf(
    hub: HubRow,
    scriptId: string,
    data: Readonly<Record<string, unknown>>,
  ): NoticeNew {
    const what = typeof data.what === 'string' ? data.what.slice(0, 200) : '';
    return {
      space_id: hub.space_id,
      kind: HubNotices.CONFIRM,
      severity: NoticeKind.IMMEDIATE,
      title: `${hub.name}에서 확인 기다려요`,
      body: what || '그 컴퓨터 화면에서 확인해야 이어 가요',
      link: `/admin/hubs?hub=${hub.id}`,
      group_key: HubNotices.groupOf(scriptId),
      data: { hubId: hub.id, scriptId },
    };
  }

  /** 지켜보는 대화의 답이 사람이 누르기를 기다리면 알리고, 아니면 그 알림을 읽음으로 (V5b). 답의 글은 싣지 않는다 */
  static async answering(tx: Sql, hub: Hub, watch: ReplyWatch): Promise<void> {
    const group = HubNotices.groupOf(watch.id);
    const { spaceId, hubId } = watch;
    if (!watch.asking) return new Notices(tx).settle(spaceId, group, new Date());
    if (hub.ownerId !== null) return;
    await new Notices(tx).post({
      space_id: spaceId,
      kind: HubNotices.CONFIRM,
      severity: NoticeKind.IMMEDIATE,
      title: `${watch.partner}에게 보낼 답장을 확인해 주세요`,
      body: `${hub.name}의 Moida 앱에서 눌러야 나가요`,
      link: `/admin/chats/${watch.chatId}`,
      group_key: group,
      data: { hubId, watchId: watch.id },
    });
  }

  /** 새것을 확인하던 사이트가 사람 손을 기다린다 (docs/허브.md 8p장). 풀렸으면 그 알림을 읽음으로 */
  static async stuck(tx: Sql, hub: Hub, flow: SiteFlow): Promise<void> {
    const group = `hub-flow:${flow.id}`;
    const why = flow.stuck;
    if (why === null) return new Notices(tx).settle(flow.spaceId, group, new Date());
    if (hub.ownerId !== null) return;
    const login = why === 'login';
    await new Notices(tx).post({
      space_id: flow.spaceId,
      kind: HubNotices.FLOW,
      severity: NoticeKind.IMMEDIATE,
      title: login
        ? `${flow.name}: 로그인이 풀려 쉬어요`
        : `${flow.name}: 사이트가 바뀌어 멈췄어요`,
      body: login
        ? `${hub.name}의 Chrome에서 ${flow.site}에 로그인하면 이어서 확인해요`
        : '대화에서 이 사이트의 API를 다시 배우라고 말해 주세요',
      link: `/admin/chats/${flow.chatId}`,
      group_key: group,
      data: { hubId: hub.id, flowId: flow.id },
    });
  }

  /**
   * 자리를 비운 사이 터미널의 세션이 답을 기다리거나 끝났다 (docs/허브.md 5p-8). 잠금 화면에 뜨므로 대화의 글은 싣지 않는다.
   * 같은 상태는 읽은 뒤에도 다시 알리지 않는다 (서버가 다시 떠서 같은 목록을 또 들었을 때)
   */
  static away(tx: Sql, spaceId: string, hub: DirectHubRow, s: DirectSession): Promise<void> {
    const tool = HubNotices.TOOLS[s.tool] ?? s.tool;
    const waits = s.state === 'wait';
    const did = waits ? '답을 기다려요' : s.state === 'fail' ? '오류로 멈췄어요' : '답을 마쳤어요';
    return new Notices(tx).once({
      space_id: spaceId,
      kind: waits ? HubNotices.DIRECT_WAIT : HubNotices.DIRECT_DONE,
      severity: NoticeKind.IMMEDIATE,
      title: `${tool}가 ${did}`,
      body: s.folder ? `${hub.name} · ${s.folder} 폴더` : hub.name,
      link: `/admin?direct=${encodeURIComponent(`${s.tool}:${s.session}`)}`,
      group_key: HubNotices.directGroup(hub.id, s),
      data: HubNotices.directData(hub.id, s),
    });
  }

  /** 그 세션의 상태가 바뀌었다 (터미널에서 답함): 앞 상태의 알림을 읽음으로 */
  static moved(tx: Sql, spaceId: string, hubId: string, s: DirectSession): Promise<void> {
    const group = HubNotices.directGroup(hubId, s);
    return new Notices(tx).settle(spaceId, group, new Date(), HubNotices.directData(hubId, s));
  }

  private static directGroup(hubId: string, s: DirectSession): string {
    return `direct:${hubId}:${s.tool}:${s.session}`;
  }

  private static directData(hubId: string, s: DirectSession): Record<string, string> {
    const { tool, session, state } = s;
    return { hubId, tool, session, state, at: s.at.toISOString() };
  }

  /** 확인이 끝났거나 스크립트가 끝났다: 그 알림을 읽음으로 */
  static settle(tx: Sql, script: Script): Promise<void> {
    return new Notices(tx).settle(script.spaceId, HubNotices.groupOf(script.id), new Date());
  }

  /**
   * 관리자의 컴퓨터를 쓰게 해 달라는 요청 (O5b). 알림은 관리자의 것이라 팀원의 컴퓨터로 간 요청은 그 사람의 웹 화면과
   * Moida 앱에만 보인다
   */
  static async asked(tx: Sql, hub: ShareAsked, request: ShareRequestRow): Promise<void> {
    if (hub.ownerId !== null) return;
    await new Notices(tx).post({
      space_id: request.space_id,
      kind: HubNotices.SHARE,
      severity: NoticeKind.IMMEDIATE,
      title: `${hub.person} 님이 ${hub.name}을(를) 쓰려고 해요`,
      body: request.reason,
      link: `/admin/hubs?hub=${request.hub_id}`,
      group_key: `hub-share:${request.id}`,
      data: { hubId: request.hub_id, requestId: request.id },
    });
  }

  /** 답했거나 거둔 요청의 알림을 읽음으로 */
  static answered(tx: Sql, request: ShareRequestRow): Promise<void> {
    return new Notices(tx).settle(request.space_id, `hub-share:${request.id}`, new Date());
  }

  private static groupOf(scriptId: string): string {
    return `hub-confirm:${scriptId}`;
  }
}
