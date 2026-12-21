// 대기열 규칙. 선생님 화면이 계산해서 저장하고, 접수만 서버(grad_register)가 직접 처리한다.
export const APP_VERSION = '3.7';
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

  snapshot(label) {
    const data = {};
    for (const k of UNDO_KEYS) data[k] = structuredClone(this.s[k]);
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
    this.s.calls.push({ seq: this.s.call_seq, sids, texts: texts || sids.map(x => this.callText(x)), time: kst(8) });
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
    if (action === 'roster') return this.setRoster(p);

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
