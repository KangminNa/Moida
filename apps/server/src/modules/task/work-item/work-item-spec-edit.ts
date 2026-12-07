import { SettingChangeInput, type SettingShape } from '../../platform';
import { SettingChanges } from '../setting-change/setting-change.policy';
import type { WorkItemSpec } from './work-item-spec';

/**
 * 설계서의 설정 바꾸기 (docs/운영.md 13.3 P8, 설정 work_item_spec): 관리자가 쓴 판이 마지막이면 Moda는 그 위에
 * 판을 쌓지 못하고(원칙 3) 이 제안으로 올린다. 승인하면 서버가 Moda의 판(by agent)으로 쌓는다.
 * version은 본 마지막 판 번호다: 그사이 판이 늘었으면 적용이 실패한다
 */
export class WorkItemSpecEdit {
  static readonly SETTING: SettingShape = {
    setting: 'work_item_spec',
    list: 'work_item_specs',
    ops: ['write'],
    fields: ['body'],
    target: 'id',
    versioned: true,
    grants: ['body'],
  };

  /** 받은 본문의 설계서 글 */
  static bodyOf(body: Readonly<Record<string, unknown>>): string {
    return typeof body.body === 'string' ? body.body : '';
  }

  /** 관리자 판 위에 쓰려던 Moda의 새 판을 제안으로 */
  static held(
    workItemId: string,
    title: string,
    latest: WorkItemSpec,
    text: string,
  ): SettingChangeInput {
    const body = { body: text };
    return SettingChangeInput.proposed({
      key: workItemId,
      setting: WorkItemSpecEdit.SETTING.setting,
      op: 'write',
      targetId: workItemId,
      targetName: title.slice(0, 64),
      version: latest.revision,
      body,
      changes: SettingChanges.diff(WorkItemSpecEdit.SETTING, latest.settingLine(), {
        body: text.slice(0, 300),
      }),
    });
  }
}
