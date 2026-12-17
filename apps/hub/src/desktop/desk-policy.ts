// 데스크톱 손의 규칙 (H4, docs/허브.md 8j장). 서버 · Moda가 풀 수 없다.
// 막는 앱: 손대면 다른 손의 규칙을 돌아가거나(터미널 → 셸 규칙, 브라우저 → 사이트 권한) 비밀 · 권한을 바꾸는 앱.
// 확인 키: 보내기 · 지우기일 수 있는 키는 그 컴퓨터의 사람이 눌러야 한다 (원칙 7)

/** 앱 이름(Windows · macOS 모두 실행 파일 이름, 소문자로 견준다) */
const BLOCKED = new Set([
  // 터미널: 셸 손(ShellPolicy)을 쓴다
  'cmd',
  'powershell',
  'powershell_ise',
  'pwsh',
  'windowsterminal',
  'wt',
  'conhost',
  'openconsole',
  'wsl',
  'wslhost',
  'bash',
  'mintty',
  'alacritty',
  'wezterm',
  'wezterm-gui',
  'warp',
  'hyper',
  'tabby',
  'kitty',
  'ghostty',
  'terminal',
  'iterm2',
  // 브라우저: 브라우저 손(사이트 권한)을 쓴다
  'chrome',
  'msedge',
  'firefox',
  'whale',
  'brave',
  'opera',
  'vivaldi',
  'iexplore',
  'safari',
  'arc',
  'google chrome',
  'microsoft edge',
  'brave browser',
  'chromium',
  'firefox nightly',
  'orion',
  // 비밀번호 관리자
  '1password',
  'bitwarden',
  'keepass',
  'keepassxc',
  'lastpass',
  'dashlane',
  'enpass',
  'nordpass',
  'keeper',
  'keychain access',
  'passwords',
  // 시스템 설정 · 권한 · 보안
  'systemsettings',
  'system settings',
  'system preferences',
  'control',
  'mmc',
  'regedit',
  'taskmgr',
  'secpol',
  'gpedit',
  'credentialuibroker',
  'consent',
  'lockapp',
  'logonui',
  'securityhealthsystray',
  'activity monitor',
  'securityagent',
  'loginwindow',
  'coreservicesuiagent',
  // Moida 자신
  'moida-hub',
  'moida-hub-node',
  'moida-desk',
  'moida hub',
]);

/** 앱 이름: 글자 · 숫자 · 공백 · _ - 만 (경로 · 확장자 · 주소는 띄우지 않는다) */
const APP = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,99}$/u;

/** 손가락에 넘기는 키 조합의 모양 */
const KEY = /^[A-Za-z0-9+,./;'[\]\-=`]{1,40}$/;

/** 보내기일 수 있는 Enter, 지우기 조합 */
const RISKY_KEY =
  /(^|\+)(enter|return)$|^(?=.*\b(ctrl|control|shift|cmd|win|meta)\+).*\+(delete|del|backspace)$/i;

// biome-ignore lint/complexity/noStaticOnlyClass: 데스크톱 손의 규칙 한 곳 (DesktopHand · 시험이 함께 쓴다)
export class DeskPolicy {
  /** 다듬은 앱 이름. 모양이 아니면 null */
  static app(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const name = raw.trim().replace(/\.(exe|app)$/i, '');
    return APP.test(name) ? name : null;
  }

  static blocked(app: string): boolean {
    return BLOCKED.has(app.trim().toLowerCase());
  }

  static key(raw: unknown): string | null {
    return typeof raw === 'string' && KEY.test(raw) ? raw : null;
  }

  static riskyKey(key: string): boolean {
    return RISKY_KEY.test(key);
  }

  /** 96x60 회색 두 장의 평균 차이 (0~255). 크기가 다르면 크게 바뀐 것으로 */
  static thumbDiff(a: Uint8Array, b: Uint8Array): number {
    if (a.length !== b.length || a.length === 0) return 255;
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
    return sum / a.length;
  }
}
