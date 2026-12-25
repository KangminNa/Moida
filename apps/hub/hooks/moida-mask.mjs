// 내 Claude Code의 비밀값 가리기 (docs/비밀가리기.md). 앱이 켤 때 ~/.moida/bin으로 옮긴다.
// 옆의 moida-mask.json이 가리는 스크립트의 자리와 이름표의 열쇠를 안다 (MaskSwitch가 앱을 켤 때마다 다시 쓴다)
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { main, key } = JSON.parse(
  readFileSync(new URL('./moida-mask.json', import.meta.url), 'utf8'),
);
process.argv[2] = key;
createRequire(import.meta.url)(main);
