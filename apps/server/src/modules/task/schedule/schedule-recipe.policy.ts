import { RuleViolation, type Unchecked, ValueList } from '../../platform';
import { ChatResult } from '../chat/chat-result.policy';
import { SCHEDULE_DESTINATION, SCHEDULE_TRIGGER, type ScheduleRow } from '../task.tables';

// 자동화 레시피의 칸이 서로 맞는가 (2차 5단계, Schedule.configure가 부른다):
// 어디로 ↔ 페이지 · 담당 · 지시, 받을 것 · 메일로 받기(2026-11-27)는 대화에만, 계기 ↔ 앞 레시피.
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳 (Schedule이 300줄을 넘지 않게 뗐다)
export class ScheduleRecipe {
  static readonly RULES_MAX = 2000;
  static readonly TITLE_MAX = 120;
  static readonly INSTRUCTION_MAX = 4000;
  /** 하루 한도의 끝 (5분마다 하루 내내면 288번) */
  static readonly DAILY_MAX_LIMIT = 288;

  /**
   * 새것이 오면 도는 스케줄(arrive)은 앱이 확인하는 사이트에 묶여 있다: 웹에서는 이름 · 지시 · 하루 한도 · 켬만 바꾼다.
   * 앱이 다시 켠 것(flow_id가 있음)과 다른 스케줄은 준 대로
   */
  static kept(
    row: Readonly<ScheduleRow>,
    given: Partial<Unchecked<ScheduleRow>>,
  ): Partial<Unchecked<ScheduleRow>> {
    if (row.flow_id === null || given.flow_id) return given;
    const { title, instruction, daily_max, enabled } = given;
    return { ...row, title, instruction, daily_max, enabled };
  }

  /** 맞으면 값 목록으로 좁힌 어디로 · 받을 것 · 계기를 돌려준다 */
  static check(
    r: Pick<
      Unchecked<ScheduleRow>,
      | 'id'
      | 'title'
      | 'destination'
      | 'agent_id'
      | 'instruction'
      | 'deliver'
      | 'rules'
      | 'trigger'
      | 'after_id'
      | 'flow_id'
      | 'target_hub_id'
      | 'daily_max'
    >,
  ): Pick<ScheduleRow, 'destination' | 'deliver' | 'trigger'> {
    const { destination, deliver, trigger, daily_max: dailyMax } = r;
    const { TITLE_MAX, INSTRUCTION_MAX, DAILY_MAX_LIMIT } = ScheduleRecipe;
    const name = r.title.trim();
    if (name.length < 1 || name.length > TITLE_MAX)
      throw new RuleViolation(`이름은 1~${TITLE_MAX}자예요`);
    if (r.instruction.length > INSTRUCTION_MAX)
      throw new RuleViolation(`지시는 ${INSTRUCTION_MAX}자까지예요`);
    if (!Number.isInteger(dailyMax) || dailyMax < 1 || dailyMax > DAILY_MAX_LIMIT)
      throw new RuleViolation(`하루 한도는 1~${DAILY_MAX_LIMIT}번이에요`);
    if (!ValueList.has(SCHEDULE_DESTINATION, destination))
      throw new RuleViolation(`어디로는 ${SCHEDULE_DESTINATION.join(' · ')} 중 하나예요`);
    // 페이지로 보내기(page)는 2026-12-05 S9에 앱과 함께 없앴다 (DB 값은 기록으로 남는다)
    if (destination === 'page') throw new RuleViolation('어디로는 task · chat 중 하나예요');
    const chat = destination === 'chat';
    // 대화로 보내는 레시피는 대표가 맡는다 (O-2): 담당은 비운다
    if (chat && r.agent_id !== null)
      throw new RuleViolation('대화로 보내는 스케줄은 대표가 맡아요 (담당을 비워요)');
    if (!chat && r.agent_id === null && r.instruction.trim() === '')
      throw new RuleViolation('담당을 정하지 않으면 지시를 적어 주세요');
    if (r.target_hub_id !== null && !chat)
      throw new RuleViolation('컴퓨터에서 하는 스케줄은 대화로 보내요');
    if (chat && r.instruction.trim() === '')
      throw new RuleViolation('대화로 보내면 지시가 있어야 해요');
    if (deliver !== null && !chat) throw new RuleViolation('받을 것은 대화로 보낼 때만 정해요');
    const checked = ChatResult.deliverOf(deliver);
    if (r.rules.length > ScheduleRecipe.RULES_MAX)
      throw new RuleViolation(`지킬 것은 ${ScheduleRecipe.RULES_MAX}자까지예요`);
    if (!ValueList.has(SCHEDULE_TRIGGER, trigger))
      throw new RuleViolation(`계기는 ${SCHEDULE_TRIGGER.join(' · ')} 중 하나예요`);
    if ((trigger === 'after') !== (r.after_id !== null))
      throw new RuleViolation('다른 레시피 뒤에 돌리려면 그 레시피를 골라요');
    if ((trigger === 'arrive') !== (r.flow_id !== null) || (r.flow_id !== null && !chat))
      throw new RuleViolation('새것이 오면 도는 스케줄은 컴퓨터를 고른 대화에서 말로 켜요');
    if (r.after_id !== null && r.after_id === r.id)
      throw new RuleViolation('자기 뒤에 돌 수는 없어요');
    return { destination, deliver: checked, trigger };
  }
}
