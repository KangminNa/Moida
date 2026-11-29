// 앱 QA의 장소 부품 (2026-11-29): 진짜 moida.js의 <moida-place-list> · <moida-map>(웹 _blog/moida-ui-places.ts)과 같은 이름 ·
// 클래스 · 알림(moida:ready · moida:select)으로 그린다. 목록은 진짜처럼 src(같은 묶음의 JSON)나 table(앱 데이터 표)에서 읽고,
// 분류 칩 · 글자 거르기 · 고르기(is-on)까지 같다. 지도는 그리지 않는다: QA의 moida.map(핀만 단추로 두는 테스트용 답, 부른 것을 남긴다)을
// 불러 "배포 뒤 확인할 것"의 지도 표시가 된다. 위치를 찾지 못한 장소의 안내("n곳은 위치를 찾지 못해 …")도 진짜와 같다. QA_LIBRARY의 함수 안에 이어 붙어 그 안의 from · window.moida를 쓴다
export const QA_PLACES = String.raw`
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const emit = (node, name, detail) => node.dispatchEvent(new CustomEvent('moida:' + name, { detail, bubbles: true }));
  async function listOf(node) {
    const table = node.getAttribute('table');
    if (table) return (await from(table).select().limit(100)).rows;
    const src = node.getAttribute('src');
    if (!src) return [];
    const res = await fetch(src);
    if (!res.ok) throw new Error('목록을 읽지 못했어요');
    const list = await res.json();
    return Array.isArray(list) ? list.filter((p) => p && typeof p === 'object') : [];
  }
  function links(place) {
    const box = el('p', 'moida-links');
    for (const [label, url] of [
      ['카카오맵', 'https://map.kakao.com/link/search/' + encodeURIComponent(place.name)],
      ['네이버 지도', 'https://map.naver.com/p/search/' + encodeURIComponent(place.name)],
    ]) {
      const a = el('a', '', label);
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      box.append(a);
    }
    return box;
  }
  const define = (name, make) => window.customElements && !customElements.get(name) && customElements.define(name, make());
  define('moida-place-list', () => class extends HTMLElement {
    connectedCallback() {
      if (this.started) return;
      this.started = true;
      this.kind = '전체';
      this.query = '';
      this.all = [];
      this.shown = [];
      this.chips = el('div', 'moida-chips');
      this.find = el('input', 'moida-find');
      this.find.type = 'search';
      this.find.setAttribute('aria-label', '장소 거르기');
      const tools = el('div', 'moida-tools');
      tools.append(this.chips, this.find);
      this.mapBox = el('div', 'moida-map');
      this.note = el('p', 'moida-note');
      this.count = el('p', 'moida-count', '불러오는 중…');
      this.list = el('ol', 'moida-places');
      const mapSide = el('div', 'moida-mapbox');
      mapSide.append(this.mapBox, this.note);
      const listSide = el('div', 'moida-listbox');
      listSide.append(this.count, this.list);
      const split = el('div', 'moida-split');
      split.append(mapSide, listSide);
      this.replaceChildren(tools, split);
      this.find.addEventListener('input', () => {
        this.query = this.find.value;
        this.apply();
      });
      this.start();
    }
    matches(p) {
      const q = this.query.trim().toLowerCase();
      const kindOk = this.kind === '전체' || p.category === this.kind;
      return kindOk && (!q || [p.name, p.address, p.note].some((t) => String(t || '').toLowerCase().includes(q)));
    }
    drawChips() {
      const kinds = ['전체', ...new Set(this.all.map((p) => p.category).filter(Boolean))];
      this.chips.replaceChildren();
      if (kinds.length <= 2) return;
      for (const k of kinds) {
        const b = el('button', 'moida-chip', k);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(k === this.kind));
        b.addEventListener('click', () => {
          this.kind = k;
          this.drawChips();
          this.apply();
        });
        this.chips.append(b);
      }
    }
    drawList() {
      this.list.replaceChildren();
      this.count.textContent = this.shown.length > 0 ? this.shown.length + '곳' : '맞는 장소가 없어요';
      this.shown.forEach((p, i) => {
        const li = el('li', 'moida-place');
        li.dataset.i = String(i);
        const name = el('button', 'moida-place-name', p.name);
        name.type = 'button';
        name.addEventListener('click', () => this.mark(i));
        li.append(name, el('p', 'moida-meta', [p.category, p.address].filter(Boolean).join(' · ')));
        if (p.note) li.append(el('p', 'moida-meta', p.note));
        li.append(links(p));
        this.list.append(li);
      });
    }
    mark(i) {
      for (const li of this.list.children) li.classList.toggle('is-on', Number(li.dataset.i) === i);
      emit(this, 'select', { index: i, place: this.shown[i] });
    }
    pinNote(pinned) {
      const missing = this.shown.length - pinned;
      this.note.textContent = missing > 0 ? missing + '곳은 위치를 찾지 못해 목록에만 있어요' : '';
    }
    async apply() {
      this.shown = this.all.filter((p) => this.matches(p));
      this.drawList();
      if (this.map) this.pinNote(await this.map.update(this.shown));
    }
    async start() {
      try {
        this.all = (await listOf(this)).filter((p) => typeof p.name === 'string');
      } catch (error) {
        this.count.textContent = error.message;
        return;
      }
      this.drawChips();
      this.shown = this.all.filter((p) => this.matches(p));
      this.drawList();
      this.map = await window.moida.map.create(this.mapBox, { places: this.shown, onSelect: (i) => this.mark(i) });
      this.pinNote(this.map.pinned().length);
      emit(this, 'ready', { places: this.all, pinned: this.map.pinned().length });
    }
  });
  define('moida-map', () => class extends HTMLElement {
    connectedCallback() {
      if (this.started) return;
      this.started = true;
      const box = el('div', 'moida-map');
      this.replaceChildren(box, el('p', 'moida-note'));
      listOf(this)
        .then((places) => window.moida.map.create(box, { places, onSelect: (index, place) => emit(this, 'select', { index, place }) }))
        .then((map) => emit(this, 'ready', { pinned: map.pinned().length }))
        .catch(() => box.remove());
    }
  });
`;
