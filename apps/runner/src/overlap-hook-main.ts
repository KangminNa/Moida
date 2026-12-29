import { OverlapNote } from './overlap-note';

// node overlap-hook-main.js <글 파일>: 앱이 둔 글이 있으면 AI에게 붙인다 (docs/허브.md 5p-6). 없으면 아무것도 쓰지 않는다
const additionalContext = OverlapNote.take(process.argv[2] ?? '');
if (additionalContext)
  process.stdout.write(
    JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext } }),
  );
