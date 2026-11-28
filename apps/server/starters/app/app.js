// 시작 코드의 화면 그리기: moida-data 블록 하나로 첫 화면 · 글 · 메뉴 · 호 · 커뮤니티 글을 그린다.
// 글 본문(post.html)은 Moida가 거른 HTML이고, 그 밖의 글자는 모두 textContent로 넣는다.
(function () {
  var block = document.getElementById('moida-data');
  var data = block ? JSON.parse(block.textContent) : {};
  var app = data.app || {};
  var base = data.base === '/' ? '' : data.base || '';
  var screen = document.getElementById('screen');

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
  function list(items, empty) {
    if (!items || !items.length) return el('p', 'muted', empty);
    var ul = el('ul', 'list');
    items.forEach(function (item) {
      var li = el('li');
      li.appendChild(link(item.title || '제목 없음', item.url));
      var meta = item.dateText || (item.number ? item.number + '호' : '');
      if (meta) li.appendChild(el('span', 'date', meta));
      if (item.excerpt || item.intro) li.appendChild(el('p', 'excerpt', item.excerpt || item.intro));
      ul.appendChild(li);
    });
    return ul;
  }
  function section(title, body) {
    var box = el('section', 'section');
    if (title) box.appendChild(el('h2', null, title));
    box.appendChild(body);
    return box;
  }

  // 커뮤니티 글은 회원 API로 읽는다 (moida.js, 연결을 확인한 앱 도메인에서만 열린다)
  function topics() {
    var box = el('div');
    var api = window.moida && window.moida.community;
    if (!api) {
      box.appendChild(el('p', 'muted', '글은 앱 도메인에서 볼 수 있어요'));
      return box;
    }
    api
      .topics()
      .then(function (res) {
        var rows = res.topics || res.items || [];
        var items = rows.map(function (t) {
          return { title: t.title, url: base + '/t/' + t.id };
        });
        box.appendChild(list(items, '아직 글이 없어요'));
      })
      .catch(function () {
        box.appendChild(el('p', 'muted', '글을 불러오지 못했어요'));
      });
    return box;
  }
  function topic() {
    var box = el('article', 'article');
    var id = location.pathname.split('/').filter(Boolean).pop();
    var api = window.moida && window.moida.community;
    if (!api) {
      box.appendChild(el('p', 'muted', '글은 앱 도메인에서 볼 수 있어요'));
      return box;
    }
    api
      .topic(id)
      .then(function (res) {
        var t = res.topic || res;
        box.appendChild(el('h1', null, t.title));
        box.appendChild(el('div', 'body plain', t.body));
      })
      .catch(function () {
        box.appendChild(el('h1', null, '없는 글이에요'));
      });
    return box;
  }

  document.title = data.title || app.name || '앱';
  if (app.iconUrl) document.querySelector('link[rel=icon]').href = app.iconUrl;
  var home = document.getElementById('home');
  home.textContent = app.name || '';
  home.href = data.base || './';
  var menus = document.getElementById('menus');
  (data.menus || []).forEach(function (m) {
    menus.appendChild(link(m.name, m.url, m.active ? 'active' : ''));
  });

  var parts = [];
  if (data.screen === 'post' && data.post) {
    var article = el('article', 'article');
    article.appendChild(el('h1', null, data.post.title));
    if (data.post.dateText) article.appendChild(el('p', 'date', data.post.dateText));
    var body = el('div', 'body');
    body.innerHTML = data.post.html || '';
    article.appendChild(body);
    if (data.post.back) article.appendChild(link('목록으로', data.post.back, 'back'));
    parts.push(article);
  } else if (data.screen === 'issue' && data.issue) {
    parts.push(el('h1', null, data.issue.number + '호 · ' + data.issue.title));
    if (data.issue.intro) parts.push(el('p', 'lead', data.issue.intro));
    parts.push(list(data.issue.posts, '이 호에 실린 글이 없어요'));
  } else if (data.screen === 'menu' && data.menu) {
    parts.push(el('h1', null, data.menu.name));
    if (data.menu.isIssues) parts.push(list(data.issues, '아직 발행한 호가 없어요'));
    else if (data.menu.isPages || data.menu.isPage)
      parts.push(list(data.pages, '아직 공개한 페이지가 없어요'));
    else parts.push(list(data.posts, '아직 공개한 글이 없어요'));
  } else if (data.screen === 'topic') {
    parts.push(topic());
  } else if (data.screen === 'home' || !data.screen) {
    parts.push(el('h1', null, app.name || ''));
    if (app.description) parts.push(el('p', 'lead', app.description));
    if (data.issue) parts.push(section('최신 호 · ' + data.issue.title, list(data.issue.posts, '')));
    if (data.posts && data.posts.length) parts.push(section('글', list(data.posts, '')));
    if (data.pages && data.pages.length) parts.push(section('페이지', list(data.pages, '')));
    if (app.members) parts.push(section('글', topics()));
  } else {
    parts.push(el('h1', null, '없는 화면이에요'));
    parts.push(link('처음으로', data.base || './', 'back'));
  }
  if (data.more) parts.push(link('다음 쪽', data.more.url, 'more'));
  screen.textContent = '';
  parts.forEach(function (p) {
    screen.appendChild(p);
  });

  var foot = document.getElementById('foot');
  if (data.others && data.others.length && data.site && data.site.store)
    foot.appendChild(link('모든 앱', data.site.store));
  if (app.rssUrl) foot.appendChild(link('RSS', app.rssUrl));
})();
