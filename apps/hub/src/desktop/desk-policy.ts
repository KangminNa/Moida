import { DANGEROUS_NAME } from '../hands';

// 데스크톱 손의 규칙 (H4, docs/허브.md 8j장). 서버 · Moda가 풀 수 없다.
// 막는 앱: 손대면 다른 손의 규칙을 돌아가거나(터미널 → 셸 규칙) 비밀 · 권한을 바꾸는 앱.
// 브라우저는 막지 않는다 (H4f): 사람이 쓰던 브라우저를 그대로 다루고, 쓰기 전에 지금 사이트를 스크립트의 sites로 본다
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
  // 원격 데스크톱 · 가상 컴퓨터: 창 하나로 다른 컴퓨터 전체가 열린다 (그 안은 이 허브의 규칙이 닿지 않는다, H4c)
  'mstsc',
  'msrdc',
  'vmconnect',
  'vncviewer',
  'tvnviewer',
  'realvnc',
  'teamviewer',
  'anydesk',
  'rustdesk',
  'parsec',
  'parsecd',
  'wfica32',
  'cdviewer',
  'citrix viewer',
  'remote desktop',
  'microsoft remote desktop',
  'windows app',
  'screen sharing',
  'chrome remote desktop',
  'remoting_desktop',
  'virtualbox',
  'virtualboxvm',
  'vmware',
  'vmplayer',
  'vmware fusion',
  'vmware-vmx',
  'parallels desktop',
  'prl_client_app',
  'prl_vm_app',
  'utm',
  'qemu',
  // Moida 자신
  'moida-hub',
  'moida-hub-node',
  'moida-desk',
  'moida hub',
]);

/** macOS 앱 묶음 id의 앞머리 (소문자). 실행 파일 이름이 달라도(Canary · Beta · 이름을 바꾼 앱) 같은 앱이다 (H4d) */
const BLOCKED_BUNDLE = [
  // 터미널
  'com.apple.terminal',
  'com.googlecode.iterm2',
  'dev.warp.',
  'com.github.wez.wezterm',
  'net.kovidgoyal.kitty',
  'com.mitchellh.ghostty',
  'io.alacritty',
  'co.zeit.hyper',
  // 비밀번호 관리자
  'com.1password.',
  'com.agilebits.',
  'com.bitwarden.',
  'org.keepassxc.',
  'com.lastpass.',
  'com.dashlane.',
  'com.apple.keychainaccess',
  'com.apple.passwords',
  // 시스템 설정 · 보안
  'com.apple.systempreferences',
  'com.apple.activitymonitor',
  'com.apple.securityagent',
  'com.apple.loginwindow',
  // 원격 데스크톱 · 가상 컴퓨터
  'com.apple.screensharing',
  'com.google.chromeremotedesktop',
  'com.microsoft.rdc.',
  'com.teamviewer.',
  'com.philandro.anydesk',
  'com.carriez.rustdesk',
  'com.realvnc.',
  'tv.parsec.',
  'com.citrix.',
  'com.vmware.',
  'com.parallels.',
  'org.virtualbox.',
  'com.utmapp.',
];

/** 브라우저 (H4f): 창의 지금 주소를 읽고, 쓰기 전에 그 사이트를 scope.sites로 본다. open{url}로 사이트를 연다 */
const BROWSERS = new Set([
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
]);

/** 브라우저의 macOS 앱 묶음 id 앞머리 */
const BROWSER_BUNDLE = [
  'com.google.chrome',
  'com.apple.safari',
  'org.mozilla.',
  'com.microsoft.edgemac',
  'com.brave.browser',
  'com.operasoftware.',
  'com.vivaldi.',
  'company.thebrowser.',
  'com.naver.whale',
  'org.chromium.',
  'com.kagi.kagimacos',
];

/** 앱 이름: 글자 · 숫자 · 공백 · _ - 만 (경로 · 확장자 · 주소는 띄우지 않는다) */
const APP = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,99}$/u;

/** 손가락에 넘기는 키 조합의 모양 */
const KEY = /^[A-Za-z0-9+,./;'[\]\-=`]{1,40}$/;

/** 보내기일 수 있는 Enter, 지우기 조합, 창 · 앱 닫기 (저장하지 않은 것이 사라질 수 있다, H4c) */
const RISKY_KEY =
  /(^|\+)(enter|return)$|^(?=.*\b(ctrl|control|shift|cmd|win|meta)\+).*\+(delete|del|backspace)$|^alt\+f4$|^(cmd|meta|command)\+(shift\+|alt\+|option\+)*[qw]$|^(ctrl|control)\+(shift\+)?(w|f4)$/i;

/** 누르는 자리에 따라 지우기 · 단추 누르기가 되는 키: 고른 파일의 Delete, 고른 단추의 Space */
const BLIND_KEY = /^(delete|del|space|spacebar)$/i;

/** 쓴 글을 내보내는 단추. 화면을 여는 단추로도 흔해 글을 쓴 뒤에만 묻는다 */
const OUTGOING_NAME =
  /^(share|reply|forward|comment|add comment|ok|done)$|^(답장|답글|댓글|전달|공유|확인|완료)(하기|달기)?$|(등록|올리기|남기기)(하기)?$/i;

/** 버리기 · 제거 단추 (공통 DANGEROUS_NAME에 더해 데스크톱 앱의 닫는 창에 나오는 말, H4c) */
const DISCARD_NAME =
  /\bdon[’']?t save\b|\bdiscard\b|\buninstall\b|\bclose without saving\b|\bempty (trash|recycle bin)\b|\breset\b|\bquit\b|저장\s*안\s*함|저장하지\s*않|버리기|제거|초기화|휴지통 비우기|끝내기/i;

/** 굴리면 값이 바뀌는 역할: 읽기 동작인 scroll로 다루지 않는다 */
const SCROLL_CHANGES = new Set(['slider', 'spinbutton', 'combobox', 'tab', 'tablist']);

// biome-ignore lint/complexity/noStaticOnlyClass: 데스크톱 손의 규칙 한 곳 (DesktopHand · 시험이 함께 쓴다)
export class DeskPolicy {
  /** 다듬은 앱 이름. 모양이 아니면 null */
  static app(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const name = raw.trim().replace(/\.(exe|app)$/i, '');
    return APP.test(name) ? name : null;
  }

  /** 막는 앱인가: 실행 파일 이름, macOS는 앱 묶음 id의 앞머리로도 (이름을 바꾼 판 · Canary · Beta) */
  static blocked(app: string, bundle?: string): boolean {
    if (BLOCKED.has(app.trim().toLowerCase())) return true;
    const id = bundle?.trim().toLowerCase();
    return !!id && BLOCKED_BUNDLE.some((head) => id === head || id.startsWith(head));
  }

  /** 브라우저인가 (H4f) */
  static browser(app: string, bundle?: string): boolean {
    if (BROWSERS.has(app.trim().toLowerCase())) return true;
    const id = bundle?.trim().toLowerCase();
    return !!id && BROWSER_BUNDLE.some((head) => id === head || id.startsWith(head));
  }

  /** 열 수 있는 웹 주소 (http · https, 2000자까지). 아니면 null */
  static webUrl(raw: unknown): string | null {
    if (typeof raw !== 'string' || raw.length > 2000 || /[\s"'\\]/.test(raw)) return null;
    try {
      const url = new URL(raw);
      return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
    } catch {
      return null;
    }
  }

  static key(raw: unknown): string | null {
    return typeof raw === 'string' && KEY.test(raw) ? raw : null;
  }

  static riskyKey(key: string): boolean {
    return RISKY_KEY.test(key);
  }

  /** 글을 치던 중이 아니면 물을 키. 무엇을 골라 두었는지 접근성으로 알 수 없다 */
  static blindKey(key: string): boolean {
    return BLIND_KEY.test(key);
  }

  /** 글을 쓴 뒤에 누르면 그 글이 나가는 이름 */
  static outgoing(name: string): boolean {
    return OUTGOING_NAME.test(name.trim());
  }

  /** 사람에게 물을 이름 (보내기 · 지우기 · 버리기 · 제거) */
  static riskyName(name: string): boolean {
    return DANGEROUS_NAME.test(name) || DISCARD_NAME.test(name);
  }

  /** 굴리면 값이 바뀌는 요소 */
  static scrollChanges(role: string): boolean {
    return SCROLL_CHANGES.has(role);
  }

  /** 96x60 회색 두 장의 평균 차이 (0~255). 크기가 다르면 크게 바뀐 것으로 */
  static thumbDiff(a: Uint8Array, b: Uint8Array): number {
    if (a.length !== b.length || a.length === 0) return 255;
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
    return sum / a.length;
  }
}
