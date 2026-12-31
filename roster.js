// 명단 엑셀(.xlsx)을 이 기기 안에서 읽는다. 엑셀 파일 자체는 서버로 보내지 않는다.
// 읽는 규칙은 로컬판 server.py 의 parse_roster() 와 같다.
const NAME = ['이름', '성명', '학생명', '학생이름'], NUM = ['번호', '번', '출석번호'], CLS = ['반', '학반', '학급'], GRADE = ['학년'];

const REP = ['대표자', '대표', '대표자이름', '대표자명', '대표자성명', '대표이름', '팀대표', '단체대표', ...NAME];
const MEMBER = /같이|함께|동행|구성원|멤버|팀원|일행|참여|촬영/;
const NOT_MEMBER = /번호|순번|연락|전화|비고|시간|학년|날짜|메모|관계|^반$/;

async function unzip(buf) {
  const v = new DataView(buf), td = new TextDecoder(), files = {};
  let e = buf.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('xlsx 아님');
  let p = v.getUint32(e + 16, true);
  for (let n = v.getUint16(e + 10, true); n > 0; n--) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true);
    const nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), at = v.getUint32(p + 42, true);
    files[td.decode(new Uint8Array(buf, p + 46, nl))] = { method, size, at };
    p += 46 + nl + xl + cl;
  }
  return async name => {
    const f = files[name];
    if (!f) return '';
    const start = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true);
    const blob = new Blob([new Uint8Array(buf, start, f.size)]);
    return f.method === 0 ? blob.text() : new Response(blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  };
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unesc = s => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(+d) : ENT[n] || m);
const attr = (tag, k) => { const m = tag.match(new RegExp(`\\s${k}="([^"]*)"`)); return m ? unesc(m[1]) : null; };
// 셀 글자만 모은다 (한자 읽기용 rPh 는 뺀다)
const texts = x => [...x.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map(m => unesc(m[1])).join('');
const colNo = ref => [...ref.replace(/\d/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

async function readSheets(buf) {
  const read = await unzip(buf);
  const shared = [...(await read('xl/sharedStrings.xml')).matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)].map(m => texts(m[1]));
  const rels = {};
  for (const m of (await read('xl/_rels/workbook.xml.rels')).matchAll(/<Relationship\b[^>]*>/g)) rels[attr(m[0], 'Id')] = attr(m[0], 'Target');
  const out = [];
  for (const m of (await read('xl/workbook.xml')).matchAll(/<(?:\w+:)?sheet\s[^>]*>/g)) {
    const target = rels[attr(m[0], 'r:id')];
    if (!target) continue;
    const xml = await read(target.startsWith('/') ? target.slice(1) : 'xl/' + target);
    const rows = [];
    for (const r of xml.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
      const row = [];
      for (const c of (r[2] || '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const type = attr(c[1], 't'), ref = attr(c[1], 'r'), body = c[2] || '';
        const vm = body.match(/<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/);
        let val = null;
        if (type === 'inlineStr') val = texts(body);
        else if (vm) val = type === 's' ? shared[+vm[1]] : type === 'str' ? unesc(vm[1]) : type === 'e' ? null : Number(vm[1]);
        row[ref ? colNo(ref) : row.length] = val;
      }
      const no = attr(r[1], 'r');
      rows[no ? +no - 1 : rows.length] = row;
    }
    out.push({ title: attr(m[0], 'name') || '', rows: Array.from(rows, x => Array.from(x || [], y => (y === undefined ? null : y))) });
  }
  return out;
}

// '6-3', '6학년 3반' → 3
const digits = v => { if (v == null) return null; if (typeof v === 'number') return Math.trunc(v); const m = String(v).match(/\d+/g); return m ? +m[m.length - 1] : null; };
// 'KIM HANEUL (김하늘)'처럼 한글 이름이 괄호에 있으면 그 이름을 쓴다
function cleanName(v) {
  const s = String(v).trim(), m = s.match(/\(([가-힣]{2,5})\)/);
  if (m) return m[1];
  return /^[가-힣\s]+$/.test(s) ? s.replace(/\s+/g, '') : s.replace(/\s+/g, ' ');
}

// '김하늘(여)' → '김하늘'. 그래야 '하늘 여 님'으로 읽지 않고, 다른 반 동명이인은 반으로 구분해 부른다.
// 같은 반에 같은 이름이 또 있으면 반으로 구분이 안 되므로 그대로 둔다.
export function dropGender(list) {
  const plain = n => n.replace(/\s*\((남|여|남자|여자)\)$/, '');
  return list.map(x => ({ ...x, name: list.some(y => y !== x && y.grade === x.grade && y.cls === x.cls && plain(y.name) === plain(x.name)) ? x.name : plain(x.name) }));
}

// 단체 명단: 대표자 열 오른쪽에 있는 이름은 모두 같이 찍는 사람이다.
// '대표자' 열이 없는 보통 명렬표(반·번호·이름)면 null 을 준다 → 명단으로 읽어 화면에서 단체를 짠다.
// 한 칸에 쉼표로 여러 명을 적어도, 옆 칸으로 나눠 적어도, 대표자 칸을 비우고 아래 줄에 이어 적어도 된다.
export async function readTeams(buf) {
  const { splitNames } = await import('./queue.js');
  const out = [];
  for (const { rows } of await readSheets(buf)) {
    let head = null, start = 0, rep = 0;
    for (let i = 0; i < Math.min(15, rows.length) && !head; i++) {
      const labels = rows[i].map(c => (c == null ? '' : String(c).replace(/\s|\(.*?\)/g, '')));
      const j = labels.findIndex(l => REP.includes(l));
      if (j < 0) continue;
      if (NAME.includes(labels[j]) && !labels.slice(j + 1).some(l => MEMBER.test(l))) return null;
      head = labels; start = i + 1; rep = j;
    }
    let cur = null;
    for (const row of rows.slice(start)) {
      // 머리글이 없으면 글자가 든 첫 칸이 대표자
      const at = head ? rep : row.findIndex(c => typeof c === 'string' && /[가-힣A-Za-z]/.test(c));
      if (at < 0) continue;
      const name = row[at] == null ? '' : cleanName(row[at]);
      const members = row.slice(at + 1).flatMap((c, k) =>
        c == null || (head && NOT_MEMBER.test(head[at + 1 + k] || '')) ? [] : splitNames(c)).filter(x => /[가-힣A-Za-z]/.test(x) && !/\d\s*명/.test(x));
      if (/[가-힣A-Za-z]/.test(name)) out.push(cur = { name, members });
      else if (cur) cur.members.push(...members);
    }
  }
  return out.some(t => t.members.length) ? out : null;
}

// kinder: 유치원 명단 — 반이 없고 이름만 있어도 된다. 번호는 엑셀에 적힌 순서대로 1번부터 매긴다.
export async function readRoster(buf, kinder) {
  const out = [];
  for (const { title, rows } of await readSheets(buf)) {
    const tt = title.replace(/ /g, ''), gm = tt.match(/(\d+)학년/), cm = tt.match(/(\d+)반/);
    let head = null, start = 0;
    for (let i = 0; i < Math.min(15, rows.length); i++) {
      const labels = rows[i].map(c => (c == null ? '' : String(c).replace(/ /g, '')));
      if (labels.some(l => NAME.includes(l))) { head = labels; start = i + 1; break; }
    }
    let groups = [];
    if (!head && kinder) groups = [{ name: 'auto', num: null, cls: null, grade: null }];  // 머리글이 없으면 글자가 든 첫 칸이 이름
    else if (!head) groups = [{ name: 2, num: 1, cls: 0, grade: null }];   // 머리글이 없으면 반·번호·이름 순서
    else {
      let lo = 0;
      head.forEach((l, j) => {
        if (!NAME.includes(l)) return;
        const g = { name: j, num: null, cls: null, grade: null };
        for (let k = lo; k < j; k++) {
          if (NUM.includes(head[k])) g.num = k;
          else if (CLS.includes(head[k])) g.cls = k;
          else if (GRADE.includes(head[k])) g.grade = k;
        }
        groups.push(g); lo = j + 1;
      });
    }
    for (const row of rows.slice(start)) for (const g of groups) {
      const cell = k => (g[k] === null || row[g[k]] === undefined ? null : row[g[k]]);
      const name = g.name === 'auto' ? row.find(c => typeof c === 'string' && /^[가-힣]{2,5}$/.test(c.replace(/\s/g, ''))) : cell('name');
      if (name == null || !String(name).trim()) continue;
      if (kinder) {
        out.push({ grade: null, cls: 0, num: out.length + 1, name: cleanName(name) });   // 엑셀에 적힌 순서대로
        continue;
      }
      const cls = g.cls !== null ? digits(cell('cls')) : cm ? +cm[1] : null, num = digits(cell('num'));
      const grade = g.grade !== null ? digits(cell('grade')) : gm ? +gm[1] : null;
      if (cls === null || num === null) continue;
      out.push({ grade, cls, num, name: cleanName(name) });
    }
  }
  return dropGender(out);
}
