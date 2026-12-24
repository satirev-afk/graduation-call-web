// 대기열 규칙. 선생님 화면이 계산해서 저장하고, 접수만 서버(grad_register)가 직접 처리한다.
export const APP_VERSION = '3.9';
export const PEOPLE_MAX = 5;           // 5 = '5명 이상'
const UNDO_MAX = 15;
const UNDO_KEYS = ['teams', 'waiting', 'room', 'shooting', 'done'];
export const DEFAULT_SETTINGS = {
  room_size: 2,
  template: '대기번호 {대기번호}번, {이름}님, 상담실로 들어오세요.',
  repeat: 1,
  grade: null,
};

export const newState = () => ({
  students: {}, teams: {}, waiting: [], room: [], shooting: null, done: [],
  calls: [], call_seq: 0, settings: { ...DEFAULT_SETTINGS },
});

// 유치원은 반이 없다(반 = 0). 반이 있으면 '2반 ' 처럼 앞에 붙일 글자를 준다.
export const clsText = s => (s && s.cls > 0 ? `${s.cls}반 ` : '');

// 단체: 한 팀 = 대표자(name) + 같이 찍는 사람(members). 반은 없다(반 = 0).
export const teamCount = s => 1 + ((s && s.members) || []).length;
// '이도윤, 박서연' → ['이도윤', '박서연']. 쉼표가 없으면 줄바꿈·띄어쓰기로 나눈다.
export function splitNames(text) {
  const t = String(text == null ? '' : text);
  let parts;
  if (/[,，、;/·]/.test(t)) parts = t.split(/[,，、;/·\n\r\t]+/);
  else parts = t.split(/[\n\r\t]+/).flatMap(line => {
    const w = line.trim().split(/\s+/);
    return w.every(x => /^[가-힣]{2,5}$/.test(x)) ? w : [line];
  });
  return parts.map(x => x.replace(/\s+/g, ' ').trim().slice(0, 20)).filter(Boolean);
}
// 대표자가 같이 찍는 사람 칸에도 적혀 있으면 한 번만 센다
function cleanTeam(name, members) {
  const list = (Array.isArray(members) ? members : splitNames(members)).map(x => String(x).trim().slice(0, 20)).filter(Boolean);
  const rep = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40), i = list.indexOf(rep);
  if (i >= 0) list.splice(i, 1);
  return { name: rep, members: list.slice(0, 40) };
}

// 단체 한 팀의 사람들 [{ name, pid }]. 첫 사람이 대표자. pid = 단체 명단(state.pool)의 '반-번호', 직접 적은 이름은 null
const peopleOf = s => [s.name, ...(s.members || [])].map((name, i) => ({ name, pid: (s.pids || [])[i] || null }));
const setPeople = (s, list) => Object.assign(s, { name: list[0].name, members: list.slice(1).map(x => x.name), pids: list.map(x => x.pid || null) });

// 초등 ↔ 단체 바꾸기. 쓰지 않는 쪽은 state.parked 안에 넣어 둔다 (유치원은 서버의 grad_kind 가 따로 보관).
// 단체는 늘 초등 자료 옆에 보관되므로, 유치원 ↔ 단체는 초등을 거쳐서 바꾼다.
export function swapGroup(state, undo, to) {
  const { parked = {}, ...mine } = state, cur = state.kind || 'elem';
  if (cur === to) return { state, undo };
  if (!['elem', 'group'].includes(cur) || !['elem', 'group'].includes(to)) throw new Error('kind');
  let other = parked[to];
  if (!other) { const s = newState(); s.pool = {}; s.settings = { ...state.settings, grade: null }; other = { state: s, undo: [] }; }
  return {
    // 지난 방송을 호출 화면이 다시 읽지 않도록 방송 목록은 비우고 번호는 이어 간다
    state: { ...other.state, kind: to, calls: [], call_seq: Math.max(state.call_seq || 0, other.state.call_seq || 0),
             parked: { [cur]: { state: mine, undo } } },
    undo: other.undo,
  };
}

const has = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
const clamp = (v, lo, hi, dflt) => {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
};
// 기기 시간대와 상관없이 한국 시각으로 적는다
const kst = len => new Date(Date.now() + 9 * 3600e3).toISOString().slice(11, 11 + len);

export class Queue {
  constructor(state, undo) {
    this.s = state || newState();
    this.undo = undo || [];
  }

  snapshot(label, keys = UNDO_KEYS) {
    const data = {};
    for (const k of keys) data[k] = structuredClone(this.s[k]);
    this.undo.push({ label, data });
    if (this.undo.length > UNDO_MAX) this.undo.shift();
  }

  label(sid) {
    const s = this.s.students[sid];
    return s ? `${clsText(s)}${s.name}` : sid;
  }

  dupNames() {
    const n = {};
    for (const s of Object.values(this.s.students)) n[s.name] = (n[s.name] || 0) + 1;
    return Object.keys(n).filter(k => n[k] > 1);
  }

  callText(sid) {
    const s = this.s.students[sid] || { cls: '', num: '', name: sid };
    const team = this.s.teams[sid] || {};
    const t = this.s.settings.template;
    // 같은 이름이 둘 이상일 때만 앞에 반을 붙인다
    const name = !t.includes('{반}') && this.dupNames().includes(s.name) ? `${clsText(s)}${s.name}` : s.name;
    const v = { '{대기번호}': team.ticket ?? '', '{반}': s.cls || '', '{번호}': s.num, '{이름}': name };
    return t.replace(/\{대기번호\}|\{반\}|\{번호\}|\{이름\}/g, k => String(v[k]));
  }

  announce(sids, texts) {
    if (!sids.length && !texts) return;
    this.s.call_seq += 1;
    const c = { seq: this.s.call_seq, sids, texts: texts || sids.map(x => this.callText(x)), time: kst(8) };
    // 단체는 같이 찍는 사람까지 호출 화면에 띄운다
    if (this.s.kind === 'group') c.members = sids.map(x => (this.s.students[x] || {}).members || []);
    this.s.calls.push(c);
    this.s.calls = this.s.calls.slice(-20);
  }

  detach(sid) {
    for (const k of ['waiting', 'room', 'done']) this.s[k] = this.s[k].filter(x => x !== sid);
    if (this.s.shooting === sid) this.s.shooting = null;
  }

  // 빈 자리를 앞에서부터 채우고, 대기실에서 빠져나간 팀(=호출할 팀)을 돌려준다
  fill() {
    const s = this.s, called = [];
    if (!s.shooting) {
      if (s.room.length) s.shooting = s.room.shift();
      else if (s.waiting.length) { s.shooting = s.waiting.shift(); called.push(s.shooting); }
    }
    while (s.room.length < s.settings.room_size && s.waiting.length) {
      const sid = s.waiting.shift();
      s.room.push(sid);
      called.push(sid);
    }
    return called;
  }

  act(action, p) {
    p = p || {};
    const s = this.s, sid = p.sid, no = msg => ({ ok: false, msg });

    if (action === 'register') {
      if (!has(s.students, sid)) return no('명단에 없는 학생입니다.');
      if (has(s.teams, sid)) return { ok: false, msg: '이미 접수되었습니다.', already: true };
      const people = clamp(p.people, 1, PEOPLE_MAX, null);
      if (people === null) return no('인원을 골라 주세요.');
      this.snapshot(`${this.label(sid)} 접수`);
      const ticket = Math.max(0, ...Object.values(s.teams).map(t => t.ticket || 0)) + 1;
      s.teams[sid] = { sid, people, reg_time: kst(5), ticket };
      s.waiting.push(sid);
      return { ok: true, ticket, ahead: s.waiting.length - 1 };
    }
    if (action === 'next' || action === 'fill') {
      this.snapshot(action === 'next' ? '다음' : '빈자리 채우기');
      if (action === 'next' && s.shooting) { s.done.push(s.shooting); s.shooting = null; }
      const called = this.fill();
      this.announce(called);
      return { ok: true, called };
    }
    if (action === 'recall') {
      const last = [...s.calls].reverse().find(c => c.sids.length);
      const sids = (sid ? [sid] : last ? last.sids : []).filter(x => has(s.teams, x));
      if (!sids.length) return no('다시 부를 팀이 없습니다.');
      this.announce(sids);
      return { ok: true };
    }
    if (action === 'test_voice') {
      this.announce([], ['음성 시험입니다. 잘 들리시나요?']);
      return { ok: true };
    }
    if (action === 'undo') {
      const last = this.undo.pop();
      if (!last) return no('되돌릴 것이 없습니다.');
      Object.assign(s, last.data);
      return { ok: true, msg: `'${last.label}'을(를) 되돌렸습니다.` };
    }
    if (action === 'reset') {
      // 명단과 설정은 남긴다. 되돌리면 방송 기록도 함께 살아난다.
      this.snapshot('초기화');
      this.undo[this.undo.length - 1].data.calls = s.calls;
      Object.assign(s, { teams: {}, waiting: [], room: [], shooting: null, done: [], calls: [] });
      return { ok: true };
    }
    if (action === 'settings') {
      if ('room_size' in p) s.settings.room_size = clamp(p.room_size, 0, 5, s.settings.room_size);
      if ('repeat' in p) s.settings.repeat = clamp(p.repeat, 1, 3, s.settings.repeat);
      if (typeof p.template === 'string') {
        if (!p.template.includes('{이름}')) return no('문구에 {이름}이 들어가야 합니다.');
        s.settings.template = p.template.trim().slice(0, 200);
      }
      return { ok: true };
    }
    if (action === 'roster') return s.kind !== 'group' ? this.setRoster(p) : p.pool ? this.setPool(p) : this.addTeams(p.teams);
    if (action === 'group_save' || action === 'group_del') {
      if (s.kind !== 'group') return no('단체 화면에서만 할 수 있습니다.');
      if (sid && !has(s.students, sid)) return no('목록에 없는 팀입니다.');
      if (action === 'group_del') {
        if (!sid) return no('목록에 없는 팀입니다.');
        if (has(s.teams, sid)) return no('접수된 팀입니다. 접수를 먼저 취소해 주세요.');
        this.snapshot(`${this.label(sid)} 팀 삭제`, ['students', ...UNDO_KEYS]);
        delete s.students[sid];
        return { ok: true };
      }
      const t = cleanTeam(p.name, p.members);
      if (!t.name) return no('대표자 이름을 적어 주세요.');
      this.snapshot(`${t.name} 팀 ${sid ? '고치기' : '추가'}`, ['students', ...UNDO_KEYS]);
      if (sid) {                    // 이름이 그대로인 사람은 명단과의 연결을 지킨다
        const old = peopleOf(s.students[sid]);
        setPeople(s.students[sid], [t.name, ...t.members].map(name => {
          const i = old.findIndex(x => x.name === name);
          return i < 0 ? { name } : old.splice(i, 1)[0];
        }));
      }
      else this.newTeam(t);
      return { ok: true, count: teamCount(t) };
    }

    if (['team_put', 'team_out', 'team_rep', 'group_clear'].includes(action)) {
      return s.kind === 'group' ? this.build(action, p) : no('단체 화면에서만 할 수 있습니다.');
    }

    if (!has(s.teams, sid)) return no('접수되지 않은 팀입니다.');

    if (action === 'move') {
      if (!['waiting', 'room', 'shooting', 'done'].includes(p.to)) return no('잘못된 위치입니다.');
      const wasShooting = s.shooting === sid;
      this.snapshot(`${this.label(sid)} ${p.to === 'done' ? '촬영 완료' : '이동'}`);
      this.detach(sid);
      if (p.to === 'waiting') s.waiting.splice(clamp(p.index, 0, s.waiting.length, s.waiting.length), 0, sid);
      else if (p.to === 'room') { s.room.push(sid); this.announce([sid]); }
      else if (p.to === 'shooting') { if (s.shooting) s.room.unshift(s.shooting); s.shooting = sid; }
      else { s.done.push(sid); if (wasShooting) this.announce(this.fill()); }   // 완료 = [다음]과 같다
      return { ok: true };
    }
    if (action === 'shift') {
      const i = s.waiting.indexOf(sid);
      if (i < 0) return no('대기실에 있는 팀만 옮길 수 있습니다.');
      this.snapshot(`${this.label(sid)} 순서 변경`);
      s.waiting.splice(i, 1);
      s.waiting.splice(clamp(i + Number(p.delta), 0, s.waiting.length, i), 0, sid);
      return { ok: true };
    }
    if (action === 'people') {
      const people = clamp(p.people, 1, PEOPLE_MAX, null);
      if (people === null) return no('인원이 잘못되었습니다.');
      this.snapshot(`${this.label(sid)} 인원 변경`);
      s.teams[sid].people = people;
      return { ok: true };
    }
    if (action === 'cancel') {
      this.snapshot(`${this.label(sid)} 접수 취소`);
      this.detach(sid);
      delete s.teams[sid];
      return { ok: true };
    }
    return no('알 수 없는 동작입니다.');
  }

  newTeam(t) {
    const num = Math.max(0, ...Object.values(this.s.students).map(x => x.num)) + 1;
    this.s.students[`0-${num}`] = { sid: `0-${num}`, cls: 0, num, ...t };
  }

  // 단체 짜기. items: '반-번호'(명단에서) 또는 '팀#순서'(단체 안에서)
  build(action, p) {
    const s = this.s, no = msg => ({ ok: false, msg }), keys = ['students', ...UNDO_KEYS];
    if (action === 'group_clear') {
      this.snapshot('단체 모두 지우기', keys);
      for (const k of Object.keys(s.students)) if (!has(s.teams, k)) delete s.students[k];
      return { ok: true };
    }
    if (action === 'team_rep') {
      const list = has(s.students, p.sid) ? peopleOf(s.students[p.sid]) : [];
      if (!list[p.i]) return no('목록에 없는 사람입니다.');
      this.snapshot('대표자 바꾸기', keys);
      list.unshift(list.splice(p.i, 1)[0]);
      setPeople(s.students[p.sid], list);
      return { ok: true };
    }
    const to = action === 'team_put' ? p.to || null : null;
    if (to && !has(s.students, to)) return no('목록에 없는 팀입니다.');
    const lists = {}, moved = [], pool = s.pool || {};
    for (const [k, t] of Object.entries(s.students)) lists[k] = peopleOf(t);
    for (const item of new Set(Array.isArray(p.items) ? p.items.map(String) : [])) {
      const cut = item.split('#');
      let k = cut[0], i = +cut[1];
      if (cut.length < 2) {
        k = Object.keys(lists).find(x => lists[x].some(y => y && y.pid === item));      // 이미 다른 팀에 있으면 그 팀에서 옮긴다
        i = k ? lists[k].findIndex(y => y && y.pid === item) : -1;
        if (!k && has(pool, item)) moved.push({ name: this.poolName(item), pid: item });
      }
      if (!k || k === to || !has(lists, k) || !lists[k][i]) continue;
      moved.push(lists[k][i]);
      lists[k][i] = null;
    }
    if (!moved.length) return no('옮길 이름이 없습니다.');
    for (const k of Object.keys(lists)) {
      lists[k] = lists[k].filter(Boolean);
      if (!lists[k].length && has(s.teams, k)) return no('접수된 팀에는 한 명은 남아 있어야 합니다. 접수를 먼저 취소해 주세요.');
    }
    if (to) lists[to].push(...moved);
    if ((to ? lists[to] : moved).length > 41) return no('한 팀에 너무 많습니다.');
    this.snapshot(action === 'team_out' ? `${moved[0].name} 빼기` : to ? `${s.students[to].name} 팀에 넣기` : `${moved[0].name} 팀 만들기`, keys);
    if (action === 'team_put' && !to) this.newTeam(setPeople({}, moved));
    for (const k of Object.keys(lists)) {
      if (lists[k].length) setPeople(s.students[k], lists[k]);
      else delete s.students[k];
    }
    return { ok: true, count: moved.length };
  }

  // 같은 이름이 명단에 둘 이상이면 반을 붙인다 (예: 2반 김하늘)
  poolName(pid) {
    const x = this.s.pool[pid], same = Object.values(this.s.pool).filter(y => y.name === x.name).length;
    return same > 1 ? clsText(x) + x.name : x.name;
  }

  // 단체를 짤 때 고를 학생 명단. 짜 둔 단체는 그대로 둔다(clear 이면 접수 전 단체는 지운다).
  setPool(p) {
    const s = this.s, pool = {}, old = s.pool || {};
    for (const x of (Array.isArray(p.pool) ? p.pool : []).slice(0, 1000)) {
      const cls = clamp(x && x.cls, 0, 99, null), num = clamp(x && x.num, 1, 999, null), name = String((x && x.name) || '').trim().slice(0, 20);
      if (cls !== null && num !== null && name) pool[`${cls}-${num}`] = { cls, num, name };
    }
    const count = Object.keys(pool).length;
    if (!count) return { ok: false, msg: '명단에서 학생을 찾지 못했습니다.' };
    s.pool = old;
    this.snapshot('단체 명단 불러오기', ['pool', 'students', ...UNDO_KEYS]);
    s.pool = pool;
    for (const [k, t] of Object.entries(s.students)) {
      if (p.clear && !has(s.teams, k)) delete s.students[k];
      else if (t.pids) t.pids = t.pids.map(x => (x && has(pool, x) && has(old, x) && old[x].name === pool[x].name ? x : null));
    }
    return { ok: true, count, pool: true };
  }

  // 단체 엑셀: 이미 있는 목록은 그대로 두고 새 팀만 뒤에 붙인다 (접수한 팀이 뒤바뀌지 않도록)
  addTeams(list) {
    const s = this.s, key = t => JSON.stringify([t.name, t.members || []]);
    const seen = new Set(Object.values(s.students).map(key));
    const all = (Array.isArray(list) ? list.slice(0, 300) : []).map(t => cleanTeam(t && t.name, (t && t.members) || [])).filter(t => t.name);
    if (!all.length) return { ok: false, msg: '단체 명단을 찾지 못했습니다.' };
    const add = all.filter(t => !seen.has(key(t)) && seen.add(key(t)));
    if (add.length) this.snapshot(`단체 ${add.length}팀 불러오기`, ['students', ...UNDO_KEYS]);
    add.forEach(t => this.newTeam(t));
    return { ok: true, count: add.length, skipped: all.length - add.length };
  }

  setRoster(p) {
    const list = Array.isArray(p.students) ? p.students : [];
    const kinder = this.s.kind === 'kinder';
    const students = {};
    for (const x of list.slice(0, 1000)) {
      const cls = clamp(x && x.cls, kinder ? 0 : 1, kinder ? 0 : 99, null), num = clamp(x && x.num, 1, 999, null);
      const name = String((x && x.name) || '').trim().slice(0, 40);
      if (cls === null || num === null || !name) continue;
      const sid = `${cls}-${num}`;
      students[sid] = { sid, cls, num, name };
    }
    const count = Object.keys(students).length;
    if (!count) return { ok: false, msg: '명단에서 학생을 찾지 못했습니다.' };
    const s = this.s;
    s.students = students;
    const gone = Object.keys(s.teams).filter(x => !has(students, x));
    for (const x of gone) { this.detach(x); delete s.teams[x]; }
    this.undo = [];
    s.settings.grade = kinder || p.grade == null ? null : clamp(p.grade, 1, 12, null);
    return { ok: true, count, removed: gone.length, grade: s.settings.grade,
             classes: [...new Set(Object.values(students).map(x => x.cls))].sort((a, b) => a - b) };
  }
}
