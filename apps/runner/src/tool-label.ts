/**
 * 도구 이름을 화면에 보일 말로 (2026-12-24): 대화의 "하는 중" 줄과 앱의 O.D에 mcp__x-pc__pc_status 같은 이름이 그대로 나오지 않게.
 * 말이 정해지지 않은 도구는 서버 머리만 떼고 이름을 보인다. 실행 기록의 이름은 바꾸지 않는다 (찾을 때 쓴다)
 */
export class ToolLabel {
  private static readonly MCP = /^mcp__(?:x-)?(.+?)__/;
  /** 이름만으로 어느 것인지 아는 서버 (바깥 커넥터는 서버 이름을 함께 보인다) */
  private static readonly OWN: ReadonlySet<string> = new Set(['moida', 'pc', 'playwright']);
  private static readonly WORDS: Readonly<Record<string, string>> = {
    look: '화면 보는 중',
    act: '화면에서 누르는 중',
    do: '화면 보며 일하는 중',
    run: '컴퓨터에서 실행하는 중',
    status: '컴퓨터 작업 기다리는 중',
    reply: '컴퓨터 작업 이어 하는 중',
    stop: '컴퓨터 작업 멈추는 중',
    watch: '답장 지켜보기 시작하는 중',
    watch_read: '온 답장 읽는 중',
    answer: '답장 쓰는 중',
    watch_stop: '답장 지켜보기 끝내는 중',
  };
  private static readonly TOOLS: Readonly<Record<string, string>> = {
    Read: '파일 읽는 중',
    Glob: '파일 찾는 중',
    Grep: '파일에서 찾는 중',
    Edit: '파일 고치는 중',
    Write: '파일 쓰는 중',
    Bash: '명령 실행하는 중',
    WebSearch: '웹에서 찾는 중',
    WebFetch: '웹 페이지 읽는 중',
    read_url: '웹 페이지 읽는 중',
  };

  /** 서버 머리를 뗀 이름: mcp__x-pc__pc_status → pc_status, mcp__x-notion__search → notion search */
  static short(name: string): string {
    const match = ToolLabel.MCP.exec(name);
    if (!match) return name;
    const tool = name.slice(match[0].length);
    return ToolLabel.OWN.has(match[1] ?? '') ? tool : `${match[1]} ${tool}`;
  }

  /** 실행 기록 한 줄("도구 대상")을 하는 일로. 말이 정해지지 않은 도구면 null */
  static doing(body: string): string | null {
    const [name = '', ...rest] = ToolLabel.short(body).split(' ');
    const hand = /^(?:pc|hub)_(.+)$/.exec(name)?.[1];
    const words = hand === undefined ? ToolLabel.TOOLS : ToolLabel.WORDS;
    const key = hand ?? name;
    if (!Object.hasOwn(words, key)) return null;
    return rest.length === 0 ? (words[key] ?? null) : `${words[key]} · ${rest.join(' ')}`;
  }
}
