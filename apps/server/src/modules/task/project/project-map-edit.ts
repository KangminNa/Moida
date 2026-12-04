import {
  SettingChangeInput,
  type SettingChangeLine,
  type SettingShape,
} from '../../platform';
import { SettingChanges } from '../setting-change/setting-change.policy';
import type { ProjectRow } from '../task.tables';
import type { Project, ProjectMapChanges } from './project';
import { ProjectMapSettingsView } from './project.view';

/**
 * 프로젝트 지도의 설정 바꾸기 (docs/운영.md 13.2 P2, 설정 project): 관리자가 손으로 고친 지도 · 스택 · 명령은
 * 에이전트가 덮지 못하고(원칙 3) 이 제안으로 올라가 승인 뒤에 반영된다. propose_setting으로도, project_map_save가 막혔을 때도 같은 모양
 */
export class ProjectMapEdit {
  static readonly SETTING: SettingShape = {
    setting: 'project',
    list: 'project_maps',
    ops: ['edit'],
    fields: ['map', 'stack', 'commands'],
    target: 'id',
    versioned: true,
    grants: [],
  };

  /** 받은 본문에서 지도와 함께 다루는 칸만 */
  static changesOf(body: Readonly<Record<string, unknown>>): ProjectMapChanges {
    const { map, stack, commands } = body;
    return {
      ...(map === undefined ? {} : { map: String(map) }),
      ...(Array.isArray(stack) ? { stack: stack.map(String) } : {}),
      ...(typeof commands === 'object' && commands !== null
        ? { commands: commands as Record<string, string> }
        : {}),
    };
  }

  /** 막힌 저장을 제안으로: 지금 값과 다른 칸만 싣는다 */
  static held(
    project: Project,
    row: Readonly<ProjectRow>,
    key: string,
    changes: ProjectMapChanges,
  ): SettingChangeInput {
    const body = project.mapDiff(changes) as Record<string, unknown>;
    const lines: SettingChangeLine[] = SettingChanges.diff(
      ProjectMapEdit.SETTING,
      ProjectMapSettingsView.line(row),
      body,
    );
    return SettingChangeInput.proposed({
      key,
      setting: ProjectMapEdit.SETTING.setting,
      op: 'edit',
      targetId: project.id,
      targetName: null,
      version: project.version,
      body,
      changes: lines,
    });
  }
}
