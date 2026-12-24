// 줄에 담을 글의 모양: 도구가 끼워 넣은 글 지우기, 길이 자르기, 도구 대상 한 줄.
// 비밀 지우기는 여기서 하지 않는다: 서버의 SensitivePolicy 한 곳에서만 한다 (지우는 곳이 둘이면 규칙이 어긋난다).

export const LIMIT = {
  /** 사람 · 어시스턴트 말 */
  say: 8_000,
  /** compact 요약 */
  summary: 20_000,
  /** 도구 결과 */
  result: 300,
  /** 신호 줄 */
  signal: 200,
  /** 도구 대상 (명령 · 경로) */
  target: 160,
  title: 80,
} as const;

// Claude Code가 사람 말 칸에 끼워 넣는 글. 사람이 쓴 말이 아니다 (claude-mem · codeg가 지우는 목록과 같다)
const INJECTED =
  /<(system-reminder|command-name|command-message|command-args|local-command-stdout|local-command-stderr|local-command-caveat|task-notification|user-prompt-submit-hook|fork-boilerplate)\b[^>]*>[\s\S]*?<\/\1>/g;

// Codex가 사람 말로 넣는 지시문 · 환경 메시지. 이것으로 시작하면 줄 전체가 사람 말이 아니다
const CODEX_INJECTED = [
  '# AGENTS.md',
  '<environment_context',
  '<user_instructions',
  '<permissions',
  '<INSTRUCTIONS',
  '<turn_aborted',
];

export const TextShape = {
  stripInjected(text: string): string {
    // 하위 에이전트(포크)의 틀 글 뒤 "Your directive:"는 떼고 지시만 남긴다
    return text
      .replace(INJECTED, '')
      .trim()
      .replace(/^Your directive:\s*/, '');
  },

  isCodexInjected(text: string): boolean {
    const head = text.trimStart();
    return CODEX_INJECTED.some((prefix) => head.startsWith(prefix));
  },

  /** 길면 앞 60% · 뒤 30%를 남기고 가운데를 줄인다 */
  clip(text: string, max: number): { text: string; cut: boolean } {
    if (text.length <= max) return { text, cut: false };
    const head = Math.floor(max * 0.6);
    const tail = Math.floor(max * 0.3);
    const gone = text.length - head - tail;
    return {
      text: `${text.slice(0, head)}\n…[${gone}자 줄임]…\n${text.slice(text.length - tail)}`,
      cut: true,
    };
  },

  /** 첫 줄만, max자까지 */
  firstLine(text: string, max: number): string {
    const line = text.trim().split('\n', 1)[0] ?? '';
    return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
  },

  /** 도구 입력에서 대상 하나 (명령 · 경로 · 주소 · 찾는 말) */
  target(input: unknown): string {
    if (typeof input === 'string') return TextShape.firstLine(input, LIMIT.target);
    if (!input || typeof input !== 'object') return '';
    const rec = input as Record<string, unknown>;
    for (const key of TARGET_KEYS) {
      const value = rec[key];
      if (typeof value === 'string' && value.trim())
        return TextShape.firstLine(value, LIMIT.target);
      if (Array.isArray(value) && value.every((v) => typeof v === 'string'))
        return TextShape.firstLine(value.join(' '), LIMIT.target);
    }
    return '';
  },

  /** 메시지 content(글 또는 블록 배열)의 글만 이어 붙인다. 그림 등은 뺀다 */
  textOf(content: unknown): string {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    const parts: string[] = [];
    for (const block of content) {
      if (typeof block === 'string') parts.push(block);
      else if (block && typeof block === 'object') {
        const text = (block as Record<string, unknown>).text;
        if (typeof text === 'string') parts.push(text);
      }
    }
    return parts.join('\n');
  },
};

const TARGET_KEYS = [
  'command',
  'cmd',
  'file_path',
  'path',
  'notebook_path',
  'url',
  'pattern',
  'query',
  'description',
  'prompt',
  'skill',
  'goal',
  'app',
];
