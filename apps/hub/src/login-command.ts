import type { HubLogin } from './hub-login';

/** 터미널의 `login <서버 주소>`: 브라우저로 승인받아 열쇠를 두고 끝난다 */
export function loginCommand(login: HubLogin, name: string, site: string | undefined): void {
  if (!site) {
    console.error('서버 주소를 적어 주세요: login https://…');
    process.exit(2);
  }
  login
    .login(site, name, (line) => console.error(line))
    .then(
      (c) => {
        console.error(`${c.site}에 허브 "${c.device}"로 연결했어요`);
        process.exit(0);
      },
      (error: Error) => {
        console.error(error.message);
        process.exit(1);
      },
    );
}
