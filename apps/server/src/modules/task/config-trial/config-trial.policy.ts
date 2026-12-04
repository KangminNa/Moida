import type { GoldenRunRow } from '../golden/golden.policy';
import { SkillPilot } from '../skill/skill-pilot.policy';
import { SkillTrial } from '../skill/skill-trial.policy';
import type { ConfigTrialKind, ConfigTrialRow } from '../task.tables';

/** 일의 payload.configTrial: 이 일이 견주는 설정으로 도는 표시 (골든 비교의 새 쪽 new · 시범 몫 pilot) */
export type ConfigTrialMark = { id: string; arm: string; kind: ConfigTrialKind; candidate: string };

/** 골든 비교 한 번의 결과 (config_trials.result에 남긴다) */
export type ConfigTrialOutcome = {
  passK: { new: number; now: number };
  tokens: { new: number; now: number };
  costOk: boolean;
  won: boolean;
};

// 설정 견주기 (docs/운영.md 13.5 P7 · D27)의 규칙. 상태 없음.
// 스킬의 골든 비교(SkillTrial)를 설정 하나로 넓힌다: 엔진 · 모델 · 커넥터 · 지시문 틀(moida-runner 버전) ·
// 도구 설명(mcp.tool_texts의 콘솔 판 "<도구>@<버전>", MCP 도구 목록을 그릴 때 그 일만 후보 글) 하나를 바꾼 쪽(new)과
// 지금 설정(now)으로 그 에이전트의 고른 골든 과제를 K번씩 돌려 pass^k와 토큰을 견준다. 새 쪽이 pass^k 이상이고 토큰이
// 지금의 (100 + cost_margin)% 안이면 이긴다. 이기면 일의 SHARE%에 시범(SkillPilot의 몫 규칙)으로 쓰고, 시범도 나쁘지 않으면
// won(반영 대기)이다. 반영은 관리자가 한다 (원칙 3 · 7). 엔진은 일을 빌릴 때 엔진으로 러너를 고르므로 시범 없이 바로 won
// 골든 일은 묶음 이름으로 알아본다 (request_id golden:<과제>:ctrial-<견주기>-<new|now>:<k>)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳. 견주기 서비스 · 일 빌리기(ConfigPilot) · 읽기가 쓴다
export class ConfigTrials {
  static readonly MARK = 'configTrial';
  static readonly PILOT = 'pilot';
  private static readonly PREFIX = 'ctrial-';
  private static readonly BATCH = /^ctrial-([0-9a-f-]{36})-(new|now)$/;
  private static readonly TOOL_TEXT = /^([a-z][a-z0-9_]{0,63})@([1-9][0-9]{0,8})$/;

  /** 견주는 묶음의 이름 */
  static batch(trialId: string, arm: string): string {
    return `${ConfigTrials.PREFIX}${trialId}-${arm}`;
  }

  /** 묶음 이름 → 견주기 id · 쪽. 설정 견주기 묶음이 아니면 null */
  static parse(batch: string): { trialId: string; arm: string } | null {
    const found = ConfigTrials.BATCH.exec(batch);
    return found ? { trialId: found[1] ?? '', arm: found[2] ?? '' } : null;
  }

  /** 골든 일의 request_id에서 견주기 id. 설정 견주기 일이 아니면 null */
  static trialOf(requestId: string): string | null {
    return ConfigTrials.parse(SkillTrial.batchOf(requestId))?.trialId ?? null;
  }

  /** 에이전트 없이 공간 전체에 거는 종류 (지시문 틀 · 도구 설명) */
  static agentless(kind: ConfigTrialKind): boolean {
    return kind === 'prompt' || kind === 'tool_text';
  }

  /** 도구 설명 후보 "<도구>@<버전>" → 도구 · 버전. 모양이 틀리면 null */
  static toolText(candidate: string): { tool: string; revision: number } | null {
    const found = ConfigTrials.TOOL_TEXT.exec(candidate);
    return found ? { tool: found[1] ?? '', revision: Number(found[2]) } : null;
  }

  /** 시범 판정을 기다리지 않고 바로 반영 대기로 가는 종류 (엔진: 러너 고르기가 엔진에 달려 있다) */
  static skipsPilot(kind: ConfigTrialKind): boolean {
    return kind === 'engine';
  }

  /**
   * 골든 비교의 판정: 두 쪽의 일이 모두 정해졌으면 결과, 아직이면 null.
   * tokens는 쪽마다 돌린 일의 토큰 합 (채점 일은 빼고 센다)
   */
  static outcome(
    rows: readonly GoldenRunRow[],
    tokens: { new: number; now: number },
    costMargin: number,
  ): ConfigTrialOutcome | null {
    const rates = SkillTrial.rates(rows, (batch) => ConfigTrials.parse(batch)?.arm ?? null);
    if (rates === null) return null;
    const costOk = tokens.new <= Math.ceil((tokens.now * (100 + costMargin)) / 100);
    const passK = { new: Math.round(rates.fresh * 100), now: Math.round(rates.now * 100) };
    return { passK, tokens, costOk, won: rates.fresh >= rates.now && costOk };
  }

  /** 일의 payload에서 견주기 표시. 없으면 null */
  static markOf(payload: Readonly<Record<string, unknown>>): ConfigTrialMark | null {
    const mark = payload[ConfigTrials.MARK] as Partial<ConfigTrialMark> | undefined;
    if (!mark || typeof mark.id !== 'string' || typeof mark.candidate !== 'string') return null;
    if (typeof mark.arm !== 'string' || typeof mark.kind !== 'string') return null;
    return mark as ConfigTrialMark;
  }

  /** 골든 일 · 스킬 견주기 일인가 (시범 몫으로 바꾸지 않는다) */
  static measuring(payload: Readonly<Record<string, unknown>>): boolean {
    return payload.golden !== undefined || payload.skillTrial !== undefined;
  }

  /**
   * 일을 빌려 줄 때 시범 몫이면 표시를 단 payload (아니면 그대로). 한 일에 견주기 하나.
   * 골든 · 스킬 견주기 일은 바꾸지 않고, 이미 표시가 있으면(골든 비교의 새 쪽 · 다시 빌림) 그대로 둔다.
   * 지시문 틀 · 도구 설명은 에이전트가 있는 모든 일, 나머지는 그 에이전트의 일. 모델은 일이 모델 · 엔진을 정해 두지 않았을 때만
   * runtime.model로, 커넥터는 그 에이전트가 아직 허락받지 않았을 때만
   */
  static withPilot(
    payload: Readonly<Record<string, unknown>>,
    taskId: string,
    agent: { id: string; externalTools: readonly string[] },
    trials: readonly ConfigTrialRow[],
  ): Record<string, unknown> {
    if (ConfigTrials.markOf(payload) !== null || ConfigTrials.measuring(payload))
      return { ...payload };
    if (!SkillPilot.inPilot(taskId)) return { ...payload };
    const runtime = (payload.runtime ?? {}) as Record<string, unknown>;
    const fits = (t: ConfigTrialRow) => {
      if (ConfigTrials.agentless(t.kind)) return true;
      if (t.agent_id !== agent.id) return false;
      if (t.kind === 'model') return !runtime.model && !runtime.tool;
      if (t.kind === 'connector') return !agent.externalTools.includes(t.candidate);
      return false;
    };
    const trial = trials.find(fits);
    if (!trial) return { ...payload };
    const mark: ConfigTrialMark = {
      id: trial.id,
      arm: ConfigTrials.PILOT,
      kind: trial.kind,
      candidate: trial.candidate,
    };
    const next: Record<string, unknown> = { ...payload, [ConfigTrials.MARK]: mark };
    if (trial.kind === 'model') next.runtime = { ...runtime, model: trial.candidate };
    return next;
  }

  /** 작업의 payload를 바꾸는 쪽(Task.declare)에 시범 표시를 달고, 단 표시를 돌려준다 (없으면 null) */
  static mark(
    declare: (next: (p: Readonly<Record<string, unknown>>) => Record<string, unknown>) => void,
    taskId: string,
    agent: { id: string; externalTools: readonly string[] },
    trials: readonly ConfigTrialRow[],
  ): ConfigTrialMark | null {
    let mark: ConfigTrialMark | null = null;
    declare((p) => {
      const next = ConfigTrials.withPilot(p, taskId, agent, trials);
      mark = ConfigTrials.markOf(next);
      return next;
    });
    return mark;
  }
}
