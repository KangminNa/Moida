import { useRef, useState } from 'react';
import type { Call } from './browser-types';
import type { Chooser } from './screen-feed';

// 파일 고르기 (2026-12-10 "올리기를 눌러도 아무 일도 일어나지 않아"): 서버 브라우저의 파일 칸을 누르면 Chrome의 파일 창 대신
// 이 줄이 뜬다. "파일 고르기"는 내 컴퓨터의 파일 창을 열고, 고른 파일을 조각(256KB)으로 서버에 보내면 서버가 그 칸에 넣는다
// (POST screen/files, 서버 screen-files.ts). 파일은 서버 브라우저의 페이지에만 들어가고 서버에 남지 않는다.

/** 조각 하나의 크기 (서버 PART_CHARS의 원본 크기와 같다) */
const PART_BYTES = 256 * 1024;
/** 한 번의 한도 (서버 FILES_BYTES · FILES_MAX와 같다) */
const MAX_BYTES = 50 * 1024 * 1024;
const MAX_FILES = 20;

/** 파일의 한 조각을 base64로 */
function base64Of(part: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error ?? new Error('파일을 읽지 못했어요'));
    reader.readAsDataURL(part);
  });
}

export function ScreenFiles({
  call,
  chooser,
  onClose,
}: {
  call: Call;
  chooser: Chooser;
  /** 넣었거나 그만뒀다 */
  onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  // 보낸 비율 (0~100). null이면 보내는 중이 아니다
  const [sent, setSent] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const target = { tab: chooser.tab, chooser: chooser.id };

  async function send(files: File[]) {
    const total = files.reduce((sum, f) => sum + f.size, 0);
    if (files.length > MAX_FILES) return setProblem(`한 번에 파일 ${MAX_FILES}개까지 올려요`);
    if (total > MAX_BYTES) return setProblem(`한 번에 ${MAX_BYTES / 1024 / 1024}MB까지 올려요`);
    setProblem(null);
    setSent(0);
    let done = 0;
    try {
      for (const file of files) {
        // 빈 파일도 조각 하나로 보낸다 (이름이 칸에 들어가게)
        for (let at = 0; at < Math.max(file.size, 1); at += PART_BYTES) {
          const part = file.slice(at, at + PART_BYTES);
          const reply = await call('POST', 'screen/files', {
            ...target,
            step: 'part',
            name: file.name,
            type: file.type,
            data: await base64Of(part),
            last: at + PART_BYTES >= file.size,
          });
          if (!reply.ok) throw new Error(reply.message);
          done += part.size;
          setSent(total === 0 ? 100 : Math.round((done / total) * 100));
        }
      }
      const reply = await call('POST', 'screen/files', { ...target, step: 'done' });
      if (!reply.ok) throw new Error(reply.message);
      onClose();
    } catch (error) {
      setSent(null);
      setProblem((error as Error).message);
    }
  }

  async function cancel() {
    await call('POST', 'screen/files', { ...target, step: 'cancel' });
    onClose();
  }

  return (
    <div className="row" role="status">
      <p className="note">
        {sent === null ? '사이트가 파일을 기다려요' : `파일 보내는 중 ${sent}%`}
      </p>
      <input
        ref={input}
        type="file"
        hidden
        multiple={chooser.multiple}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length > 0) void send(files);
        }}
      />
      <button
        type="button"
        className="cta small fit"
        disabled={sent !== null}
        onClick={() => input.current?.click()}
      >
        파일 고르기
      </button>
      <button type="button" className="ghost small" disabled={sent !== null} onClick={cancel}>
        취소
      </button>
      {problem && <p className="error">{problem}</p>}
    </div>
  );
}
