import { Actor, Command, NotFound, Rule, type Work } from '../../../apps/server/src/plugin-api';
import type { Decision } from './approvals';
import { clickDone, pageUrlOf, SITE_TARGET, siteOfJob } from './job';
import { helps } from './schema';
import { addShot, decodeImage, imageOf } from './shots';
import type { HelpRow, SiteRow } from './tables';

// 같이 하기 (2026-11-30, 사용자 승인): 사이트 일이 막혔거나 사람이 골라야 할 때 에이전트는 help({ reason, ask })로 멈춘다.
// 러너(AI 없음)가 그 탭을 남기고 browser_help_needed로 여기에 한 줄과 화면을 적은 뒤 같이 하기 결재
// (browser.site.help, 대상 browser_site)를 작업 토큰으로 올린다. 대화 카드에 그 탭의 화면이 뜨고 관리자가 직접 할 수 있다.
//   "이어서 하기"(수정 요청, 관리자의 말이 메모) → continued: 코어가 같은 작업을 메모와 함께 다시 대기열로, 러너는 그 탭에서 이어 간다
//   "내가 마칠게요"(승인) → finished: 작업을 끝으로 (탭은 남긴다: 관리자가 마저 한다)
//   반려 · 취소 · 30분 기한(코어가 반려로) → closed: 작업은 코어가 끝낸다. 남긴 탭은 러너가 기한 뒤에 닫는다
// 비밀번호는 여기로 오지 않는다 (로그인 카드로만, 원칙 8). 마지막 버튼은 이어서 도는 실행에서도 따로 승인을 받는다 (원칙 7)

/** 같이 하기의 결재 동작 */
export const HELP_ACTION = 'browser.site.help';
/** 까닭 · 물음의 길이 (러너의 BrowserStop과 같다) */
const REASON_MAX = 200;
const ASK_MAX = 300;

type HelpInput = {
  taskId: string;
  pageUrl: string;
  title: string;
  image: string | null;
  tabId: string;
  reason: string;
  ask: string | null;
};

/** browser_help_needed의 답: 결재의 대상(사이트 · 판)과 줄 id */
export class HelpAskedView {
  constructor(
    private readonly site: Readonly<SiteRow>,
    private readonly help: Readonly<HelpRow>,
  ) {}

  toJSON() {
    return {
      site_id: this.site.id,
      site_version: this.site.version,
      site_name: this.site.name,
      help_id: this.help.id,
    };
  }
}

/** MCP browser_help_needed: 사이트 일이 같이 하기로 멈췄다 (러너). 앞의 기다리는 줄은 닫고 새 줄 · 화면을 남긴다 */
export class HelpNeeded extends Command<HelpInput> {
  readonly name = 'helpNeeded';
  readonly allow = Actor.RUN;

  input(raw: unknown): HelpInput {
    return this.fields(raw, (f) => ({
      taskId: f.uuid('task_id'),
      pageUrl: pageUrlOf(f, 'page_url'),
      title: f.optionalText('page_title', 300) ?? '',
      image: imageOf(f, 'image', false),
      tabId: f.optionalText('tab_id', 100) ?? '',
      reason: f.text('reason', REASON_MAX),
      ask: f.optionalText('ask', ASK_MAX),
    }));
  }

  async run(work: Work, actor: Actor, input: HelpInput): Promise<HelpAskedView> {
    const site = await siteOfJob(work, actor, input.taskId);
    const space = actor.requireSpace();
    for (const old of await work.rows(helps, { task_id: input.taskId, status: 'waiting' }))
      await work.updateRows(
        helps,
        { status: 'closed', decided_at: Rule.now, version: old.version + 1 },
        { id: old.id, version: old.version },
      );
    await work.insertRows(helps, {
      space_id: space,
      task_id: input.taskId,
      site_id: site.id,
      page_url: input.pageUrl,
      tab_id: input.tabId,
      reason: input.reason,
      ask: input.ask,
    });
    const help = await work.row(helps, { task_id: input.taskId, status: 'waiting' });
    if (!help) throw new NotFound('같이 하기를 남기지 못했어요');
    if (input.image)
      await addShot(work, space, input.taskId, 'help', decodeImage(input.image), {
        url: input.pageUrl,
        title: input.title,
      });
    return new HelpAskedView(site, help);
  }
}

/** 이 작업의 마지막 같이 하기가 "이어서 하기"였으면 그 줄 (이어서 도는 실행이 그 탭에서 이어 간다). 아니면 null */
export async function lastHelped(work: Work, taskId: string): Promise<HelpRow | null> {
  const rows = await work.rows(helps, { task_id: taskId }, { order: ['id'] });
  const last = rows.at(-1) ?? null;
  return last?.status === 'continued' ? last : null;
}

/** 같이 하기 결재의 결정 (approvals.ts). 같은 결재가 두 번 와도 결과가 같다 (approval_id) */
export async function helpDecided(
  work: Work,
  decision: Decision,
  input: {
    approvalId: string;
    spaceId: string;
    targetKind: string | null;
    targetId: string | null;
  },
): Promise<void> {
  const done = await work.row(helps, { approval_id: input.approvalId, space_id: input.spaceId });
  if (done) return;
  // 결재의 대상은 사이트라 줄은 그 사이트의 기다리는 같이 하기 가운데 마지막 것이다 (작업 하나에 기다리는 줄은 하나)
  const waiting =
    input.targetKind === SITE_TARGET && input.targetId
      ? await work.rows(
          helps,
          { site_id: input.targetId, space_id: input.spaceId, status: 'waiting' },
          { order: ['id'] },
        )
      : [];
  const row = waiting.at(-1) ?? null;
  const status =
    decision === 'granted' ? 'finished' : decision === 'revised' ? 'continued' : 'closed';
  if (row)
    await work.updateRows(
      helps,
      { status, approval_id: input.approvalId, decided_at: Rule.now, version: row.version + 1 },
      { id: row.id, version: row.version },
    );
  // "내가 마칠게요": 코어가 승인으로 작업을 결과 대기(임대 없음)로 옮겼다. 사람이 마쳤으니 성공으로 끝낸다
  if (decision === 'granted') clickDone(work, input.spaceId, input.approvalId, null);
}
