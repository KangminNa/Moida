// 시작 코드의 화면 그리기: moida-data 블록(약속 moida: 2) 하나로 첫 화면 · 페이지 · 커뮤니티 글을 그린다.
// 글자는 모두 textContent로 넣는다. 앱의 글 · 데이터는 앱 표(moida.json의 tables)에 두고 moida.from(표)로 읽는다.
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
      if (item.dateText) li.appendChild(el('span', 'date', item.dateText));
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
  var parts = [];
  if (data.screen === 'topic') {
    parts.push(topic());
  } else if (data.screen === 'home' || !data.screen) {
    parts.push(el('h1', null, app.name || ''));
    if (app.description) parts.push(el('p', 'lead', app.description));
    if (data.pages && data.pages.length) parts.push(section('페이지', list(data.pages, '')));
    if (app.members) parts.push(section('글', topics()));
  } else {
    parts.push(el('h1', null, '없는 화면이에요'));
    parts.push(link('처음으로', data.base || './', 'back'));
  }
  screen.textContent = '';
  parts.forEach(function (p) {
    screen.appendChild(p);
  });

  var foot = document.getElementById('foot');
  if (data.others && data.others.length && data.site && data.site.store)
    foot.appendChild(link('모든 앱', data.site.store));
  if (app.rssUrl) foot.appendChild(link('RSS', app.rssUrl));
})();
