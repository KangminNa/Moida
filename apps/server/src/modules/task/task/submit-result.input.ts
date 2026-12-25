import { BaseRequest } from '../../platform';
import { LessonMarks } from '../skill-lesson/lesson-marks.policy';

// submit_result의 입력 (러너가 일을 끝낸다). 결과는 자유 형식이고, 하네스 검사(result.checks)만 모양을 본다 (검증 고리 V)
/** submit_result. status는 done · failed, 실패면 error에 이유를 적는다 */
export class SubmitResultInput extends BaseRequest {
  private constructor(
    readonly taskId: string,
    readonly requestId: string,
    readonly status: string,
    readonly result: Readonly<Record<string, unknown>>,
    readonly error: string | null,
    /** 어느 실행의 결과인가 (next_jobs의 run_id). 옛 러너는 보내지 않는다 */
    readonly runId: string | null,
    /** AI가 끝났을 때 작업 폴더의 커밋 (report_progress의 work_from과 짝) */
    readonly workTo: string | null,
  ) {
    super();
  }

  /** 하네스 검사(result.checks)의 수 (검증 고리 V) */
  private static readonly CHECKS_MAX = 20;
  /** 앱 QA 결과(result.qa)의 기능 수 · 크기 */
  private static readonly QA_FEATURES_MAX = 30;
  private static readonly QA_BYTES_MAX = 64 * 1024;

  static from(raw: unknown): SubmitResultInput {
    return BaseRequest.read(raw, (f) => {
      const result = SubmitResultInput.followed(f.optionalRecord('result'));
      if (result.lessons !== undefined && LessonMarks.namesOf(result.lessons) === null)
        f.reject(
          'result.lessons',
          `교훈 이름(<스킬>/L<번호>) ${LessonMarks.FOLLOWED_MAX}개까지예요`,
        );
      // 결과는 자유 형식이지만 하네스 검사는 결과 카드가 읽으므로 모양을 본다 (검증 고리 V)
      if (result.checks !== undefined) {
        const checks = f.nested('result').nestedList('checks', SubmitResultInput.CHECKS_MAX);
        for (const c of checks) {
          c.text('name', 200);
          c.boolean('ok');
          c.text('how', 80);
          c.boolean('retried');
        }
      }
      // 앱 QA 결과 (2026-11-29, 스토어 16장): 앱 관리 › QA가 읽으므로 모양 · 크기를 본다 (내용은 러너가 만든 그대로)
      if (result.qa !== undefined) {
        const qa = result.qa as { features?: unknown } | null;
        if (qa === null || typeof qa !== 'object' || Array.isArray(qa))
          f.reject('result.qa', 'QA 결과는 객체예요');
        else if (
          !Array.isArray(qa.features) ||
          qa.features.length > SubmitResultInput.QA_FEATURES_MAX
        )
          f.reject(
            'result.qa',
            `QA 결과의 features는 ${SubmitResultInput.QA_FEATURES_MAX}개까지의 목록이에요`,
          );
        else if (JSON.stringify(qa).length > SubmitResultInput.QA_BYTES_MAX)
          f.reject('result.qa', 'QA 결과는 64KB까지예요');
      }
      return new SubmitResultInput(
        f.uuid('task_id'),
        f.requestId('request_id'),
        f.text('status', 20),
        result,
        f.optionalText('error', 4000),
        f.optionalUuid('run_id'),
        f.optionalCommit('work_to'),
      );
    });
  }

  /**
   * 따른 교훈 (Moida 2 S4c): 결과 글 끝의 "따른 교훈: moida-make/L3" 줄을 떼어 result.lessons(이름)로 둔다.
   * 러너가 lessons를 이미 실었으면 글은 그대로 둔다 (관리자에게 보이는 답에 그 줄이 남지 않게 서버가 뗀다)
   */
  private static followed(result: Readonly<Record<string, unknown>>) {
    if (result.lessons !== undefined || typeof result.text !== 'string') return result;
    const { text, names } = LessonMarks.split(result.text);
    return names.length === 0 ? result : { ...result, text, lessons: names };
  }
}
