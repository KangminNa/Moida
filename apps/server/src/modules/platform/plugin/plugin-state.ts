import { BaseEntity } from '../base/base-entity';
import { RuleViolation, StaleVersion } from '../base/errors';
import { DomainEvent } from '../base/event';
import { SealedSecret, type SecretBox } from '../base/secret-box';
import type { PluginNew, PluginRow, PluginSettingNew, PluginSettingRow } from '../platform.tables';
import { PluginStateView } from './plugin.view';
import type { PluginManifest, PluginSettingSpec } from './plugin-manifest';

/** 플랫폼 전체에 걸친 이벤트의 공간 id (특정 블로그 공간이 아닌 일) */
const PLATFORM_SPACE = '00000000-0000-0000-0000-000000000000';

// 플러그인 하나의 켜짐·허락·설정 (platform.plugins 한 줄과 그 plugin_settings). 켜기·끄기·설정 바꾸기의 규칙을 지킨다.
// 바뀌면 platform.plugin.changed 이벤트를 남겨, 서버·에이전트가 재시작 없이 다시 읽게 한다.
// 열쇠가 id가 아니라 이름이고 version 칸이 없어(저장은 늘 덮어쓴다) TableEntity가 아니라 BaseEntity다.
export class PluginState extends BaseEntity {
  private readonly changed = new Set<string>();
  private announced = false;

  private constructor(
    private row: Readonly<Pick<PluginRow, 'name' | 'version' | 'enabled' | 'granted_uses'>>,
    /** 설정 이름 → 저장된 행. 비밀값은 암호화된 칸으로만 들고 있다 */
    private readonly settings: Map<string, Readonly<PluginSettingNew>>,
  ) {
    super(row.name, 1);
  }

  static open(manifest: PluginManifest): PluginState {
    const { name, version } = manifest;
    return new PluginState({ name, version, enabled: false, granted_uses: [] }, new Map());
  }

  static restore(row: PluginRow, settings: readonly PluginSettingRow[]): PluginState {
    return new PluginState(row, new Map(settings.map((s) => [s.key, s])));
  }

  get name(): string {
    return this.row.name;
  }

  get enabled(): boolean {
    return this.row.enabled;
  }

  get grantedUses(): readonly string[] {
    return this.row.granted_uses;
  }

  /** 저장할 행. Repository가 부른다 */
  get unsaved(): Readonly<PluginNew> {
    return this.row;
  }

  /** 저장해야 할 설정 이름들 (값이 바뀌었거나 지워진 것) */
  changedKeys(): readonly string[] {
    return [...this.changed];
  }

  /** 저장된 설정 행. 없으면(지웠거나 넣은 적 없음) null */
  storedSetting(key: string): Readonly<PluginSettingNew> | null {
    return this.settings.get(key) ?? null;
  }

  /**
   * 설정의 버전: 저장된 설정 중 마지막으로 바뀐 때(밀리초), 없으면 0 (플러그인 API 0.29 콘솔 U3).
   * 표에 version 칸이 없어 바뀐 때로 낡은 저장을 가린다
   */
  get settingsVersion(): number {
    let last = 0;
    for (const s of this.settings.values()) last = Math.max(last, s.updated_at?.getTime() ?? 0);
    return last;
  }

  /** 화면이 본 설정 버전이 지금과 다르면 409 (null이면 보지 않는다: 설치 마법사 · 대화의 설정 바꾸기) */
  assertSettingsVersion(seen: number | null): void {
    if (seen !== null && seen !== this.settingsVersion)
      throw new StaleVersion(
        `설정이 그 사이 바뀌었어요 (본 버전 ${seen}, 지금 ${this.settingsVersion})`,
      );
  }

  /** 켠다. 목록 파일이 쓰는 확장 지점을 지금 허락한다 (켜는 사람이 목록을 보고 결정한 것) */
  enable(manifest: PluginManifest): void {
    this.row = {
      ...this.row,
      enabled: true,
      version: manifest.version,
      granted_uses: [...manifest.uses],
    };
    this.touched();
  }

  disable(): void {
    this.row = { ...this.row, enabled: false };
    this.touched();
  }

  /** 값을 넣는다. 비밀값은 바로 암호화하고, 빈 값이면 지운다 */
  set(spec: PluginSettingSpec, value: string, box: SecretBox): void {
    const problem = spec.problemWith(value);
    if (problem) throw new RuleViolation(problem);
    if (value === '') this.settings.delete(spec.key);
    else if (spec.isSecret) this.store(spec.key, null, box.seal(value));
    else this.store(spec.key, value, null);
    this.changed.add(spec.key);
    this.touched();
  }

  /**
   * 서버 키를 바꾼 뒤: 옛 키로 잠긴 비밀값을 지금 키로 다시 잠근다. 다시 잠근 수를 돌려준다.
   * 값의 내용은 그대로라 이벤트를 남기지 않는다. 풀리지 않는 값이 있으면 오류 (값을 버리지 않는다).
   */
  resealSecrets(box: SecretBox): number {
    let count = 0;
    for (const [key, setting] of this.settings) {
      const sealed = PluginState.sealedIn(setting);
      if (!sealed) continue;
      const resealed = this.resealed(key, sealed, box);
      if (!resealed) continue;
      this.store(key, null, resealed);
      this.changed.add(key);
      count += 1;
    }
    return count;
  }

  private resealed(key: string, sealed: SealedSecret, box: SecretBox): SealedSecret | null {
    try {
      return box.reseal(sealed);
    } catch (error) {
      throw new Error(`플러그인 ${this.name}의 ${key}: ${(error as Error).message}`);
    }
  }

  /** 옮긴 설정(목록 파일 moved)의 넣어 둔 값 (비밀값은 풀어서). 없으면 null */
  movedValue(key: string, box: SecretBox): string | null {
    const s = this.settings.get(key);
    if (!s) return null;
    const sealed = PluginState.sealedIn(s);
    return sealed ? box.open(sealed) : (s.value ?? null);
  }

  /** 옮긴 설정을 넘겨준 뒤 지운다 (목록 파일에 없는 이름이라 set으로는 지울 수 없다) */
  dropMoved(key: string): void {
    if (!this.settings.delete(key)) return;
    this.changed.add(key);
    this.touched();
  }

  /** 지금 동작해야 하는가: 켜져 있고, 새 버전이 허락받지 않은 확장 지점을 쓰지 않음 */
  isActiveFor(manifest: PluginManifest): boolean {
    return this.row.enabled && manifest.needsGrant(new Set(this.row.granted_uses)).length === 0;
  }

  /** 플러그인 코드에 넘길 값 (기본값 적용, 비밀값 풀기) */
  resolve(manifest: PluginManifest, box: SecretBox): ReadonlyMap<string, string> {
    return new Map(
      manifest.settings.map((spec) => {
        const s = this.settings.get(spec.key);
        if (!s) return [spec.key, spec.defaultValue];
        const sealed = PluginState.sealedIn(s);
        return [spec.key, sealed ? box.open(sealed) : (s.value ?? '')];
      }),
    );
  }

  /** 웹으로 내려가도 되는 값만 */
  publicValues(manifest: PluginManifest): ReadonlyMap<string, string> {
    return new Map(
      manifest.settings
        .filter((spec) => spec.isPublic)
        .map((spec) => [spec.key, this.settings.get(spec.key)?.value ?? spec.defaultValue]),
    );
  }

  /** 비밀이 아닌 설정의 지금 값 (기본값 적용). 대화로 바꾸는 설정의 지금 값 (2026-11-15 D) */
  plainValues(manifest: PluginManifest): Record<string, string> {
    return Object.fromEntries(
      manifest.settings
        .filter((spec) => !spec.isSecret)
        .map((spec) => [spec.key, this.settings.get(spec.key)?.value ?? spec.defaultValue]),
    );
  }

  /** 넣어 둔 값이 있는가 (비밀값은 이것만 보인다) */
  hasValue(key: string): boolean {
    return this.settings.has(key);
  }

  /** 필수인데 비어 있는 설정 이름 */
  missingRequired(manifest: PluginManifest): readonly string[] {
    return manifest.settings
      .filter((spec) => spec.required && !this.settings.has(spec.key) && spec.defaultValue === '')
      .map((spec) => spec.key);
  }

  markSavedAll(): void {
    this.changed.clear();
  }

  view(): PluginStateView {
    return new PluginStateView(this.row);
  }

  /** 암호화된 값이 있으면 (값과 둘 중 하나만 차 있다: 표의 CHECK) */
  private static sealedIn(setting: Readonly<PluginSettingNew>): SealedSecret | null {
    const { secret_ciphertext: ciphertext, secret_nonce: nonce } = setting;
    return ciphertext && nonce ? new SealedSecret(ciphertext, nonce) : null;
  }

  /** 설정 하나를 새 행으로 둔다. 비밀값은 암호문과 nonce만 */
  private store(key: string, value: string | null, sealed: SealedSecret | null): void {
    this.settings.set(key, {
      plugin: this.name,
      key,
      value,
      secret_ciphertext: sealed?.ciphertext ?? null,
      secret_nonce: sealed?.nonce ?? null,
    });
  }

  /** 한 번 저장에 이벤트는 하나만 */
  private touched(): void {
    if (this.announced) return;
    this.announced = true;
    this.record(
      new DomainEvent('platform.plugin.changed', 1, PLATFORM_SPACE, { plugin: this.name }),
    );
  }
}
