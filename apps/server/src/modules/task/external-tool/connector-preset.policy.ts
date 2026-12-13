import { NotFound, RuleViolation, type Unchecked } from '../../platform';
import type { ExternalToolRow } from '../task.tables';
import PRESETS from './connector-presets.json';

/** 추천 커넥터 하나 (connector-presets.json의 한 줄) */
export interface ConnectorPresetRow {
  key: string;
  name: string;
  title: string;
  url: string;
  auth: string;
  header?: string;
  does: string;
  setup?: string;
  /** 요청 권한 (OAuth scope, 빈칸으로 나눔). 없으면 서버가 알려 준 권한 전부 (2026-12-13) */
  scope?: string;
  /** 같은 서비스의 REST API 주소 앞부분 (`https://*.`은 하위 도메인). 이 주소로는 propose_api를 받지 않는다 (2026-12-13) */
  apis?: string[];
}

// 추천 커넥터 (C2, 2026-11-28, docs/MCP.md 8장): 저장소에 둔 공식 원격 MCP 목록. 더하기는 관리자가 커넥터를 더하는 길
// (ExternalTool.open)과 같아 주소 · 로그인 방식 · 머리글의 규칙은 엔티티가 본다 (목록은 테스트가 그 규칙으로 미리 본다).
// 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 목록 한 곳. Service · Query가 쓴다
export class ConnectorPresets {
  static readonly ALL: readonly ConnectorPresetRow[] = PRESETS.presets;

  /** 키로 하나. 목록에 없으면 404 */
  static find(key: string): ConnectorPresetRow {
    const found = ConnectorPresets.ALL.find((p) => p.key === key);
    if (!found) throw new NotFound('추천 목록에 없는 MCP예요');
    return found;
  }

  /**
   * API 커넥터 제안(propose_api)의 기본 주소가 추천 MCP가 있는 서비스면 막는다 (2026-12-13).
   * 같은 서비스에 길이 둘이면 OAuth · 지우는 도구 끄기를 검증한 MCP 쪽을 건너뛰게 된다
   */
  static assertNoPresetFor(base: string): void {
    const preset = ConnectorPresets.ALL.find((p) =>
      (p.apis ?? []).some((prefix) => ConnectorPresets.covers(prefix, base)),
    );
    if (preset)
      throw new RuleViolation(
        `${preset.title}은(는) 추천 MCP(${preset.name})로 붙여요. propose_api 대신 관리자에게 설정 › 연결 › MCP › 추천에서 ${preset.title}을(를) 더하고 로그인하도록 안내해 주세요`,
      );
  }

  /** 앞부분이 그 주소를 덮는가: 같은 출처이고 경로가 앞부분과 같거나 그 아래. `https://*.`은 하위 도메인 */
  private static covers(prefix: string, base: string): boolean {
    const url = new URL(base);
    const wild = prefix.startsWith('https://*.');
    const head = new URL(wild ? prefix.replace('*.', '') : prefix);
    if (url.protocol !== head.protocol) return false;
    const host = url.hostname.toLowerCase();
    if (wild ? !host.endsWith(`.${head.hostname}`) : host !== head.hostname) return false;
    const path = head.pathname.replace(/\/+$/, '');
    return path === '' || url.pathname === path || url.pathname.startsWith(`${path}/`);
  }

  /** 커넥터의 칸 (만들기와 같은 모양) */
  static fields(preset: ConnectorPresetRow): Partial<Unchecked<ExternalToolRow>> {
    return {
      title: preset.title,
      url: preset.url,
      auth: preset.auth,
      header_name: preset.header ?? null,
      oauth_scope: preset.scope ?? null,
    };
  }
}
