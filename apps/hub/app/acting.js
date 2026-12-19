// 작업 중 표시 (T4). #border는 테두리만 그리고, #pill은 core의 run을 듣고 지금 단계와 "멈춤"을 보여 준다.
// #ring(H4e)은 커서를 따라다니는 고리와 지금 단계 이름 (자리는 Tauri가 옮긴다).
// 글은 textContent로만 넣는다 (스크립트 · 페이지에서 온 글이 섞인다). 멈춤은 앱 화면과 같은 stop{scriptId}
const root = document.getElementById('acting');
const mode = location.hash.slice(1);
let run = null;

let label = '';
/** 멈춤 단축키 · 트레이로 멈췄을 때 (H4h): 2초 동안 "멈췄어요" */
let halted = null;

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
  if (mode !== 'pill') {
    root.className = 'border';
    return;
  }
  root.className = 'pill';
  const od = document.createElement('span');
  od.className = 'od';
  od.append('O');
  const dot = document.createElement('b');
  dot.textContent = '.';
  od.append(dot, 'D');
  const step = document.createElement('span');
  step.className = 'step';
  const now = run?.steps?.find((s) => s.state === 'now') ?? null;
  if (halted !== null) {
    step.textContent = halted > 0 ? `멈췄어요 · ${halted}개` : '멈췄어요';
    root.replaceChildren(od, step);
    return;
  }
  step.textContent = `Moda 작업 중${now ? ` · ${now.label}` : run?.goal ? ` · ${run.goal}` : ''}`;
  const stop = document.createElement('button');
  stop.type = 'button';
  stop.textContent = '멈춤';
  stop.disabled = !run;
  stop.onclick = () => {
    if (run) send({ type: 'stop', scriptId: run.scriptId });
  };
  root.replaceChildren(od, step, stop);
}

function send(msg) {
  window.__TAURI__?.core?.invoke('hub_send', { line: JSON.stringify(msg) });
}

if (mode === 'pill' || mode === 'ring' || mode === 'mark') {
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
    if (msg.type === 'halted') {
      halted = Number(msg.stopped) || 0;
      draw();
      setTimeout(() => {
        halted = null;
        draw();
      }, 2000);
      return;
    }
    if (msg.type !== 'run') return;
    run = msg.run;
    draw();
  });
}
draw();
