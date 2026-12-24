import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ObeyedPaths } from './obeyed-paths';

// git · AI 도구 · 셸이 그대로 따르는 자리의 이름 규칙

const each = (paths: readonly string[], is: (path: string) => boolean, want: boolean) => {
  for (const path of paths) assert.equal(is(path), want, JSON.stringify(path));
};

test('git과 AI 도구의 설정은 파일 시스템이 같은 이름으로 여는 것까지 알아본다', () => {
  each(
    [
      '/w/app/.git',
      '/w/app/.git/config',
      '/w/app/.git/hooks/post-commit',
      '/w/app/.GIT/config',
      '/w/app/.git./config',
      '/w/app/.git /config',
      '/w/app/.git::$INDEX_ALLOCATION/config',
      '/w/app/GIT~1/config',
      '/w/app/.g\u200cit/config',
      '/w/app/.claude/settings.json',
      '/w/app/.Claude/settings.local.json',
      '/w/app/CLAUDE~1/settings.json',
      '/w/app/.claude/worktrees/one/.claude/settings.json',
      '/w/app/.claude/worktrees/one/.git',
      '/w/app/.gemini/settings.json',
      '/w/app/.codex/config.toml',
      '/home/me/.gitconfig',
      '/home/me/.gitconfig-work',
      '/home/me/.gitconfig.local',
      '/home/me/.claude.json',
      '/home/me/.config/git/config',
    ],
    ObeyedPaths.any,
    true,
  );
  each(
    [
      '/w/app/.gitignore',
      '/w/app/.gitattributes',
      '/w/app/.github/workflows/ci.yml',
      '/w/app/package.json',
      '/w/app/.vscode/settings.json',
      '/w/app/CLAUDE.md',
      '/w/app/.claude/worktrees/one/src/a.ts',
      '/w/git/config',
      '/w/claude/settings.json',
      '/home/me/.config/app/config',
    ],
    ObeyedPaths.any,
    false,
  );
  // 사람이 쓰는 코드 화면은 저장소의 설정만 막는다
  each(['.git/config', 'sub/.GIT', 'GIT~1/hooks/x'], ObeyedPaths.git, true);
  each(['.claude/settings.json', '.gitignore', 'src/git.ts'], ObeyedPaths.git, false);
});

test('집 폴더의 셸 시작 파일과 로그인할 때 도는 폴더. 저장소에 모아 둔 것은 아니다', () => {
  const at = (home: string) => (path: string) => ObeyedPaths.startup(path, home);
  each(
    [
      '/Users/me/.zshrc',
      '/Users/me/.ZSHRC',
      '/Users/me/.bash_profile',
      '/Users/me/.bash_aliases',
      '/Users/me/.xprofile',
      '/Users/me/.oh-my-zsh/custom/a.zsh',
      '/Users/me/.config/powershell/profile.ps1',
      '/Users/me/.config/environment.d/a.conf',
      '/Users/me/OneDrive - Work/Documents/PowerShell/profile.ps1',
      '/Users/me/.config/fish/config.fish',
      '/Users/me/.config/autostart/a.desktop',
      '/Users/me/Library/LaunchAgents/a.plist',
    ],
    at('/Users/me'),
    true,
  );
  each(
    [
      '/Users/me/.zsh_history',
      '/Users/me/code/dotfiles/.zshrc',
      '/Users/me/Library/Notes/a.txt',
      '/Users/me2/.zshrc',
      '/Users/me',
    ],
    at('/Users/me'),
    false,
  );
  const start = 'C:/Users/me/AppData/Roaming/Microsoft/Windows/Start Menu/Programs/Startup/a.cmd';
  each(
    [start, 'c:/users/ME/Documents/PowerShell/Microsoft.PowerShell_profile.ps1'],
    at('C:/Users/me'),
    true,
  );
});

test('그대로 따르는 자리를 품은 폴더: 어디든 .config, 집 폴더의 Library · Documents · AppData, 집과 그 위', () => {
  const at = (path: string) => ObeyedPaths.holds(path, '/Users/me');
  each(
    [
      '/Users/me/.config',
      '/w/app/.Config',
      '/Users/me/library',
      '/Users/me/Documents',
      '/Users/me/OneDrive',
      '/Users/me/OneDrive - Work/Documents',
      '/Users/me/AppData/Roaming',
      '/Users/me',
      '/Users',
      '/',
    ],
    at,
    true,
  );
  each(
    [
      '/Users/me/.config/app',
      '/Users/me/Documents/2026',
      '/Users/me/OneDrive/사진',
      '/Users/me/Library/Notes',
      '/Users/me/code',
      '/Users/me2',
      '/w/Library',
    ],
    at,
    false,
  );
});
