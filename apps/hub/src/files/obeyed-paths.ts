// git과 AI 도구가 그대로 따르는 설정, 터미널 · 로그인이 저절로 돌리는 파일의 자리 (docs/허브.md 8f장). 고치면 다음 git · 다음 일이
// 그 안의 명령을 돌린다: 파일 쓰기 권한이 명령 실행이 되지 않게 파일 손은 여기에 쓰지 않는다 (만들기 · 옮기기 · 받기 모두, FilePaths.check).
// 사람이 쓰는 코드 화면 · 사본 만들기는 .git만 같은 규칙으로 막는다.
// .github · .gitignore · .gitattributes · package.json · .husky · .vscode · .mcp.json은 막지 않는다:
// 앱과 앱이 띄우는 AI CLI가 저절로 돌리지 않고, 사람이 변경 탭에서 본다

/** 이 이름의 폴더는 그 아래까지 */
const AI_DIRS = new Set(['.claude', '.gemini', '.codex']);
/** 집 폴더의 설정 파일. .gitconfig-work처럼 나눠 불러오는 것도 */
const OWN_FILE = /^\.(gitconfig([-_.].*)?|claude\.json)$/;
/** 집 폴더에서 셸이 켜질 때 · 로그인할 때 저절로 도는 것 (폴더면 그 아래까지) */
const STARTUP = new RegExp(
  `^(${[
    '\\.(bashrc|bash_profile|bash_login|bash_logout|bash_aliases|profile)',
    '\\.(zshrc|zshenv|zprofile|zlogin|zlogout|oh-my-zsh)',
    '\\.(xprofile|xsession|xsessionrc|xinitrc)',
    '\\.config/(fish|autostart|systemd|powershell|environment\\.d)',
    'library/launchagents',
    '(onedrive[^/]*/)?documents/(windows)?powershell',
    'appdata/roaming/microsoft/windows/start menu',
  ].join('|')})(/|$)`,
);

// biome-ignore lint/complexity/noStaticOnlyClass: 이름 규칙 한 곳. 파일 손 · 코드 화면 · 사본 만들기가 함께 쓴다
export class ObeyedPaths {
  /** 집 폴더에서 그대로 따르는 자리. 이 자리나 위 폴더가 링크면 본체도 같은 자리다 (~/.zshrc → ~/dotfiles/zshrc) */
  static readonly HOME: readonly string[] = [
    ...['.gitconfig', '.claude.json', '.config/git', '.claude', '.gemini', '.codex'],
    ...['.bashrc', '.bash_profile', '.bash_login', '.bash_logout', '.bash_aliases', '.profile'],
    ...['.zshrc', '.zshenv', '.zprofile', '.zlogin', '.zlogout', '.oh-my-zsh'],
    ...['.xprofile', '.xsession', '.xsessionrc', '.xinitrc'],
    ...['.config/fish', '.config/autostart', '.config/systemd', '.config/powershell'],
    ...['.config/environment.d', 'Library/LaunchAgents'],
    ...['Documents/PowerShell', 'Documents/WindowsPowerShell'],
    'AppData/Roaming/Microsoft/Windows/Start Menu',
  ];

  /** 안의 것 하나하나를 링크로 두기도 하는 폴더 (.claude/skills/one → .agents/skills/one) */
  static readonly SHELVES: readonly string[] = [
    '.claude/skills',
    '.claude/hooks',
    '.claude/commands',
    '.claude/agents',
  ];

  /** 링크로 다른 자리에 둘 수 있는 설정. 본체에 쓰는 것도 설정을 고치는 것이다 (.claude → tools/ai) */
  static readonly LINKED: readonly string[] = [
    '.claude',
    '.claude/settings.json',
    '.claude/settings.local.json',
    '.gemini',
    '.gemini/settings.json',
    '.codex',
    '.codex/config.toml',
    '.codex/hooks.json',
    ...ObeyedPaths.SHELVES,
  ];

  /** 저장소의 설정 · 훅 (.git 폴더, 사본의 .git 파일) */
  static git(path: string): boolean {
    return path.split('/').some((part) => ObeyedPaths.plain(part) === '.git');
  }

  /** git이나 AI 도구의 설정. 도구가 사본을 두는 .claude/worktrees 아래는 그 안의 이름으로 본다 */
  static any(path: string): boolean {
    const parts = path.split('/').map((part) => ObeyedPaths.plain(part));
    return parts.some(
      (part, i) =>
        part === '.git' ||
        OWN_FILE.test(part) ||
        (part === '.config' && parts[i + 1] === 'git') ||
        (AI_DIRS.has(part) && parts[i + 1] !== 'worktrees'),
    );
  }

  /** 집 폴더의 셸 시작 파일 · 로그인할 때 도는 폴더. 저장소에 모아 둔 사본(dotfiles)은 아니다 */
  static startup(path: string, home: string): boolean {
    const plain = (p: string) => p.split('/').map(ObeyedPaths.plain).join('/');
    const [at, base] = [plain(path), `${plain(home)}/`];
    return at.startsWith(base) && STARTUP.test(at.slice(base.length));
  }

  /**
   * 그대로 따르는 자리를 품은 폴더인가. 통째로 옮기면 안의 이름을 보지 않고 그 자리가 생기거나 비므로 옮기지 않는다:
   * 어디든 .config, 집 폴더의 Library · Documents · AppData, 집 폴더와 그 위
   */
  static holds(path: string, home: string): boolean {
    const plain = (p: string) => p.split('/').map(ObeyedPaths.plain).join('/');
    const [at, base] = [plain(path).replace(/\/$/, ''), plain(home)];
    if (at.endsWith('/.config') || `${base}/`.startsWith(`${at}/`)) return true;
    if (!at.startsWith(`${base}/`)) return false;
    const rest = at.slice(base.length + 1).replace(/^onedrive[^/]*(\/|$)/, '');
    return rest === '' || ObeyedPaths.HOME.some((p) => p.toLowerCase().startsWith(`${rest}/`));
  }

  /** 파일 시스템이 같은 이름으로 여는 것을 하나로: 대소문자 · 안 보이는 글자(macOS) · 스트림, 끝의 점과 빈칸, 짧은 이름(Windows) */
  static plain(part: string): string {
    const name = part
      .normalize('NFKC')
      .replace(/\p{Default_Ignorable_Code_Point}/gu, '')
      .replace(/:.*$/s, '')
      .replace(/[. ]+$/, '')
      .toLowerCase();
    return /^(git|claude|gemini|codex)~\d+$/.test(name) ? `.${name.replace(/~\d+$/, '')}` : name;
  }
}
