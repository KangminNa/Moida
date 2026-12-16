import { gunzipSync, gzipSync } from 'node:zlib';
import type { SecretBox } from '../../platform';

// 원본 조각의 저장 모양 (S1b, docs/세션.md 4장): gzip으로 줄인 뒤 서버 키로 잠근다 (AES-256-GCM, SecretBox.sealBytes).
// 원본에는 비밀값이 그대로 있어 파일 저장소(blobs)에 평문으로 두지 않는다. 서버 키를 바꾸면 MOIDA_SECRET_KEY_OLD가
// 있는 동안만 열린다 (원본 조각을 새 키로 다시 잠그는 일은 S1f로 미뤘다)
// biome-ignore lint/complexity/noStaticOnlyClass: 넣기 · 다시 파싱이 같은 모양을 쓰는 한 곳
export class SessionRaw {
  static readonly MIME = 'application/octet-stream';

  static pack(box: SecretBox, bytes: Buffer): Buffer {
    return box.sealBytes(gzipSync(bytes));
  }

  static unpack(box: SecretBox, sealed: Buffer): Buffer {
    return gunzipSync(box.openBytes(sealed));
  }
}
