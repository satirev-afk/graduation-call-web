// 세 화면이 함께 쓰는 도우미. 스탠바이미의 오래된 브라우저에서도 돌도록 ?? 와 ?. 는 쓰지 않는다.
const ROLE = document.documentElement.dataset.role;
const KEY = 'gradcall_';

// 로그인 열쇠. 선생님으로 로그인한 기기는 접수·호출 화면도 열 수 있다.
const getToken = () => localStorage.getItem(KEY + ROLE) || localStorage.getItem(KEY + 'teacher') || '';
function goLogin() {
  localStorage.removeItem(localStorage.getItem(KEY + ROLE) ? KEY + ROLE : KEY + 'teacher');
  location.replace('login.html?role=' + ROLE);
}

// 서버 함수 부르기 (Supabase). config.js 의 공개 열쇠로는 grad_ 함수만 부를 수 있다.
async function rpc(name, args) {
  const c = window.GRAD_CONFIG;
  if (!c || !c.url) throw new Error('config');
  const headers = { 'Content-Type': 'application/json', apikey: c.key };
  if (c.key.indexOf('eyJ') === 0) headers.Authorization = 'Bearer ' + c.key;
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(c.url + '/rest/v1/rpc/' + name, { method: 'POST', headers, body: JSON.stringify(args || {}), cache: 'no-store', signal: ctl.signal });
    if (!res.ok) throw new Error('http ' + res.status);
    return await res.json();
  } finally { clearTimeout(timer); }
}
// 로그인이 필요한 함수
async function call(name, args) {
  const r = await rpc(name, Object.assign({ p_token: getToken() }, args));
  if (r.login) { goLogin(); throw new Error('login'); }
  return r;
}

// 1초마다 서버에 물어본다. 바뀌었을 때는 r.state 가 있고, 그대로면 r.same 이다.
function startPolling(onData, onConn) {
  let version = 0, miss = 0, busy = false, again = false;
  async function tick() {
    if (busy) { again = true; return; }
    busy = true;
    try {
      const r = await call('grad_state', { p_role: ROLE, p_v: version });
      if (miss >= 2) onConn(true);
      miss = 0;
      if (r.v >= version) { version = r.v; onData(r); }   // 늦게 도착한 옛 내용은 버린다
    } catch (e) {
      miss += 1;
      if (miss === 2) onConn(false);       // 한 번 놓친 것은 바로 다시 해 본다
    }
    busy = false;
    if (again) { again = false; tick(); }
  }
  setInterval(tick, 1000);
  tick();
  return { refresh: tick, seen: v => { version = Math.max(version, v); } };
}

// 화면이 저절로 꺼지지 않게 한다 (지원하는 기기만)
function keepAwake() {
  const on = () => { if (navigator.wakeLock && !document.hidden) navigator.wakeLock.request('screen').catch(() => {}); };
  document.addEventListener('visibilitychange', on);
  document.addEventListener('pointerdown', on, { once: true });
  on();
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const peopleText = n => (n >= 5 ? '5명 이상' : n + '명');

// ---- 음성: 띵동 소리 + 한국어 읽기 ----
let audioCtx = null;
function chime() {
  return new Promise(resolve => {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const t0 = audioCtx.currentTime;
      [[880, 0], [698.5, 0.45]].forEach(([f, dt]) => {
        const o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t0 + dt);
        g.gain.exponentialRampToValueAtTime(0.5, t0 + dt + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.9);
        o.connect(g).connect(audioCtx.destination);
        o.start(t0 + dt); o.stop(t0 + dt + 1);
      });
      setTimeout(resolve, 1300);
    } catch (e) { resolve(); }
  });
}
function koVoice() {
  if (!('speechSynthesis' in window)) return null;
  const vs = speechSynthesis.getVoices().filter(v => /^ko/i.test(v.lang));
  return vs.find(v => /google|heami|sunhi|yuna|neural|online/i.test(v.name)) || vs[0] || null;
}
// 음성이 '1번'을 '한번'으로 읽지 않게, 읽을 때만 번호와 반을 한글로 바꾼다 (1번 → 일번, 12번 → 십이번)
function readNumber(n) {
  const d = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'], u = ['', '십', '백', '천'];
  const s = String(Number(n));
  if (s === '0') return '영';
  if (s.length > 4) return s;
  return s.split('').map((c, i) => {
    const unit = u[s.length - 1 - i];
    return c === '0' ? '' : (c === '1' && unit ? '' : d[+c]) + unit;
  }).join('');
}
const forSpeech = text => text.replace(/(\d+)\s*(번|반)/g, (m, n, w) => readNumber(n) + w);

function speak(text) {
  text = forSpeech(text);
  return new Promise(resolve => {
    if (!('speechSynthesis' in window)) return resolve(false);
    const u = new SpeechSynthesisUtterance(text);
    const v = koVoice();
    if (v) u.voice = v;
    u.lang = 'ko-KR'; u.rate = 0.9; u.pitch = 1; u.volume = 1;
    let done = false;
    const fin = ok => { if (!done) { done = true; resolve(ok); } };
    u.onend = () => fin(true);
    u.onerror = () => fin(false);
    setTimeout(() => fin(true), 4000 + text.length * 250);  // 끝 알림이 안 오는 브라우저 대비
    speechSynthesis.speak(u);
  });
}
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => koVoice();

// 호출을 순서대로 읽어 주는 줄
function makeAnnouncer() {
  const queue = [];
  let busy = false;
  async function run() {
    if (busy) return;
    busy = true;
    while (queue.length) {
      const { texts, repeat, onStart, onEnd } = queue.shift();
      onStart && onStart();
      await chime();
      for (let r = 0; r < repeat; r++) {
        for (const t of texts) await speak(t);
        if (r < repeat - 1) await new Promise(s => setTimeout(s, 700));
      }
      await new Promise(s => setTimeout(s, 500));
      onEnd && onEnd();
    }
    busy = false;
  }
  return { add(item) { queue.push(item); run(); } };
}
