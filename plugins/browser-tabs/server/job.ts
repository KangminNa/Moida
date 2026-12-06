import {
  type Actor,
  DomainEvent,
  type LeasedWork,
  NotFound,
  type RequestFields,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { clickPlans, clicks, integrations, sites } from './schema';
import type { ClickRow, ClickStatus, IntegrationRow, SiteRow } from './tables';

// 브라우저 작업(browse) 하나가 어디서 도는지: 작업의 대상이 사이트(browser_site)면 그 사이트, 클릭(browser_click, 클릭 결재에서
// 고쳐 달라로 다시 온 일)이면 그 클릭의 사이트, 사이트 도구(browser_integration, 굳히기)면 그 도구의 사이트. 대상이 없는 일은 받지 않는다 (2026-12-06 B4: 둘러보기는 없앴다).
// 코어의 표는 읽지 않고 임대 확인(work.leased)이 주는 대상만 본다.

/** 코어의 일 종류 */
export const BROWSE_KIND = 'browse';
/** 결재된 클릭의 결재 동작 (이름은 1차 그대로: 에이전트의 결재 동작을 옮기지 않게) */
export const PUBLISH_ACTION = 'browser.site.publish';
/** 로그인 필요의 결재 동작. "로그인했어요"는 이 결재의 수정 요청이다 */
export const LOGIN_ACTION = 'browser.site.login';
/**
 * 허용 출처 더하기의 결재 동작 (2026-11-29): 사이트 일의 화면이 허용 출처 밖의 파일을 받지 못해 비었을 때 러너가 올린다.
 * 승인하면 요청한 출처를 더하고 같은 작업이 이어서 돈다 (origins.ts)
 */
export const ORIGINS_ACTION = 'browser.site.origins';
export const SITE_TARGET = 'browser_site';
export const CLICK_TARGET = 'browser_click';
/** 누르기 계획 (F2, 2026-11-21): 결재의 대상. 계획 결재에서 고쳐 달라로 다시 온 일의 대상이기도 하다 */
export const PLAN_TARGET = 'browser_click_plan';
/** 사이트 도구 (2026-11-16 MCP 2단계): 굳히기 작업의 대상이자 켜기 결재의 대상 */
export const INTEGRATION_TARGET = 'browser_integration';
/** 시험을 통과한 사이트 도구를 켜는 결재 동작 */
export const ENABLE_ACTION = 'browser.integration.enable';
/** 쓰기 사이트 도구를 한 번 부르는 결재 동작과 그 대상 (2026-11-16 MCP 3단계) */
export const WRITE_ACTION = 'browser.integration.write';
export const RUN_TARGET = 'browser_run';
/** 결재 뒤 실행의 결과 (코어의 결과 처리가 approvalId · outcome을 보고 작업을 끝낸다) */
const CLICK_DONE = 'plugin.browser_tabs.click_done';
/** 열린 클릭 (작업 하나에 하나뿐, DB의 부분 유일 인덱스) */
export const OPEN_CLICK: readonly ClickStatus[] = ['held', 'approved', 'clicking'];

/** 작업이 도는 자리: 사이트(와 앞에서 붙잡은 클릭 · 굳히는 도구) */
export type BrowsePlace = {
  site: SiteRow;
  held: ClickRow | null;
  integration: IntegrationRow | null;
};

/** 러너가 지금 임대를 쥔 browse 작업. 쥐지 않았으면 코어가, 다른 종류면 여기서 거절한다 */
export async function leasedBrowse(work: Work, taskId: string): Promise<LeasedWork> {
  const job = await work.leased(taskId);
  if (job.kind !== BROWSE_KIND) throw new RuleViolation('브라우저 작업이 아니에요');
  return job;
}

/** 대상 없는 browse 일 (B4 전에 쌓인 둘러보기): 러너가 받으면 이 글로 실패한다 */
export const NO_EXPLORE = '둘러보기는 없앴어요. 사이트를 골라 맡겨요';

/** 작업의 대상으로 자리를 찾는다. 대상 없음 · 지운 사이트 · 모르는 대상은 거절 */
export async function placeOf(work: Work, actor: Actor, job: LeasedWork): Promise<BrowsePlace> {
  const space = actor.requireSpace();
  if (job.targetKind === null) throw new RuleViolation(NO_EXPLORE);
  let held: ClickRow | null = null;
  let integration: IntegrationRow | null = null;
  let siteId: string | null = null;
  if (job.targetKind === SITE_TARGET) siteId = job.targetId;
  else if (job.targetKind === CLICK_TARGET && job.targetId) {
    held = await work.row(clicks, { id: job.targetId, space_id: space });
    siteId = held?.site_id ?? null;
  } else if (job.targetKind === PLAN_TARGET && job.targetId) {
    const plan = await work.row(clickPlans, { id: job.targetId, space_id: space });
    siteId = plan?.site_id ?? null;
  } else if (job.targetKind === INTEGRATION_TARGET && job.targetId) {
    integration = await work.row(integrations, { id: job.targetId, space_id: space });
    if (!integration) throw new NotFound('없는 사이트 도구예요');
    siteId = integration.site_id;
  } else throw new RuleViolation(`브라우저 작업의 대상이 아니에요: ${job.targetKind}`);
  const site = siteId ? await work.row(sites, { id: siteId, space_id: space }) : null;
  if (!site) throw new NotFound('없는 사이트예요');
  return { site, held, integration };
}

/** 사이트 일이어야 하는 도구 (로그인 필요 · 클릭 붙잡기) */
export async function siteOfJob(work: Work, actor: Actor, taskId: string): Promise<SiteRow> {
  return (await placeOf(work, actor, await leasedBrowse(work, taskId))).site;
}

/** http(s) 주소 칸 (모양만) */
export function pageUrlOf(f: RequestFields, name: string): string {
  const url = f.text(name, 2000);
  if (url && !/^https?:\/\//i.test(url)) f.reject(name, 'http · https 주소여야 해요');
  return url;
}

/** 누르기 계획을 승인했다: 같은 작업을 다시 대기열로 (코어의 결과 처리가 outcome continue를 본다, 플러그인 API 0.8) */
export function planContinues(work: Work, spaceId: string, approvalId: string): void {
  work.record(new DomainEvent(CLICK_DONE, 1, spaceId, { approvalId, outcome: 'continue' }));
}

/** 결재 뒤 실행의 결과를 남긴다: 실패면 이유와 함께 */
export function clickDone(
  work: Work,
  spaceId: string,
  approvalId: string,
  error: string | null,
): void {
  work.record(
    new DomainEvent(CLICK_DONE, 1, spaceId, {
      approvalId,
      outcome: error === null ? 'done' : 'failed',
      ...(error === null ? {} : { error }),
    }),
  );
}
