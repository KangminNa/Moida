import { Engines } from '../ai/engines';
import { ConnectorPresets } from '../external-tool/connector-preset.policy';
import { GoldenRuns } from '../golden/golden.policy';
import type { AgentRow, ConfigTrialRow, ExternalToolRow } from '../task.tables';

/** 살피기에 쓰는 사실 (ConfigTrialQuery.scoutFacts가 읽는다) */
export interface ScoutFacts {
  /** 지난 DAYS일 안에 처음 보인 CLI 버전 (그 엔진의 앞 버전이 있던 것만) */
  cli: readonly { engine: string; version: string }[];
  agents: readonly Pick<AgentRow, 'id' | 'name' | 'tool' | 'model' | 'external_tools'>[];
  /** 아직 정하지 않은 견주기 */
  open: readonly Pick<ConfigTrialRow, 'kind' | 'agent_id' | 'candidate'>[];
  connectors: readonly Pick<ExternalToolRow, 'name' | 'url'>[];
  /** 앞 주의 살피기 일이 이미 알린 것 (payload.scout.seen) */
  seen: readonly string[];
}

/** 이번 주에 Moda에게 알릴 것. 줄은 틀(config-scout)에 그대로 들어간다 */
export interface ScoutSignals {
  cli: readonly string[];
  models: readonly string[];
  presets: readonly string[];
  /** 이번까지 알린 것 모두 (다음 주의 seen) */
  seen: readonly string[];
}

// 설정 견주기 제안 살피기 (docs/운영.md 13.6 P7 마무리): 새 CLI 버전 · 아직 쓰지 않는 모델 · 더하지 않은 추천 커넥터가
// 보이면 공간 · 주마다 Moda 에이전트에게 판단 일 하나 (틀 config-scout). 앞 주에 알린 것은 다시 알리지 않고,
// 열린 견주기가 있는 값도 뺀다. 제안(task_trial_propose)만 하고 견주기 실행은 여전히 관리자 승인 뒤에 돈다. 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. ConfigScoutService · 시험이 쓴다
export class ConfigScout {
  static readonly PREFIX = 'config-scout:';
  /** Idempotency의 종류 */
  static readonly ONCE = 'config_scout';
  /** 새 CLI 버전을 보는 기간 */
  static readonly DAYS = 7;
  /** 관리자의 일보다 뒤에 (골든 일과 같은 자리) */
  static readonly PRIORITY = GoldenRuns.PRIORITY;
  /** 앞 주에 알린 것을 몇 개까지 기억하나 */
  private static readonly SEEN_MAX = 200;

  /** 공간 · 주마다 하나 */
  static requestId(spaceId: string, now: Date): string {
    return `${ConfigScout.PREFIX}${spaceId}:${GoldenRuns.week(now)}`;
  }

  static since(now: Date): Date {
    return new Date(now.getTime() - ConfigScout.DAYS * 24 * 60 * 60 * 1000);
  }

  static signals(facts: ScoutFacts): ScoutSignals {
    const seen = new Set(facts.seen);
    const fresh: string[] = [];
    /** 앞 주에 알리지 않은 것이면 기억하고 true */
    const isNew = (key: string): boolean => {
      if (seen.has(key)) return false;
      seen.add(key);
      fresh.push(key);
      return true;
    };
    const opened = (kind: string, candidate: string) =>
      facts.open.some((t) => t.kind === kind && t.candidate === candidate);

    const cli = facts.cli
      .filter((c) => isNew(`cli:${c.engine}@${c.version}`))
      .map((c) => `- ${c.engine}: ${c.version}`);
    const models: string[] = [];
    for (const engine of Engines.list())
      for (const model of engine.models) {
        const used = facts.agents.some((a) => a.tool === engine.name && a.model === model);
        if (used || opened('model', model) || !isNew(`model:${engine.name}/${model}`)) continue;
        models.push(`- ${engine.name} ${model}: 쓰는 에이전트 없음`);
      }
    const presets = ConnectorPresets.ALL.filter(
      (p) =>
        !facts.connectors.some((c) => c.name === p.name || c.url === p.url) &&
        !opened('connector', p.name) &&
        isNew(`preset:${p.key}`),
    ).map((p) => `- ${p.name} (${p.title}): ${p.does} — ${p.url}`);
    const all = [...facts.seen, ...fresh];
    return { cli, models, presets, seen: all.slice(-ConfigScout.SEEN_MAX) };
  }

  static empty(s: ScoutSignals): boolean {
    return s.cli.length + s.models.length + s.presets.length === 0;
  }

  /** 틀의 에이전트 줄 */
  static agentLines(agents: ScoutFacts['agents']): string {
    return agents
      .map(
        (a) =>
          `- ${a.name} (agent_id ${a.id}) · ${a.tool}${a.model ? ` ${a.model}` : ''} · 커넥터 ${a.external_tools.join(', ') || '없음'}`,
      )
      .join('\n');
  }

  /** 틀의 열린 견주기 줄 (없으면 null: 단락을 숨긴다) */
  static openLines(open: ScoutFacts['open']): string | null {
    if (open.length === 0) return null;
    return open
      .map((t) => `- ${t.kind} ${t.candidate}${t.agent_id ? ` (agent_id ${t.agent_id})` : ''}`)
      .join('\n');
  }

  /** 앞 주의 살피기 일 payload에서 알린 것 */
  static seenOf(payload: Record<string, unknown> | null | undefined): readonly string[] {
    const seen = (payload?.scout as { seen?: unknown } | undefined)?.seen;
    return Array.isArray(seen) ? seen.filter((s): s is string => typeof s === 'string') : [];
  }
}
