// 작업 중 표시 (T4). #border는 테두리만 그린다. 하는 일 · 멈춤은 따라다니는 O.D(buddy.js, V2)가 보인다.
// #ring(H4e)은 커서를 따라다니는 고리와 지금 단계 이름 (자리는 Tauri가 옮긴다).
// 글은 textContent로만 넣는다 (스크립트 · 페이지에서 온 글이 섞인다)
const root = document.getElementById('acting');
const mode = location.hash.slice(1);
let run = null;

let label = '';

function draw() {
  if (mode === 'mark') {
    // 누를 곳 표시 (H4g): 창 전체가 요소 둘레의 테두리, 위 줄에 요소 이름표
    root.className = 'mark';
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = label;
    const box = document.createElement('span');
    box.className = 'box';
    root.replaceChildren(tag, box);
    return;
  }
  if (mode === 'ring') {
    // 커서 고리 (H4e): 고리 하나와 지금 단계 이름
    root.className = 'ring';
    const dot = document.createElement('span');
    dot.className = 'dot';
    const label = document.createElement('span');
    label.className = 'label';
    const now = run?.steps?.find((s) => s.state === 'now') ?? null;
    label.textContent = now?.label ?? run?.goal ?? 'Moda';
    root.replaceChildren(dot, label);
    return;
  }
  root.className = 'border';
}

if (mode === 'ring' || mode === 'mark') {
  window.__TAURI__?.event?.listen('hub', (e) => {
    let msg;
    try {
      msg = JSON.parse(String(e.payload));
    } catch {
      return;
    }
    if (mode === 'mark') {
      if (msg.type !== 'mark') return;
      label = typeof msg.label === 'string' ? msg.label.slice(0, 80) : '';
      draw();
      return;
    }
    if (msg.type !== 'run') return;
    run = msg.run;
    draw();
  });
}
draw();
