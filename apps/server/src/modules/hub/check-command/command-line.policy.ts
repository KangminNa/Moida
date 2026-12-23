import { RuleViolation } from '../../platform';

// 테스트 명령 한 줄 → 실행할 낱말들 (O4c 2026-12-23, docs/허브.md 5u). 앱은 셸을 거치지 않으므로 셸만 아는 글자는 받지 않는다.
// 지우기 · 원격 · 관리자 권한 같은 명령은 저장할 때 막고, 돌리기 직전에 앱의 ShellPolicy가 더 꼼꼼히 다시 본다. 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳
export class CommandLine {
  private static readonly WORDS_MAX = 60;
  private static readonly NEVER = new Set(
    (
      'sudo su doas runas pkexec rm rmdir del erase rd shred dd mkfs format diskutil kill killall pkill taskkill ' +
      'shutdown reboot halt ssh scp sftp rsync nc ncat netcat telnet ftp'
    ).split(' '),
  );
  private static readonly SHELLS = /^(sh|bash|zsh|fish|dash|cmd|powershell|pwsh)$/;

  /** 빈 글이면 null. 못 쓰는 명령이면 422 command_not_allowed */
  static argv(text: string): string[] | null {
    const words = CommandLine.words(text.trim());
    if (words.length === 0) return null;
    if (words.length > CommandLine.WORDS_MAX)
      throw CommandLine.no(`명령은 낱말 ${CommandLine.WORDS_MAX}개까지예요`);
    const first = words[0] ?? '';
    if (/^[A-Za-z_]\w*=/.test(first))
      throw CommandLine.no(
        '환경 변수는 앞에 붙일 수 없어요. package.json의 스크립트에 넣어 주세요',
      );
    const name = (first.replace(/\\/g, '/').split('/').at(-1) ?? '')
      .replace(/\.(exe|cmd|bat|com|ps1)$/i, '')
      .toLowerCase();
    const inline = CommandLine.SHELLS.test(name) && words.some((w) => /^[-/][a-z]*[ck]/i.test(w));
    const outward =
      (name === 'git' && ['push', 'clean', 'reset'].includes(words[1] ?? '')) ||
      words.slice(1).includes('publish');
    if (CommandLine.NEVER.has(name) || inline || outward)
      throw CommandLine.no(`테스트로 돌리지 않는 명령이에요: ${words.slice(0, 2).join(' ')}`);
    return words;
  }

  /** 빈칸으로 나누고 따옴표 안은 한 낱말로. 역슬래시는 Windows 경로라 그대로 둔다 */
  private static words(text: string): string[] {
    const words: string[] = [];
    let word: string | null = null;
    let quote: string | null = null;
    for (const ch of text) {
      if (quote !== null) {
        if (ch === quote) quote = null;
        else word = (word ?? '') + ch;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        word ??= '';
      } else if (/[&|;<>`$()\r\n]/.test(ch)) {
        throw CommandLine.no(
          `쓸 수 없는 글자가 있어요 (${/\s/.test(ch) ? '줄바꿈' : ch}). 명령이 여럿이면 package.json의 스크립트로 묶어 주세요`,
        );
      } else if (/\s/.test(ch)) {
        if (word !== null) words.push(word);
        word = null;
      } else word = (word ?? '') + ch;
    }
    if (quote !== null) throw CommandLine.no('닫지 않은 따옴표가 있어요');
    if (word !== null) words.push(word);
    return words;
  }

  private static no(message: string): RuleViolation {
    return new RuleViolation(message).because('command_not_allowed');
  }
}
