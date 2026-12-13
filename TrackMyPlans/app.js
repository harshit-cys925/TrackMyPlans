'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const read = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { toast('Could not save. Check that browser storage is allowed.'); } };

let session = read('tmp_session', { guest: true });
const DEF = () => ({ tasks: [], log: [], timer: { end: null, left: 25 * 60000, total: 25 * 60000, subject: '', sid: null }, habits: [], hlog: {}, favs: [], profile: { name: '', goal: 120, sound: 'chime', custom: '' } });
let db = DEF();
const dbKey = () => 'tmp_data_' + (session.email || 'guest');
const load = () => { db = Object.assign(DEF(), read(dbKey(), {})); db.profile = Object.assign(DEF().profile, db.profile); };
const save = () => write(dbKey(), db);

function toast(msg) {
  const d = document.createElement('div');
  d.className = 'toast'; d.textContent = msg;
  $('#toasts').append(d);
  setTimeout(() => d.remove(), 7000);
}
function notify(title, body) {
  playSound();
  toast(title + ': ' + body);
  if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body });
}

/* ---------- Accounts (stored on this device) ---------- */
async function hash(pw, salt) {
  if (window.crypto && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + pw));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 0; for (const c of salt + pw) h = (h * 31 + c.charCodeAt(0)) | 0; return String(h);
}
let signup = false;
function authUI() {
  $('#authTitle').textContent = signup ? 'Create account' : 'Log in';
  $('#aGo').textContent = signup ? 'Create account' : 'Log in';
  $('#aSwitch').textContent = signup ? 'Have an account? Log in' : 'New here? Create an account';
  $('#aPass').autocomplete = signup ? 'new-password' : 'current-password';
  $('#aErr').textContent = '';
}
function header() {
  $('#who').textContent = db.profile.name || session.email || 'Guest';
  $('#authBtn').textContent = session.email ? 'Log out' : 'Log in';
}
function setSession(s) {
  session = s; write('tmp_session', s); load(); header(); renderAll();
}
$('#authBtn').onclick = () => {
  if (session.email) { setSession({ guest: true }); return; }
  signup = false; authUI(); $('#authDlg').showModal();
};
$('#aSwitch').onclick = () => { signup = !signup; authUI(); };
$('#aGuest').onclick = () => { $('#authDlg').close(); setSession({ guest: true }); };
$('#aGo').onclick = async e => {
  e.preventDefault();
  const email = $('#aEmail').value.trim().toLowerCase(), pw = $('#aPass').value;
  if (!/^\S+@\S+\.\S+$/.test(email)) { $('#aErr').textContent = 'Enter a valid email address.'; return; }
  if (pw.length < 6) { $('#aErr').textContent = 'Password needs at least 6 characters.'; return; }
  const users = read('tmp_users', {});
  if (signup) {
    if (users[email]) { $('#aErr').textContent = 'That email already has an account. Log in instead.'; return; }
    const salt = Math.random().toString(36).slice(2);
    users[email] = { salt, h: await hash(pw, salt) }; write('tmp_users', users);
    // carry guest progress into the new account
    if (!localStorage.getItem('tmp_data_' + email)) write('tmp_data_' + email, read('tmp_data_guest', {}));
  } else {
    const u = users[email];
    if (!u || u.h !== await hash(pw, u.salt)) { $('#aErr').textContent = 'Email or password is wrong.'; return; }
  }
  $('#authDlg').close(); $('#aPass').value = '';
  setSession({ email });
};

/* ---------- Timer ---------- */
const CIRC = 339.3;
const fmt = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
const dayKey = t => new Date(t).toDateString();
function renderTimer() {
  const t = db.timer, left = t.end ? t.end - Date.now() : t.left;
  $('#clock').textContent = fmt(left);
  $('#arc').style.strokeDashoffset = CIRC * (1 - Math.max(0, left) / t.total);
  $('#startBtn').textContent = t.end ? 'Pause' : (t.left < t.total ? 'Resume' : 'Start');
  document.title = t.end ? fmt(left) + ' · TrackMyPlans' : 'TrackMyPlans';
}
// Records the time actually studied (including while the timer is still running or paused).
function accrue() {
  const t = db.timer;
  if (!t.sid) { if (t.end || t.left < t.total) t.sid = Date.now(); else return false; } // timers saved by an older version
  const left = t.end ? t.end - Date.now() : t.left;
  const min = Math.min(t.total, Math.max(0, t.total - left)) / 60000;
  if (min <= 0) return false;
  let e = db.log.find(l => l.sid === t.sid);
  if (!e) { e = { sid: t.sid, subject: t.subject || 'Study', min: 0, at: t.sid }; db.log.push(e); }
  if (Math.abs(e.min - min) < 1e-4) return false;
  e.min = min; return true;
}
$('#startBtn').onclick = () => {
  const t = db.timer;
  if (t.end) { t.left = t.end - Date.now(); accrue(); t.end = null; }
  else {
    if (t.left === t.total) {
      const m = Math.min(180, Math.max(1, +$('#mins').value || 25));
      t.total = t.left = m * 60000; t.subject = $('#subject').value.trim() || 'Study'; t.sid = Date.now();
    }
    t.end = Date.now() + t.left;
  }
  save(); renderTimer(); renderLog();
};
$('#resetBtn').onclick = () => {
  accrue();
  const m = Math.min(180, Math.max(1, +$('#mins').value || 25));
  db.timer = { end: null, left: m * 60000, total: m * 60000, subject: '', sid: null };
  save(); renderTimer(); renderLog();
};
function renderLog() {
  const today = db.log.filter(l => dayKey(l.at) === dayKey(Date.now()));
  $('#today').textContent = Math.round(today.reduce((a, l) => a + l.min, 0));
  $('#log').innerHTML = today.slice(-4).reverse().map(l => `<li>${esc(l.subject)} <small>${fmtMin(l.min)}</small></li>`).join('');
}
const fmtMin = m => m >= 1 ? Math.round(m) + ' min' : Math.max(1, Math.round(m * 60)) + ' sec';
function tick() {
  const t = db.timer;
  if (t.end && t.end - Date.now() <= 0) {
    t.left = 0; t.end = null; accrue();
    notify('Session complete', 'Nice work. Take a short break.');
    db.timer = { end: null, left: t.total, total: t.total, subject: '', sid: null };
    save(); renderLog();
  } else if (accrue()) { save(); renderLog(); if (view === 'dash') renderDash(); }
  renderTimer();
}

/* ---------- Tasks and reminders ---------- */
$('#taskForm').onsubmit = e => {
  e.preventDefault();
  db.tasks.push({ id: Date.now(), title: $('#tTitle').value.trim(), due: $('#tDue').value, est: +$('#tEst').value || 45, rem: +$('#tRem').value, done: false });
  e.target.reset(); $('#tRem').value = '30';
  save(); renderTasks(); checkReminders();
};
function renderTasks() {
  const now = Date.now();
  const list = [...db.tasks].sort((a, b) => a.done - b.done || (a.due || '9').localeCompare(b.due || '9'));
  $('#tasks').innerHTML = list.length ? list.map(t => {
    const over = !t.done && t.due && new Date(t.due).getTime() < now;
    return `<li class="${t.done ? 'done' : ''} ${over ? 'over' : ''}"><input type="checkbox" data-id="${t.id}" ${t.done ? 'checked' : ''} aria-label="Done">
      <span class="t">${esc(t.title)}<br><small>${t.due ? (over ? 'Overdue · ' : 'Due ') + new Date(t.due).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'No deadline'}</small></span>
      <button class="ghost" data-del="${t.id}">Delete</button></li>`;
  }).join('') : '<li><span class="muted">No tasks yet. Add your first one above.</span></li>';
}
$('#tasks').onclick = e => {
  const id = +(e.target.dataset.id || e.target.dataset.del);
  if (!id) return;
  if (e.target.dataset.del) db.tasks = db.tasks.filter(t => t.id !== id);
  else { const t = db.tasks.find(t => t.id === id); if (t) t.done = e.target.checked; }
  save(); renderTasks();
};
function checkReminders() {
  const now = Date.now(); let changed = false;
  db.tasks.forEach(t => {
    if (t.done || !t.due) return;
    const due = new Date(t.due).getTime();
    if (!t.sent && now >= due - t.rem * 60000 && now < due) { t.sent = true; changed = true; notify('Coming up', `${t.title} is due ${new Date(due).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`); }
    if (!t.late && now >= due) { t.late = true; changed = true; notify('Overdue', `${t.title} was due and is not done yet.`); }
  });
  if (changed) { save(); renderTasks(); }
}
$('#notifBtn').onclick = async () => {
  if (!('Notification' in window)) return toast('This browser does not support notifications.');
  const r = await Notification.requestPermission();
  toast(r === 'granted' ? 'Notifications are on. Keep this tab open to get reminders.' : 'Notifications are blocked. Reminders will show inside the page.');
};

/* ---------- Day planner ---------- */
const hm = d => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
function makePlan(problem) {
  const p = problem.toLowerCase();
  const heavy = /tired|overwhelm|burn|stress|anxious|lazy|distract|phone|can'?t focus|confus/.test(p);
  const focus = heavy ? 20 : 40, brk = 10;
  const words = p.split(/\W+/).filter(w => w.length > 3);
  let todo = db.tasks.filter(t => !t.done).sort((a, b) => {
    const mA = words.some(w => a.title.toLowerCase().includes(w)) ? 0 : 1, mB = words.some(w => b.title.toLowerCase().includes(w)) ? 0 : 1;
    return (a.due || '9').localeCompare(b.due || '9') || mA - mB;
  });
  const out = [];
  if (!todo.length) return [{ tip: true, text: 'You have no pending tasks. Add what you need to do under Tasks, then ask again.' }];
  let cur = new Date(); cur.setMinutes(Math.ceil(cur.getMinutes() / 5) * 5, 0, 0);
  const end = new Date(); end.setHours(22, 0, 0, 0);
  if (cur >= end) end.setTime(cur.getTime() + 2 * 3600000);
  const later = [];
  todo.forEach(t => {
    let need = t.est, part = 1;
    while (need > 0) {
      const len = Math.min(focus, need), stop = new Date(cur.getTime() + len * 60000);
      if (stop > end) { later.push(t.title); break; }
      out.push({ time: `${hm(cur)} – ${hm(stop)}`, text: t.title + (t.est > focus ? ` (part ${part++})` : '') });
      cur = stop; need -= len;
      const b = new Date(cur.getTime() + brk * 60000);
      if (b < end && (need > 0 || t !== todo[todo.length - 1])) { out.push({ brk: true, time: `${hm(cur)} – ${hm(b)}`, text: 'Break. Stretch, drink water.' }); cur = b; }
    }
  });
  if (later.length) out.push({ tip: true, text: 'Not enough time left today for: ' + [...new Set(later)].join(', ') + '. Move these to tomorrow.' });
  if (/phone|distract/.test(p)) out.push({ tip: true, text: 'Tip: keep your phone in another room during focus blocks.' });
  if (/tired|burn|sleep/.test(p)) out.push({ tip: true, text: 'Tip: do the hardest task first, and sleep 7+ hours tonight.' });
  if (/overwhelm|stress|anxious/.test(p)) out.push({ tip: true, text: 'Tip: you only need to start the first block. Ignore the rest until it ends.' });
  return out;
}
$('#planBtn').onclick = () => {
  const text = $('#problem').value.trim();
  if (!text) { toast('Tell me what the problem is first, then I will build your plan.'); return; }
  $('#plan').innerHTML = makePlan(text).map(i => `<li class="${i.brk ? 'brk' : ''} ${i.tip ? 'tip' : ''}">${i.time ? `<b>${i.time}</b>` : ''}<span class="t">${esc(i.text)}</span></li>`).join('');
};


/* ---------- Sounds ---------- */
let actx;
const AC = window.AudioContext || window.webkitAudioContext;
function ctx() { try { actx = actx || new AC(); if (actx.resume) actx.resume(); } catch (e) { actx = null; } return actx; }
document.addEventListener('click', ctx, { once: true });
function tone(f, t0, d, type = 'sine', g = .25) {
  const o = actx.createOscillator(), v = actx.createGain();
  o.type = type; o.frequency.value = f;
  v.gain.setValueAtTime(g, t0); v.gain.exponentialRampToValueAtTime(.001, t0 + d);
  o.connect(v); v.connect(actx.destination); o.start(t0); o.stop(t0 + d);
}
const SOUNDS = {
  chime: t => [880, 1175, 1568].forEach((f, i) => tone(f, t + i * .18, .9)),
  soft: t => { tone(523, t, 1.2, 'triangle'); tone(659, t + .25, 1.2, 'triangle'); },
  bell: t => { tone(660, t, 2, 'sine', .3); tone(1320, t, 1.5, 'sine', .12); },
  beep: t => [0, .3, .6].forEach(o => tone(1000, t + o, .15, 'square', .1))
};
function playSound(name = db.profile.sound) {
  if (name === 'none') return;
  if (name === 'custom' && db.profile.custom) { new Audio(db.profile.custom).play().catch(() => toast('Your sound file could not be played.')); return; }
  if (ctx()) (SOUNDS[name] || SOUNDS.chime)(actx.currentTime);
}

/* ---------- Views ---------- */
let view = (location.hash || '#home').slice(1);
if (!['home', 'dash', 'track', 'prof'].includes(view)) view = 'home';
function show(v) {
  view = v;
  document.querySelectorAll('main[data-view]').forEach(m => m.hidden = m.dataset.view !== v);
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  if (v === 'dash') renderDash(); if (v === 'track') renderTrack(); if (v === 'prof') renderProf();
  try { history.replaceState(null, '', '#' + v); } catch (e) { /* ignore */ }
}
$('#nav').onclick = e => { if (e.target.dataset.v) show(e.target.dataset.v); };

/* ---------- Dashboard ---------- */
const dk = d => { const x = new Date(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
const minsOn = k => Math.round(db.log.filter(l => dk(l.at) === k).reduce((a, l) => a + l.min, 0));
const back = n => { const d = new Date(); d.setDate(d.getDate() - n); return d; };
function streak(has) { let n = 0, i = has(dk(back(0))) ? 0 : 1; while (i < 400 && has(dk(back(i)))) { n++; i++; } return n; }
function renderDash() {
  const goal = db.profile.goal || 120, tm = minsOn(dk(new Date())), now = Date.now();
  const days = [6, 5, 4, 3, 2, 1, 0].map(back), mins = days.map(d => minsOn(dk(d))), max = Math.max(60, ...mins);
  const open = db.tasks.filter(t => !t.done), over = open.filter(t => t.due && new Date(t.due).getTime() < now).length;
  const hd = (db.hlog[dk(new Date())] || []).filter(id => db.habits.some(h => h.id === id)).length;
  const subj = {}; db.log.filter(l => l.at > now - 7 * 864e5).forEach(l => subj[l.subject] = (subj[l.subject] || 0) + l.min);
  const top = Object.entries(subj).sort((a, b) => b[1] - a[1]).slice(0, 4);
  $('#dashBody').innerHTML = `
    <div class="card stat"><span class="muted">Today</span><b>${tm} / ${goal} min</b><div class="meter"><i style="width:${Math.min(100, tm / goal * 100)}%"></i></div></div>
    <div class="card stat"><span class="muted">Study streak</span><b>${streak(k => minsOn(k) > 0)} days</b></div>
    <div class="card stat"><span class="muted">Tasks</span><b>${open.length} open</b>${db.tasks.length - open.length} done${over ? ` · <span style="color:var(--warn)">${over} overdue</span>` : ''}</div>
    <div class="card stat"><span class="muted">Habits today</span><b>${hd} / ${db.habits.length}</b></div>
    <div class="card" style="grid-column:1/-1"><h2>Last 7 days (minutes)</h2><div class="bars">${days.map((d, i) => `<div title="${mins[i]} min"><span>${mins[i]}</span><i style="height:${mins[i] / max * 100}%"></i><span>${d.toLocaleDateString([], { weekday: 'short' })}</span></div>`).join('')}</div></div>
    <div class="card" style="grid-column:1/-1"><h2>Top subjects this week</h2><ul class="list small">${top.length ? top.map(([s, m]) => `<li><span class="t">${esc(s)}</span>${Math.round(m)} min</li>`).join('') : '<li><span class="muted">Finish a timer session to see subjects here.</span></li>'}</ul></div>`;
}

/* ---------- Daily tracker ---------- */
$('#habitForm').onsubmit = e => {
  e.preventDefault();
  db.habits.push({ id: Date.now(), name: $('#hName').value.trim() });
  e.target.reset(); save(); renderTrack();
};
function renderTrack() {
  const days = [6, 5, 4, 3, 2, 1, 0].map(back);
  if (!db.habits.length) { $('#habitTable').innerHTML = '<tr><td class="muted">No habits yet. Add one above and tick it off every day.</td></tr>'; return; }
  $('#habitTable').innerHTML = `<tr><th>Habit</th>${days.map(d => `<th>${d.toLocaleDateString([], { weekday: 'short', day: 'numeric' })}</th>`).join('')}<th>Streak</th><th></th></tr>` +
    db.habits.map(h => `<tr><td>${esc(h.name)}</td>${days.map(d => `<td><input type="checkbox" data-h="${h.id}" data-d="${dk(d)}" ${(db.hlog[dk(d)] || []).includes(h.id) ? 'checked' : ''} aria-label="${esc(h.name)} on ${dk(d)}"></td>`).join('')}<td>${streak(k => (db.hlog[k] || []).includes(h.id))}</td><td><button class="ghost" data-hdel="${h.id}">Delete</button></td></tr>`).join('');
}
$('#habitTable').onclick = e => {
  const del = +e.target.dataset.hdel, id = +e.target.dataset.h;
  if (del) { db.habits = db.habits.filter(h => h.id !== del); save(); renderTrack(); }
  else if (id) {
    const k = e.target.dataset.d, a = db.hlog[k] || [];
    db.hlog[k] = e.target.checked ? [...new Set([...a, id])] : a.filter(x => x !== id);
    save(); renderTrack();
  }
};

/* ---------- Profile ---------- */
function renderProf() {
  const p = db.profile;
  $('#pName').value = p.name; $('#pGoal').value = p.goal; $('#pSound').value = p.sound;
  $('#pAcc').value = session.email || 'Guest (data stays on this device)';
  $('#avatar').textContent = (p.name || session.email || 'G')[0].toUpperCase();
  $('#pMsg').textContent = p.custom ? 'Your own sound file is saved.' : '';
}
$('#pName').onchange = () => { db.profile.name = $('#pName').value.trim(); save(); header(); renderProf(); };
$('#pGoal').onchange = () => { db.profile.goal = Math.min(900, Math.max(10, +$('#pGoal').value || 120)); save(); renderProf(); };
$('#pSound').onchange = () => {
  if ($('#pSound').value === 'custom' && !db.profile.custom) { $('#pMsg').textContent = 'Upload a sound file first.'; $('#pSound').value = db.profile.sound; return; }
  db.profile.sound = $('#pSound').value; save(); playSound();
};
$('#testSnd').onclick = () => playSound($('#pSound').value);
$('#pFile').onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  if (f.size > 1.5 * 1024 * 1024) { $('#pMsg').textContent = 'That file is over 1.5 MB. Choose a shorter sound.'; return; }
  const r = new FileReader();
  r.onload = () => { db.profile.custom = r.result; db.profile.sound = 'custom'; save(); renderProf(); playSound(); };
  r.readAsDataURL(f);
};
$('#exportBtn').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' }));
  a.download = 'trackmyplans-data.json'; a.click();
};
$('#wipeBtn').onclick = () => {
  if (!confirm('Delete all tasks, logs and habits for this profile? This cannot be undone.')) return;
  db = DEF(); save(); renderAll();
};

/* ---------- Soothing sounds (YouTube) ---------- */
const OK = /^[\w-]+$/;
function ytParse(u) {
  try {
    const x = new URL(u.trim()), list = x.searchParams.get('list') || '';
    let id = x.searchParams.get('v') || '';
    if (x.hostname === 'youtu.be') id = x.pathname.slice(1);
    else if (/^\/(embed|shorts|live)\//.test(x.pathname)) id = x.pathname.split('/')[2];
    if (/^[\w-]{11}$/.test(id)) return { id, list: OK.test(list) ? list : '' };
    if (OK.test(list)) return { id: '', list };
  } catch (e) { /* not a URL */ }
  return null;
}
let yt = null, ytLoad = null, cur = null;
function loadYT() {
  if (ytLoad) return ytLoad;
  ytLoad = new Promise((res, rej) => {
    if (window.YT && YT.Player) return res();
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { ytLoad = null; rej(new Error('offline')); };
    window.onYouTubeIframeAPIReady = res;
    document.head.append(s);
  });
  return ytLoad;
}
const setNP = (msg, link) => {
  $('#np').textContent = msg;
  if (link) { const a = document.createElement('a'); a.href = link; a.target = '_blank'; a.rel = 'noopener'; a.textContent = ' Open on YouTube'; $('#np').append(a); }
};
const ytLink = y => y.id ? 'https://www.youtube.com/watch?v=' + y.id : 'https://www.youtube.com/playlist?list=' + y.list;
function ytState(e) {
  const p = e.target;
  if (e.data === 1) { $('#pp').textContent = 'Pause'; setNP('Playing: ' + ((p.getVideoData() || {}).title || 'your sound')); }
  else if (e.data === 2) $('#pp').textContent = 'Play';
  else if (e.data === 0) { if (cur && !cur.list) p.playVideo(); else $('#pp').textContent = 'Play'; }
}
function ytErr(e) {
  const m = { 2: 'That link is not valid.', 5: 'Your browser could not play this video.', 100: 'This video was removed or is private.', 101: 'The owner blocked this video from playing outside YouTube.', 150: 'The owner blocked this video from playing outside YouTube.', 152: 'The owner blocked this video from playing outside YouTube.', 153: 'YouTube needs the page to run from a web address (see the README).' };
  setNP((m[e.data] || 'This video cannot be played here.') + ' Try another link or', ytLink(cur));
  $('#pp').textContent = 'Play';
}
async function playYT(y) {
  cur = y;
  if (location.protocol === 'file:') { setNP('YouTube blocks players on pages opened as a file. Start the site with Live Server (right-click index.html, then "Open with Live Server") and try again.'); return; }
  setNP('Loading…');
  try { await loadYT(); } catch (e) { setNP('Could not reach YouTube. Check your internet connection.'); return; }
  if (yt && yt.destroy) yt.destroy();
  $('#ytHost').innerHTML = '<div id="ytDiv"></div>';
  const vars = { autoplay: 1, controls: 0, playsinline: 1, rel: 0, origin: location.origin };
  if (y.list) { vars.list = y.list; vars.listType = 'playlist'; }
  yt = new YT.Player('ytDiv', {
    width: '160', height: '90', videoId: y.id || undefined, playerVars: vars,
    events: { onReady: e => { e.target.setVolume(+$('#vol').value); e.target.playVideo(); ['#pp', '#pv', '#pn'].forEach(s => $(s).disabled = false); $('#pv').disabled = $('#pn').disabled = !y.list; }, onStateChange: ytState, onError: ytErr }
  });
}
$('#pp').onclick = () => { if (!yt || !yt.getPlayerState) return; yt.getPlayerState() === 1 ? yt.pauseVideo() : yt.playVideo(); };
$('#pv').onclick = () => yt && yt.previousVideo();
$('#pn').onclick = () => yt && yt.nextVideo();
$('#vol').oninput = () => yt && yt.setVolume && yt.setVolume(+$('#vol').value);
function renderFavs() {
  $('#favs').innerHTML = db.favs.length ? db.favs.map((f, i) => `<li><button data-play="${i}">${esc(f.name)}</button><button class="ghost" data-rm="${i}" aria-label="Remove">✕</button></li>`).join('') : '';
}
$('#musicForm').onsubmit = e => {
  e.preventDefault();
  const y = ytParse($('#mUrl').value);
  if (!y) { toast('That does not look like a YouTube video or playlist link.'); return; }
  playYT(y);
  if (!db.favs.some(f => f.id === y.id && f.list === y.list)) db.favs.push({ ...y, name: $('#mName').value.trim() || 'Saved sound ' + (db.favs.length + 1) });
  save(); renderFavs(); e.target.reset();
};
$('#favs').onclick = e => {
  if (e.target.dataset.play !== undefined) playYT(db.favs[+e.target.dataset.play]);
  if (e.target.dataset.rm !== undefined) { db.favs.splice(+e.target.dataset.rm, 1); save(); renderFavs(); }
};
$('#musicBtn').onclick = () => { $('#musicPanel').hidden = false; $('#musicBtn').hidden = true; };
$('#musicClose').onclick = () => { $('#musicPanel').hidden = true; $('#musicBtn').hidden = false; };


/* ---------- Start ---------- */
function renderAll() {
  $('#mins').value = Math.round(db.timer.total / 60000) || 25;
  $('#subject').value = db.timer.subject || '';
  renderTimer(); renderLog(); renderTasks(); renderFavs(); $('#plan').innerHTML = ''; header(); show(view);
}
load(); header(); renderAll();
setInterval(tick, 1000);
setInterval(checkReminders, 20000);
checkReminders();
