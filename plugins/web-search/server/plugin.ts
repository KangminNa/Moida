import { BasePlugin, type PluginContext } from '../../../apps/server/src/plugin-api';
import { WebSearch } from './operations';
import { SearchGateway } from './search.gateway';
import { SearchLookup } from './search-lookup';
import { SearchQuery } from './search-query';

// 웹 검색 플러그인의 서버 (Moida 2 찾기, 2026-12-02): 검색 회사 API를 서버 키로 대신 부른다. 키가 비면 도구는 있지만 거절한다
// (켜 두고 키를 넣기 전에도 러너는 내장 검색을 끈다: 켰다는 것이 "검색은 서버로"라는 뜻이다)
export default class WebSearchPlugin extends BasePlugin {
  register(moida: PluginContext): void {
    const settings = moida.settings();
    const key = settings.get('apiKey') ?? '';
    const endpoint = (settings.get('endpoint') ?? '').trim();
    const gateway = key === '' ? null : new SearchGateway(key, endpoint || SearchGateway.BRAVE);
    const lookup = new SearchLookup(gateway, WebSearchPlugin.limitOf(settings.get('dailyLimit')));
    moida.addOperation(
      new WebSearch(
        lookup,
        SearchQuery.domains(settings.get('blocked')),
        SearchQuery.domains(settings.get('trusted')),
      ),
    );
  }

  /** 하루 상한: 설정의 숫자, 비었거나 틀리면 기본 */
  static limitOf(raw: string | undefined): number {
    const n = Number((raw ?? '').trim());
    return (raw ?? '').trim() !== '' && Number.isInteger(n) && n >= 0
      ? n
      : SearchLookup.DAILY_DEFAULT;
  }
}
