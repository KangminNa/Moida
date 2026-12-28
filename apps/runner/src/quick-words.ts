/** 정해 둔 말이 고른 명령. args가 null이면 그 OS에서는 모른다 (빠른 모델에게) */
export interface QuickWord {
  readonly name: 'app_open' | 'web_open' | 'folder_list';
  /** 답에 쓸 이름 (사람이 부른 말) */
  readonly label: string;
  readonly args: (os: string) => Readonly<Record<string, string>> | null;
}

/** 앱 하나: 부르는 말들 · Windows 실행 파일 이름 · macOS 앱 이름 (모르면 null) */
type AppNames = readonly [words: readonly string[], windows: string | null, macos: string | null];

// 바로 실행 (2026-12-25, docs/허브.md 5e장): 뜻이 분명한 말은 AI 없이 명령 책의 명령으로 바꾼다.
// 문장 전체가 맞을 때만 고른다: 두 동작("열고 …") · 하지 말라는 말 · 모르는 이름은 null이고, 그때는 빠른 모델이나 Moda가 본다.
// 여는 것과 폴더 목록 보기만 있다. 보내기 · 지우기 · 결제 · 쓰기는 넣지 않는다. 권한 · 막는 앱은 서버와 앱이 그대로 본다
const APPS: readonly AppNames[] = [
  [['크롬', '구글 크롬', 'chrome', 'google chrome'], 'chrome', 'Google Chrome'],
  [['엣지', '마이크로소프트 엣지', 'edge', 'microsoft edge'], 'msedge', 'Microsoft Edge'],
  [['사파리', 'safari'], null, 'Safari'],
  [['웨일', '네이버 웨일', 'whale'], 'whale', 'Whale'],
  [['파이어폭스', 'firefox'], 'firefox', 'Firefox'],
  [['카톡', '카카오톡', 'kakaotalk'], 'KakaoTalk', 'KakaoTalk'],
  [['슬랙', 'slack'], 'slack', 'Slack'],
  [['디스코드', 'discord'], 'Discord', 'Discord'],
  [['텔레그램', 'telegram'], 'Telegram', 'Telegram'],
  [['노션', 'notion'], 'Notion', 'Notion'],
  [['피그마', 'figma'], 'Figma', 'Figma'],
  [['엑셀', 'excel'], 'excel', 'Microsoft Excel'],
  [['워드', 'word'], 'winword', 'Microsoft Word'],
  [['파워포인트', '피피티', 'powerpoint'], 'powerpnt', 'Microsoft PowerPoint'],
  [['메모장', 'notepad'], 'notepad', null],
  [['그림판'], 'mspaint', null],
  [['메모', '메모 앱', 'notes'], null, 'Notes'],
  [['계산기', 'calculator'], null, 'Calculator'],
  [['캘린더', '달력', 'calendar'], null, 'Calendar'],
];
const FOLDERS: Readonly<Record<string, string>> = {
  다운로드: '~/Downloads',
  downloads: '~/Downloads',
  문서: '~/Documents',
  documents: '~/Documents',
  '바탕 화면': '~/Desktop',
  바탕화면: '~/Desktop',
  desktop: '~/Desktop',
};
const PLEASE = '(?:\\s?(?:줘|줘요|줄래|줄래요|주세요|주실래요|봐|봐줘))?';
const OPEN = new RegExp(
  `^(.+?)\\s?(?:좀\\s?)?(?:(?:열어|켜|띄워)${PLEASE}|실행(?:\\s?(?:해|시켜)${PLEASE})?)$`,
);
const OPEN_EN = /^(?:please )?open (?:up )?(.+?)(?: please)?$/i;
const LIST = new RegExp(
  `^(?:내\\s)?(.+?)\\s?폴더(?:를|에)?\\s?(?:좀\\s?)?(?:보여${PLEASE}|목록(?:\\s?보여${PLEASE})?|뭐\\s?있어|뭐\\s?있지)$`,
);
/** 프로토콜 없이 적은 주소로 볼 끝말. 파일 이름(readme.md · 앱.app)과 헷갈리는 것은 넣지 않는다 */
const SITE =
  /^(https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|net|org|kr|io|ai|dev|co))((?::\d{2,5})?(?:[/?#][^\s@"'\\가-힣]*)?)$/i;

// biome-ignore lint/complexity/noStaticOnlyClass: 말을 명령으로 바꾸는 규칙 한 곳
export class QuickWords {
  private static readonly TEXT_MAX = 200;

  /** 부르는 말이나 다른 OS의 이름으로 적은 앱을 그 OS의 이름으로. 모르는 앱은 적은 그대로, 그 OS에 없으면 null */
  static appName(raw: string, os: string): string | null {
    const q = raw.trim().toLowerCase();
    const known = APPS.find(
      ([words, windows, macos]) =>
        words.includes(q) || [windows, macos].some((n) => n?.toLowerCase() === q),
    );
    if (!known) return raw.trim() || null;
    return os === 'windows' ? known[1] : os === 'macos' ? known[2] : raw.trim();
  }

  static match(raw: string): QuickWord | null {
    if (raw.length > QuickWords.TEXT_MAX || /[\r\n]/.test(raw.trim())) return null;
    const text = raw
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/[.!?~]+$/, '')
      .trim();
    const list = LIST.exec(text)?.[1];
    if (list !== undefined) return QuickWords.folder(list);
    const what = (OPEN.exec(text) ?? OPEN_EN.exec(text))?.[1];
    if (what === undefined) return null;
    // "크롬을" · "슬랙 앱을": 그대로 찾아 보고, 없으면 조사와 "앱"을 떼고 찾는다
    const bare = what.replace(/(?:을|를)$/, '').trim();
    return (
      QuickWords.app(what) ??
      QuickWords.app(bare) ??
      QuickWords.app(bare.replace(/\s?(?:앱|프로그램|브라우저)$/, '')) ??
      QuickWords.site(bare)
    );
  }

  private static folder(name: string): QuickWord | null {
    const path = Object.hasOwn(FOLDERS, name.toLowerCase()) ? FOLDERS[name.toLowerCase()] : null;
    return path ? { name: 'folder_list', label: `${name} 폴더`, args: () => ({ path }) } : null;
  }

  private static app(name: string): QuickWord | null {
    const found = APPS.find(([words]) => words.includes(name.toLowerCase()));
    if (!found) return null;
    const [, windows, macos] = found;
    return {
      name: 'app_open',
      label: name,
      args: (os) => {
        const app = os === 'windows' ? windows : os === 'macos' ? macos : null;
        return app ? { app } : null;
      },
    };
  }

  private static site(raw: string): QuickWord | null {
    const [, scheme, host, rest] = SITE.exec(raw) ?? [];
    if (!host) return null;
    const url = `${(scheme ?? 'https://').toLowerCase()}${host.toLowerCase()}${rest ?? ''}`;
    return {
      name: 'web_open',
      label: host.toLowerCase(),
      args: (os) => {
        const browser = os === 'windows' ? 'chrome' : os === 'macos' ? 'Google Chrome' : null;
        return browser ? { url, browser } : null;
      },
    };
  }
}
