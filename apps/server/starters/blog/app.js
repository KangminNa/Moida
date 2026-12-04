// 블로그 시작 앱 (Moida 2 S5b, 블로그 → 앱): 글은 이 앱의 표 posts(moida.json: 공개하는 표 · 기록 · RSS)의 줄이다.
// 첫 화면은 공개한 글 목록, ?id=<글>이면 그 글. 글은 에이전트가 app_row_save로 임시 줄을 쓰고 관리자가 승인하면 공개된다.
// 본문은 마크다운 글자를 줄 단위로 나눠 그린다 (제목 # · 목록 - · 문단). 모두 textContent로 넣는다: 앱 화면에 HTML을 넣지 않는다.
// 대표 사진 cover는 칸 종류 file(그림)이다: moida.fileUrl로 주소를 받아 <img>에 넣는다 (공개한 글의 그림만 보인다)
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
  function show(parts) {
    screen.textContent = '';
    parts.forEach(function (p) {
      screen.appendChild(p);
    });
  }
  // 마크다운 글자 → 문단 · 제목 · 목록 (글자는 그대로, 꾸밈 문법은 그리지 않는다)
  function cover(row, cls) {
    if (!row.cover || typeof moida.fileUrl !== 'function') return null;
    var img = el('img', cls);
    img.src = moida.fileUrl('posts', row, 'cover');
    img.alt = '';
    img.loading = 'lazy';
    return img;
  }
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

  function listPage(offset) {
    show([el('p', 'muted', '불러오는 중')]);
    moida
      .from('posts')
      .order('published_at', 'desc')
      .limit(PAGE)
      .offset(offset)
      .then(function (res) {
        var parts = [el('h1', null, app.name || '')];
        if (app.description) parts.push(el('p', 'lead', app.description));
        if (!res.rows.length) parts.push(el('p', 'muted', '아직 공개한 글이 없어요'));
        var ul = el('ul', 'list');
        res.rows.forEach(function (row) {
          var li = el('li');
          var thumb = cover(row, 'thumb');
          if (thumb) li.appendChild(thumb);
          li.appendChild(link(row.title || '제목 없음', '?id=' + encodeURIComponent(row.id)));
          li.appendChild(el('span', 'date', dateText(row.published_at)));
          if (row.summary) li.appendChild(el('p', 'excerpt', row.summary));
          ul.appendChild(li);
        });
        parts.push(ul);
        if (res.more) {
          var more = link('다음 쪽', '#', 'more');
          more.addEventListener('click', function (e) {
            e.preventDefault();
            listPage(offset + PAGE);
          });
          parts.push(more);
        }
        show(parts);
      })
      .catch(function () {
        show([el('p', 'muted', '글을 불러오지 못했어요')]);
      });
  }

  function post(id) {
    show([el('p', 'muted', '불러오는 중')]);
    moida
      .from('posts')
      .eq('id', id)
      .limit(1)
      .then(function (res) {
        var row = res.rows[0];
        if (!row) return show([el('h1', null, '없는 글이에요'), link('목록으로', './', 'back')]);
        document.title = row.title + ' · ' + (app.name || '');
        var article = el('article', 'article');
        article.appendChild(el('h1', null, row.title));
        article.appendChild(el('p', 'date', dateText(row.published_at)));
        var picture = cover(row, 'cover');
        if (picture) article.appendChild(picture);
        article.appendChild(body(row.body));
        article.appendChild(link('목록으로', './', 'back'));
        show([article]);
      })
      .catch(function () {
        show([el('p', 'muted', '글을 불러오지 못했어요')]);
      });
  }

  document.title = app.name || '블로그';
  if (app.iconUrl) document.querySelector('link[rel=icon]').href = app.iconUrl;
  var home = document.getElementById('home');
  home.textContent = app.name || '';
  home.href = './';
  var foot = document.getElementById('foot');
  if (app.rssUrl) foot.appendChild(link('RSS', app.rssUrl));

  var id = new URLSearchParams(location.search).get('id');
  if (id) post(id);
  else listPage(0);
})();
