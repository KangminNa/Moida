import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ToolRisk } from './tool-risk.policy';

const of = (name: string) => ToolRisk.of(name, false);

describe('사람이 하는 도구 가리기', () => {
  test('보내기 · 지우기 · 결제 · 배포는 이름으로도 걸린다', () => {
    const risky: Record<string, string[]> = {
      send: [
        'send_email gmail_send_email sendMessage sendmessage chat_postMessage slack_post_message',
        'conversations_add_message reply_to_thread forwardEmail publish_post create_post share_file',
        'invite_user schedule_message send_draft resend-invite',
      ],
      delete: [
        'delete_page notion-delete-page API-delete-a-block deleteIssue remove_label trash_file',
        'find_and_delete list_then_remove deleteissue purge_cache',
      ],
      pay: [
        'pay_invoice purchase_item create_payment create_order place_order refund_charge',
        'createPaymentLink finalize_invoice checkout',
      ],
      ship: ['deploy_to_vercel merge_pull_request mergeBranch'],
    };
    for (const [kind, lines] of Object.entries(risky))
      for (const name of lines.join(' ').split(' ')) assert.equal(of(name), kind, name);
  });

  test('읽기 · 만들기 · 고치기는 그대로 쓴다', () => {
    const safe = [
      'search get_page list_messages get_payment list_orders search_emails get_checkout',
      'create_issue update_issue create_comment add_comment notion-create-pages notion-update-page',
      'API-post-search API-post-page create_event update_event create_draft draft_email',
      'create_email_draft merge_cells archive_page move_file upload_file image_remove_background',
      'get_sender list_sent_items find_deleted_items list_deployments getJiraIssue browser_click',
      'email_search mail_get_folder sms_list refund_list invite_get postgres_query editJiraIssue transitionJiraIssue get_screenshot create_branch',
    ].join(' ');
    for (const name of safe.split(' ')) assert.equal(of(name), null, name);
  });

  test('서비스가 지우는 도구라고 표시했으면 이름과 상관없이 걸린다', () => {
    assert.equal(ToolRisk.of('update_page', true), 'delete');
  });
});
