/** 하지 못한 까닭. 서버가 code를 화면의 말로 바꾼다 */
export type CodeRefusal =
  | 'not_granted'
  | 'no_folder'
  | 'no_git'
  | 'not_a_repo'
  | 'not_found'
  | 'not_file'
  | 'secret_file'
  | 'too_large'
  | 'not_text'
  | 'file_changed'
  | 'no_branch'
  | 'nothing_to_commit'
  | 'no_identity'
  | 'no_remote'
  | 'default_branch'
  | 'push_login'
  | 'push_behind'
  | 'push_refused'
  | 'other_branch'
  | 'other_repo'
  | 'moved'
  | 'nothing_new'
  | 'needs_person'
  | 'unpushed'
  | 'failed';

export class CodeError extends Error {
  constructor(
    readonly code: CodeRefusal,
    message: string = code,
  ) {
    super(message);
  }
}
