'use client';

import { uploadFile } from '../../_lib/client-api';
import { SHRINK, shrinkImage } from '../../_lib/image-shrink';
import { useAction } from '../../_lib/use-action';
import type { OutputSaved } from '../../_task/types';
import type { RefChoice } from './ChatRefs';
import { PHOTO_TYPES } from './chat-photos';

// 대화에 파일 올리기: 결과물로 만들고 참조로 넣는다 (올린 파일은 보관함의 결과물이 된다).
// 사진은 팀원도 올리는 길(/photos)로, 글 파일은 관리자의 길(/files)로
export function useChatUpload() {
  const uploading = useAction();

  async function upload(picked: File): Promise<RefChoice | null> {
    // 사진이면 줄여서 올린다 (긴 변 2048px · WebP, 위치 정보 빠짐). 사진이 아닌 파일은 그대로
    const file = await shrinkImage(picked, SHRINK.photo);
    const path = PHOTO_TYPES.includes(file.type) ? 'photos' : 'files';
    const reply = await uploading.run('upload', () =>
      uploadFile<OutputSaved>(
        `/api/outputs/${path}?name=${encodeURIComponent(file.name)}`,
        file,
        'application/octet-stream',
      ),
    );
    if (!reply?.ok) return null;
    return {
      kind: 'output',
      id: reply.data.id,
      title: file.name,
      url: null,
      browser: false,
      // 사진은 서버가 앞부분으로 알아본 그림만 (이름으로 정한 SVG는 아니다)
      image: PHOTO_TYPES.includes(reply.data.mime),
    };
  }

  return { upload, problem: uploading.problem };
}
