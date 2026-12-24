// 단체 짜기: 왼쪽 명단에서 이름을 클릭하거나 끌어서 오른쪽 단체에 넣는다.
// 인터넷판(teacher.html)과 로컬판(admin.html)이 같은 파일을 쓴다. $, st, run, toast, esc 는 그 화면의 것을 쓴다.
let openBuilder, drawBuilder;
(() => {
  const css = document.createElement('style');
  css.textContent = `
  #bld { width: 96vw; max-width: none; height: 94vh; max-height: none; padding: 16px; }
  #bld[open] { display: flex; flex-direction: column; }
  #bld .top { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; flex-wrap: wrap; }
  #bld .top h2 { margin: 0 8px 0 0; }
  #bld .top .how { flex: 1; min-width: 200px; font-size: 13px; color: #5a6b86; line-height: 1.5; }
  #bld .top button { padding: 9px 14px; border-radius: 8px; border: 1px solid #c9d3e3; background: #fff; font-weight: 700; color: #13233f; font-size: 14px; }
  #bld .top button.ok { background: #10233f; color: #fff; }
  #bld .top button:disabled { opacity: .45; }
  #bld .cols { flex: 1; min-height: 0; display: grid; grid-template-columns: 3fr 2fr; gap: 14px; }
  #bld .side { overflow: auto; border: 2px solid #dde3ec; border-radius: 12px; padding: 10px 12px; }
  #bld .cls { font-weight: 800; margin: 10px 0 6px; }
  #bld .cls:first-child { margin-top: 0; }
  #bld .cls small { color: #5a6b86; font-weight: 600; }
  #bld .names { display: flex; flex-wrap: wrap; gap: 7px; }
  #bld .p { font-size: 16px; font-weight: 700; padding: 8px 12px; border-radius: 10px; background: #f0f3f8; border: 2px solid #dde3ec; color: #13233f; user-select: none; cursor: pointer; }
  #bld .p small { color: #7f8ea6; font-weight: 600; margin-right: 4px; }
  #bld .p:hover { border-color: #ffd166; }
  #bld .p.sel { background: #ffd166; border-color: #e0a92f; }
  #bld .p.used { background: #fff; color: #b3bdcc; border-style: dashed; }
  #bld .p.used small { color: #c9d1dc; }
  #bld .new { width: 100%; padding: 18px 10px; border-radius: 12px; border: 2px dashed #8fa3c2; background: #f8fafd; color: #5a6b86; font-size: 16px; font-weight: 800; margin-bottom: 10px; }
  #bld .new.go { background: #e0532f; border: 2px solid #e0532f; color: #fff; }
  #bld .team { display: block; border: 2px solid #dde3ec; border-radius: 12px; padding: 9px 11px; margin-bottom: 9px; background: #fff; }
  #bld.picking .team { cursor: pointer; }
  #bld.picking .team:hover { border-color: #e0532f; }
  #bld .team .hd { display: flex; align-items: center; gap: 8px; font-weight: 800; margin-bottom: 7px; }
  #bld .team .hd span { flex: 1; }
  #bld .team .hd em { font-style: normal; font-size: 12px; background: #dbe8ff; border-radius: 6px; padding: 2px 7px; }
  #bld .team .hd button { border: 1px solid #efc2b5; background: #fff; color: #c43c1c; border-radius: 6px; padding: 4px 9px; font-size: 12px; }
  #bld .team .p { font-size: 15px; padding: 5px 5px 5px 10px; }
  #bld .team .p.rep { background: #ffe9a8; border-color: #f0cf6b; }
  #bld .team .p b { display: inline-block; margin-left: 5px; padding: 0 6px; color: #c43c1c; border-radius: 6px; }
  #bld .team .p b:hover { background: #f7d9cf; }
  #bld .over { border-color: #e0532f !important; background: #fff1ec !important; color: #13233f !important; }
  #bld .flash { border-color: #e0532f; background: #ffe9a8; }
  #bld .none { color: #7f8ea6; text-align: center; padding: 40px 16px; line-height: 1.8; }
  @media (max-width: 800px) { #bld .cols { grid-template-columns: 1fr; grid-template-rows: 1fr 1fr; } }`;
  document.head.appendChild(css);
  const dlg = document.createElement('dialog');
  dlg.id = 'bld';
  dlg.innerHTML = `<div class="top"><h2>🧩 단체 짜기</h2>
      <div class="how">이름을 <b>차례로 클릭</b>해 고르고 [새 단체] 또는 만들어 둔 단체를 누르세요. <b>끌어다 놓아도</b> 됩니다.<br>처음 고른 사람이 대표자(👑)입니다. 단체 안의 이름을 누르면 대표자가 바뀝니다.</div>
      <button data-b="file">📂 명단 엑셀</button><button data-b="undo">↩ 되돌리기</button><button data-b="clear">모두 지우기</button><button data-b="close" class="ok">닫기</button></div>
    <div class="cols"><div class="side" id="bldPool" data-drop="out"></div><div class="side" id="bldTeams"></div></div>`;
  document.body.appendChild(dlg);

  const sel = new Set();      // 고른 순서대로 (첫 사람이 대표자)
  let drag = null, down = false, late = false;   // 누르거나 끄는 중에는 화면을 다시 그리지 않는다(누른 이름이 사라지지 않게)
  const fill = (id, html) => { if (fill[id] !== html) { fill[id] = html; $(id).innerHTML = html; } };
  const pool = () => st.pool || {};
  const teams = () => Object.values(st.students).sort((a, b) => b.num - a.num);   // 새로 만든 단체가 위

  function draw() {
    const where = {};
    teams().forEach(t => (t.pids || []).forEach(p => { if (p) where[p] = t; }));
    [...sel].forEach(p => { if (!pool()[p] || where[p]) sel.delete(p); });
    dlg.classList.toggle('picking', sel.size > 0);
    const list = Object.entries(pool()).map(([pid, p]) => ({ pid, ...p })).sort((a, b) => a.cls - b.cls || a.num - b.num);
    const order = [...sel];
    fill('bldPool', [...new Set(list.map(p => p.cls))].map(c => {
      const ps = list.filter(p => p.cls === c);
      return `<div class="cls">${c > 0 ? c + '반' : '명단'} <small>남은 학생 ${ps.filter(p => !where[p.pid]).length}명 / ${ps.length}명</small></div><div class="names">` +
        ps.map(p => where[p.pid]
          ? `<div class="p used" data-used="${where[p.pid].sid}" title="${esc(where[p.pid].name)}님 팀에 있습니다"><small>${p.num}</small>${esc(p.name)}</div>`
          : `<div class="p${sel.has(p.pid) ? ' sel' : ''}" draggable="true" data-pid="${esc(p.pid)}"><small>${p.num}</small>${esc(p.name)}${order[0] === p.pid ? ' 👑' : ''}</div>`).join('') + '</div>';
    }).join('') || '<div class="none">아직 명단이 없습니다.<br>위의 [📂 명단 엑셀]로 학생 명렬표(반·번호·이름)를 불러오세요.</div>');
    fill('bldTeams', `<button class="new${sel.size ? ' go' : ''}" data-drop="new">${sel.size ? `＋ 고른 ${sel.size}명으로 새 단체` : '＋ 새 단체 (이름을 고르거나 여기로 끌어 오세요)'}</button>` +
      teams().map(t => {
        const reg = st.teams[t.sid], all = [t.name, ...(t.members || [])];
        return `<div class="team" data-drop="${t.sid}"><div class="hd"><span>${esc(t.name)}님 팀 · ${all.length}명</span>` +
          (reg ? `<em>대기번호 ${reg.ticket}번 접수됨</em>` : `<button data-del="${t.sid}">해산</button>`) + '</div><div class="names">' +
          all.map((n, i) => `<div class="p${i ? '' : ' rep'}" draggable="true" data-item="${t.sid}#${i}" title="${i ? '누르면 대표자로 바꿉니다' : '대표자'}">${i ? '' : '👑 '}${esc(n)}<b data-out="${t.sid}#${i}" title="빼기">✕</b></div>`).join('') + '</div></div>';
      }).join(''));
    dlg.querySelector('[data-b=undo]').disabled = !st.undo_label;
    dlg.querySelector('[data-b=undo]').title = st.undo_label ? `되돌리기: ${st.undo_label}` : '';
    dlg.querySelector('[data-b=clear]').disabled = !teams().some(t => !st.teams[t.sid]);
  }

  async function put(items, to) {
    const r = to === 'out' ? await run('team_out', { items }) : await run('team_put', { items, to: to === 'new' ? null : to });
    if (r && r.ok) { items.forEach(i => sel.delete(i)); draw(); }
  }

  dlg.addEventListener('click', e => {
    const at = q => e.target.closest(q);
    const b = at('[data-b]');
    if (b) {
      if (b.dataset.b === 'close') dlg.close();
      if (b.dataset.b === 'file') $('fileIn').click();
      if (b.dataset.b === 'undo') run('undo', {});
      if (b.dataset.b === 'clear' && confirm('접수하지 않은 단체를 모두 지울까요?\n(접수한 단체와 명단은 그대로 있고, 되돌리기로 살릴 수 있습니다)')) run('group_clear', {}, '접수 전 단체를 모두 지웠습니다');
      return;
    }
    if (at('[data-del]')) return void run('group_del', { sid: at('[data-del]').dataset.del }, '단체를 해산했습니다');
    if (at('[data-out]')) return void put([at('[data-out]').dataset.out], 'out');
    if (at('[data-pid]')) {
      const p = at('[data-pid]').dataset.pid;
      if (!sel.delete(p)) sel.add(p);
      return draw();
    }
    if (at('[data-used]')) {        // 이미 짠 학생: 어느 단체인지 보여 준다
      const c = dlg.querySelector(`[data-drop="${at('[data-used]').dataset.used}"]`);
      if (c) { c.scrollIntoView({ block: 'center' }); c.classList.add('flash'); setTimeout(() => c.classList.remove('flash'), 1200); }
      return;
    }
    const d = at('[data-drop]');
    if (d && d.dataset.drop !== 'out' && sel.size) return void put([...sel], d.dataset.drop);
    if (d && d.dataset.drop === 'new') return toast('왼쪽에서 이름을 먼저 고르세요');
    const m = at('[data-item]');
    if (m) { const [sid, i] = m.dataset.item.split('#'); if (+i) run('team_rep', { sid, i: +i }, '대표자를 바꿨습니다'); }
  });

  const zone = e => {
    const z = e.target.closest && e.target.closest('[data-drop]');
    if (!z || !drag) return null;
    if (z.dataset.drop === 'out' && drag[0].indexOf('#') < 0) return null;       // 명단에서 명단으로는 옮길 것이 없다
    return z;
  };
  const clearOver = () => dlg.querySelectorAll('.over').forEach(x => x.classList.remove('over'));
  dlg.addEventListener('dragstart', e => {
    const c = e.target.closest('[draggable=true]');
    if (!c) return;
    const p = c.dataset.pid;
    drag = p ? (sel.has(p) ? [...sel] : [p]) : [c.dataset.item];                 // 고른 이름을 끌면 고른 사람 모두
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', c.textContent);
  });
  dlg.addEventListener('dragover', e => { const z = zone(e); clearOver(); if (z) { e.preventDefault(); z.classList.add('over'); } });
  dlg.addEventListener('drop', e => {
    const z = zone(e), items = drag;
    clearOver();
    if (!z) return;
    e.preventDefault();
    drag = null;
    put(items, z.dataset.drop);
  });
  dlg.addEventListener('dragend', () => { drag = null; down = false; clearOver(); draw(); });
  dlg.addEventListener('pointerdown', () => { down = true; });
  // 클릭 처리가 끝난 뒤에 미뤄 둔 그리기를 한다
  ['pointerup', 'pointercancel'].forEach(n => addEventListener(n, () => setTimeout(() => { down = false; if (late && !drag) { late = false; drawBuilder(); } }, 0)));
  dlg.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.stopPropagation(); run('undo', {}); } });
  dlg.addEventListener('close', () => { document.body.appendChild($('toast')); sel.clear(); });

  openBuilder = () => { if (dlg.open) return draw(); draw(); dlg.appendChild($('toast')); dlg.showModal(); };   // 알림 글도 창 위에 보이게
  drawBuilder = () => {
    if (!dlg.open) return;
    if (st.kind !== 'group') return dlg.close();
    if (drag || down) late = true; else draw();
  };
})();
