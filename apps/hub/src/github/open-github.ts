import { join } from 'node:path';
import type { AppBridge } from '../app-bridge';
import type { HubStatus } from '../hub-status';
import { FolderGrant, type GrantNeeds } from '../setup/folder-grant';
import { pickFolder } from '../setup/folder-pick';
import type { HubRest } from '../ship/app-pulls';
import { Git } from '../workspace/git';
import { AddProject } from './add-project';
import { CodeHome } from './code-home';
import { GhCli } from './gh-cli';
import { RepoClone } from './repo-clone';
import { ReposHere } from './repos-here';

/** 프로젝트 추가 한 벌 (5d-7장) */
export function openGithub(
  hubHome: string,
  server: HubRest,
  bridge: AppBridge,
  link: () => { readonly status: HubStatus; grantGive: GrantNeeds['give'] } | null,
): AddProject {
  const git = new Git(hubHome);
  const gh = new GhCli(hubHome);
  const status = () => link()?.status ?? null;
  return new AddProject({
    ...{ gh, server, status, pick: pickFolder },
    clone: new RepoClone(git, gh),
    here: new ReposHere(git),
    home: new CodeHome(join(hubHome, 'code-home.json')),
    grant: new FolderGrant({ status, give: (hand, target) => link()?.grantGive(hand, target) }),
    show: (view) => bridge.tell('github', view),
  });
}
