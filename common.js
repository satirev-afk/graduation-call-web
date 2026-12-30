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

// 스탠바이미(LG TV)는 손대지 않으면 화면보호기가 뜨고, 영상이 화면 가득 재생 중일 때만 안 뜬다.
// 그래서 배경색과 같은 소리 없는 영상을 맨 뒤에 깔아 계속 튼다.
// TV 는 영상과 소리를 함께 틀면 서로 끊을 수 있어, 부르는 동안에는 영상을 내렸다가 끝나면 다시 튼다.
function keepAwakeVideo(src) {
  const v = document.createElement('video'), tag = document.createElement('div');
  v.muted = true; v.loop = true;
  ['muted', 'loop', 'playsinline'].forEach(a => v.setAttribute(a, ''));
  v.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;object-fit:fill;z-index:-1;pointer-events:none';
  tag.style.cssText = 'position:fixed;right:1vmin;bottom:.4vmin;font-size:1.7vmin;color:#8fa3c2;z-index:9;pointer-events:none';
  document.body.appendChild(v); document.body.appendChild(tag);
  let quiet = false, last = -1;
  const start = () => {
    if (quiet) return;
    last = -1;
    v.src = src;
    const p = v.play();
    if (p && p.catch) p.catch(() => {});
  };
  document.addEventListener('speakstart', () => {
    if (quiet) return;
    quiet = true;
    v.pause(); v.removeAttribute('src'); v.load();
  });
  document.addEventListener('speakend', () => { quiet = false; start(); });
  setInterval(() => {                 // 5초마다 살펴보고 멈춰 있으면 다시 튼다
    if (quiet || document.hidden) return;
    const ok = !v.paused && v.currentTime !== last;
    last = v.currentTime;
    tag.textContent = ok ? '화면 유지 중' : '화면 유지 안 됨';
    if (!ok) start();
  }, 5000);
  start();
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
// 한국어 목소리 순서: 엣지 자연스러운 목소리 → 기기에 깔린 목소리 → 그 밖(구글 인터넷 목소리 등)
// 구글 인터넷 목소리는 학교망에서 막히거나 말없이 끊기는 일이 있어 뒤로 둔다
function koVoices() {
  if (!('speechSynthesis' in window)) return [];
  const vs = speechSynthesis.getVoices().filter(v => /^ko/i.test(v.lang));
  const rank = v => (/natural/i.test(v.name) ? 0 : v.localService ? 1 : 2);
  return vs.slice().sort((a, b) => rank(a) - rank(b));
}
function koVoice() { return koVoices()[0] || null; }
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

let lastUtter = null; // 크롬이 읽는 도중 지워 버려 소리가 끊기는 일을 막으려고 붙잡아 둔다
function speakOnce(text, voice) {
  return new Promise(resolve => {
    const u = new SpeechSynthesisUtterance(text);
    if (voice) u.voice = voice;
    u.lang = 'ko-KR'; u.rate = 0.9; u.pitch = 1; u.volume = 1;
    lastUtter = u;
    let done = false, started = false, t0 = 0;
    const fin = ok => { if (!done) { done = true; resolve(ok); } };
    u.onstart = () => { started = true; t0 = Date.now(); };
    // 목소리가 있다고 해 놓고 소리 없이 바로 '끝'이라고 하는 기기가 있다 → 그건 실패로 본다
    u.onend = () => fin(started && Date.now() - t0 > 400);
    u.onerror = e => fin(!!(e && /interrupted|canceled/.test(e.error)) && started);
    // 3초 안에 읽기 시작을 안 하면 실패로 본다 (목소리가 없거나 막힌 경우)
    setTimeout(() => { if (!started && !done) { speechSynthesis.cancel(); fin(false); } }, 3000);
    setTimeout(() => fin(true), 4000 + text.length * 250);  // 끝 알림이 안 오는 브라우저 대비
    // 크롬이 멈춘 상태로 남아 아무것도 안 읽는 일이 있어 먼저 비우고 깨운다
    speechSynthesis.cancel();
    speechSynthesis.resume();
    setTimeout(() => speechSynthesis.speak(u), 50);
  });
}
// ---- 목소리가 없는 기기(스탠바이미 등): 소리 파일을 받아서 튼다 ----
// 1) 구글 음성 파일(이름까지 읽음)  2) 막히면 사이트에 넣어 둔 '대기번호 ○번' 파일(이름 없이)
const player = new Audio();
player.preload = 'auto';
// 첫 화면을 누를 때 한 번 소리를 내 두어야 나중에도 브라우저가 틀어 준다
function unlockAudio() {
  document.dispatchEvent(new Event('speakstart'));   // 뒤이어 나오는 시험 방송이 끝나면 speakend
  try {
    player.src = 'sounds/silence.wav';
    const p = player.play();
    if (p && p.catch) p.catch(() => {});
  } catch (e) {}
}
function playUrl(url, maxMs) {
  return new Promise(resolve => {
    let done = false, started = false;
    const fin = ok => {
      if (done) return;
      done = true;
      player.onended = player.onerror = player.onplaying = null;
      resolve(ok);
    };
    player.onplaying = () => { started = true; };
    player.onended = () => fin(true);
    player.onerror = () => fin(false);
    setTimeout(() => { if (!started) { player.pause(); fin(false); } }, 6000); // 6초 안에 못 받으면 실패
    setTimeout(() => fin(started), maxMs || 20000);
    player.src = url;
    const p = player.play();
    if (p && p.catch) p.catch(() => fin(false));
  });
}
let googleOffUntil = 0; // 구글이 막히면 5분 동안은 바로 번호 파일로
async function speakGoogle(text) {
  if (Date.now() < googleOffUntil) return false;
  const url = 'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=ko&ttsspeed=0.9&q=' +
    encodeURIComponent(text.slice(0, 190));
  const ok = await playUrl(url, 4000 + text.length * 300);
  if (!ok) googleOffUntil = Date.now() + 5 * 60 * 1000;
  return ok;
}
// '대기번호 12번'을 찾아 미리 만든 파일로 읽는다. 이름은 읽지 못하고 화면에만 나온다
async function speakClips(text) {
  const m = text.match(/(\d+)\s*번/);
  const n = m ? +m[1] : 0;
  let ok = false;
  if (n >= 1 && n <= 199) ok = await playUrl('sounds/n' + n + '.wav', 6000);
  if (/상담실/.test(text)) ok = (await playUrl('sounds/come.wav', 6000)) || ok;
  else if (/켜졌/.test(text)) ok = await playUrl('sounds/on.wav', 6000);
  return ok;
}
let synthBroken = false; // 이 기기의 읽기 기능이 실패하면 다음부터는 소리 파일로
const spoke = () => { document.dispatchEvent(new Event('speechok')); return true; };
async function speak(text) {
  const said = forSpeech(text);
  // 1) 기기에 한국어 목소리가 있으면 그것으로 (선생님 PC 등). 안 되면 다른 한국어 목소리로 한 번 더
  if (!synthBroken) {
    const tries = koVoices().slice(0, 2);
    for (const v of tries) if (await speakOnce(said, v)) return spoke();
    if (tries.length) synthBroken = true;
  }
  // 2) 구글 음성 파일  3) 번호만 읽는 파일
  if (await speakGoogle(said)) return spoke();
  if (await speakClips(text)) return spoke();
  document.dispatchEvent(new Event('speechfail'));
  return false;
}
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => koVoice();

// 호출을 순서대로 읽어 주는 줄
function makeAnnouncer() {
  const queue = [];
  let busy = false;
  async function run() {
    if (busy) return;
    busy = true;
    document.dispatchEvent(new Event('speakstart'));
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
    document.dispatchEvent(new Event('speakend'));
  }
  return { add(item) { queue.push(item); run(); } };
}
