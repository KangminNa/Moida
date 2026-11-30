import {
  Actor,
  Command,
  Rule,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import type { Decision } from './approvals';
import { OriginsAskedView } from './click-views';
import { clickDone, pageUrlOf, planContinues, siteOfJob } from './job';
import { OriginRule } from './origin-rule';
import { sites } from './schema';
import { ORIGINS_MAX } from './sites';

// 막힌 출처를 허용 출처에 더하기 (2026-11-29, 사용자 "인스타 화면 파일이 막혀 비었다"). 사이트 일은 허용 출처로만 요청하므로
// (Playwright MCP --allowed-origins) 화면이 다른 출처의 스크립트 · 그림을 받지 못하면 비거나 깨진다. AI는 우회하지 않고
// browser-stop.json { stop: "origins" }으로 멈추고, 러너(AI 없음)가 이 일에서 실제로 막힌 출처만 골라 browser_origins_needed로
// 사이트에 적은 뒤 결재(browser.site.origins, 대상 browser_site · 판)를 올린다. 허용 출처 넓히기는 권한 바꾸기라 늘 관리자가 승인한다:
//   승인 → 판이 그대로면 요청한 출처를 더하고 판을 올린 뒤 같은 작업이 다시 대기열로 (결과 이벤트의 outcome continue)
//   반려 · 취소 · 수정 요청 → 요청을 비운다 (작업은 코어가 결재의 결정대로: 반려는 취소, 수정 요청은 메모와 함께 다시)
// 요청은 판을 올리지 않는다 (관리자의 사이트 편집과 부딪히지 않게). 그사이 관리자가 사이트를 고쳤으면 승인해도 더하지 않는다.
// 2026-11-30: 탭 이동 자체가 막힌 것도 러너가 세고(관문 · 요청 기록), 같은 등록 도메인의 페이지면 허용 밖이어도 요청을 받으며,
// 러너가 막힌 출처를 등록 도메인마다 https://*.도메인으로 묶어 올린다 (OriginGroups). 승인은 늘 관리자

type OriginsInput = { taskId: string; pageUrl: string; origins: readonly string[] };

/** 출처 하나를 다듬는다: 소문자 · 끝의 / 없이 */
const tidy = (o: string): string => o.trim().toLowerCase().replace(/\/+$/, '');

/** MCP browser_origins_needed: 사이트 일에서 막힌 출처를 사이트에 적는다 (러너). 받은 site_id · site_version으로 결재를 올린다 */
export class OriginsNeeded extends Command<OriginsInput> {
  readonly name = 'originsNeeded';
  readonly allow = Actor.RUN;

  input(raw: unknown): OriginsInput {
    return this.fields(raw, (f) => {
      const list = f.optionalTextList('origins', ORIGINS_MAX, 200);
      if (list === null || list.length === 0) f.reject('origins', '더할 출처를 하나 이상 적어요');
      return {
        taskId: f.uuid('task_id'),
        pageUrl: pageUrlOf(f, 'page_url'),
        origins: (list ?? []).map(tidy),
      };
    });
  }

  async run(work: Work, actor: Actor, input: OriginsInput): Promise<OriginsAskedView> {
    const site = await siteOfJob(work, actor, input.taskId);
    const wrong = input.origins.flatMap((o) => {
      const problem = OriginRule.problem(o);
      return problem ? [`${o}: ${problem}`] : [];
    });
    if (wrong.length > 0) throw new RuleViolation(wrong.join(' · '));
    // 페이지는 허용 출처 안이거나, 사이트의 출처와 같은 등록 도메인이어야 한다 (2026-11-30: map.naver.com처럼 같은 회사의
    // 다른 하위 도메인으로 가다 막힌 이동도 요청을 받는다. 다른 회사의 페이지는 지금처럼 받지 않는다)
    if (
      !OriginRule.allows(site.origins, input.pageUrl) &&
      !OriginRule.sameDomain(site.origins, input.pageUrl)
    )
      throw new RuleViolation('허용 출처 밖의 다른 도메인 페이지라 출처를 더하지 않아요');
    // 이미 허용한 것은 뺀다: 같은 줄이거나, 하나의 출처가 이미 있는 와일드카드 안에 있으면
    const asked = [...new Set(input.origins)].filter(
      (o) => !site.origins.includes(o) && (o.includes('*') || !OriginRule.allows(site.origins, o)),
    );
    if (asked.length === 0) throw new RuleViolation('이미 허용한 출처예요');
    if (site.origins.length + asked.length > ORIGINS_MAX)
      throw new RuleViolation(
        `허용 출처는 ${ORIGINS_MAX}개까지예요 (지금 ${site.origins.length}개, 더할 것 ${asked.length}개)`,
      );
    await work.updateRows(
      sites,
      { asked_origins: asked },
      { id: site.id, space_id: actor.requireSpace() },
    );
    return new OriginsAskedView(site, asked);
  }
}

/** 출처 결재의 결정 (approvals.ts). 같은 결재가 두 번 와도 결과가 같다 (origins_approval_id) */
export async function originsDecided(
  work: Work,
  decision: Decision,
  input: {
    approvalId: string;
    spaceId: string;
    targetId: string | null;
    targetVersion: number | null;
  },
): Promise<void> {
  const row = input.targetId
    ? await work.row(sites, { id: input.targetId, space_id: input.spaceId })
    : null;
  if (row?.origins_approval_id === input.approvalId) return;
  const pending = row !== null && row.asked_origins.length > 0;
  if (decision !== 'granted') {
    if (row && pending)
      await work.updateRows(
        sites,
        { asked_origins: [], origins_approval_id: input.approvalId },
        { id: row.id },
      );
    return;
  }
  const fail = (error: string) => clickDone(work, input.spaceId, input.approvalId, error);
  if (!row || !pending) return fail('더할 출처가 없어요 (이미 다뤘거나 요청이 없어요)');
  if (row.version !== input.targetVersion)
    return fail('그사이 사이트가 바뀌어 출처를 더하지 않았어요. 사이트를 다시 보고 맡겨 주세요');
  const origins = [...new Set([...row.origins, ...row.asked_origins])];
  if (origins.length > ORIGINS_MAX) return fail(`허용 출처는 ${ORIGINS_MAX}개까지예요`);
  const n = await work.updateRows(
    sites,
    {
      origins,
      asked_origins: [],
      origins_approval_id: input.approvalId,
      version: row.version + 1,
      updated_at: Rule.now,
    },
    { id: row.id, version: row.version },
  );
  if (n === 0) return fail('그사이 사이트가 바뀌어 출처를 더하지 않았어요');
  planContinues(work, input.spaceId, input.approvalId);
}
