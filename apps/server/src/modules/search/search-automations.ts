import { Injectable, type OnModuleInit } from '@nestjs/common';
import { type ProjectAutomation, ProjectAutomations, type Sql } from '../platform';

// 뉴스레터 프로젝트의 자동화 (C-D6, docs/작업장.md 17장): 수집 · 회차 · 판정 · 제안은 search의 반복 작업으로 돌고,
// task의 프로젝트 화면은 platform ProjectAutomations로 이 목록만 읽는다 (search가 task를 모르게, Publishers와 같은 방식)
@Injectable()
export class SearchAutomations implements OnModuleInit {
  constructor(private readonly automations: ProjectAutomations) {}

  onModuleInit(): void {
    this.automations.register('newsletter', { list: (sql, spaceId) => this.list(sql, spaceId) });
  }

  /** 공간의 한도 줄(스위치)과 표마다 마지막으로 돈 때 */
  private async list(sql: Sql, spaceId: string): Promise<ProjectAutomation[]> {
    const [row] = await sql<
      {
        letters_auto: boolean | null;
        collects_daily: number | null;
        collect_at: Date | null;
        issue_at: Date | null;
        judge_at: Date | null;
        tune_at: Date | null;
      }[]
    >`
      SELECT
        (SELECT letters_auto FROM search.quota WHERE space_id = ${spaceId}) AS letters_auto,
        (SELECT collects_daily FROM search.quota WHERE space_id = ${spaceId}) AS collects_daily,
        (SELECT max(created_at) FROM search.collects WHERE space_id = ${spaceId}) AS collect_at,
        (SELECT max(created_at) FROM search.issues WHERE space_id = ${spaceId}) AS issue_at,
        (SELECT max(created_at) FROM search.loop_runs WHERE space_id = ${spaceId} AND kind = 'judge') AS judge_at,
        (SELECT max(created_at) FROM search.loop_runs WHERE space_id = ${spaceId} AND kind = 'tune') AS tune_at`;
    return [
      {
        key: 'search.collect',
        title: '매일 칸 수집',
        when: '매일 04~06시',
        enabled: (row?.collects_daily ?? 1) > 0,
        lastRunAt: row?.collect_at ?? null,
        href: '/admin/search/collects',
      },
      {
        key: 'search.letters',
        title: '구독 메일 회차',
        when: '매일 07시 (매주는 금요일)',
        enabled: row?.letters_auto ?? false,
        lastRunAt: row?.issue_at ?? null,
        href: '/admin/search/letters',
      },
      {
        key: 'search.judge',
        title: '검색 판정',
        when: '매일 한 번',
        enabled: true,
        lastRunAt: row?.judge_at ?? null,
        href: '/admin/search/judge',
      },
      {
        key: 'search.tune',
        title: '규칙 제안',
        when: '매일 판정 뒤',
        enabled: true,
        lastRunAt: row?.tune_at ?? null,
        href: '/admin/search/loop',
      },
    ];
  }
}
