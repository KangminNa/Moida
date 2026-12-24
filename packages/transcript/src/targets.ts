import { DeskLine, type DeskPlace } from './desk-line';
import type { Line, SessionMeta } from './line';

// 세션의 행동 대상 뽑기 (context 계획 C0, docs/세션.md 10장). 정리본 줄에서 AI 없이 규칙으로
// 어느 사이트 · 저장소 · 파일 · 명령 · PR · 앱에 손을 댔는지 뽑는다. C1에서 서버 파싱에 그대로 들어간다.
//   도구 줄 `<이름> <대상> → <결과>`의 대상만 본다 (결과의 주소는 잡음이 많아 뺀다). 사람 말은 주소 · 경로만.

export type TargetKind = 'site' | 'repo' | 'file' | 'command' | 'pr' | 'app';
/** 대상에 한 일: 읽음 · 씀 · 셸로 돌림 · 가져옴 · 손 · 바깥 도구를 부름 · 사람 말에 나옴 (C1) */
export type TargetVerb = 'read' | 'write' | 'run' | 'fetch' | 'call' | 'say';

export interface Target {
  kind: TargetKind;
  /** 견주는 열쇠 (소문자, 파일은 cwd 기준 상대 경로) */
  key: string;
  /** 열기 · 쓰기 3, 읽기 · 말에 나옴 1 */
  weight: number;
  verb: TargetVerb;
  /** 그 도구 줄이 실패했나 (tool_error · denied 신호) */
  failed: boolean;
  /** 몇 번째 줄 (1부터, 서버의 lines.seq와 같은 차례) */
  seq: number;
}

/** 줄 하나에서 뽑은 대상 (동사 · 실패 · 차례는 from이 붙인다) */
type Found = Pick<Target, 'kind' | 'key' | 'weight'>;

const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'apply_patch']);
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
  /** 줄마다의 대상. 같은 줄의 같은 열쇠는 한 번만. first는 첫 줄의 차례 (이어 넣을 때) */
  static from(lines: readonly Line[], meta: Pick<SessionMeta, 'cwd'>, first = 1): Target[] {
    const failed = TargetExtractor.failedRefs(lines);
    const out: Target[] = [];
    lines.forEach((line, i) => {
      const seen = new Set<string>();
      const verb = TargetExtractor.verbOf(line);
      const bad = failed.has(line.ref);
      for (const t of TargetExtractor.line(line, meta.cwd)) {
        const id = `${t.kind}:${t.key}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({ ...t, verb, failed: bad, seq: first + i });
      }
    });
    return out;
  }

  /** 실패한 도구 줄의 자리: 신호 `<id>:error` · `<id>:denied`는 도구 줄 `tool:<id>`의 것 */
  private static failedRefs(lines: readonly Line[]): Set<string> {
    const out = new Set<string>();
    for (const line of lines)
      if (line.role === 'signal' && (line.kind === 'tool_error' || line.kind === 'denied'))
        out.add(`tool:${line.ref.replace(/:(error|denied)$/, '')}`);
    return out;
  }

  static verbOf(line: Pick<Line, 'role' | 'tool'>): TargetVerb {
    const tool = line.tool ?? '';
    if (line.role !== 'tool') return 'say';
    if (WRITE_TOOLS.has(tool)) return 'write';
    if (READ_TOOLS.has(tool)) return 'read';
    if (SHELL_TOOLS.has(tool)) return 'run';
    if (FETCH_TOOLS.has(tool)) return 'fetch';
    return 'call';
  }

  private static line(line: Line, cwd: string | null): Found[] {
    if (line.role === 'user' && line.kind === null)
      return TargetExtractor.mentions(line.text, cwd, 1);
    if (line.role !== 'tool' || !line.tool) return [];
    const tool = line.tool;
    const places = DeskLine.places(tool, line.text);
    if (places.length > 0 || DeskLine.isDo(tool)) return places.flatMap(TargetExtractor.desk);
    const target = TargetExtractor.targetOf(line.text, tool);
    if (!target) return [];
    if (tool === 'apply_patch')
      return target.startsWith('***')
        ? []
        : target
            .split(' ')
            .map((p) => TargetExtractor.file(p, cwd))
            .filter((f): f is string => f !== null && !f.startsWith('***'))
            .map((key) => ({ kind: 'file', key, weight: 3 }));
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
  static mentions(text: string, cwd: string | null, weight: number): Found[] {
    const out = TargetExtractor.urls(text, weight);
    for (const m of text.matchAll(PATH)) {
      const file = TargetExtractor.file(m[1] ?? '', cwd);
      if (file && !/^https?:/.test(m[1] ?? '')) out.push({ kind: 'file', key: file, weight });
    }
    return out;
  }

  static urls(text: string, weight: number): Found[] {
    const out: Found[] = [];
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
  static commands(cmd: string): Found[] {
    const out: Found[] = [];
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
  static ghApi(cmd: string): Found[] {
    if (!/\bgh\s+api\b/.test(cmd)) return [];
    const m = GH_API.exec(cmd);
    if (!m) return [];
    const repo = `${m[1]}/${m[2]}`.toLowerCase();
    const out: Found[] = [{ kind: 'repo', key: repo, weight: 1 }];
    if (m[3]) out.push({ kind: 'pr', key: `${repo}#${m[3]}`, weight: 1 });
    return out;
  }

  /** 데스크톱 손 · 컴퓨터 도구의 앱 이름 (도구 이름에 hub_ · pc_가 있고 대상이 낱말 하나일 때) */
  static app(tool: string, target: string): Found | null {
    if (!/(^|_)(hub|pc)_/.test(tool)) return null;
    const word = target.trim().toLowerCase();
    return /^[\w .-]{2,40}$/.test(word) && !word.includes('/')
      ? { kind: 'app', key: word, weight: 2 }
      : null;
  }

  /** 화면을 보며 한 일: 상대가 있으면 `<앱이나 사이트>/<상대>` (V4) */
  private static desk({ app, site, person }: DeskPlace): Found[] {
    const place = site ?? app;
    return [
      { kind: 'app', key: person ? `${place}/${person}` : place, weight: 3 },
      ...(site ? [{ kind: 'site' as const, key: site, weight: 3 }] : []),
    ];
  }

  /** cwd 기준 상대 경로. 임시 · 빌드 경로는 뺀다 */
  static file(path: string, cwd: string | null): string | null {
    const p = path.trim().replace(/^["']|["']$/g, '');
    if (!p || p.includes('\n') || p.length > 300 || NOISE_PATH.test(p)) return null;
    if (cwd && p.startsWith(`${cwd}/`)) return p.slice(cwd.length + 1);
    return p.replace(/^\.\//, '');
  }
}
