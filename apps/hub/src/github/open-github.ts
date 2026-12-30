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
import { WebAdd } from './web-add';
import { WebConsent } from './web-consent';

export interface OpenGithub {
  readonly add: AddProject;
  /** 웹의 프로젝트 추가 창 (5d-8장) */
  readonly web: WebAdd;
}

/** 프로젝트 추가 한 벌 (5d-7장) */
export function openGithub(
  hubHome: string,
  server: HubRest,
  bridge: AppBridge,
  link: () => { readonly status: HubStatus; grantGive: GrantNeeds['give'] } | null,
): OpenGithub {
  const git = new Git(hubHome);
  const gh = new GhCli(hubHome);
  const status = () => link()?.status ?? null;
  const consent = new WebConsent(join(hubHome, 'hub-web-add.json'), {
    show: (view) => bridge.tell('webAdd', view),
    call: () => bridge.callUp(),
  });
  const add = new AddProject({
    ...{ gh, server, status, consent, pick: pickFolder },
    clone: new RepoClone(git, gh),
    here: new ReposHere(git),
    home: new CodeHome(join(hubHome, 'code-home.json')),
    grant: new FolderGrant({ status, give: (hand, target) => link()?.grantGive(hand, target) }),
    show: (view) => {
      bridge.tell('github', view);
      web.changed();
    },
  });
  const web = new WebAdd({
    connected: () => status()?.connected === true,
    view: () => add.view(),
    press: (p) => void add.press(p, true),
  });
  return { add, web };
}
