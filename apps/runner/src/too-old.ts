// 고른 모델이 이 컴퓨터의 Claude Code보다 새것이면 API가 영어로 거절한다 (code.claude.com errors "does not support this model").
// 몇 버전부터 되는지와 할 일을 알린다 (2026-12-31, 모델을 버전까지 고르기)

const OLD =
  /Claude Code (\d+\.\d+\.\d+) does not support this model; version (\d+\.\d+\.\d+) or newer/;

/** 그 거절이면 화면에 보일 말, 아니면 null */
export function tooOld(text: string): string | null {
  const [, now, need] = OLD.exec(text) ?? [];
  if (!now || !need) return null;
  return `이 모델은 Claude Code ${need}부터 쓸 수 있어요 (지금 ${now}). 터미널에서 claude update를 실행하거나 다른 모델을 골라 주세요`;
}
