import { MaskHook } from './mask-hook';
import { SecretScrubber } from './secret-scrubber';

// node mask-hook-main.js <열쇠>: 표준 입력의 훅 입력을 읽고 답을 표준 출력에 쓴다. 바꿀 것이 없으면 아무것도 쓰지 않는다
async function main(): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const answer = new MaskHook(new SecretScrubber(process.argv[2])).answer(input);
  if (answer) process.stdout.write(JSON.stringify(answer));
}

void main();
