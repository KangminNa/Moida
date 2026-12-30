import { ObeyedPaths } from '../files/obeyed-paths';
import { GUARD_DIRS } from './fence-place';
import type { ShellWords } from './shell-words';

// 묻지 않는 git (docs/허브.md 8f장): 이 컴퓨터의 저장소 안에서 끝나고 되돌릴 수 있는 것. 보기는 ShellView에 있다.
// 올리기 · 지우기 · 고친 것을 버리기 · 설정 바꾸기 · 다른 프로그램을 부르는 옵션(--upload-pack · rebase --exec)은 적지 않아 묻는다

/** 브랜치 · 커밋 · 원격의 이름. 주소(:)와 다른 폴더(/ · ..)로 시작하는 것은 아니다 */
const NAME = /^(-|[\w@][\w@./^~{}+-]*)$/;

interface Form {
  readonly flags: RegExp;
  /** 값을 다음 말로 받는 옵션 */
  readonly valued?: RegExp;
  /** 나머지 말: 이름 · 폴더 안의 경로 · 아무 말이나 */
  readonly rest: 'name' | 'near' | 'any' | 'none';
}

const STEPS = /^--(abort|continue|skip|quit|no-edit|autostash)$/;
const FORMS: Readonly<Record<string, Form>> = {
  add: { flags: /^(--|-[AuvNf]|--(all|update|verbose|intent-to-add))$/, rest: 'near' },
  commit: {
    flags:
      /^(--|-[aqsv]+|--(amend|no-edit|allow-empty|signoff|all|quiet)|--(message|fixup)=.*|-[aqs]*F-)$/s,
    valued: /^-[aqs]*m$/,
    rest: 'any',
  },
  fetch: {
    flags: /^(-[aptqv]+|--(all|prune|tags|no-tags|unshallow|quiet|depth=\d+|deepen=\d+))$/,
    rest: 'name',
  },
  pull: {
    flags: /^(-[pqrv]+|--(ff|ff-only|no-ff|rebase|no-rebase|autostash|no-edit|prune|tags|quiet))$/,
    rest: 'name',
  },
  merge: {
    flags: /^(-q|--(ff|ff-only|no-ff|squash|no-commit|abort|continue|no-edit|quiet))$/,
    valued: /^-m$/,
    rest: 'name',
  },
  rebase: { flags: new RegExp(`${STEPS.source}|^--onto$`), rest: 'name' },
  'cherry-pick': { flags: new RegExp(`${STEPS.source}|^-[xn]$`), rest: 'name' },
  revert: { flags: new RegExp(`${STEPS.source}|^-n$`), rest: 'name' },
  switch: { flags: /^(-[cdtq]|--(create|detach|track|quiet))$/, rest: 'name' },
  reset: { flags: /^(--|-q|--(soft|mixed|quiet))$/, rest: 'any' },
  tag: { flags: /^(-[al]|-n\d*|--(list|annotate|sort=[\w:-]+))$/, valued: /^-m$/, rest: 'name' },
  blame: { flags: /^(--|-[wMC]+|-L.+)$/, valued: /^-L$/, rest: 'near' },
  shortlog: { flags: /^-[sne]+$/, rest: 'name' },
  describe: { flags: /^--(tags|always|dirty|long|all|abbrev=\d+)$/, rest: 'name' },
  reflog: { flags: /^-(n?\d+)$/, rest: 'none' },
  'merge-base': { flags: /^--(is-ancestor|all|fork-point)$/, rest: 'name' },
  'rev-list': { flags: /^(--(count|left-right|all|max-count=\d+)|-n?\d+)$/, rest: 'name' },
  'ls-tree': { flags: /^(-[rdtlz]+|--(name-only|full-tree|long))$/, rest: 'name' },
  'ls-remote': { flags: /^--(heads|tags|exit-code|quiet)$/, rest: 'name' },
  init: { flags: /^-q$/, valued: /^-b$/, rest: 'near' },
  mv: { flags: /^-[kv]$/, rest: 'near' },
};
const STASH: Readonly<Record<string, Form>> = {
  push: { flags: /^(--|-[ukq]|--(include-untracked|keep-index))$/, valued: /^-m$/, rest: 'near' },
  list: { flags: /^--oneline$/, rest: 'none' },
  show: { flags: /^(-p|--stat)$/, rest: 'name' },
  pop: { flags: /^(-q|--index)$/, rest: 'name' },
  apply: { flags: /^(-q|--index)$/, rest: 'name' },
};
const RESTORE: Form = { flags: /^(--|-S|--staged)$/, rest: 'near' };
const CLONE: Form = {
  flags: /^(-q|--(quiet|single-branch|depth=\d+|branch=[\w./-]+))$/,
  valued: /^(--depth|--branch|-b)$/,
  rest: 'near',
};
/** 받아 올 곳: 주소에 읽은 것을 실어 보낼 수 없게 아는 곳만 */
const HOSTS =
  /^(https:\/\/|git@)(github\.com|gitlab\.com|bitbucket\.org)[/:][\w.-]+(\/[\w.-]+)+\/?$/;

/** 받아 둔 것을 도구가 그대로 따르는 폴더인가 (.claude · .husky · .git/hooks). 폴더를 적지 않으면 주소의 이름이 된다 */
function obeyed(place: string): boolean {
  const guards: readonly string[] = GUARD_DIRS;
  const parts = place.split(/[/\\]/).map((part) => ObeyedPaths.plain(part));
  return ObeyedPaths.any(place.replaceAll('\\', '/')) || parts.some((p) => guards.includes(p));
}

function fits(args: readonly string[], form: Form, words: ShellWords): boolean {
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (
      form.valued?.test(a) ||
      (form === FORMS.commit && /^-[aqs]*F$/.test(a) && args[i + 1] === '-')
    )
      i += 1;
    else if (a.startsWith('-') && a !== '-') {
      if (!form.flags.test(a)) return false;
    } else if (form.rest === 'none') return false;
    else if (form.rest === 'name' && !NAME.test(a)) return false;
    else if (form.rest === 'near' && !words.near(a)) return false;
  }
  return true;
}

/** 묻지 않아도 되는 git 명령인가 (args는 git 뒤의 말) */
export function gitCommand([sub = '', ...rest]: readonly string[], words: ShellWords): boolean {
  switch (sub) {
    case 'stash': {
      const named = rest[0] !== undefined && !rest[0].startsWith('-');
      const form = STASH[named ? (rest[0] as string) : 'push'];
      return !!form && fits(named ? rest.slice(1) : rest, form, words);
    }
    // 이름 하나만 오면 브랜치인지 고친 파일을 버리는 것인지 알 수 없다
    case 'checkout':
      return rest[0] === '-b' && fits(rest.slice(1), { flags: /^--track$/, rest: 'name' }, words);
    case 'restore':
      return rest.some((a) => a === '-S' || a === '--staged') && fits(rest, RESTORE, words);
    case 'remote':
      return rest.length === 0 || rest[0] === '-v' || rest[0] === 'get-url';
    case 'worktree':
      return rest[0] === 'list';
    case 'config':
      return rest[0] === '--get' && rest.length === 2 && /^[\w.-]+$/.test(rest[1] as string);
    case 'clone': {
      const url = rest.find((a) => HOSTS.test(a));
      if (!url || rest.some((a) => a !== url && obeyed(a))) return false;
      if (obeyed(url.replace(/(\.git)?\/?$/, '').replace(/^.*[/:]/, ''))) return false;
      return fits(rest.toSpliced(rest.indexOf(url), 1), CLONE, words);
    }
    case 'grep': {
      const flags = /^(--|-[niIlLcwEFPhHpWv]+|-[ABCm]\d+|--(cached|untracked|name-only|count))$/;
      return words.only(rest, flags, true);
    }
    default: {
      const form = Object.hasOwn(FORMS, sub) ? FORMS[sub] : undefined;
      return !!form && fits(rest, form, words);
    }
  }
}
