import type { PluginRow } from '../platform.tables';

// 플러그인의 읽기 모양. 웹이 `import type`으로 가져온다 (객체설계 6장).
// 대부분 표가 아니라 목록 파일(PluginManifest)과 상태(PluginState)에서 계산해 값으로 받는다.
// 보는 사람마다 나눈다: 방문자는 동작 중인 것의 이름과 화면 자리만, 주인(관리 화면)은 켜짐과 설정 칸까지.

/** 설정 칸 하나 (관리 화면용). 비밀값은 값 대신 채워졌는지만 */
export class PluginSettingView {
  constructor(
    private readonly key: string,
    private readonly label: string,
    /** text · secret · select · boolean */
    private readonly type: string,
    private readonly required: boolean,
    private readonly help: string,
    private readonly options: readonly string[],
    private readonly value: string | null,
    private readonly isSet: boolean,
  ) {}

  toJSON() {
    return {
      key: this.key,
      label: this.label,
      type: this.type,
      required: this.required,
      help: this.help,
      options: [...this.options],
      value: this.value,
      isSet: this.isSet,
    };
  }
}

/** 관리 동작 하나 (켜져 있고 동작 중일 때만 등록돼 있다) */
export class PluginActionView {
  constructor(
    private readonly name: string,
    private readonly label: string,
  ) {}

  toJSON() {
    return { name: this.name, label: this.label };
  }
}

/** 방문자가 보는 플러그인 하나: 무엇이 들어 있는지만. 주인에게는 이 칸들이 앞에 온다 */
export class PluginSummaryView {
  constructor(
    private readonly name: string,
    private readonly version: string,
    private readonly description: string,
    private readonly webSlots: readonly string[],
  ) {}

  toJSON() {
    return {
      name: this.name,
      version: this.version,
      description: this.description,
      webSlots: [...this.webSlots],
    };
  }
}

/** 주인(관리 화면)이 보는 플러그인 하나: 켜짐, 필요한 권한, 설정 칸, 관리 동작까지 */
export class PluginView {
  constructor(
    private readonly summary: PluginSummaryView,
    private readonly enabled: boolean,
    private readonly active: boolean,
    /** 켰는데 동작하지 못한 이유 (서버 코드를 불러오지 못함 등). 없으면 null */
    private readonly problem: string | null,
    private readonly uses: readonly string[],
    private readonly useLabels: readonly string[],
    private readonly needsGrant: readonly string[],
    private readonly missing: readonly string[],
    private readonly settings: readonly PluginSettingView[],
    private readonly actions: readonly PluginActionView[],
    /** 쉬운 말 안내: 하는 일 · 설정 순서 (목록 파일의 guide, 없으면 빈 목록) */
    private readonly guide: { readonly does: readonly string[]; readonly setup: readonly string[] },
    /** 앱 모듈로서의 칸 (목록 파일 client · app, 플러그인 API 0.17). 앱이 moida.json의 modules에 적을 수 없는 플러그인이면 null */
    private readonly module: {
      readonly provides: readonly string[];
      readonly app: {
        readonly settings: readonly {
          key: string;
          label: string;
          type: string;
          options: readonly string[];
          help: string;
        }[];
        readonly limits: Readonly<Record<string, number>>;
        readonly usage: string | null;
      } | null;
    } | null = null,
  ) {}

  toJSON() {
    const m = this.module;
    return {
      ...this.summary.toJSON(),
      /** 앱 모듈: 앱에서 부를 이름 · 앱마다 설정 칸 · 하루 한도 · 사용량 경로(:app에 앱 id). 아니면 null */
      module:
        m === null
          ? null
          : {
              provides: [...m.provides],
              settings: (m.app?.settings ?? []).map((s) => ({ ...s, options: [...s.options] })),
              limits: { ...(m.app?.limits ?? {}) },
              usage: m.app?.usage ?? null,
            },
      guide: { does: [...this.guide.does], setup: [...this.guide.setup] },
      enabled: this.enabled,
      active: this.active,
      problem: this.problem,
      uses: [...this.uses],
      useLabels: [...this.useLabels],
      needsGrant: [...this.needsGrant],
      missing: [...this.missing],
      settings: this.settings.map((s) => s.toJSON()),
      actions: this.actions.map((a) => a.toJSON()),
    };
  }
}

/** 주인이 보는 목록: 들어 있는 플러그인 전부 */
export class PluginListView {
  constructor(private readonly plugins: readonly PluginView[]) {}

  toJSON() {
    return { plugins: this.plugins.map((p) => p.toJSON()) };
  }
}

/** 방문자가 보는 목록: 동작 중인 것만 */
export class PluginSummaryListView {
  constructor(private readonly plugins: readonly PluginSummaryView[]) {}

  toJSON() {
    return { plugins: this.plugins.map((p) => p.toJSON()) };
  }
}

/** 웹 화면이 플러그인을 그릴 때 받는 공개 설정 */
export class PluginSettingsView {
  constructor(
    private readonly name: string,
    private readonly settings: ReadonlyMap<string, string>,
    private readonly ready: boolean,
  ) {}

  toJSON() {
    return { name: this.name, ready: this.ready, settings: Object.fromEntries(this.settings) };
  }
}

/**
 * 대화로 바꾸는 플러그인 설정 (2026-11-15 D, get_settings plugins). 플러그인 하나의 설정 칸과 지금 값.
 * 비밀 칸은 값 없이 넣어 두었는지(set)만. 바꿀 수 있는 것은 켜진 플러그인의 비밀이 아닌 칸이다
 */
export class PluginConfigView {
  constructor(
    private readonly name: string,
    private readonly enabled: boolean,
    private readonly settings: readonly {
      key: string;
      label: string;
      type: string;
      options: readonly string[];
      value: string | null;
      set: boolean;
    }[],
  ) {}

  toJSON() {
    return {
      name: this.name,
      enabled: this.enabled,
      settings: this.settings.map((s) => ({
        key: s.key,
        label: s.label,
        type: s.type,
        ...(s.options.length > 0 ? { options: [...s.options] } : {}),
        ...(s.type === 'secret' ? { set: s.set } : { value: s.value }),
      })),
    };
  }
}

/** 제안한 플러그인의 비밀이 아닌 칸의 지금 값 (바뀐 줄의 바탕): { 칸: 값 } */
export class PluginValuesView {
  constructor(private readonly values: Readonly<Record<string, string>>) {}

  toJSON() {
    return { ...this.values };
  }
}

/** get_settings { kind: plugins }: 들어 있는 플러그인 전부 */
export class PluginConfigListView {
  constructor(private readonly plugins: readonly PluginConfigView[]) {}

  toJSON() {
    return { plugins: this.plugins.map((p) => p.toJSON()) };
  }
}

/** 켜기·끄기·설정 저장의 결과. 화면은 이 뒤에 목록을 다시 불러온다 */
export class PluginStateView {
  constructor(private readonly row: Readonly<Pick<PluginRow, 'name' | 'enabled'>>) {}

  toJSON() {
    return { name: this.row.name, enabled: this.row.enabled };
  }
}

/** 관리 동작의 결과 (예: 연결 확인) */
export class PluginActionResultView {
  constructor(
    private readonly ok: boolean,
    private readonly message: string,
    private readonly details: readonly string[],
  ) {}

  toJSON() {
    return { ok: this.ok, message: this.message, details: [...this.details] };
  }
}
