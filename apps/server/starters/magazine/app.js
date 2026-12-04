// 매거진 시작 앱 (Moida 2 S5 남은 일): 블로그 시작 앱처럼 표 선언(moida.json)만으로 선다.
//   issues: 호 (공개하는 표 · 기록 · RSS). number는 호 번호, cover는 표지 그림(칸 종류 file)
//   posts: 글. issue는 그 글이 실린 호의 줄 id, position은 호 안의 순서
// 화면 셋: 첫 화면은 공개한 호 목록, ?issue=<호>는 그 호와 실린 글, ?id=<글>은 글 하나.
// 호와 글은 에이전트가 app_row_save로 임시 줄을 쓰고 관리자가 승인하면 공개된다 (공개한 줄만 보인다).
// 모두 textContent로 넣는다: 앱 화면에 HTML을 넣지 않는다.
(function () {
  var block = document.getElementById('moida-data');
  var data = block ? JSON.parse(block.textContent) : {};
  var app = data.app || {};
  var screen = document.getElementById('screen');
  var PAGE = 20;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function link(text, href, cls) {
    var a = el('a', cls, text);
    a.href = href;
    return a;
  }
  function dateText(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    return d.getFullYear() + '. ' + (d.getMonth() + 1) + '. ' + d.getDate() + '.';
  }
  function issueName(row) {
    var no = row.number != null ? row.number + '호' : '';
    return [no, row.title || ''].filter(Boolean).join(' · ') || '제목 없는 호';
  }
  function show(parts) {
    screen.textContent = '';
    parts.forEach(function (p) {
      if (p) screen.appendChild(p);
    });
  }
  function failed() {
    show([el('p', 'muted', '불러오지 못했어요'), link('처음으로', './', 'back')]);
  }
  function picture(table, row, cls) {
    if (!row.cover || typeof moida.fileUrl !== 'function') return null;
    var img = el('img', cls);
    img.src = moida.fileUrl(table, row, 'cover');
    img.alt = '';
    img.loading = 'lazy';
    return img;
  }
  // 마크다운 글자 → 문단 · 제목 · 목록 (글자는 그대로, 꾸밈 문법은 그리지 않는다)
  function body(text) {
    var box = el('div', 'body');
    var list = null;
    var para = [];
    function flush() {
      if (para.length) box.appendChild(el('p', null, para.join(' ')));
      para = [];
    }
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var heading = /^(#{1,3})\s+(.*)$/.exec(line);
      var item = /^\s*[-*]\s+(.*)$/.exec(line);
      if (heading) {
        flush();
        list = null;
        box.appendChild(el('h' + (heading[1].length + 1), null, heading[2]));
      } else if (item) {
        flush();
        if (!list) box.appendChild((list = el('ul')));
        list.appendChild(el('li', null, item[1]));
      } else if (line.trim() === '') {
        flush();
        list = null;
      } else {
        list = null;
        para.push(line.trim());
      }
    });
    flush();
    return box;
  }

  function issues(offset) {
    show([el('p', 'muted', '불러오는 중')]);
    moida
      .from('issues')
      .order('number', 'desc')
      .limit(PAGE)
      .offset(offset)
      .then(function (res) {
        var parts = [el('h1', null, app.name || '')];
        if (app.description) parts.push(el('p', 'lead', app.description));
        if (!res.rows.length) parts.push(el('p', 'muted', '아직 공개한 호가 없어요'));
        var ul = el('ul', 'list');
        res.rows.forEach(function (row) {
          var li = el('li');
          var thumb = picture('issues', row, 'thumb');
          if (thumb) li.appendChild(thumb);
          li.appendChild(link(issueName(row), '?issue=' + encodeURIComponent(row.id)));
          li.appendChild(el('span', 'date', dateText(row.published_at)));
          if (row.summary) li.appendChild(el('p', 'excerpt', row.summary));
          ul.appendChild(li);
        });
        parts.push(ul);
        if (res.more) {
          var more = link('지난 호 더 보기', '#', 'more');
          more.addEventListener('click', function (e) {
            e.preventDefault();
            issues(offset + PAGE);
          });
          parts.push(more);
        }
        show(parts);
      })
      .catch(failed);
  }

  function issue(id) {
    show([el('p', 'muted', '불러오는 중')]);
    Promise.all([
      moida.from('issues').eq('id', id).limit(1),
      moida.from('posts').eq('issue', id).order('position', 'asc').limit(100),
    ])
      .then(function (res) {
        var row = res[0].rows[0];
        if (!row) return show([el('h1', null, '없는 호예요'), link('처음으로', './', 'back')]);
        document.title = issueName(row) + ' · ' + (app.name || '');
        var head = el('header', 'issue');
        head.appendChild(el('h1', null, issueName(row)));
        head.appendChild(el('p', 'date', dateText(row.published_at)));
        var cover = picture('issues', row, 'cover');
        if (cover) head.appendChild(cover);
        if (row.summary) head.appendChild(el('p', 'lead', row.summary));
        var ul = el('ul', 'list');
        res[1].rows.forEach(function (post) {
          var li = el('li');
          var thumb = picture('posts', post, 'thumb');
          if (thumb) li.appendChild(thumb);
          li.appendChild(link(post.title || '제목 없음', '?id=' + encodeURIComponent(post.id)));
          if (post.summary) li.appendChild(el('p', 'excerpt', post.summary));
          ul.appendChild(li);
        });
        if (!res[1].rows.length) ul.appendChild(el('li', 'muted', '아직 실린 글이 없어요'));
        show([head, ul, link('모든 호', './', 'back')]);
      })
      .catch(failed);
  }

  function post(id) {
    show([el('p', 'muted', '불러오는 중')]);
    moida
      .from('posts')
      .eq('id', id)
      .limit(1)
      .then(function (res) {
        var row = res.rows[0];
        if (!row) return show([el('h1', null, '없는 글이에요'), link('처음으로', './', 'back')]);
        document.title = row.title + ' · ' + (app.name || '');
        var article = el('article', 'article');
        article.appendChild(el('h1', null, row.title));
        article.appendChild(el('p', 'date', dateText(row.published_at)));
        var cover = picture('posts', row, 'cover');
        if (cover) article.appendChild(cover);
        article.appendChild(body(row.body));
        if (row.issue) article.appendChild(link('이 호로', '?issue=' + encodeURIComponent(row.issue), 'back'));
        else article.appendChild(link('처음으로', './', 'back'));
        show([article]);
      })
      .catch(failed);
  }

  document.title = app.name || '매거진';
  if (app.iconUrl) document.querySelector('link[rel=icon]').href = app.iconUrl;
  var home = document.getElementById('home');
  home.textContent = app.name || '';
  home.href = './';
  var foot = document.getElementById('foot');
  if (app.rssUrl) foot.appendChild(link('RSS', app.rssUrl));

  var query = new URLSearchParams(location.search);
  if (query.get('id')) post(query.get('id'));
  else if (query.get('issue')) issue(query.get('issue'));
  else issues(0);
})();
