import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { MailMarkdown } from './mail-markdown';

// 메일 본문의 마크다운 → 메일용 HTML · 글자 (2026-11-29). 원문 HTML은 글자로, 링크는 http(s) · mailto만, 그림은 넣지 않는다
const html = (md: string) => MailMarkdown.html(md, '#4f5bd5');

describe('MailMarkdown.html', () => {
  test('원문의 HTML 태그 · 따옴표는 모두 글자로 이스케이프한다', () => {
    const out = html('<script>alert(1)</script> <img src=x onerror="y"> & "a"');
    assert.doesNotMatch(out, /<script|<img/);
    assert.match(out, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(out, /onerror=&quot;y&quot;/);
    assert.match(out, /&amp; &quot;a&quot;/);
  });

  test('링크는 http(s) · mailto만 걸고, javascript: · data: · 상대 주소는 글자로 남긴다', () => {
    assert.match(
      html('[홈](https://a.example/x?y=1&z=2)'),
      /<a href="https:\/\/a\.example\/x\?y=1&amp;z=2"[^>]*>홈<\/a>/,
    );
    assert.match(html('[메일](mailto:me@a.example)'), /<a href="mailto:me@a\.example"/);
    for (const bad of [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'data:text/html,x',
      '/admin',
      'vbscript:x',
    ]) {
      const out = html(`[눌러](${bad})`);
      assert.doesNotMatch(out, /<a /, bad);
      assert.match(out, /눌러/, bad);
    }
    assert.doesNotMatch(html('<a href="javascript:x">a</a>'), /<a /);
  });

  test('주소만 쓴 것도 링크로, 끝의 마침표는 빼고', () => {
    const out = html('자세히는 https://a.example/p. 끝');
    assert.match(out, /<a href="https:\/\/a\.example\/p"[^>]*>https:\/\/a\.example\/p<\/a>\. 끝/);
  });

  test('그림은 넣지 않고 링크로 바꾼다 (바깥 이미지 추적 막기)', () => {
    const out = html('![지도](https://img.example/a.png)');
    assert.doesNotMatch(out, /<img/);
    assert.match(out, /<a href="https:\/\/img\.example\/a\.png"[^>]*>그림: 지도<\/a>/);
  });

  test('제목 · 문단 · 줄바꿈 · 굵게 · 기울임 · 취소선 · 겹친 굵게', () => {
    const out = html(
      '# 큰 제목\n### 작은 제목\n첫 줄\n둘째 줄\n\n**굵게 *기울임* 안**, _밑줄 기울임_, ~~취소~~',
    );
    assert.match(out, /<h1[^>]*>큰 제목<\/h1>/);
    assert.match(out, /<h3[^>]*>작은 제목<\/h3>/);
    assert.match(out, /첫 줄<br>둘째 줄/);
    assert.match(out, /<strong>굵게 <em>기울임<\/em> 안<\/strong>/);
    assert.match(out, /<em>밑줄 기울임<\/em>/);
    assert.match(out, /<s>취소<\/s>/);
  });

  test('낱말 안의 밑줄 · 별표는 서식이 아니다 (snake_case, 2*3*4)', () => {
    const out = html('file_name_here 과 2*3*4');
    assert.match(out, /file_name_here/);
    assert.doesNotMatch(out, /<em>/);
  });

  test('목록: 점 · 번호(시작 번호), 이어지는 들여쓴 줄은 같은 항목', () => {
    const out = html('- 하나\n- 둘\n  이어서\n\n3. 셋\n4. 넷');
    assert.match(out, /<ul[^>]*><li[^>]*>하나<\/li><li[^>]*>둘<br>이어서<\/li><\/ul>/);
    assert.match(out, /<ol start="3"[^>]*><li[^>]*>셋<\/li><li[^>]*>넷<\/li><\/ol>/);
  });

  test('코드: 줄 안 코드와 블록은 서식 없이 이스케이프만', () => {
    const out = html('`**a** <b>` 와\n\n```\nconst x = "<y>";\n**not bold**\n```');
    assert.match(out, /<code[^>]*>\*\*a\*\* &lt;b&gt;<\/code>/);
    assert.match(out, /<pre[^>]*>const x = &quot;&lt;y&gt;&quot;;\n\*\*not bold\*\*<\/pre>/);
  });

  test('인용 · 가로줄 · 표', () => {
    const out = html('> 인용 **강조**\n\n---\n\n| 이름 | 곳 |\n|---|:-:|\n| 카페 | 성수 |');
    assert.match(out, /<blockquote[^>]*>인용 <strong>강조<\/strong><\/blockquote>/);
    assert.match(out, /<hr /);
    assert.match(out, /<th[^>]*>이름<\/th><th[^>]*>곳<\/th>/);
    assert.match(out, /<td[^>]*>카페<\/td><td[^>]*>성수<\/td>/);
  });

  test('자리표 문자(\\u0000)를 넣어도 다른 조각을 끌어오지 못한다', () => {
    const out = html('a\u00000\u0000 [x](https://a.example)');
    assert.ok(!out.includes('\u0000'));
    assert.equal((out.match(/<a /g) ?? []).length, 1);
  });
});

describe('MailMarkdown.text', () => {
  test('기호를 걷고 링크는 "글 (주소)", 목록은 •, 표는 칸을 · 로', () => {
    const out = MailMarkdown.text(
      '## 제목\n\n**굵게**와 [링크](https://a.example)\n\n- 하나\n1. 첫째\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n[나쁜](javascript:x)',
    );
    assert.doesNotMatch(out, /\*\*|##|\]\(/);
    assert.match(out, /^제목/);
    assert.match(out, /굵게와 링크 \(https:\/\/a\.example\)/);
    assert.match(out, /• 하나/);
    assert.match(out, /1\. 첫째/);
    assert.match(out, /a · b\n1 · 2/);
    assert.match(out, /나쁜$/);
  });
});
