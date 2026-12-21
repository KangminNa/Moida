import type { Line, SessionMeta } from './line';

// 세션의 행동 대상 뽑기 (context 계획 C0, docs/세션.md 10장). 정리본 줄에서 AI 없이 규칙으로
// 어느 사이트 · 저장소 · 파일 · 명령 · PR · 앱에 손을 댔는지 뽑는다. C1에서 서버 파싱에 그대로 들어간다.
//   도구 줄 `<이름> <대상> → <결과>`의 대상만 본다 (결과의 주소는 잡음이 많아 뺀다). 사람 말은 주소 · 경로만.

export type TargetKind = 'site' | 'repo' | 'file' | 'command' | 'pr' | 'app';

export interface Target {
  kind: TargetKind;
  /** 견주는 열쇠 (소문자, 파일은 cwd 기준 상대 경로) */
  key: string;
  /** 열기 · 쓰기 3, 읽기 · 말에 나옴 1 */
  weight: number;
  /** 몇 번째 줄 (1부터, 서버의 lines.seq와 같은 차례) */
  seq: number;
}

const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const READ_TOOLS = new Set(['Read']);
const SHELL_TOOLS = new Set(['Bash', 'shell', 'exec_command', 'local_shell', 'container.exec']);
const FETCH_TOOLS = new Set(['WebFetch', 'web_fetch']);
/** 하위 명령까지 봐야 뜻이 있는 프로그램 */
const WITH_SUB = new Set([
  'git',
  'pnpm',
  'npm',
  'npx',
  'yarn',
  'gh',
  'cargo',
  'docker',
  'kubectl',
  'go',
]);
/** 대상으로 치지 않는 흔한 프로그램 (읽기 · 옮기기 · 셸 문법) */
const PLAIN = new Set(
  'cd ls cat head tail sed awk grep rg find echo printf rm cp mv mkdir touch sleep true false wc sort uniq tr cut xargs tee test export set source env timeout time which du df ps kill diff for do done if then fi while else exit read node python python3 bash sh'.split(
    ' ',
  ),
);
const URL_TEXT = /\bhttps?:\/\/[^\s"'`<>)\]]+/gi;
const PR_URL = /github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/i;
const REPO_URL = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/#?]|$)/i;
const GH_API = /\brepos\/([\w.-]+)\/([\w.-]+)(?:\/pulls?\/(\d+))?/i;
const PATH =
  /(?:^|[\s"'`(=])((?:\/|\.{1,2}\/|~\/)?[\w@.-]+(?:\/[\w@.-]+)+\.[a-z0-9]{1,8})(?=$|[\s"'`),:;])/gi;
const NOISE_PATH =
  /(^|\/)(node_modules|\.git|dist|\.next|target)\/|^\/(tmp|var|proc|dev|sys|private)\//;

export class TargetExtractor {
  /** 줄마다의 대상. 같은 줄의 같은 열쇠는 한 번만 */
  static from(lines: readonly Line[], meta: Pick<SessionMeta, 'cwd'>): Target[] {
    const out: Target[] = [];
    lines.forEach((line, i) => {
      const seen = new Set<string>();
      for (const t of TargetExtractor.line(line, meta.cwd)) {
        const id = `${t.kind}:${t.key}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({ ...t, seq: i + 1 });
      }
    });
    return out;
  }

  private static line(line: Line, cwd: string | null): Omit<Target, 'seq'>[] {
    if (line.role === 'user' && line.kind === null)
      return TargetExtractor.mentions(line.text, cwd, 1);
    if (line.role !== 'tool' || !line.tool) return [];
    const tool = line.tool;
    const target = TargetExtractor.targetOf(line.text, tool);
    if (!target) return [];
    if (WRITE_TOOLS.has(tool) || READ_TOOLS.has(tool)) {
      const file = TargetExtractor.file(target, cwd);
      return file ? [{ kind: 'file', key: file, weight: WRITE_TOOLS.has(tool) ? 3 : 1 }] : [];
    }
    if (FETCH_TOOLS.has(tool)) return TargetExtractor.urls(target, 3);
    if (SHELL_TOOLS.has(tool))
      return [
        ...TargetExtractor.commands(target),
        ...TargetExtractor.mentions(target, cwd, 1),
        ...TargetExtractor.ghApi(target),
      ];
    const app = TargetExtractor.app(tool, target);
    if (app) return [app];
    return TargetExtractor.urls(target, 3);
  }

  /** `<이름> <대상> → <결과>`에서 대상 */
  static targetOf(text: string, tool: string): string {
    const rest = text.startsWith(`${tool} `) ? text.slice(tool.length + 1) : text;
    const arrow = rest.indexOf(' → ');
    return (arrow >= 0 ? rest.slice(0, arrow) : rest).trim();
  }

  /** 사람 말 속의 주소 · 경로 */
  static mentions(text: string, cwd: string | null, weight: number): Omit<Target, 'seq'>[] {
    const out = TargetExtractor.urls(text, weight);
    for (const m of text.matchAll(PATH)) {
      const file = TargetExtractor.file(m[1] ?? '', cwd);
      if (file && !/^https?:/.test(m[1] ?? '')) out.push({ kind: 'file', key: file, weight });
    }
    return out;
  }

  static urls(text: string, weight: number): Omit<Target, 'seq'>[] {
    const out: Omit<Target, 'seq'>[] = [];
    for (const m of text.matchAll(URL_TEXT)) {
      const raw = m[0].replace(/[.,;:]+$/, '');
      const pr = PR_URL.exec(raw);
      if (pr) out.push({ kind: 'pr', key: `${pr[1]}/${pr[2]}#${pr[3]}`.toLowerCase(), weight: 3 });
      const repo = REPO_URL.exec(raw);
      if (repo && /^https?:\/\/(www\.)?github\.com\//i.test(raw))
        out.push({ kind: 'repo', key: `${repo[1]}/${repo[2]}`.toLowerCase(), weight });
      const site = TargetExtractor.site(raw);
      if (site) out.push({ kind: 'site', key: site, weight });
    }
    return out;
  }

  /** 호스트 + 첫 경로. localhost는 local:<포트>로 묶는다 */
  static site(raw: string): string | null {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return null;
    }
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (!host.includes('.') && host !== 'localhost') return null;
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0')
      return `local:${url.port || '80'}`;
    const first = url.pathname.split('/').find((s) => s && !s.includes('.'));
    return first && host !== 'github.com' ? `${host}/${first.toLowerCase()}` : host;
  }

  /** 셸 명령의 프로그램 (+ 하위 명령). `;` · `&&` · `|` · 괄호로 나눈 마디마다 */
  static commands(cmd: string): Omit<Target, 'seq'>[] {
    const out: Omit<Target, 'seq'>[] = [];
    for (const part of cmd.split(/;|&&|\|\||\||\(|\)|\$\(|`/)) {
      const words = part
        .trim()
        .split(/\s+/)
        .filter((w) => !/^\w+=/.test(w));
      while (words[0] === 'timeout' || words[0] === 'sudo' || /^\d+[smh]?$/.test(words[0] ?? ''))
        words.shift();
      const prog = (words[0] ?? '').split('/').pop()?.toLowerCase() ?? '';
      if (!prog || PLAIN.has(prog) || !/^[a-z][\w.-]*$/.test(prog)) continue;
      const sub = WITH_SUB.has(prog) ? words.slice(1).find((w) => !w.startsWith('-')) : undefined;
      const key = sub && /^[a-z][\w:.-]*$/i.test(sub) ? `${prog} ${sub.toLowerCase()}` : prog;
      out.push({ kind: 'command', key, weight: 1 });
    }
    return out;
  }

  /** `gh api repos/<주인>/<저장소>/pulls/<번호>` */
  static ghApi(cmd: string): Omit<Target, 'seq'>[] {
    if (!/\bgh\s+api\b/.test(cmd)) return [];
    const m = GH_API.exec(cmd);
    if (!m) return [];
    const repo = `${m[1]}/${m[2]}`.toLowerCase();
    const out: Omit<Target, 'seq'>[] = [{ kind: 'repo', key: repo, weight: 1 }];
    if (m[3]) out.push({ kind: 'pr', key: `${repo}#${m[3]}`, weight: 1 });
    return out;
  }

  /** 데스크톱 손 · 컴퓨터 도구의 앱 이름 (도구 이름에 hub_ · pc_가 있고 대상이 낱말 하나일 때) */
  static app(tool: string, target: string): Omit<Target, 'seq'> | null {
    if (!/(^|_)(hub|pc)_/.test(tool)) return null;
    const word = target.trim().toLowerCase();
    return /^[\w .-]{2,40}$/.test(word) && !word.includes('/')
      ? { kind: 'app', key: word, weight: 2 }
      : null;
  }

  /** cwd 기준 상대 경로. 임시 · 빌드 경로는 뺀다 */
  static file(path: string, cwd: string | null): string | null {
    const p = path.trim().replace(/^["']|["']$/g, '');
    if (!p || p.includes('\n') || p.length > 300 || NOISE_PATH.test(p)) return null;
    if (cwd && p.startsWith(`${cwd}/`)) return p.slice(cwd.length + 1);
    return p.replace(/^\.\//, '');
  }
}
