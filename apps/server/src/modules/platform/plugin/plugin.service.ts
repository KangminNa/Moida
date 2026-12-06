import { Injectable } from '@nestjs/common';
import { Actor, SettingActor } from '../base/actor';
import type { ActionResult } from '../base/base-action';
import { BaseService } from '../base/base-service';
import { Database } from '../base/database';
import { NotFound } from '../base/errors';
import { SecretBox } from '../base/secret-box';
import { Credentials } from '../directory/credentials';
import type { SettingChangeInput } from '../setting/setting-change.input';
import { SettingOutcome } from '../setting/setting-outcome';
import { PluginRepository } from './plugin.repository';
import { PluginEdit } from './plugin-edit';
import type { PluginManifest } from './plugin-manifest';
import { PluginRegistry } from './plugin-registry';
import { PluginState } from './plugin-state';

// 플러그인 켜기·끄기·설정 바꾸기. 주인만. 설치 마법사·관리 화면·명령줄이 모두 이것을 부른다.
// 켜진 플러그인의 비밀이 아닌 설정은 대화에서 AI가 제안한 것을 승인해서도 바꾼다 (2026-11-15 D, PluginEdit).
// 저장과 함께 platform.plugin.changed 이벤트가 남고, 에이전트가 받아 재시작 없이 다시 등록한다.
@Injectable()
export class PluginService extends BaseService {
  constructor(
    db: Database,
    private readonly registry: PluginRegistry,
    private readonly box: SecretBox,
    private readonly credentials: Credentials,
  ) {
    super(db);
  }

  /**
   * 옮긴 설정 넘기기 (목록 파일 moved, 플러그인 API 0.30): 서버가 시작할 때 한 번. 옛 값을 자격의 주인(task의 MCP 목록)에게
   * 넘기고 받았으면 지운다. 넘겨받는 쪽이 트랜잭션을 따로 열어 이 트랜잭션과 겹치지 않는다. 넘긴 수를 돌려준다
   */
  async adoptMoved(actor: Actor): Promise<number> {
    actor.assertOwnerOrSystem();
    let count = 0;
    const states = await this.transaction((tx) => new PluginRepository(tx).all());
    for (const state of states) {
      const manifest = this.registry.manifest(state.name);
      for (const [key, kind] of manifest?.moved ?? []) {
        const value = state.movedValue(key, this.box);
        if (!value || !(await this.credentials.adopt(kind, value))) continue;
        await this.transaction(async (tx) => {
          const plugins = new PluginRepository(tx);
          const locked = await plugins.lock(state.name);
          if (!locked) return;
          locked.dropMoved(key);
          await plugins.save(locked, `${actor.kind}:${actor.id ?? ''}`);
        });
        count += 1;
      }
    }
    if (count > 0) await this.registry.reload();
    return count;
  }

  /** 켠다. 목록 파일이 쓰는 확장 지점(uses)을 이 순간 허락한 것으로 기록한다 */
  async enable(actor: Actor, name: string): Promise<PluginState> {
    return this.change(actor, name, (state, manifest) => state.enable(manifest));
  }

  async disable(actor: Actor, name: string): Promise<PluginState> {
    return this.change(actor, name, (state) => state.disable());
  }

  /** 설정 값 하나. 빈 문자열이면 지운다. 비밀값은 암호화해서만 저장된다 */
  async set(actor: Actor, name: string, key: string, value: string): Promise<PluginState> {
    return this.change(actor, name, (state, manifest) => {
      const spec = manifest.setting(key);
      if (!spec) throw new NotFound(`${name}에 없는 설정이에요: ${key}`);
      state.set(spec, value.trim(), this.box);
    });
  }

  /** 여러 설정을 한 번에 (설치 마법사·관리 화면의 저장 버튼). 하나라도 틀리면 아무것도 바뀌지 않는다 */
  async configure(
    actor: Actor,
    name: string,
    values: ReadonlyMap<string, string>,
    seenVersion: number | null = null,
  ): Promise<PluginState> {
    return this.change(actor, name, (state, manifest) => {
      state.assertSettingsVersion(seenVersion);
      for (const [key, value] of values) {
        const spec = manifest.setting(key);
        if (!spec) throw new NotFound(`${name}에 없는 설정이에요: ${key}`);
        state.set(spec, value.trim(), this.box);
      }
    });
  }

  /** 설정 바꾸기 제안의 미리 해 보기 (2026-11-15 D): 같은 규칙(PluginEdit)을 지나고 저장하지 않는다 */
  async rehearseSetting(actor: Actor, change: SettingChangeInput): Promise<void> {
    SettingActor.spaceOf(actor);
    await this.transaction(async (tx) => {
      await new PluginEdit(tx, this.registry, this.box).apply(change);
    });
  }

  /** 승인한 설정 바꾸기: 결재마다 한 번 적용하고 결과(platform.setting.changed)를 남긴 뒤 다시 등록한다 */
  async applySetting(actor: Actor, change: SettingChangeInput): Promise<void> {
    const spaceId = SettingOutcome.spaceOf(actor, change.key);
    await SettingOutcome.settle(
      (work) => this.transaction(work),
      SettingOutcome.topicOf('platform'),
      spaceId,
      change.key,
      async (tx) => {
        const state = await new PluginEdit(tx, this.registry, this.box).apply(change);
        await new PluginRepository(tx).save(state, `${actor.kind}:${actor.id ?? ''}`);
      },
    );
    await this.registry.reload();
  }

  /**
   * 서버 키를 바꾼 뒤 비밀값을 지금 키로 다시 잠근다 (SecretRotation에 등록). 다시 잠근 값의 수를 돌려준다.
   * 꺼진 플러그인과 폴더가 없어진 플러그인의 값도 DB에 있으면 함께 바꾼다. 풀리지 않는 값이 있으면 하나도 바뀌지 않는다.
   */
  async resealSecrets(actor: Actor): Promise<number> {
    actor.assertOwnerOrSystem();
    return this.transaction(async (tx) => {
      const plugins = new PluginRepository(tx);
      let count = 0;
      for (const state of await plugins.lockAll()) {
        const resealed = state.resealSecrets(this.box);
        if (resealed === 0) continue;
        await plugins.save(state, `${actor.kind}:${actor.id ?? ''}`);
        count += resealed;
      }
      return count;
    });
  }

  /** 관리 동작 (예: 연결 확인). 외부를 부를 수 있어 트랜잭션 밖에서 돈다 */
  async runAction(actor: Actor, name: string, action: string): Promise<ActionResult> {
    actor.assertOwnerOrSystem();
    const found = this.registry.action(name, action);
    if (!found)
      throw new NotFound(
        `${name}에 없는 동작이에요: ${action} (켜져 있고 설정이 끝났는지 확인해 주세요)`,
      );
    return found.action.run(actor);
  }

  private async change(
    actor: Actor,
    name: string,
    apply: (state: PluginState, manifest: PluginManifest) => void,
  ): Promise<PluginState> {
    actor.assertOwnerOrSystem();
    const manifest = this.registry.manifest(name);
    if (!manifest) throw new NotFound(`설치되지 않은 플러그인이에요: ${name}`);
    const state = await this.transaction(async (tx) => {
      const plugins = new PluginRepository(tx);
      const current = (await plugins.lock(name)) ?? PluginState.open(manifest);
      apply(current, manifest);
      await plugins.save(current, `${actor.kind}:${actor.id ?? ''}`);
      return current;
    });
    await this.registry.reload();
    return state;
  }
}
