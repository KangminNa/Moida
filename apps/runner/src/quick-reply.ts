import { Json } from './json';

// 명령 하나로 끝난 일의 답 (2026-12-25, docs/허브.md 5e장). 스크립트의 요약은 무엇을 했든 "마쳤어요"라 답이 되지 못한다.
// 결과에 있는 것만으로 한 줄을 만들고 AI를 부르지 않는다. 읽은 글 · 화면 · 찾은 결과처럼 풀어 말해야 하는 것은 null
const NAMES_MAX = 20;

type Told = (args: Json, out: Json, label: string | null) => string | null;

const base = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/** "크롬을" · "노션을" · "피그마를". 한글로 끝나지 않으면(github.com) 조사를 붙이지 않는다 */
const object = (name: string): string => {
  const code = name.charCodeAt(name.length - 1) - 0xac00;
  if (code < 0 || code > 11_171) return name;
  return `${name}${code % 28 === 0 ? '를' : '을'}`;
};

const TOLD: Readonly<Record<string, Told>> = {
  app_open: (args, out, label) =>
    out.text('app') ? `${object(label ?? args.text('app'))} 열었어요` : null,
  web_open: (args, out, label) =>
    out.text('app')
      ? `${object(label ?? args.text('url').replace(/^https?:\/\//, ''))} 열었어요`
      : null,
  folder_list: (_args, out, label) => {
    if (!Array.isArray(out.field('entries'))) return null;
    const entries = out.list('entries');
    const name = label ?? base(out.text('path'));
    if (entries.length === 0) return `${name}: 비어 있어요`;
    const more = out.flag('truncated') ? '개 넘게' : '개';
    const lines = entries
      .slice(0, NAMES_MAX)
      .map((e) => `- ${e.text('path').replace(/`/g, "'")}${e.text('type') === 'dir' ? '/' : ''}`);
    const rest = entries.length - lines.length;
    return [
      `${name}: ${entries.length}${more} 있어요`,
      '',
      ...lines,
      ...(rest > 0 ? [`- 그 밖에 ${rest}개`] : []),
    ].join('\n');
  },
  file_write_new: (_args, out) =>
    out.text('path') ? `파일에 적었어요: ${out.text('path')}` : null,
  file_replace: (_args, out) => (out.text('path') ? `파일을 바꿨어요: ${out.text('path')}` : null),
  file_append: (_args, out) =>
    out.text('path') ? `파일 끝에 적었어요: ${out.text('path')}` : null,
  folder_make: (_args, out) => (out.text('path') ? `폴더를 만들었어요: ${out.text('path')}` : null),
  file_move: (_args, out) => (out.text('to') ? `옮겼어요: ${out.text('to')}` : null),
  app_key: (args) => `${args.text('app')}에서 ${args.text('key')}를 눌렀어요`,
  app_press: (args) => `${args.text('app')}에서 "${args.text('target')}"를 눌렀어요`,
  app_type: (args) => `${args.text('app')}에 글을 넣었어요`,
  notepad_write: () => '메모장에 적었어요',
  notes_write: () => '메모 앱에 적었어요',
};

// biome-ignore lint/complexity/noStaticOnlyClass: 끝난 명령의 답을 만드는 한 곳
export class QuickReplies {
  /** 미리 보기가 켜진 컴퓨터는 하지 않고 성공으로 끝난다: 했다고 말하지 않는다 */
  static readonly PREVIEWED =
    '미리 보기가 켜져 있어 실제로 하지 않았어요. Moida 앱에서 미리 보기를 끄고 다시 시켜 주세요';

  static previewed(script: Json): boolean {
    return script.child('result').list('previewed').length > 0;
  }

  /** 화면을 보며 한 일은 끝까지 못 했어도 스크립트가 done으로 끝난다 (did.done) */
  static unfinished(script: Json): boolean {
    return script.child('did').field('done') === false;
  }

  /** 말한 글을 보낸 일: 보낸 글이 대화창에 뜬 것을 봤을 때만. 아니면 null */
  static sent(
    script: Json | null,
    said: { readonly to: string; readonly text: string },
  ): string | null {
    const out = script?.child('result').list('outputs')[0];
    if (!script || QuickReplies.previewed(script)) return null;
    if (out?.child('sent').text('state') !== 'seen') return null;
    return `${out.child('sent').text('to') || said.to}에게 보냈어요: "${said.text}"`;
  }

  /** 대화의 답 한 줄. null이면 결과를 읽고 답할 것이 있다 */
  static of(name: string, args: object, script: Json, label: string | null = null): string | null {
    if (QuickReplies.previewed(script)) return QuickReplies.PREVIEWED;
    const out = script.child('result').list('outputs')[0] ?? Json.of({});
    const told = Object.hasOwn(TOLD, name) ? TOLD[name] : undefined;
    return told?.(Json.of(args), out, label) ?? null;
  }
}
