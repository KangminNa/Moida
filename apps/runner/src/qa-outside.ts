import type { QaApp } from './qa-app';
import { QaResponses } from './qa-features';

/** 바깥 연동 한 번: 함수의 outbound fetch · moida.module, 화면의 moida.map · moida.plugin. ok가 거짓이면 실제로도 막히는 것 */
export class QaStub {
  constructor(
    readonly kind: 'outbound' | 'module' | 'map' | 'plugin',
    readonly name: string,
    readonly ok: boolean,
  ) {}
}

// 앱 QA의 바깥 연동 (2026-11-29, docs/스토어.md 16장). QA 칸은 바깥으로 나가지 않는다: 실제 함수 칸이 내보낼 곳(선언한
// outbound 호스트 · moida.json의 modules)만 기능의 테스트용 응답(QaResponses, 없으면 기본)으로 답하고, 선언하지 않은 곳은
// 실제처럼 막는다. 모두 기록해 결과에 "테스트용 응답으로 확인"과 "배포 뒤 확인할 것"을 남긴다 (실제 메일 · 바깥 호출 없음)
export class QaOutside {
  readonly stubs: QaStub[] = [];
  private responses = new QaResponses();

  constructor(private readonly app: QaApp) {}

  /** 지금 기능의 테스트용 응답 (기능마다 드라이버가 바꾼다) */
  use(responses: unknown): void {
    const r = (responses ?? {}) as {
      outbound?: unknown;
      modules?: unknown;
      map?: { missing?: unknown };
    };
    const missing = Array.isArray(r.map?.missing) ? r.map.missing : [];
    this.responses = new QaResponses(
      (r.outbound ?? {}) as QaResponses['outbound'],
      (r.modules ?? {}) as QaResponses['modules'],
      missing.filter((n): n is string => typeof n === 'string'),
    );
  }

  /**
   * 화면의 지도가 핀을 꽂을 장소 (순번). 진짜 moida.map과 같은 규칙: 좌표(lat · lng)가 있으면 핀, 주소만 있으면 찾아서 핀
   * (QA는 찾지 않고, 기능의 map.missing에 적은 이름은 찾지 못한 것으로 친다), 둘 다 없으면 핀이 없다
   */
  pins(name: unknown, places: unknown): number[] {
    this.screen('map', name);
    const list = Array.isArray(places) ? places : [];
    const missing = new Set(this.responses.mapMissing);
    const out: number[] = [];
    list.forEach((raw, i) => {
      const p = (raw ?? {}) as { name?: unknown; lat?: unknown; lng?: unknown; address?: unknown };
      const point =
        Number.isFinite(Number(p.lat)) &&
        Number.isFinite(Number(p.lng)) &&
        p.lat !== null &&
        p.lng !== null &&
        p.lat !== '' &&
        p.lng !== '';
      const findable =
        typeof p.address === 'string' &&
        p.address.trim() !== '' &&
        !missing.has(String(p.name ?? ''));
      if (point || findable) out.push(i);
    });
    return out;
  }

  /** 함수의 fetch: 선언한 https 호스트만 테스트용 응답, 아니면 null(막힘, 함수 안에서 실제와 같은 오류가 난다) */
  outbound(host: string): { status: number; body: unknown } | null {
    const ok = this.app.outbound.has(host);
    this.stubs.push(new QaStub('outbound', host, ok));
    if (!ok) return null;
    return this.responses.outbound[host] ?? { status: 200, body: {} };
  }

  /** 함수의 moida.module(플러그인).동작: moida.json의 modules에 적은 플러그인만 (아니면 실제처럼 404) */
  module(plugin: string, action: string): { found: boolean; body: unknown } {
    const found = this.app.modules.has(plugin);
    const key = `${plugin}.${action}`;
    this.stubs.push(new QaStub('module', key, found));
    return { found, body: this.responses.modules[key] ?? {} };
  }

  /** 화면의 moida.map · moida.plugin (QA_LIBRARY가 알린다): 테스트용 빈 답을 준 것을 남긴다 */
  screen(kind: unknown, name: unknown): void {
    if (kind !== 'map' && kind !== 'plugin') return;
    this.stubs.push(new QaStub(kind, String(name ?? '').slice(0, 80), true));
  }

  /** 기능 하나에서 테스트용 응답으로 대신한 연동 ("outbound api.x.com" · "모듈 email.subscribe" · "지도") */
  static labels(stubs: readonly { kind: string; name: string; ok: boolean }[]): string[] {
    const out = new Set<string>();
    for (const s of stubs) {
      if (!s.ok) continue;
      if (s.kind === 'outbound') out.add(`outbound ${s.name}`);
      else if (s.kind === 'module') out.add(`모듈 ${s.name}`);
      else if (s.kind === 'map') out.add('지도');
      else out.add(`플러그인 ${s.name}`);
    }
    return [...out];
  }
}
