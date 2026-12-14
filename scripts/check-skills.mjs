// 스킬 · 지침 문서 검사 (2026-11-24, 규칙은 agnix의 스킬 · 지침 검사에서 골라 다시 씀). pnpm check가 돌린다.
//
//   1. skills/<이름>/SKILL.md의 앞부분: name은 폴더 이름과 같고, 칸은 name · description · moida-where · moida-roles만 (moida-where는 runner만,
//      moida-kinds는 그 스킬로 키우는 일 종류: task-kinds.json의 이름을 쉼표로, 2026-12-14 역할 대신 종류)
//   2. description은 1~1024자, `<` `>` 없음 (Codex에도 깔린다), 언제 쓰는지("쓴다")가 들어 있다 (지시문 틀 moida-runner는 빼고).
//      모든 description을 합쳐 8000자 안 (AI 도구가 스킬 목록을 늘 싣는다)
//   3. SKILL.md는 500줄까지 (Codex는 스킬 글 전체를 지시문에 싣는다: 길이가 곧 토큰)
//   4. references/의 파일은 그 스킬 어딘가에서 가리킨다 (아무도 읽지 않는 참고 파일을 남기지 않는다)
//   5. 지침 문서(skills · docs · AGENTS.md · CLAUDE.md들)의 상대 경로 md 링크가 실제로 있다 (문서 이름을 바꿀 때 깨지기 쉽다)
//   6. 스킬에 비밀값 모양(sk-ant- · ghp_ · AKIA)과 개인 절대 경로(/home/<이름> · /Users/)가 없다
//   7. 러너 스킬과 지시문 틀에 옛 말(팀원 · 팀장, 블로그의 초안)이 없다 (2026-11-21 팀 없음 결정 · 2026-12-01 글은 공개 · 비공개뿐)
//   8. AGENTS.md의 명령 표에 적은 `pnpm <스크립트>`가 package.json에 있다
//   9. 러너 스킬과 지시문 틀은 콘솔에서 고칠 수 있는 모양이다: 파일 수 · 파일 하나 · 합친 크기 · 경로(SKILL.md · references/*.md).
//      한도는 서버 SkillFiles(apps/server/src/modules/task/skill/skill-files.ts)의 값을 그대로 읽는다 (2026-11-29: 손으로 옮겨 적은
//      값이 어긋나 moida-make(14개)가 파일 수 한도(10)를 넘은 채 남았다. 저장소 판이 한도를 넘으면 콘솔 판 · 에이전트 제안을 받아들이지 못한다)
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const skillsDir = join(root, 'skills');
const problems = [];
const rel = (p) => relative(root, p);

const KEYS = new Set(['name', 'description', 'moida-where', 'moida-kinds']);
const KINDS = new Set(
  Object.keys(
    JSON.parse(readFileSync(join(root, 'apps/server/src/modules/task/task-kinds.json'), 'utf8')),
  ),
);
const TEMPLATE_SKILLS = new Set(['moida-runner']);
// 옛 말과 그 자리의 말. 블로그 글은 공개 · 비공개뿐이다 (2026-12-01): 블로그 글을 "초안"으로 부르지 않는다
const OLD_WORDS = new Map([
  ['팀원', '에이전트 · 대표'],
  ['팀장', '에이전트 · 대표'],
  ['새 초안', '새 글'],
  ['블로그 초안', '비공개 글'],
  ['고칠 초안', '고칠 글'],
  // 대표는 Moda 에이전트 (2026-12-02, docs/운영.md D15). 역할 에이전트는 없다: Moda가 자신을 나눠 띄운다 (2026-12-14)
  ['일꾼', '에이전트'],
  ['역할 에이전트', 'Moda (나눠 띄운 Moda)'],
]);
const SECRET = [/sk-ant-[A-Za-z0-9_-]{8}/, /ghp_[A-Za-z0-9]{20}/, /AKIA[0-9A-Z]{16}/];
const PERSONAL_PATH = [/\/home\/(?!user\b)[a-z][\w-]*\//, /\/Users\/[\w-]+\//];
const PNPM_BUILTINS = new Set(['run', 'install', 'exec', 'dlx', 'add', 'i', 'test']);
const SKILL_LIMITS = readFileSync(
  join(root, 'apps/server/src/modules/task/skill/skill-files.ts'),
  'utf8',
);
/** 서버 SkillFiles의 한도 하나 (FILES_MAX = 30 · FILE_MAX = 96 * 1024 모양) */
function skillLimit(name) {
  const m = new RegExp(`static readonly ${name} = (\\d+)(?: \\* (\\d+))?;`).exec(SKILL_LIMITS);
  if (!m) throw new Error(`skill-files.ts에서 ${name}을 읽지 못했어요`);
  return Number(m[1]) * (m[2] ? Number(m[2]) : 1);
}
const SKILL_FILES_MAX = skillLimit('FILES_MAX');
const SKILL_FILE_MAX = skillLimit('FILE_MAX');
const SKILL_TOTAL_MAX = skillLimit('TOTAL_MAX');
const SKILL_PATH =
  /^(SKILL\.md|evals\.yaml|CHANGELOG\.md|references\/[a-z0-9][a-z0-9._-]{0,60}\.md)$/;

function files(dir, pick) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : files(path, pick);
    return pick(name) ? [path] : [];
  });
}

function frontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) return null;
  return Object.fromEntries(
    m[1].split('\n').flatMap((line) => {
      const at = line.indexOf(':');
      return at > 0 ? [[line.slice(0, at).trim(), line.slice(at + 1).trim()]] : [];
    }),
  );
}

let descriptions = 0;
for (const name of readdirSync(skillsDir).filter((n) =>
  statSync(join(skillsDir, n)).isDirectory(),
)) {
  const dir = join(skillsDir, name);
  const skillPath = join(dir, 'SKILL.md');
  if (!existsSync(skillPath)) {
    problems.push(`${rel(dir)}: SKILL.md가 없어요`);
    continue;
  }
  const text = readFileSync(skillPath, 'utf8');
  const head = frontmatter(text);
  if (!head) {
    problems.push(`${rel(skillPath)}: 앞부분(--- … ---)이 없어요`);
    continue;
  }
  if (head.name !== name)
    problems.push(`${rel(skillPath)}: name(${head.name})이 폴더 이름과 달라요`);
  for (const key of Object.keys(head))
    if (!KEYS.has(key)) problems.push(`${rel(skillPath)}: 모르는 앞부분 칸 ${key}`);
  if (head['moida-where'] !== undefined && head['moida-where'] !== 'runner')
    problems.push(`${rel(skillPath)}: moida-where는 runner만 써요`);
  for (const kind of (head['moida-kinds'] ?? '').split(',').map((r) => r.trim()))
    if (kind !== '' && !KINDS.has(kind))
      problems.push(`${rel(skillPath)}: moida-kinds의 ${kind}은(는) 일 종류가 아니에요`);
  const description = head.description ?? '';
  descriptions += description.length;
  if (description.length < 1 || description.length > 1024)
    problems.push(`${rel(skillPath)}: description은 1~1024자 (${description.length}자)`);
  if (/[<>]/.test(description))
    problems.push(`${rel(skillPath)}: description에 < > 를 쓰지 않아요`);
  if (!TEMPLATE_SKILLS.has(name) && !description.includes('쓴다'))
    problems.push(`${rel(skillPath)}: description에 언제 쓰는지("…때 쓴다")가 없어요`);
  const lines = text.split('\n').length;
  if (lines > 500) problems.push(`${rel(skillPath)}: 500줄을 넘어요 (${lines}줄)`);

  const all = files(dir, (n) => n.endsWith('.md'));
  const joined = all.map((p) => readFileSync(p, 'utf8')).join('\n');
  for (const ref of files(join(dir, 'references'), () => true)) {
    const base = ref.slice(ref.lastIndexOf('/') + 1);
    const others = all
      .filter((p) => p !== ref)
      .map((p) => readFileSync(p, 'utf8'))
      .join('\n');
    if (!others.includes(base)) problems.push(`${rel(ref)}: 스킬 어디에서도 가리키지 않아요`);
  }
  for (const path of files(dir, () => true)) {
    const body = readFileSync(path, 'utf8');
    if (SECRET.some((re) => re.test(body))) problems.push(`${rel(path)}: 비밀값 모양이 있어요`);
    if (PERSONAL_PATH.some((re) => re.test(body)))
      problems.push(`${rel(path)}: 개인 절대 경로가 있어요`);
  }
  // 스킬의 테스트 (Moida 2 S4c, docs/운영.md 5.1): tests: 아래 "- name:" 3~10개, 테스트마다 input · done
  const evalsPath = join(dir, 'evals.yaml');
  if (existsSync(evalsPath)) {
    const evals = readFileSync(evalsPath, 'utf8');
    const count = (evals.match(/^ {2}- name: \S/gm) ?? []).length;
    if (!/^tests:\s*$/m.test(evals)) problems.push(`${rel(evalsPath)}: 맨 위에 tests: 가 없어요`);
    if (count < 3 || count > 10) problems.push(`${rel(evalsPath)}: 테스트는 3~10개 (${count}개)`);
    for (const key of ['input', 'done'])
      if ((evals.match(new RegExp(`^ {4}${key}: \\S`, 'gm')) ?? []).length !== count)
        problems.push(`${rel(evalsPath)}: 테스트마다 ${key}: 가 있어야 해요`);
  }
  if (head['moida-where'] === 'runner' || TEMPLATE_SKILLS.has(name)) {
    const sizes = files(dir, () => true).map((p) => [p, statSync(p).size]);
    if (sizes.length > SKILL_FILES_MAX)
      problems.push(
        `skills/${name}: 콘솔에서 고칠 수 있는 파일 ${SKILL_FILES_MAX}개를 넘어요 (${sizes.length}개)`,
      );
    for (const [path] of sizes)
      if (!SKILL_PATH.test(relative(dir, path)))
        problems.push(
          `${rel(path)}: 콘솔 판은 SKILL.md · evals.yaml · CHANGELOG.md · references/<이름>.md만 받아요`,
        );
    for (const [path, size] of sizes)
      if (size > SKILL_FILE_MAX)
        problems.push(
          `${rel(path)}: 콘솔에서 고칠 수 있는 ${SKILL_FILE_MAX / 1024}KB를 넘어요 (${size}바이트)`,
        );
    const total = sizes.reduce((sum, [, size]) => sum + size, 0);
    if (total > SKILL_TOTAL_MAX)
      problems.push(
        `skills/${name}: 파일을 합쳐 ${SKILL_TOTAL_MAX / 1024}KB를 넘어요 (${total}바이트)`,
      );
  }
  if (head['moida-where'] === 'runner' || TEMPLATE_SKILLS.has(name))
    for (const [word, now] of OLD_WORDS)
      if (joined.includes(word)) problems.push(`skills/${name}: 옛 말 "${word}" (${now}로 써요)`);
}
if (descriptions > 8000)
  problems.push(`skills: description을 모두 합쳐 8000자를 넘어요 (${descriptions}자)`);

// 5. 지침 문서의 상대 링크
const guides = [
  join(root, 'AGENTS.md'),
  join(root, 'CLAUDE.md'),
  ...files(join(root, 'docs'), (n) => n.endsWith('.md')),
  ...files(skillsDir, (n) => n.endsWith('.md')),
  ...files(join(root, 'apps/server/src/modules'), (n) => n === 'CLAUDE.md'),
  ...files(join(root, '.claude/rules'), (n) => n.endsWith('.md')),
  join(root, 'plugins/CLAUDE.md'),
].filter(existsSync);
for (const path of guides) {
  const body = readFileSync(path, 'utf8').replace(/```[\s\S]*?```/g, '');
  for (const [, target] of body.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^(https?:|mailto:|#|\/)/.test(target)) continue;
    const file = decodeURIComponent(target.split('#')[0]);
    if (file && !existsSync(resolve(dirname(path), file)))
      problems.push(`${rel(path)}: 없는 파일을 가리켜요 (${target})`);
  }
}

// 8. AGENTS.md 명령 표의 pnpm 스크립트
const scripts = new Set(
  Object.keys(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts),
);
const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8');
for (const [, first, second] of agents.matchAll(/`pnpm ([\w:-]+)(?: ([\w:-]+))?/g)) {
  const script = first === 'run' ? second : first;
  if (!script || PNPM_BUILTINS.has(script) || /^\d/.test(script)) continue;
  if (!scripts.has(script)) problems.push(`AGENTS.md: package.json에 없는 스크립트 pnpm ${script}`);
}

if (problems.length > 0) {
  console.error(
    `스킬 · 지침 검사 실패 (${problems.length}):\n${problems.map((p) => `  - ${p}`).join('\n')}`,
  );
  process.exit(1);
}
console.log('스킬 · 지침 검사 통과');
