import type { SettingShape } from '../../platform';

/**
 * 훅의 설정 바꾸기 (docs/운영.md D28 · 13.5 P5, 설정 hooks): 에이전트는 propose_setting으로 Moida 전체(target_name moida)나
 * 프로젝트(target_name = 프로젝트 id)의 훅을 제안하고, 관리자가 승인하면 반영된다. 보내지 않은 지점은 그대로 둔다.
 * 명령은 일의 칸 안에서 도니 모든 줄을 굵게 보인다
 */
// biome-ignore lint/complexity/noStaticOnlyClass: 설정 모양 한 곳 (TaskHooks가 등록한다)
export class HookEdit {
  static readonly SETTING: SettingShape = {
    setting: 'hooks',
    list: 'hook_sets',
    ops: ['edit'],
    fields: ['on_start', 'before_tool', 'after_change', 'before_finish'],
    target: 'name',
    versioned: false,
    grants: 'all',
  };
}
