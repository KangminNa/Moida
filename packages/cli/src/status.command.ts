import { join } from 'node:path';
import { AiTool } from './ai-tool';
import type { DeviceSetup, DeviceState } from './device-setup';
import { SkillFolder, type SkillPackage } from './skill';
import type { Terminal } from './terminal';

// moida status: 넣은 스킬의 버전과 올릴 곳, AI 도구에 등록된 moida 서버와 상태, 소식 기기 · 훅 · 상태 줄, 세션 기기.
export class StatusCommand {
  constructor(
    private readonly terminal: Terminal,
    private readonly tool: AiTool,
    private readonly skills: readonly SkillPackage[],
    private readonly devices: readonly DeviceSetup[] = [],
    /** 훅 없는 기기 (세션 기기, S1e) */
    private readonly others: readonly DeviceState[] = [],
  ) {}

  async run(): Promise<void> {
    const t = this.terminal;
    t.say(`${this.tool.label}`);
    for (const skill of this.skills) {
      const marker = new SkillFolder(join(this.tool.skillsDir, skill.name)).marker();
      if (!marker) {
        t.say(`  스킬 ${skill.name}: 없음`);
        continue;
      }
      const newer =
        marker.version === skill.version
          ? ''
          : ` · 새 버전 ${skill.version} (moida connect로 바꾸기)`;
      t.say(`  스킬 ${skill.name}: ${marker.version} · 올릴 곳 ${marker.site}${newer}`);
    }
    const version = await this.tool.version();
    if (!version) {
      t.say(`  명령(${this.tool.command})을 찾을 수 없음 · 설치: ${this.tool.install}`);
      return;
    }
    const bin = await this.tool.executable();
    if (bin !== this.tool.command) t.say(`  명령: ${bin} (PATH에 ${this.tool.command} 없음)`);
    const server = await this.tool.server();
    t.say(
      server
        ? `  MCP 서버 ${AiTool.SERVER}: ${server.url ?? '주소 모름'} · ${server.status}`
        : `  MCP 서버 ${AiTool.SERVER}: 등록 안 됨`,
    );
    if (server && !server.connected) t.say(`  로그인: ${await this.tool.loginCommand()}`);
    for (const device of this.devices) for (const line of device.state().lines) t.say(line);
    for (const state of this.others) for (const line of state.lines) t.say(line);
  }
}
