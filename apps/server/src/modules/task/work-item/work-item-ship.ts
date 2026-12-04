import { SettingChangeInput, type SettingShape } from '../../platform';
import { SettingChanges } from '../setting-change/setting-change.policy';
import type { WorkItemRow } from '../task.tables';
import type { WorkItem } from './work-item';
import { WorkItemSettingsView } from './work-item.view';

/**
 * 일감의 배포 단계 (docs/운영.md 13.5 P3, 설정 work_item op ship): 에이전트는 배포(ship)로 직접 넘기지 못하고
 * work_item_advance가 이 승인을 올린다 (원칙 7). 관리자가 승인하면 서버가 단계를 ship으로 넘긴다
 */
export class WorkItemShip {
  static readonly SETTING: SettingShape = {
    setting: 'work_item',
    list: 'work_items',
    ops: ['ship'],
    fields: ['stage'],
    target: 'id',
    versioned: true,
    grants: ['stage'],
  };

  /** 배포 단계로 넘기는 제안: 지금 단계 → ship */
  static proposal(item: WorkItem, row: Readonly<WorkItemRow>): SettingChangeInput {
    const body = { stage: 'ship' };
    return SettingChangeInput.proposed({
      key: item.id,
      setting: WorkItemShip.SETTING.setting,
      op: 'ship',
      targetId: item.id,
      targetName: row.title.slice(0, 64),
      version: item.version,
      body,
      changes: SettingChanges.diff(WorkItemShip.SETTING, WorkItemSettingsView.line(row), body),
    });
  }
}
