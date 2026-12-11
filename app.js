import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, signOut
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getFirestore, doc, collection, collectionGroup, onSnapshot, query, where, orderBy, limit,
  addDoc, setDoc, updateDoc, deleteDoc, getDoc, writeBatch, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

// ---------- helpers ----------
function h(tag, props, ...kids){
  const el = document.createElement(tag);
  if (props) for (const k in props){
    const v = props[k];
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}
function add(el, c){
  if (c == null || c === false) return;
  if (Array.isArray(c)) { c.forEach(x => add(el, x)); return; }
  el.append(c.nodeType ? c : document.createTextNode(String(c)));
}
const $ = id => document.getElementById(id);
const pad = n => n < 10 ? '0' + n : '' + n;
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth()+1) + '-' + pad(d.getDate());
const parseYmd = s => { const p = String(s).split('-'); return new Date(+p[0], +p[1]-1, +p[2]); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate()+n); return x; };
const fmt = (d, wd) => d.toLocaleDateString('en-US', wd ? {weekday:'short', month:'short', day:'numeric'} : {month:'short', day:'numeric'});
const initials = n => String(n||'?').replace(/\(.*?\)/g,'').split(/\s+/).filter(Boolean).slice(0,2).map(w => w[0]).join('').toUpperCase();
const lsGet = k => { try { return localStorage.getItem(k); } catch(e){ return null; } };
const lsSet = (k,v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k,v); } catch(e){} };
const today = () => parseYmd(ymd(window.CARE_TODAY ? new Date(window.CARE_TODAY) : new Date())); // CARE_TODAY: demo only
const slug = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/\(.*?\)/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'') || ('p-' + Date.now());

// ---------- care status ----------
// Green: checked on within 4 weeks. Yellow: 5–6 weeks. Red: 7+ weeks or never.
const GREEN_DAYS = 28, YELLOW_DAYS = 42;
const LEVEL = {
  green: { label:'Fit', dot:'var(--g)', bg:'var(--g-l)', fg:'var(--g-t)' },
  yellow:{ label:'Check soon', dot:'var(--y)', bg:'var(--y-l)', fg:'var(--y-t)' },
  red:   { label:'Overdue', dot:'var(--r)', bg:'var(--r-l)', fg:'var(--r-t)' }
};
function ago(days){
  if (days == null) return 'Never checked on';
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return days + ' days ago';
  const w = Math.floor(days / 7);
  return w + (w === 1 ? ' week ago' : ' weeks ago');
}
function healthLevel(pct){
  if (pct >= 80) return { name:'Thriving', bg:'var(--g-l)', fg:'var(--g-t)', note:'Almost everyone has been cared for this month.' };
  if (pct >= 60) return { name:'Healthy', bg:'var(--g-l)', fg:'var(--g-t)', note:'Most people have been checked on. Keep going.' };
  if (pct >= 40) return { name:'Needs care', bg:'var(--y-l)', fg:'var(--y-t)', note:'A lot of people are waiting on a check-in.' };
  return { name:'At risk', bg:'var(--r-l)', fg:'var(--r-t)', note:'Most people haven’t been checked on in a month.' };
}

// ---------- rooms ----------
const ROOMS = ['Junior Heroes', 'Big Heroes', 'Royals', 'Champions & Legends'];
const SERVICES = ['9AM', '11:30AM', '3PM', '5:30PM'];
const ROLES = [
  ['admin', 'Admin (can edit lists)'], ['pastor', 'Pastor (sees everything)'], ['depthead', 'Department head'],
  ['roomhead', 'Room head'], ['captain', 'Service captain'], ['lead', 'Leader'],
  ['volunteer', 'Volunteer (posts live updates only)']
];
// Kids teams. Rock roster positions ("Royals - Media") suggest one until someone tags it by hand.
const TEAMS = ['Small Group Leaders', 'Service Captains', 'Worship', 'Preach & MC', 'Stage & Media', 'Safety', 'Operations'];
const ROLE_RANK = { admin:0, pastor:1, depthead:2, roomhead:3, captain:4, lead:5, volunteer:6 };
const roleName = r => (ROLES.find(x => x[0] === r) || [r, 'Leader'])[1].replace(/ \(.*\)/, '');
// Kids: attending, then 2 / 3 / 4+ Sundays away.
const KID = {
  green: { label:'Attending', dot:'var(--g)', bg:'var(--g-l)', fg:'var(--g-t)' },
  yellow:{ label:'Check in soon', dot:'var(--y)', bg:'var(--y-l)', fg:'var(--y-t)' },
  orange:{ label:'Check in', dot:'var(--orange)', bg:'var(--o-l)', fg:'var(--o-t)' },
  red:   { label:'Reach out', dot:'var(--r)', bg:'var(--r-l)', fg:'var(--r-t)' },
  none:  { label:'Not here yet', dot:'#9AA0AA', bg:'#ECEEF2', fg:'var(--grey)' }
};
const CARE_TAGS = [
  'Special needs', 'Bites', 'Runs away', 'Medical condition', 'Noise-sensitive (needs headphones)', 'Needs extra support',
  'Allergy', 'Separation anxiety', 'Toilet help', 'Pick-up restriction', 'Hits or pushes', 'Needs a buddy', 'Limited speech'
];
// Live updates a volunteer posts when a parent tells them something at drop-off.
const UPDATE_TYPES = ['Health', 'Medication', 'Allergy', 'Injury', 'Pick-up', 'Other'];
const PASTORAL_CATS = ['Grief or loss', 'Hospital or illness', 'Family or marriage', 'Financial need', 'Mental health', 'Safety or crisis', 'Spiritual or prayer', 'Other'];
const PSTATUS = { open:['Open','var(--r-l)','var(--r-t)'], progress:['In progress','var(--y-l)','var(--y-t)'], closed:['Closed','var(--g-l)','var(--g-t)'] };
const HEALTH_FIELDS = [['conditions', 'Health conditions'], ['meds', 'Medications'], ['support', 'Extra support needs'], ['other', 'Other important info']];

// ---------- state ----------
const S = {
  auth:null, db:null, user:null, me:null, // me = {name, dept, role, email, room, service}
  people:[], checkins:[], plans:[], config:null, myNotes:[], allNotes:[], allowlist:[],
  kids:[], kidPriv:{}, kidNotes:[], kidUpdates:[], kidHealth:{}, live:null, selfCI:[], kidCI:[], peoplePriv:{}, roster:{}, headsUp:[], ciOwn:[], ciTeam:[],
  got:{people:false, config:false, kids:false}, error:'',
  dept: lsGet('care.dept') || 'All', filter:'need', q:'',
  view: lsGet('care.view') || 'kids', room: lsGet('care.room') || 'All', kfilter:'need', kq:'', kmode: lsGet('care.kmode') || 'cards',
  open:null, form:null, kidOpen:null, kform:null, blast:null, toastTimer:null, unsubs:[],
  pastoral:[], pIndex:[], pForm:null, pCase:null, pUpdates:[], pUnsub:null, pFilter:'open', pSeen:null,
  trends:null, tTable:false, team: lsGet('care.team') || 'All', sub: lsGet('care.sub') || 'overview', menu:false, ci:null, refreshing:null,
  realMe:null, viewAs:null, // viewAs: a pastor or department head previewing what another tier sees
  admin:null // {tab, editing}
};
const isAdmin = () => !!(S.me && S.me.role === 'admin');
const isPastor = () => !!(S.me && S.me.role === 'pastor');
const seesAll = () => isAdmin() || isPastor();
const isRoomStaff = () => !!(S.me && (S.me.role === 'roomhead' || S.me.role === 'captain'));
// Parents' contacts, health and kid notes: every room for admin, pastors and department heads; one room for its staff.
const seesAllKids = () => seesAll() || !!(S.me && S.me.role === 'depthead');
const staffOf = room => seesAllKids() || (isRoomStaff() && S.me.room === room);
// Volunteers sign in only to post live updates: they see their room's kid names and nothing else.
const isVolunteer = () => !!(S.me && S.me.role === 'volunteer');
const canSeeKidList = () => seesAllKids() || isRoomStaff() || isVolunteer();
const canPostUpdate = room => staffOf(room) || (isVolunteer() && S.me.room === room);
const canTagPeople = () => seesAll() || (S.me && S.me.role === 'roomhead');
const depts = () => (S.config && S.config.depts) || [];
const deptMeta = name => depts().find(d => d.name === name);

function round(){
  const c = S.config || {};
  const start = parseYmd(c.roundStart || ymd(new Date()));
  const days = c.roundDays || 14;
  const t = today();
  let i = Math.floor((t - start) / 86400000 / days); if (i < 0) i = 0;
  const rs = addDays(start, i*days), re = addDays(rs, days-1);
  return { start: rs, end: re, next: addDays(re, 1), huddle: addDays(rs, c.huddleOffset != null ? c.huddleOffset : days-1) };
}
const inDept = p => S.dept === 'All' || p.dept === S.dept || p.dept2 === S.dept;
const teamOf = p => TEAMS.includes(p.team) ? p.team : (p.rosterTeam || '');
const inTeam = p => S.team === 'All' || (S.team === 'None' ? !teamOf(p) : teamOf(p) === S.team);
const inScope = p => inDept(p) && inTeam(p);
const activePeople = () => S.people.filter(p => p.active !== false);
function info(p){
  const cs = S.checkins.filter(c => c.personId === p.id);
  const last = cs[0];
  const days = last ? Math.round((today() - parseYmd(last.date)) / 86400000) : null;
  const level = days == null ? 'red' : days <= GREEN_DAYS ? 'green' : days <= YELLOW_DAYS ? 'yellow' : 'red';
  const rated = cs.filter(c => typeof c.rating === 'number');
  return { last, days, level, rating: rated.length ? rated[0].rating : null, concern: cs.find(c => c.concern && !c.resolved), all: cs };
}
const whoName = c => !c ? 'Someone' : (c.by && S.user && c.by === S.user.uid ? 'You' : (c.byName || 'Someone'));

// Serving flags from the Rock roster (synced into p.serving).
// Red: no serve for 3+ Sundays and didn't tell us. Yellow: away but told us.
// Orange: 3+ Sundays in a row or 3+ services in one day, unless marked "has capacity".
function servingFlags(p){
  const s = p.serving; if (!s) return [];
  const f = [];
  if (s.sinceWeeks != null && s.sinceWeeks >= 3) f.push(s.toldUs
    ? { key:'away', text:'Away ' + s.sinceWeeks + ' wks · told us', bg:'var(--y-l)', fg:'var(--y-t)' }
    : { key:'gone', text:'Not served ' + s.sinceWeeks + (s.capped ? '+' : '') + ' wks', bg:'var(--r-l)', fg:'var(--r-t)' });
  if (!p.capacity){
    if ((s.streak || 0) >= 3) f.push({ key:'much', text:s.streak + ' Sundays in a row', bg:'var(--o-l)', fg:'var(--o-t)' });
    else if ((s.maxOneDay || 0) >= 3) f.push({ key:'much', text:s.maxOneDay + ' services in one day', bg:'var(--o-l)', fg:'var(--o-t)' });
  }
  return f;
}
const personRoom = p => p.room || p.rosterRoom || '';
// Who looks after someone in the connect structure (from Rock): member -> connect leader,
// connect leader -> regional head, regional head -> cluster head.
function connectText(c){
  if (!c) return 'Not in a connect group';
  return (c.role === 'Member' ? '' : c.role + ' · ') + c.overseerTitle + ': ' + (c.overseer || '—');
}

// ---------- kids ----------
// The Sunday the live view follows: today if it's Sunday, otherwise the next one.
function liveSunday(){ const t = today(); return addDays(t, (7 - t.getDay()) % 7); }
function lastSunday(){ const t = today(); return addDays(t, -t.getDay()); }
function kidInfo(k){
  const ls = lastSunday();
  const days = k.lastAttended ? Math.round((ls - parseYmd(k.lastAttended)) / 86400000) : null;
  const away = days == null ? null : Math.max(0, Math.round(days / 7));
  const level = away == null ? 'none' : away <= 1 ? 'green' : away === 2 ? 'yellow' : away === 3 ? 'orange' : 'red';
  const weeks = new Set(k.weeks || []);
  let recent = 0; for (let i = 0; i < 4; i++) if (weeks.has(ymd(addDays(ls, -7*i)))) recent++;
  const notes = S.kidNotes.filter(n => n.kidId === k.id);
  const tags = [...new Set(notes.flatMap(n => n.tags || []))];
  const contact = notes.find(n => n.contact);
  const mineCI = S.kidCI.filter(c => c.kidId === k.id).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
  const here = (S.live && S.live.kids && S.live.kids[k.id]) || (mineCI ? { svc: mineCI.svc, at: mineCI.at, app: true } : null);
  const lastWeek = weeks.has(ymd(addDays(liveSunday(), -7)));
  return { away, level, consistent: recent >= 3, recent, tags, contact, notes, here, lastWeek };
}
// "Sun, Nov 29 · 11:30AM", or today's check-in if they're here now.
function lastCheckIn(k, i){
  if (i.here) return 'Today · ' + i.here.svc;
  if (!k.lastAttended) return 'Never';
  return fmt(parseYmd(k.lastAttended), true) + (k.lastSvc ? ' · ' + k.lastSvc : '');
}
const inRoom = k => S.room === 'All' || k.room === S.room;
const awayText = i => i.away == null ? 'No check-ins yet' : i.away === 0 ? 'Here last Sunday' : i.away === 1 ? 'Away 1 Sunday' : 'Away ' + i.away + ' Sundays';

// ---------- toast ----------
function toast(text, undo){
  const box = $('toast'); box.textContent = '';
  clearTimeout(S.toastTimer);
  box.append(h('div', { class:'toast', role:'status' }, h('span', null, text), undo ? h('button', { type:'button', onclick: () => { box.textContent = ''; undo(); } }, 'Undo') : null));
  S.toastTimer = setTimeout(() => { box.textContent = ''; }, 6000);
}

// ---------- auth screens ----------
const LG = { step:'signin', err:'', msg:'', busy:false, email: lsGet('care.email') || '' };
function authInput(id, type, label, value, auto){
  const inp = h('input', { id, type, class:'inp', autocomplete: auto || null });
  if (value) inp.value = value;
  return [h('label', { for:id, style:'font-weight:600' }, label), inp];
}
function renderLogin(){
  const box = $('login'); box.textContent = '';
  if (LG.step === 'none') return;
  const card = h('div', { class:'authcard' });
  const err = LG.err ? h('div', { class:'err', role:'alert' }, LG.err) : null;
  const msg = LG.msg ? h('div', { class:'ok', role:'status' }, LG.msg) : null;
  const linkBtn = (text, fn) => h('button', { type:'button', class:'btn ghost small', style:'color:var(--blue);padding:0', onclick: fn }, text);
  const go = step => { LG.step = step; LG.err = ''; LG.msg = ''; renderLogin(); };

  if (LG.step === 'loading'){
    card.append(h('div', { style:'font-size:18px' }, 'Loading…'));
  } else if (LG.step === 'setup'){
    card.append(h('strong', { style:'font-size:20px' }, 'Almost ready'), h('p', { style:'margin:0' }, 'This site isn’t connected to its database yet. Paste the Firebase settings into config.js (see the README).'));
  } else if (LG.step === 'signin' || LG.step === 'create'){
    const creating = LG.step === 'create';
    const [el, email] = authInput('email', 'email', 'Email', LG.email, 'email');
    const [pl, pw] = authInput('pw', 'password', creating ? 'Choose a password (6+ characters)' : 'Password', '', creating ? 'new-password' : 'current-password');
    const extra = creating ? authInput('pw2', 'password', 'Type it again', '', 'new-password') : [];
    const form = h('form', { style:'display:flex;flex-direction:column;gap:10px', onsubmit: e => {
      e.preventDefault();
      LG.email = email.value.trim(); lsSet('care.email', LG.email);
      creating ? doCreate(LG.email, pw.value, extra[1].value) : doSignIn(LG.email, pw.value);
    } },
      h('strong', { style:'font-size:22px' }, creating ? 'Create your account' : 'Sign in'),
      creating ? h('p', { class:'muted', style:'margin:0;font-size:14px' }, 'Use the email Ed added you with.') : null,
      el, email, pl, pw, extra, err, msg,
      h('button', { type:'submit', class:'btn solid', style:'min-height:52px;font-size:17px', disabled: LG.busy || null }, LG.busy ? 'One moment…' : (creating ? 'Create account' : 'Sign in')));
    card.append(form,
      h('div', { class:'row', style:'flex-wrap:wrap' },
        creating ? linkBtn('I already have an account', () => go('signin')) : linkBtn('First time? Create an account', () => go('create')),
        creating ? null : linkBtn('Forgot password?', () => go('forgot'))));
  } else if (LG.step === 'forgot'){
    const [el, email] = authInput('email', 'email', 'Email', LG.email, 'email');
    card.append(h('form', { style:'display:flex;flex-direction:column;gap:10px', onsubmit: async e => {
      e.preventDefault(); LG.email = email.value.trim(); LG.busy = true; renderLogin();
      try { await sendPasswordResetEmail(S.auth, LG.email); LG.msg = 'If that email has an account, a reset link is on its way. Check your inbox.'; LG.err = ''; }
      catch(x){ LG.err = friendly(x); }
      LG.busy = false; renderLogin();
    } }, h('strong', { style:'font-size:22px' }, 'Reset your password'), el, email, err, msg,
      h('button', { type:'submit', class:'btn solid', style:'min-height:52px', disabled: LG.busy || null }, 'Send reset link')),
      linkBtn('Back to sign in', () => go('signin')));
  } else if (LG.step === 'verify'){
    card.append(h('strong', { style:'font-size:22px' }, 'Check your email'),
      h('p', { style:'margin:0' }, 'We sent a link to ' + (S.user ? S.user.email : 'your email') + '. Tap it, then come back here and press Continue.'),
      err, msg,
      h('button', { type:'button', class:'btn solid', style:'min-height:52px', onclick: async () => {
        try { await S.user.reload(); await S.user.getIdToken(true); afterAuth(S.auth.currentUser); }
        catch(x){ LG.err = friendly(x); renderLogin(); }
      } }, 'Continue'),
      h('div', { class:'row' },
        linkBtn('Send the link again', async () => { try { await sendEmailVerification(S.user); LG.msg = 'Sent again.'; LG.err=''; } catch(x){ LG.err = friendly(x); } renderLogin(); }),
        linkBtn('Sign out', () => signOut(S.auth))));
  } else if (LG.step === 'notlisted'){
    card.append(h('strong', { style:'font-size:22px' }, 'You’re not on the list yet'),
      h('p', { style:'margin:0' }, (S.user ? S.user.email : 'This email') + ' isn’t set up as a Favor Kids leader. Ask Ed to add you, then sign in again.'),
      h('button', { type:'button', class:'btn solid', style:'min-height:52px', onclick: () => afterAuth(S.auth.currentUser) }, 'Try again'),
      linkBtn('Sign out', () => signOut(S.auth)));
  }
  box.append(h('div', { class:'login', role:'dialog', 'aria-modal':'true', 'aria-labelledby':'lgTitle' },
    h('div', { class:'in' },
      h('img', { src:'favor-kids-logo.svg', alt:'Favor Kids', class:'logo', style:'height:84px' }),
      h('span', { class:'eyebrow' }, 'FAVOR KIDS LEADERS'),
      h('h1', { id:'lgTitle', style:'font-size:64px' }, 'FAVOR KIDS CARE'),
      card)));
  const first = box.querySelector('input'); if (first && !first.value) setTimeout(() => first.focus(), 0);
}
function friendly(e){
  const c = (e && e.code) || '';
  if (c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found')) return 'That email or password isn’t right.';
  if (c.includes('email-already-in-use')) return 'There’s already an account for that email. Sign in instead.';
  if (c.includes('invalid-email')) return 'That doesn’t look like an email address.';
  if (c.includes('weak-password')) return 'Use at least 6 characters.';
  if (c.includes('too-many-requests')) return 'Too many tries. Wait a few minutes and try again.';
  if (c.includes('network')) return 'Can’t reach the internet. Check your connection.';
  return 'Something went wrong. Try again.';
}
async function doSignIn(email, pw){
  LG.busy = true; LG.err = ''; renderLogin();
  try { await signInWithEmailAndPassword(S.auth, email, pw); }
  catch(e){ LG.err = friendly(e); }
  LG.busy = false; if (LG.step !== 'none') renderLogin();
}
async function doCreate(email, pw, pw2){
  if ((pw||'').length < 6){ LG.err = 'Use at least 6 characters.'; renderLogin(); return; }
  if (pw !== pw2){ LG.err = 'The two passwords don’t match.'; renderLogin(); return; }
  LG.busy = true; LG.err = ''; renderLogin();
  try {
    const cred = await createUserWithEmailAndPassword(S.auth, email, pw);
    await sendEmailVerification(cred.user);
  } catch(e){ LG.err = friendly(e); }
  LG.busy = false; renderLogin();
}

async function afterAuth(u){
  stopListeners();
  S.user = u; S.me = null; S.realMe = null; S.viewAs = null;
  if (!u){ LG.step = 'signin'; renderLogin(); renderAll(); return; }
  if (!u.emailVerified){ LG.step = 'verify'; renderLogin(); return; }
  LG.step = 'loading'; renderLogin();
  try {
    const snap = await getDoc(doc(S.db, 'allowlist', u.email.toLowerCase()));
    if (!snap.exists()){ LG.step = 'notlisted'; renderLogin(); return; }
    const d = snap.data();
    S.me = { name: d.name || u.email, dept: d.dept || 'All', role: d.role || 'lead', email: u.email.toLowerCase(), room: d.room || '', service: d.service || '' };
    S.realMe = S.me; S.viewAs = null;
  } catch(e){ LG.step = 'notlisted'; renderLogin(); return; }
  if (!lsGet('care.dept') || lsGet('care.who') !== S.me.email){
    S.dept = S.me.dept; lsSet('care.dept', S.dept); lsSet('care.who', S.me.email);
    S.room = S.me.room || 'All'; lsSet('care.room', S.room);
    S.view = canSeeKidList() && !isVolunteer() ? 'today' : 'kids'; lsSet('care.view', S.view);
  }
  if (isVolunteer()){ S.view = 'kids'; S.room = S.me.room || 'All'; S.kmode = 'cards'; S.kfilter = 'all'; }
  LG.step = 'none'; renderLogin();
  startListeners();
  renderAll();
}

// ---------- view as another tier ----------
// Pastors, department heads and admin can preview the app as any tier below them. It changes what's
// shown, not what they're allowed to do: anything saved during a preview still saves as them.
const canPreview = () => !!(S.realMe && ['admin', 'pastor', 'depthead'].includes(S.realMe.role));
const previewRoles = () => ROLES.map(r => r[0]).filter(r => ROLE_RANK[r] > ROLE_RANK[S.realMe.role]);
const needsRoom = r => ['roomhead', 'captain', 'volunteer'].includes(r);
function setViewAs(v){
  S.viewAs = v;
  closeKid(); closePerson();
  if (!v){
    S.me = S.realMe; S.room = lsGet('care.room') || 'All'; S.kfilter = 'need';
  } else {
    S.me = { ...S.realMe, role: v.role, room: needsRoom(v.role) ? v.room : '', service: v.role === 'captain' ? v.service : '' };
    S.room = needsRoom(v.role) ? v.room : 'All';
    if (needsRoom(v.role)) S.view = 'kids';
    if (v.role === 'volunteer'){ S.kmode = 'cards'; S.kfilter = 'all'; }
  }
  renderAll(); window.scrollTo(0, 0);
}
function renderViewAs(){
  const box = $('viewAs'); box.textContent = '';
  if (!canPreview()) return;
  const v = S.viewAs;
  const role = h('select', { id:'va-role', class:'inp', 'aria-label':'Preview the app as' },
    h('option', { value:'' }, 'Myself (' + roleName(S.realMe.role) + ')'), previewRoles().map(r => h('option', { value:r }, roleName(r))));
  role.value = v ? v.role : '';
  const room = h('select', { id:'va-room', class:'inp', 'aria-label':'Room' }, ROOMS.map(r => h('option', { value:r }, r)));
  room.value = v && v.room || ROOMS[0];
  const svc = h('select', { id:'va-svc', class:'inp', 'aria-label':'Service' }, SERVICES.map(x => h('option', { value:x }, x)));
  svc.value = v && v.service || SERVICES[0];
  const apply = () => setViewAs(role.value ? { role: role.value, room: room.value, service: svc.value } : null);
  role.addEventListener('change', apply); room.addEventListener('change', apply); svc.addEventListener('change', apply);
  box.append(h('div', { class:'viewas' },
    h('label', { for:'va-role' }, 'View the app as'), role,
    v && needsRoom(v.role) ? room : null, v && v.role === 'captain' ? svc : null));
}

// ---------- data ----------
function stopListeners(){
  S.unsubs.forEach(f => { try { f(); } catch(e){} }); S.unsubs = [];
  S.people = []; S.checkins = []; S.plans = []; S.myNotes = []; S.allNotes = []; S.allowlist = []; S.config = null;
  S.kids = []; S.kidPriv = {}; S.kidNotes = []; S.kidUpdates = []; S.kidHealth = {}; S.live = null; S.selfCI = []; S.kidCI = []; S.peoplePriv = {}; S.roster = {}; S.headsUp = []; S.ciOwn = []; S.ciTeam = [];
  S.got = {people:false, config:false, kids:false};
}
// Contacts, health and kid notes: everything for pastors and admin, one room for its staff, nothing for others.
function roomScoped(name){
  if (seesAllKids()) return collection(S.db, name);
  if (isRoomStaff() && S.me.room) return query(collection(S.db, name), where('room', '==', S.me.room));
  return null;
}
const kidIsTyping = () => document.activeElement && ['knote', 'kupd'].includes(document.activeElement.id) || (document.activeElement && String(document.activeElement.id).startsWith('kh-'));
function startKidListeners(){
  const kq = isVolunteer() ? query(collection(S.db, 'kids'), where('room', '==', S.me.room || '-')) : collection(S.db, 'kids');
  S.unsubs.push(onSnapshot(kq, snap => {
    S.kids = snap.docs.map(d => ({ ...d.data(), id: d.id })).sort((a,b) => String(a.name).localeCompare(String(b.name)));
    S.got.kids = true; renderAll();
  }, () => { S.got.kids = true; renderAll(); }));
  // Live updates: staff see their rooms' updates; volunteers see only the ones they posted.
  const uq = isVolunteer() ? query(collection(S.db, 'kidUpdates'), where('by', '==', S.user.uid)) : roomScoped('kidUpdates');
  if (uq) S.unsubs.push(onSnapshot(uq, snap => {
    S.kidUpdates = snap.docs.map(d => ({ ...d.data(), id: d.id })).sort((a,b) => a.at < b.at ? 1 : -1);
    renderAll(); if (S.kidOpen && S.kform && !S.kform.saving && !kidIsTyping()) renderKid();
  }, () => {}));
  // Check-ins made in this app today: volunteers see only their own, staff see the team's.
  const day = ymd(today());
  const mergeCI = () => { const m = new Map(); S.ciOwn.concat(S.ciTeam).forEach(x => m.set(x.id, x)); S.selfCI = [...m.values()]; renderAll(); };
  const rows = snap => snap.docs.map(d => ({ ...d.data(), id: d.id }));
  if (isVolunteer()){   // their own check-ins, plus their room's teammates
    S.unsubs.push(onSnapshot(query(collection(S.db, 'selfCheckins'), where('by', '==', S.user.uid), where('date', '==', day)), snap => { S.ciOwn = rows(snap); mergeCI(); }, () => {}));
    if (S.me.room){
      S.unsubs.push(onSnapshot(query(collection(S.db, 'selfCheckins'), where('room', '==', S.me.room), where('date', '==', day)), snap => { S.ciTeam = rows(snap); mergeCI(); }, () => {}));
      S.unsubs.push(onSnapshot(doc(S.db, 'roster', S.me.room), snap => { S.roster = snap.exists() ? { [S.me.room]: snap.data().members || [] } : {}; renderAll(); }, () => {}));
    }
  } else {
    S.unsubs.push(onSnapshot(query(collection(S.db, 'selfCheckins'), where('date', '==', day)), snap => { S.selfCI = rows(snap); renderAll(); }, () => {}));
    S.unsubs.push(onSnapshot(collection(S.db, 'roster'), snap => { S.roster = Object.fromEntries(snap.docs.map(d => [d.id, d.data().members || []])); renderAll(); }, () => {}));
  }
  // Heads-ups from everyone serving today feed the notification bar.
  S.unsubs.push(onSnapshot(query(collection(S.db, 'headsUp'), where('date', '==', day)), snap => { S.headsUp = rows(snap).sort((a, b) => String(b.at).localeCompare(String(a.at))); renderAll(); }, () => {}));
  if (isVolunteer()) return;
  const kcq = seesAllKids() ? query(collection(S.db, 'kidCheckins'), where('date', '==', day))
    : isRoomStaff() && S.me.room ? query(collection(S.db, 'kidCheckins'), where('room', '==', S.me.room), where('date', '==', day)) : null;
  if (kcq) S.unsubs.push(onSnapshot(kcq, snap => { S.kidCI = snap.docs.map(d => ({ ...d.data(), id: d.id })); renderAll(); }, () => {}));
  const ppq = roomScoped('peoplePrivate');
  if (ppq) S.unsubs.push(onSnapshot(ppq, snap => { S.peoplePriv = Object.fromEntries(snap.docs.map(d => [d.id, d.data()])); if (S.view === 'people') renderPeople(); }, () => {}));
  const hq = roomScoped('kidHealth');
  if (hq) S.unsubs.push(onSnapshot(hq, snap => {
    S.kidHealth = Object.fromEntries(snap.docs.map(d => [d.id, d.data()]));
    if (S.kidOpen && S.kform && !S.kform.saving && !kidIsTyping()) renderKid();
  }, () => {}));
  S.unsubs.push(onSnapshot(doc(S.db, 'live', ymd(liveSunday())), snap => {
    S.live = snap.exists() ? snap.data() : null; renderAll();
  }, () => {}));
  const pq = roomScoped('kidsPrivate');
  if (pq) S.unsubs.push(onSnapshot(pq, snap => {
    S.kidPriv = Object.fromEntries(snap.docs.map(d => [d.id, d.data()])); renderAll(); if (S.kidOpen) renderKid();
  }, () => {}));
  const nq = roomScoped('kidNotes');
  if (nq) S.unsubs.push(onSnapshot(nq, snap => {
    S.kidNotes = snap.docs.map(d => ({ ...d.data(), id: d.id })).sort((a,b) => a.at < b.at ? 1 : -1);
    renderAll(); if (S.kidOpen && S.kform && !S.kform.saving && !kidIsTyping()) renderKid();
  }, () => {}));
  if (isPastor()) S.unsubs.push(onSnapshot(collectionGroup(S.db, 'notes'), snap => {
    S.allNotes = snap.docs.map(d => d.data()).sort((a,b) => a.at < b.at ? 1 : -1);
    if (S.open && S.form && !S.form.saving && document.activeElement && document.activeElement.id !== 'note') renderModal();
  }, () => {}));
}
function startListeners(){
  const onErr = () => { S.error = 'Couldn’t load the latest data. Reload to try again.'; renderAll(); };
  if (isVolunteer()){ S.got.config = true; S.got.people = true; startKidListeners(); return; }
  S.unsubs.push(onSnapshot(doc(S.db, 'config', 'main'), snap => {
    S.config = snap.exists() ? snap.data() : null; S.got.config = true;
    if (S.config && S.dept !== 'All' && !deptMeta(S.dept)) S.dept = 'All';
    renderAll(); if (S.admin) renderAdmin();
  }, onErr));
  S.unsubs.push(onSnapshot(collection(S.db, 'people'), snap => {
    S.people = snap.docs.map(d => ({ ...d.data(), id: d.id })).sort((a,b) => String(a.name).localeCompare(String(b.name)));
    S.got.people = true; renderAll(); if (S.admin) renderAdmin();
  }, onErr));
  S.unsubs.push(onSnapshot(query(collection(S.db, 'checkins'), orderBy('at', 'desc'), limit(2000)), snap => {
    S.checkins = snap.docs.map(d => ({ ...d.data(), id: d.id })); renderAll();
  }, onErr));
  S.unsubs.push(onSnapshot(query(collection(S.db, 'plans'), orderBy('when', 'asc')), snap => {
    S.plans = snap.docs.map(d => ({ ...d.data(), id: d.id })); renderList();
    if (S.open && S.form && !S.form.saving && document.activeElement && !['note','pl-what','pl-where'].includes(document.activeElement.id)) renderModal();
  }, () => {}));
  S.unsubs.push(onSnapshot(collection(S.db, 'users', S.user.uid, 'notes'), snap => {
    S.myNotes = snap.docs.map(d => d.data()).sort((a,b) => a.at < b.at ? 1 : -1);
    if (S.open && S.form && !S.form.saving && document.activeElement && document.activeElement.id !== 'note') renderModal();
  }, () => {}));
  startKidListeners();
  startPastoralListeners();
  S.unsubs.push(onSnapshot(doc(S.db, 'stats', 'trends'), snap => {
    S.trends = snap.exists() ? snap.data() : null; if (S.view === 'kids') renderTrends();
  }, () => {}));
  if (isAdmin()){
    S.unsubs.push(onSnapshot(collection(S.db, 'allowlist'), snap => {
      S.allowlist = snap.docs.map(d => ({ ...d.data(), id: d.id })).sort((a,b) => String(a.name).localeCompare(String(b.name)));
      if (S.admin) renderAdmin();
    }, () => {}));
  }
}
function failWrite(){ S.error = 'That didn’t save. Check your connection and try again.'; renderStatus(); }

// ---------- main render ----------
// ---------- navigation ----------
const canSeePeople = () => !!S.me && (seesAllKids() || isRoomStaff());
function tabsFor(){
  if (!S.me) return [];
  if (isVolunteer()) return [['kids', 'Kids', '🧒'], ['checkin', 'Check in', '✅', true]];
  const t = [];
  if (canSeeKidList()) t.push(['today', 'Today', '🏠']);
  t.push(['kids', 'Rooms', '🧒']);
  // second half: volunteers and Sunday
  t.push(['vols', 'Team', '🤝', true]);
  if (canSeePeople()) t.push(['people', 'People', '📇'], ['rock', 'Rock', '🪨']);
  t.push(['checkin', 'Check in', '✅']);
  if (canSeePastoralReport()) t.push(['pastoral', 'Pastoral', '🙏']);
  return t;
}
function setView(v){ S.view = v; S.menu = false; lsSet('care.view', v); renderAll(); window.scrollTo(0,0); }
function renderHeader(){
  const tabs = tabsFor(), on = !!S.me;
  if (on && !tabs.some(t => t[0] === S.view)) S.view = tabs[0] ? tabs[0][0] : 'kids';
  const v = S.view;
  $('todayView').hidden = !on || v !== 'today';
  $('kidsView').hidden = !on || v !== 'kids';
  $('volsView').hidden = on && v !== 'vols';
  $('peopleView').hidden = !on || v !== 'people';
  $('checkinView').hidden = !on || v !== 'checkin';
  $('pastoralView').hidden = !on || v !== 'pastoral';
  $('rockView').hidden = !on || v !== 'rock';
  renderViewAs();
  const nav = $('views'); nav.textContent = '';
  const openCount = S.pastoral.filter(p => p.status === 'open').length;
  const groups = [[], []]; let gi2 = 0; tabs.forEach(t => { if (t[3]) gi2 = 1; groups[gi2].push(t); });
  groups.forEach((g, gi) => { if (!g.length) return;
    const cap = gi === 0 ? 'Kids' : isVolunteer() ? 'Sunday' : 'Volunteers & Sunday';
    nav.append(h('div', { class:'vgroup' + (gi ? ' second' : ''), role:'group', 'aria-label': cap, style:'flex:' + g.length },
      h('div', { class:'vcap' }, cap),
      h('div', { class:'vtabs' }, g.map(([id, label, icon]) => h('button', { class:'vbtn', type:'button', 'aria-pressed': v === id ? 'true':'false', onclick: () => setView(id) },
        h('span', { class:'ti', 'aria-hidden':'true' }, icon), h('span', { class:'tl' }, label),
        id === 'pastoral' && openCount ? h('span', { class:'badge', 'aria-label': openCount + ' open' }, String(openCount)) : null))))); });
  const m = deptMeta(S.dept);
  const T = { today:['Today', S.me ? fmt(today(), true) + ' · ' + roleName(S.me.role) + (S.me.room ? ' · ' + S.me.room : '') : ''],
    rock:['Rock', 'Roster and tag volunteers in Rock itself'], people:['People', 'Contacts you can see'], checkin:['Check in', 'Time-stamped when you tap'],
    pastoral:['Pastoral care', isPastor() ? 'Care needs reported by the team · pastors only' : 'Summary report'] }[v];
  if (on && T){ $('title').textContent = T[0]; $('subtitle').textContent = T[1]; }
  else if (on && v === 'kids'){
    $('title').textContent = S.room === 'All' ? 'All rooms' : S.room;
    $('subtitle').textContent = isVolunteer() ? 'Post a live update when a parent tells you something' : isRoomStaff() ? roleName(S.me.role) + (S.me.room ? ' · ' + S.me.room : '') + (S.me.service ? ' · ' + S.me.service : '') : 'Favor Kids Manila';
  } else {
    $('title').textContent = !S.me ? 'Favor Kids Care' : (S.dept === 'All' ? 'All departments' : S.dept);
    $('subtitle').textContent = !S.me ? '' : (S.dept === 'All' ? 'Everyone' : (m ? m.lead : ''));
  }
  // account menu: name, view-as, report, admin, sign out
  const me = $('me'); me.textContent = '';
  if (S.me) me.append(h('button', { class:'avatar-btn', type:'button', 'aria-label':'Account menu', 'aria-expanded': S.menu ? 'true':'false', onclick: () => { S.menu = !S.menu; renderHeader(); } }, initials(S.me.name)));
  const menu = $('menu'); menu.hidden = !(S.me && S.menu);
  $('menuBody').textContent = '';
  if (!menu.hidden) add($('menuBody'), [
    h('div', { class:'mname' }, S.realMe ? S.realMe.name : S.me.name, h('div', { class:'muted' }, roleName((S.realMe || S.me).role) + ((S.realMe || S.me).room ? ' · ' + (S.realMe || S.me).room : ''))),
    h('button', { class:'menuitem', type:'button', onclick: () => { S.menu = false; renderHeader(); openReport(); } }, 'Report a care need'),
    seesAllKids() ? h('button', { class:'menuitem', type:'button', onclick: () => { S.menu = false; renderHeader(); refreshRock('full'); } }, 'Full refresh from Rock (about 4 min)') : null,
    isAdmin() ? h('button', { class:'menuitem', type:'button', onclick: () => { S.menu = false; renderHeader(); openAdmin('people'); } }, 'Admin') : null,
    h('button', { class:'menuitem', type:'button', onclick: () => signOut(S.auth) }, 'Sign out')]);
  const pb = $('previewBar'); pb.textContent = '';
  if (S.viewAs) pb.append(h('div', { class:'viewas on' }, h('strong', null, 'Previewing as ' + roleName(S.viewAs.role) + (needsRoom(S.viewAs.role) ? ' · ' + S.viewAs.room : '')),
    h('button', { class:'btn small', type:'button', onclick: () => setViewAs(null) }, 'Back to my view'),
    h('span', { class:'vanote' }, 'This is what they see. Anything you save still saves as you.')));
  const chips = $('deptChips'); chips.textContent = '';
  const tchips = $('teamChips'); tchips.textContent = '';
  if (!S.me) return;
  if (v === 'kids' || v === 'today'){
    if (isVolunteer()) return;
    ['All'].concat(v === 'today' ? ROOMS.filter(r => staffOf(r)) : ROOMS).forEach(n => {
      chips.append(h('button', { class:'chip', type:'button', 'aria-pressed': S.room === n ? 'true':'false',
        onclick: () => { S.room = n; lsSet('care.room', n); renderAll(); } }, n === 'All' ? 'All rooms' : n));
    });
    return;
  }
  if (v !== 'vols') return;
  ['All'].concat(depts().map(d => d.name)).forEach(n => {
    chips.append(h('button', { class:'chip', type:'button', 'aria-pressed': S.dept === n ? 'true':'false',
      onclick: () => { S.dept = n; lsSet('care.dept', n); renderAll(); window.scrollTo(0,0); } }, n));
  });
  ['All'].concat(TEAMS, 'None').forEach(n => {
    tchips.append(h('button', { class:'chip small', type:'button', 'aria-pressed': S.team === n ? 'true':'false',
      onclick: () => { S.team = n; lsSet('care.team', n); renderAll(); } }, n === 'All' ? 'All teams' : n === 'None' ? 'No team yet' : n));
  });
}
// How fresh the Rock copy is. The app itself is live; Rock arrives by sync.
function syncIso(){ return [S.live && S.live.updatedAt, S.kids[0] && S.kids[0].updatedAt].filter(Boolean).sort().pop() || null; }
// Refresh from Rock: asks GitHub to run the sync now. The Rock copy lands in about 1-2 minutes (full: about 4).
const SYNC_REPO = 'edbarber-hue/favor-care-checkin';
const isDemo = () => /[?&]demo\b/.test(location.search);
async function refreshRock(mode){
  if (S.refreshing) return;
  S.refreshing = { since: syncIso(), mode }; renderFresh();
  try {
    if (!isDemo()){
      const snap = await getDoc(doc(S.db, 'refreshAccess', 'github'));
      if (!snap.exists()) throw new Error('not set up');
      const r = await fetch('https://api.github.com/repos/' + SYNC_REPO + '/actions/workflows/sync.yml/dispatches', {
        method:'POST', headers:{ Authorization:'Bearer ' + snap.data().token, Accept:'application/vnd.github+json', 'Content-Type':'application/json' },
        body: JSON.stringify({ ref:'main', inputs:{ mode } }) });
      if (r.status !== 204) throw new Error('GitHub ' + r.status);
    }
    toast(mode === 'full' ? 'Full refresh started. It takes about 4 minutes.' : 'Refreshing from Rock. It takes 1–2 minutes.');
  } catch(e){
    S.refreshing = null; renderFresh();
    toast(e.message === 'not set up' ? 'Refresh isn’t set up yet. Ask Ed.' : 'Couldn’t start a refresh. Try again in a minute.'); return;
  }
  clearTimeout(S.refTimer);
  S.refTimer = setTimeout(() => { S.refreshing = null; renderFresh(); }, (mode === 'full' ? 7 : 4) * 60000);
  if (isDemo()) setTimeout(() => { S.refreshing = null; renderFresh(); toast('Rock data updated.'); }, 2500);
}
function renderFresh(){
  const box = $('fresh'); box.textContent = '';
  if (!S.me || isVolunteer() || !['today', 'kids'].includes(S.view)) return;
  const iso = syncIso();
  if (S.refreshing && iso && iso !== S.refreshing.since){ S.refreshing = null; clearTimeout(S.refTimer); toast('Rock data updated.'); }
  const m = iso ? Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)) : null, stale = m != null && m > 180;
  const text = m == null ? 'Rock data not loaded yet'
    : stale ? 'Rock data is ' + Math.round(m / 60) + ' hours old. Check-ins here are still live.'
    : 'Live · Rock synced ' + (m < 1 ? 'just now' : m < 60 ? m + ' min ago' : Math.round(m / 60) + ' h ago');
  box.append(h('div', { class:'fresh' + (stale ? ' stale' : '') }, h('span', { class:'dotg' }), h('span', null, text),
    h('button', { class:'freshbtn', type:'button', disabled: S.refreshing ? true : null, onclick: () => refreshRock('live') }, S.refreshing ? 'Refreshing…' : 'Refresh')));
}
setInterval(() => { try { renderFresh(); } catch(e){} }, 60000);
function renderStatus(){
  const box = $('status'); box.textContent = '';
  let msg = S.error;
  if (!msg && S.me && !isVolunteer() && S.got.config && !S.config) msg = isAdmin() ? 'Welcome! Open Admin → Settings and press “Set up departments” to get started.' : 'Ed hasn’t finished setting this up yet.';
  if (msg) box.append(h('div', { class:'notice', role:'status' }, msg));
}
function renderSummary(){
  const box = $('summary'); box.textContent = '';
  if (!S.me || !S.config || !S.got.people) return;
  const ps = activePeople().filter(inScope);
  const infos = ps.map(info);
  const n = { green:0, yellow:0, red:0 };
  infos.forEach(i => n[i.level]++);
  const total = ps.length || 1;
  const pct = Math.round(n.green / total * 100);
  const lvl = healthLevel(pct);
  const ratings = infos.map(i => i.rating).filter(x => x != null);
  const avg = ratings.length ? (ratings.reduce((a,b) => a+b, 0)/ratings.length).toFixed(1) : null;
  const seg = k => n[k] ? h('div', { style:'width:' + (n[k]/total*100) + '%;background:' + LEVEL[k].dot }) : null;
  box.append(h('section', { class:'card', 'aria-label':'Care health' },
    h('div', { class:'row', style:'align-items:flex-start' },
      h('div', null,
        h('div', { class:'label' }, (S.dept === 'All' ? 'Whole team' : 'Department') + (S.team === 'All' ? '' : ' · ' + (S.team === 'None' ? 'no team yet' : S.team)) + ' care health'),
        h('div', { class:'muted', style:'margin-top:2px' }, 'Checked on in the last 4 weeks'),
        h('span', { class:'level', style:'background:' + lvl.bg + ';color:' + lvl.fg }, lvl.name)),
      h('div', { style:'text-align:right' }, h('span', { class:'score', style:'color:' + lvl.fg }, pct + '%'),
        h('div', { class:'muted' }, n.green + ' of ' + ps.length + ' fit'))),
    h('div', { class:'stack', role:'img', 'aria-label': n.green + ' fit, ' + n.yellow + ' check soon, ' + n.red + ' overdue' }, seg('green'), seg('yellow'), seg('red')),
    h('div', { class:'grid3' },
      h('div', { class:'stat s-g' }, h('b', null, n.green), h('span', null, 'Fit · within 4 wks')),
      h('div', { class:'stat s-y' }, h('b', null, n.yellow), h('span', null, 'Check soon · 5–6 wks')),
      h('div', { class:'stat s-r' }, h('b', null, n.red), h('span', null, 'Overdue · 7+ wks'))),
    h('p', { class:'muted', style:'margin:12px 0 0' }, lvl.note + (avg ? ' How people are doing: ' + avg + '/10 on average.' : ''))));
  const r = round();
  box.append(h('div', { class:'grid2', style:'margin-top:12px' },
    h('div', { class:'card' }, h('div', { class:'label' }, 'Check-in round'), h('div', { style:'font-size:18px;font-weight:600;margin-top:4px' }, fmt(r.start) + ' – ' + fmt(r.end)), h('div', { class:'muted' }, 'Next starts ' + fmt(r.next))),
    h('div', { class:'card' }, h('div', { class:'label' }, 'Huddle'), h('div', { style:'font-size:18px;font-weight:600;margin-top:4px' }, fmt(r.huddle, true)), h('div', { class:'muted' }, 'Share how people are doing'))));
}
function renderConcerns(){
  const box = $('concerns'); box.textContent = '';
  if (!S.me) return;
  const byId = Object.fromEntries(S.people.map(p => [p.id, p]));
  const open = S.checkins.filter(c => c.concern && !c.resolved && byId[c.personId] && inScope(byId[c.personId]));
  if (!open.length) return;
  box.append(h('section', { class:'concern', 'aria-label':'Raised concerns' },
    h('h2', { class:'display', style:'font-size:28px' }, 'RAISED · ' + open.length),
    h('div', { class:'items' }, open.map(c => {
      const p = byId[c.personId];
      return h('div', { class:'item' },
        h('div', { class:'row' },
          h('button', { class:'btn ghost', style:'padding:0;text-align:left;font-size:16px', type:'button', onclick: () => openPerson(p.id) }, p.name),
          h('button', { class:'btn small', type:'button', onclick: async e => {
            e.target.disabled = true;
            try { await updateDoc(doc(S.db, 'checkins', c.id), { resolved:true, resolvedBy:S.user.uid, resolvedByName:S.me.name, resolvedAt:new Date().toISOString() }); }
            catch(err){ e.target.disabled = false; failWrite(); }
          } }, 'Handled')),
        h('div', { class:'muted' }, 'Raised by ' + whoName(c) + ', ' + fmt(parseYmd(c.date)) + ' · on the huddle agenda'));
    }))));
}
function renderList(){
  const list = $('list'); list.textContent = '';
  document.querySelectorAll('.fchip[data-f]').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === S.filter ? 'true':'false'));
  if (!S.me){ $('countNote').textContent = ''; return; }
  if (!S.got.people){ list.append(h('div', { class:'empty' }, 'Loading…')); return; }
  const q = S.q.trim().toLowerCase();
  let rows = activePeople().filter(inScope).map(p => ({ p, i: info(p) }));
  $('countNote').textContent = rows.filter(x => x.i.level !== 'green').length + ' need a check-in';
  rows = rows.filter(x => {
    if (q && x.p.name.toLowerCase().indexOf(q) < 0) return false;
    if (S.filter === 'need') return x.i.level !== 'green';
    if (S.filter === 'fit') return x.i.level === 'green';
    if (S.filter === 'serving') return servingFlags(x.p).length > 0;
    return true;
  });
  const order = { red:0, yellow:1, green:2 };
  rows.sort((a,b) => {
    const ca = a.i.concern ? 0 : 1, cb = b.i.concern ? 0 : 1;
    if (ca !== cb) return ca - cb;
    if (order[a.i.level] !== order[b.i.level]) return order[a.i.level] - order[b.i.level];
    const da = a.i.days == null ? 99999 : a.i.days, db = b.i.days == null ? 99999 : b.i.days;
    if (da !== db) return db - da;
    return a.p.name.localeCompare(b.p.name);
  });
  if (!rows.length){
    list.append(h('div', { class:'empty' }, !S.people.length ? (isAdmin() ? 'No people yet. Open Admin → People to add or import them.' : 'No people added yet.') : (S.filter === 'need' && !q ? 'Everyone here is fit. Well done!' : S.filter === 'serving' && !q ? 'No serving flags right now.' : 'Nobody matches.')));
    return;
  }
  rows.forEach(({ p, i }) => {
    const L = LEVEL[i.level];
    const room = personRoom(p);
    const team = teamOf(p);
    const where = [room ? room + (p.room ? '' : ' (from roster)') : null, team ? team + (p.team === team ? '' : ' (from roster)') : null,
      p.dept || 'Unassigned', p.dept2 && S.dept === 'All' ? '+ ' + p.dept2 : null].filter(Boolean).join(' · ');
    const flags = servingFlags(p);
    const lastTxt = i.last ? ago(i.days) + ' · ' + whoName(i.last) : 'Never checked on';
    const quick = h('button', { class:'check', type:'button', 'aria-label':'Mark ' + p.name + ' as checked on today', onclick: e => quickCheck(p, e.currentTarget) }, 'Checked');
    quick.insertAdjacentHTML('afterbegin', '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"></path></svg>');
    list.append(h('div', { class:'person' },
      h('span', { class:'edge', style:'background:' + L.dot, 'aria-hidden':'true' }),
      h('button', { class:'open', type:'button', onclick: () => openPerson(p.id) },
        h('span', { class:'avatar', style:'background:' + L.bg + ';color:' + L.fg, 'aria-hidden':'true' }, initials(p.name)),
        h('span', { class:'grow' },
          h('div', { class:'pname' }, p.name),
          h('div', { class:'muted' }, h('strong', { style:'color:' + L.fg }, L.label), ' · ' + lastTxt),
          h('div', { class:'muted' }, where),
          p.rockId ? h('div', { class:'muted' }, connectText(p.connect)) : null,
          flags.length ? h('div', { class:'tagrow' }, flags.map(f => h('span', { class:'pill', style:'background:' + f.bg + ';color:' + f.fg }, f.text))) : null,
          nextPlan(p) ? h('div', { class:'muted', style:'color:var(--blue-d);font-weight:600' }, 'Meetup: ' + planLabel(nextPlan(p))) : null)),
      i.concern ? h('span', { class:'pill p-or' }, 'Raised') : null,
      h('div', { style:'display:flex;flex-direction:column;gap:6px' }, quick,
        h('button', { class:'check', type:'button', 'aria-label':'Write a note about ' + p.name, onclick: () => openPerson(p.id, true) }, '+ Note'))));
  });
}
function renderAll(){
  renderHeader(); renderStatus(); renderFresh(); renderNotif();
  if (S.view === 'rock'){ renderRock(); return; }
  if (S.view === 'pastoral'){ renderPastoralView(); return; }
  if (S.view === 'today'){ renderToday(); return; }
  if (S.view === 'people'){ renderPeople(); return; }
  if (S.view === 'checkin'){ renderCheckin(); return; }
  if (S.view === 'kids'){
    renderKidsSummary(); renderLive(); renderTrends(); renderKidTeams();
    const typing = document.activeElement && String(document.activeElement.id).startsWith('bl-');
    if (!typing) renderKidList();   // don't wipe a parent message mid-sentence
    renderKidSub();
  }
  else { renderSummary(); renderConcerns(); renderRoster(); renderList(); }
}

// ---------- kids: room health ----------
function roomStats(room){
  const ks = S.kids.filter(k => k.room === room);
  const n = { green:0, yellow:0, orange:0, red:0, none:0 };
  let consistent = 0, lacking = 0, here = 0;
  ks.forEach(k => { const i = kidInfo(k); n[i.level]++; if (i.consistent) consistent++; if (k.lacking) lacking++; if (i.here) here++; });
  const seen = ks.length - n.none;
  return { ks, n, consistent, lacking, here, pct: seen ? Math.round(n.green / seen * 100) : 0 };
}
function kidHealthLevel(pct){
  if (pct >= 70) return { name:'Thriving', bg:'var(--g-l)', fg:'var(--g-t)' };
  if (pct >= 50) return { name:'Healthy', bg:'var(--g-l)', fg:'var(--g-t)' };
  if (pct >= 30) return { name:'Needs care', bg:'var(--y-l)', fg:'var(--y-t)' };
  return { name:'At risk', bg:'var(--r-l)', fg:'var(--r-t)' };
}
const newUpdates = k => S.kidUpdates.filter(u => u.kidId === k.id && u.status === 'new');
function renderKidsSummary(){
  const box = $('kSummary'); box.textContent = '';
  if (!S.me) return;
  if (isVolunteer()){
    box.append(h('div', { class:'card' }, h('strong', null, 'Did a parent tell you something?'),
      h('p', { class:'muted', style:'margin:6px 0 0' }, 'Find the child below and tap “Post update”. Your room head and captains see it straight away.')));
    return;
  }
  const pending = S.kidUpdates.filter(u => u.status === 'new' && (S.room === 'All' || u.room === S.room));
  if (pending.length) box.append(h('section', { class:'concern', 'aria-label':'New live updates', style:'margin-bottom:12px' },
    h('h2', { class:'display', style:'font-size:28px' }, 'LIVE UPDATES · ' + pending.length),
    h('div', { class:'items' }, pending.slice(0, 12).map(u => {
      const k = S.kids.find(x => x.id === u.kidId);
      return h('div', { class:'item' },
        h('div', { class:'row' }, h('button', { class:'btn ghost', style:'padding:0;text-align:left;font-size:16px', type:'button', onclick: () => openKid(u.kidId) }, k ? k.name : 'A child'),
          h('span', { class:'pill', style:'background:var(--o-l);color:var(--o-t)' }, u.type)),
        h('div', { style:'white-space:pre-line' }, u.text),
        h('div', { class:'muted' }, (u.byName || 'A volunteer') + ' · ' + updatedAgo(u.at) + (k && S.room === 'All' ? ' · ' + k.room : '')));
    }))));
  if (!S.got.kids){ box.append(h('div', { class:'card' }, 'Loading kids…')); return; }
  if (!S.kids.length){ box.append(h('div', { class:'notice' }, 'No kids yet. They appear after the Rock sync runs (see the README).')); return; }
  const rooms = S.room === 'All' ? ROOMS : [S.room];
  const seg = (n, k, total) => n[k] ? h('div', { style:'width:' + (n[k]/total*100) + '%;background:' + KID[k].dot }) : null;
  box.append(h('div', { class:'roomgrid' }, rooms.map(room => {
    const st = roomStats(room), lvl = kidHealthLevel(st.pct), total = st.ks.length || 1;
    return h('section', { class:'card', 'aria-label': room + ' room health' },
      h('div', { class:'row', style:'align-items:flex-start' },
        h('div', null,
          h('div', { class:'label' }, room),
          h('div', { class:'muted', style:'margin-top:2px' }, st.ks.length + ' kids · attending in the last 2 Sundays'),
          h('span', { class:'level', style:'background:' + lvl.bg + ';color:' + lvl.fg }, lvl.name)),
        h('div', { style:'text-align:right' }, h('span', { class:'score', style:'color:' + lvl.fg }, st.pct + '%'),
          h('div', { class:'muted' }, st.here ? st.here + ' here today' : st.consistent + ' consistent'))),
      h('div', { class:'stack', role:'img', 'aria-label': st.n.green + ' attending, ' + st.n.yellow + ' check in soon, ' + st.n.orange + ' check in, ' + st.n.red + ' where are you, ' + st.n.none + ' not here yet' },
        seg(st.n, 'green', total), seg(st.n, 'yellow', total), seg(st.n, 'orange', total), seg(st.n, 'red', total), seg(st.n, 'none', total)),
      h('div', { class:'grid4' },
        h('div', { class:'stat s-g' }, h('b', null, st.n.green), h('span', null, 'Attending')),
        h('div', { class:'stat s-y' }, h('b', null, st.n.yellow), h('span', null, '2 wks away')),
        h('div', { class:'stat s-o' }, h('b', null, st.n.orange), h('span', null, '3 wks away')),
        h('div', { class:'stat s-r' }, h('b', null, st.n.red), h('span', null, '4+ wks away'))),
      h('p', { class:'muted', style:'margin:10px 0 0' }, st.consistent + ' consistent (3 of the last 4 Sundays)' + (st.n.none ? ' · ' + st.n.none + ' not checked in yet' : '') + (st.lacking ? ' · ' + st.lacking + ' lacking parent info' : '')),
      S.room === 'All' ? h('button', { class:'btn small', type:'button', style:'margin-top:10px', onclick: () => { S.room = room; lsSet('care.room', room); renderAll(); } }, 'Open ' + room) : null);
  })));
}

// ---------- kids + volunteers: live Sunday ----------
function liveCounts(){
  const L = S.live || {};
  const c = {}; // c[room][svc] = { kids, volsIn, volsSched }
  const cell = (r, s) => { c[r] = c[r] || {}; return c[r][s] = c[r][s] || { kids:0, volsIn:0, volsSched:0 }; };
  Object.values(L.kids || {}).forEach(k => { if (k.room && k.svc) cell(k.room, k.svc).kids++; });
  Object.values(L.vols || {}).forEach(v => (v.slots || []).forEach(sl => {
    if (!ROOMS.includes(sl.room)) return;
    const x = cell(sl.room, sl.svc);
    if (sl.status !== 'declined') x.volsSched++;
    if (sl.status === 'attended') x.volsIn++;
  }));
  return c;
}
function updatedAgo(iso){
  if (!iso) return '';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : new Date(iso).toLocaleString('en-US', { weekday:'short', hour:'numeric', minute:'2-digit' });
}
function renderLive(){
  const box = $('kLive'); box.textContent = '';
  if (!S.me || !S.kids.length || isVolunteer()) return;
  const sun = liveSunday(), isToday = ymd(sun) === ymd(today());
  const c = liveCounts();
  const rooms = S.room === 'All' ? ROOMS : [S.room];
  const mySvc = S.me.role === 'captain' ? S.me.service : '';
  const tbl = h('table', { class:'live' },
    h('thead', null, h('tr', null, h('th', { scope:'col' }, isToday ? 'Today' : 'Service'), rooms.map(r => h('th', { scope:'col' }, r)))),
    h('tbody', null, SERVICES.map(s => h('tr', { class: s === mySvc ? 'mine' : null },
      h('th', { scope:'row' }, s + (s === mySvc ? ' · yours' : '')),
      rooms.map(r => {
        const x = (c[r] || {})[s] || { kids:0, volsIn:0, volsSched:0 };
        return h('td', null, h('b', null, isToday ? x.kids : '–'), h('span', { class:'muted' }, ' kids'), h('br'),
          h('span', { class:'muted' }, (isToday ? x.volsIn + '/' : '') + x.volsSched + ' vols'));
      })))));
  box.append(h('section', { class:'card', 'aria-label':'This Sunday' },
    h('div', { class:'row' },
      h('div', null, h('div', { class:'label' }, isToday ? 'Live · checked in' : 'This Sunday'), h('div', { style:'font-size:18px;font-weight:600;margin-top:2px' }, fmt(sun, true))),
      h('span', { class:'muted' }, S.live ? 'Updated ' + updatedAgo(S.live.updatedAt) : 'No roster yet')),
    h('div', { class:'tablewrap' }, tbl),
    h('p', { class:'muted', style:'margin:8px 0 0' }, isToday ? 'Volunteers: checked in / rostered. Refreshes every few minutes from Rock.' : 'Volunteers rostered so far. Kids counts go live on Sunday.')));
}

// ---------- call / text a parent ----------
function parentContact(k){
  const pr = S.kidPriv[k.id];
  for (const p of (pr && pr.parents) || []) if (p.phones && p.phones.length) return { name:p.name, dial:p.phones[0].dial };
  return null;
}
function callButtons(k){
  if (!staffOf(k.room)) return null;
  const c = parentContact(k);
  if (!c) return h('span', { class:'muted nophone' }, S.kidPriv[k.id] ? 'No phone' : '');
  return h('span', { class:'callbtns' },
    h('a', { class:'ic call', href:'tel:' + c.dial, 'aria-label':'Call ' + c.name }, '📞'),
    h('a', { class:'ic', href:'sms:' + c.dial, 'aria-label':'Text ' + c.name }, '💬'));
}

// ---------- today: what needs you right now ----------
const GROUP_LABEL = { red:'Away 4+ weeks', orange:'Away 3 weeks', yellow:'Away 2 weeks', green:'Attending', none:'Not here yet' };
function applyUpdate(u){
  const k = S.kids.find(x => x.id === u.kidId); if (!k) return;
  openKid(k.id, 'health');
  const f = S.kform, v = kidHealthView(k).fields, field = UPDATE_FIELD[u.type] || 'other';
  f.hedit = { ...v };
  f.hedit[field] = (v[field] ? v[field] + '\n' : '') + fmt(new Date(u.at)) + ' (' + u.type.toLowerCase() + ', from parent): ' + u.text;
  f.applyId = u.id; renderKid();
}
// ---------- Today: a visual dashboard for each room ----------
const LEVELS = ['green', 'yellow', 'orange', 'red', 'none'];
const svgEl = (tag, attrs, ...kids) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v)); kids.forEach(c => c && e.append(c)); return e; };
function ringChart(pct, size, label){
  const r = size / 2 - 9, c = 2 * Math.PI * r, lvl = kidHealthLevel(pct);
  const svg = svgEl('svg', { viewBox:'0 0 ' + size + ' ' + size, width:size, height:size, role:'img', 'aria-label': label + ': ' + pct + ' percent attending' },
    svgEl('circle', { cx:size/2, cy:size/2, r, fill:'none', stroke:'var(--line)', 'stroke-width':'12' }),
    svgEl('circle', { cx:size/2, cy:size/2, r, fill:'none', stroke: lvl.fg, 'stroke-width':'12', 'stroke-linecap':'round', 'stroke-dasharray': (c * pct / 100) + ' ' + c, transform:'rotate(-90 ' + size/2 + ' ' + size/2 + ')' }));
  return h('div', { class:'ring', style:'width:' + size + 'px;height:' + size + 'px' }, svg, h('div', { class:'ringnum' }, h('b', null, pct + '%'), h('span', null, 'attending')));
}
function levelBar(st){
  const total = LEVELS.reduce((a, l) => a + st.n[l], 0) || 1;
  return h('div', null,
    h('div', { class:'stackbar', role:'img', 'aria-label': LEVELS.map(l => KID[l].label + ' ' + st.n[l]).join(', ') },
      LEVELS.filter(l => st.n[l]).map(l => h('span', { style:'flex:' + st.n[l] + ';background:' + KID[l].dot, title: KID[l].label + ': ' + st.n[l] }))),
    h('div', { class:'barkey' }, LEVELS.filter(l => st.n[l]).map(l => h('span', null, h('i', { style:'background:' + KID[l].dot }), KID[l].label + ' ', h('b', null, String(st.n[l]))))));
}
function sparkline(vals, w, hgt, color){
  if (vals.length < 2) return h('div', { class:'muted' }, 'Not enough weeks yet');
  const max = Math.max(...vals), min = Math.min(...vals), span = max - min || 1, pad = 6;
  const pts = vals.map((v, i) => [pad + i * (w - 2 * pad) / (vals.length - 1), hgt - pad - (v - min) / span * (hgt - 2 * pad)]);
  const last = pts[pts.length - 1];
  return svgEl('svg', { viewBox:'0 0 ' + w + ' ' + hgt, width:'100%', height:hgt, role:'img', 'aria-label':'Kids each Sunday, last ' + vals.length + ' Sundays: ' + vals.join(', ') },
    svgEl('polyline', { points: pts.map(p => p.join(',')).join(' '), fill:'none', stroke:color, 'stroke-width':'3', 'stroke-linecap':'round', 'stroke-linejoin':'round' }),
    svgEl('circle', { cx:last[0], cy:last[1], r:'5', fill:color, stroke:'#fff', 'stroke-width':'2' }));
}
const statTile = (icon, num, label, tone) => h('div', { class:'tile' + (tone ? ' ' + tone : '') }, h('span', { class:'ticon', 'aria-hidden':'true' }, icon), h('b', null, String(num)), h('span', null, label));
function recentKids(room){
  const T = S.trends; if (!T || !T.weeks) return [];
  return T.weeks.filter(w => (room ? (w.rooms || {})[room] : w.kids)).slice(-12).map(w => room ? w.rooms[room] : w.kids);
}
function roomCard(r){
  const st = roomStats(r), lvl = kidHealthLevel(st.pct), calls = st.n.red + st.n.orange;
  return h('button', { class:'roomcard', type:'button', 'aria-label': r + ' dashboard', onclick: () => { S.room = r; lsSet('care.room', r); renderAll(); window.scrollTo(0, 0); } },
    h('div', { class:'row' }, h('b', { class:'rname' }, r), h('span', { class:'level', style:'background:' + lvl.bg + ';color:' + lvl.fg + ';margin:0' }, lvl.name)),
    h('div', { class:'rcbody' }, ringChart(st.pct, 92, r), h('div', { class:'rcnums' },
      h('div', null, h('b', null, String(st.ks.length)), ' kids'), h('div', null, h('b', null, String(st.here)), ' here today'),
      h('div', null, h('b', null, String(calls)), ' to call'))),
    levelBar(st), h('div', { class:'muted', style:'margin-top:6px' }, 'Tap for ' + r));
}
function renderToday(){
  const box = $('todayView'); box.textContent = '';
  if (!S.me || !canSeeKidList() || isVolunteer()) return;
  if (!S.got.kids){ box.append(h('div', { class:'card' }, 'Loading…')); return; }
  const allRooms = ROOMS.filter(r => staffOf(r));
  const sel = allRooms.includes(S.room) ? S.room : 'All', rooms = sel === 'All' ? allRooms : [sel];
  const pend = S.kidUpdates.filter(u => u.status === 'new' && rooms.includes(u.room) && staffOf(u.room));
  const mine = S.kids.filter(k => rooms.includes(k.room) && staffOf(k.room)).map(k => ({ k, i: kidInfo(k) }));
  const call = mine.filter(x => x.i.level === 'red' || x.i.level === 'orange').sort((a, b) => (b.i.away || 0) - (a.i.away || 0));
  const hereNow = mine.filter(x => x.i.here).length;
  const isLive = ymd(liveSunday()) === ymd(today());
  const callN = call.length, needN = pend.length;
  const left = [], right = [];

  // the visual dashboard
  if (sel === 'All' && allRooms.length > 1){
    const tot = allRooms.reduce((a, r) => { const st = roomStats(r); a.kids += st.ks.length; a.here += st.here; return a; }, { kids:0, here:0 });
    box.append(h('div', { class:'tilerow' }, statTile('🧒', tot.kids, 'kids in the rooms'), statTile('✅', isLive ? tot.here : '–', isLive ? 'here today' : 'here Sunday'),
      statTile('📞', callN, 'to call this week', callN ? 'warn' : ''), statTile('🔔', needN, 'live updates', needN ? 'warn' : '')));
    box.append(h('div', { class:'roomgrid' }, allRooms.map(roomCard)));
  } else {
    const r = rooms[0], st = roomStats(r), vals = recentKids(r), avg = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
    const lvl = kidHealthLevel(st.pct);
    box.append(h('section', { class:'card hero', 'aria-label': r + ' dashboard' },
      h('div', { class:'herotop' }, ringChart(st.pct, 132, r), h('div', { class:'heroside' },
        h('div', { class:'label' }, r + ' · last 2 Sundays'), h('div', { class:'display', style:'font-size:30px;line-height:1.05' }, lvl.name || 'Room health'), levelBar(st)))));
    box.append(h('div', { class:'tilerow' }, statTile('🧒', st.ks.length, 'kids in ' + r), statTile('✅', isLive ? st.here : '–', isLive ? 'here today' : 'here Sunday'),
      statTile('📞', callN, 'to call this week', callN ? 'warn' : ''), statTile('🔔', needN, 'live updates', needN ? 'warn' : '')));
    box.append(h('section', { class:'card', 'aria-label':'Attendance trend' }, h('div', { class:'row' }, h('div', { class:'label' }, 'Kids each Sunday · last ' + (vals.length || 12)),
      vals.length ? h('span', { class:'muted' }, 'average ' + avg) : null),
      sparkline(vals, 320, 70, 'var(--blue)'), h('div', { class:'muted' }, vals.length ? 'Latest ' + vals[vals.length - 1] + ' · lowest ' + Math.min(...vals) + ' · highest ' + Math.max(...vals) : '')));
  }

  left.push(h('section', { class:'card need', 'aria-label':'Needs you now' },
    h('div', { class:'label', style:'color:var(--o-t)' }, 'Needs you now' + (needN ? ' · ' + needN : '')),
    !needN ? h('p', { class:'muted', style:'margin:8px 0 0' }, 'Nothing waiting. New live updates from volunteers show up here straight away.') : null,
    pend.slice(0, 8).map(u => {
      const k = S.kids.find(x => x.id === u.kidId);
      return h('div', { class:'need-row' },
        h('div', { class:'row' }, h('b', null, k ? k.name : 'A child'), h('span', { class:'pill', style:'background:var(--o-l);color:var(--o-t)' }, u.type)),
        h('div', { style:'white-space:pre-line' }, u.text),
        h('div', { style:'display:flex;gap:8px;flex-wrap:wrap;align-items:center' },
          h('button', { class:'btn solid small', type:'button', onclick: () => applyUpdate(u) }, 'Add to health info'),
          h('button', { class:'btn small', type:'button', onclick: async e => {
            e.target.disabled = true;
            try { await updateDoc(doc(S.db, 'kidUpdates', u.id), { status:'seen', doneBy:S.user.uid, doneByName:S.me.name, doneAt:new Date().toISOString() }); }
            catch(err){ e.target.disabled = false; failWrite(); }
          } }, 'Seen'),
          h('span', { class:'muted' }, (u.byName || 'A volunteer') + ' · ' + updatedAgo(u.at) + (k && allRooms.length > 1 ? ' · ' + k.room : ''))));
    })));
  left.push(h('section', { class:'card', 'aria-label':'Call this week' },
    h('div', { class:'row' }, h('div', { class:'label' }, 'Call this week' + (call.length ? ' · ' + call.length : '')),
      call.length > 6 ? h('button', { class:'btn small', type:'button', onclick: () => { S.kfilter = 'need'; S.sub = 'kids'; setView('kids'); } }, 'See all') : null),
    !call.length ? h('p', { class:'muted', style:'margin:8px 0 0' }, 'Every kid has been here in the last 2 Sundays. Well done!') : null,
    call.slice(0, 6).map(({ k, i }) => h('div', { class:'kidrow' },
      h('span', { class:'avatar', style:'background:' + KID[i.level].bg + ';color:' + KID[i.level].fg, 'aria-hidden':'true' }, initials(k.name)),
      h('button', { class:'open', type:'button', onclick: () => openKid(k.id) }, h('div', { class:'pname' }, k.name),
        h('div', { class:'muted' }, awayText(i) + ' · last ' + lastCheckIn(k, i))),
      callButtons(k)))));
  if (S.live && sel === 'All') right.push(h('section', { class:'card' }, h('div', { class:'label' }, isLive ? 'Here today' : 'This Sunday'),
    h('div', { class:'score' }, isLive ? String(hereNow) : '–'), h('div', { class:'muted' }, isLive ? 'kids checked in so far' : 'Kids counts go live on Sunday')));
  right.push(h('div', null, reportBtn()));
  box.append(h('div', { class:'todaygrid' }, h('div', { class:'col' }, left), h('div', { class:'col' }, right)));
}

// ---------- rooms: sub-tabs ----------
function renderKidSub(){
  const box = $('kSub'); box.textContent = '';
  if (!S.me) return;
  const gate = { kSummary:'overview', kLive:'overview', kListHead:'kids', kControls:'kids', kList:'kids', kTeams:'team', kTrends:'trends' };
  if (isVolunteer()){ ['kSummary', 'kLive', 'kList', 'kTeams', 'kTrends'].forEach(id => { $(id).hidden = false; }); return; }
  const subs = [['overview', 'Overview'], canSeeKidList() ? ['kids', 'Kids'] : null, ['team', 'Volunteers'], ['trends', 'Trends']].filter(Boolean);
  if (!subs.some(x => x[0] === S.sub)) S.sub = 'overview';
  box.append(h('div', { class:'seg', role:'group', 'aria-label':'Room section' }, subs.map(([id, label]) =>
    h('button', { class:'segb', type:'button', 'aria-pressed': S.sub === id ? 'true':'false', onclick: () => { S.sub = id; lsSet('care.sub', id); renderAll(); } }, label))));
  Object.entries(gate).forEach(([id, sub]) => { $(id).hidden = S.sub !== sub || ((id === 'kListHead' || id === 'kControls') && !canSeeKidList()); });
}

// ---------- kids: list ----------
function renderKidList(){
  const list = $('kList'); list.textContent = '';
  list.classList.toggle('tablemode', S.kmode === 'table');
  const allowed = !!S.me && canSeeKidList();
  $('kListHead').hidden = !allowed; $('kControls').hidden = !allowed;
  document.querySelectorAll('#kControls .filters').forEach(el => { el.hidden = isVolunteer(); });
  document.querySelectorAll('.fchip[data-k]').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === S.kfilter ? 'true':'false'));
  document.querySelectorAll('.fchip[data-km]').forEach(b => b.setAttribute('aria-pressed', b.dataset.km === S.kmode ? 'true':'false'));
  if (!S.me){ $('kCountNote').textContent = ''; return; }
  if (!allowed){ list.append(h('div', { class:'empty' }, 'The kids list is for room heads, service captains, department heads and pastors.')); return; }
  if (!S.got.kids){ list.append(h('div', { class:'empty' }, 'Loading…')); return; }
  const q = S.kq.trim().toLowerCase();
  let rows = S.kids.filter(inRoom).map(k => ({ k, i: kidInfo(k) }));
  $('kCountNote').textContent = rows.filter(x => ['yellow','orange','red'].includes(x.i.level)).length + ' need a check-in · ' + rows.filter(x => x.i.lastWeek).length + ' here last week';
  rows = rows.filter(x => {
    if (q && String(x.k.name).toLowerCase().indexOf(q) < 0) return false;
    if (S.kfilter === 'need') return ['yellow','orange','red'].includes(x.i.level);
    if (S.kfilter === 'here') return !!x.i.here;
    if (S.kfilter === 'lastweek') return x.i.lastWeek;
    if (S.kfilter === 'updates') return newUpdates(x.k).length > 0;
    if (S.kfilter === 'lacking') return !!x.k.lacking;
    return true;
  });
  const order = { red:0, orange:1, yellow:2, green:3, none:4 };
  if (S.kmode === 'table') rows.sort((a,b) => String(a.k.room).localeCompare(String(b.k.room)) || String(a.k.name).localeCompare(String(b.k.name)));
  else rows.sort((a,b) => order[a.i.level] - order[b.i.level] || (b.i.away || 0) - (a.i.away || 0) || String(a.k.name).localeCompare(String(b.k.name)));
  if (!rows.length){ list.append(h('div', { class:'empty' }, S.kfilter === 'need' && !q ? 'Every kid here has been attending. Well done!' : 'Nobody matches.')); return; }
  if (S.kmode === 'table'){ list.append(roomTable(rows)); return; }
  if (isVolunteer()){
    rows.forEach(({ k }) => {
      const mine = S.kidUpdates.filter(u => u.kidId === k.id);
      list.append(h('div', { class:'person' },
        h('span', { class:'edge', style:'background:var(--blue)', 'aria-hidden':'true' }),
        h('button', { class:'open', type:'button', onclick: () => openKid(k.id, 'update') },
          h('span', { class:'avatar', style:'background:var(--blue-l);color:var(--blue-d)', 'aria-hidden':'true' }, initials(k.name)),
          h('span', { class:'grow' }, h('div', { class:'pname' }, k.name), h('div', { class:'muted' }, [k.age != null ? 'Age ' + k.age : null, mine.length ? 'You posted ' + mine.length + ' update' + (mine.length === 1 ? '' : 's') : null].filter(Boolean).join(' · ')))),
        h('button', { class:'check', type:'button', onclick: () => openKid(k.id, 'update') }, 'Post update')));
    });
    return;
  }
  let lastLevel = null;
  rows.forEach(({ k, i }) => {
    if (i.level !== lastLevel){ lastLevel = i.level; list.append(h('div', { class:'grp', style:'color:' + KID[i.level].fg }, '● ' + GROUP_LABEL[i.level])); }
    const L = KID[i.level], priv = S.kidPriv[k.id], fresh = newUpdates(k);
    const pills = [
      fresh.length ? h('span', { class:'pill', style:'background:var(--orange);color:var(--ink)' }, fresh.length === 1 ? 'New update' : fresh.length + ' new updates') : null,
      i.here ? h('span', { class:'pill', style:'background:var(--g-l);color:var(--g-t)' }, 'Here · ' + i.here.svc) : null,
      i.lastWeek ? h('span', { class:'pill', style:'background:var(--g-l);color:var(--g-t)' }, 'Was here last week') : null,
      i.consistent ? h('span', { class:'pill p-blue' }, 'Consistent') : null,
      kidHasHealth(k) ? h('span', { class:'pill', style:'background:var(--r-l);color:var(--r-t)' }, 'Health info') : null,
      k.lacking && staffOf(k.room) ? h('span', { class:'pill', style:'background:var(--yellow-l);color:#4A3600' }, 'Lacking info') : null
    ].concat(i.tags.slice(0, 3).map(t => h('span', { class:'pill tagp' }, t)));
    list.append(h('div', { class:'person' },
      h('span', { class:'edge', style:'background:' + L.dot, 'aria-hidden':'true' }),
      h('button', { class:'open', type:'button', onclick: () => openKid(k.id) },
        h('span', { class:'avatar', style:'background:' + L.bg + ';color:' + L.fg, 'aria-hidden':'true' }, initials(k.name)),
        h('span', { class:'grow' },
          h('div', { class:'pname' }, k.name),
          h('div', { class:'muted' }, h('strong', { style:'color:' + L.fg }, L.label), ' · ' + awayText(i)),
          h('div', { class:'muted' }, 'Last check-in: ' + lastCheckIn(k, i)),
          h('div', { class:'muted' }, [k.age != null ? 'Age ' + k.age : null, S.room === 'All' ? k.room : null, i.contact ? 'Family contacted ' + fmt(parseYmd(i.contact.date)) : null].filter(Boolean).join(' · ')),
          pills.some(Boolean) ? h('div', { class:'tagrow' }, pills) : null)),
      staffOf(k.room) ? h('div', { style:'display:flex;flex-direction:column;gap:6px;align-items:center' }, callButtons(k),
        h('button', { class:'check', type:'button', 'aria-label':'Write a note about ' + k.name, onclick: () => openKid(k.id, 'note') }, '+ Note')) : null));
  });
}

// ---------- kids: room list (every kid, with parents' info) ----------
function roomTable(rows){
  const showAll = S.room === 'All';
  const parentCell = (k, f) => {
    if (!staffOf(k.room)) return h('td', { class:'muted' }, '—');
    const priv = S.kidPriv[k.id];
    if (!priv) return h('td', { class:'muted' }, '…');
    const ps = priv.parents || [];
    if (!ps.length) return h('td', { class:'muted' }, 'None on file');
    return h('td', null, ps.map(p => h('div', { class:'pcell' }, f(p))));
  };
  const tbl = h('table', { class:'roomtbl' },
    h('thead', null, h('tr', null,
      h('th', { scope:'col' }, 'Kid'), showAll ? h('th', { scope:'col' }, 'Room') : null, h('th', { scope:'col' }, 'Age'),
      h('th', { scope:'col' }, 'Last check-in'), h('th', { scope:'col' }, 'Last week'), h('th', { scope:'col' }, 'Status'),
      h('th', { scope:'col' }, 'Parents'), h('th', { scope:'col' }, 'Connect leader / overseer'), h('th', { scope:'col' }, 'Phone'), h('th', { scope:'col' }, 'Email'), h('th', { scope:'col' }, 'Health'))),
    h('tbody', null, rows.map(({ k, i }) => {
      const L = KID[i.level], priv = S.kidPriv[k.id], staff = staffOf(k.room);
      return h('tr', null,
        h('th', { scope:'row' }, h('button', { class:'linkcell', type:'button', onclick: () => openKid(k.id) }, k.name),
          staff && k.lacking ? h('div', null, h('span', { class:'pill', style:'background:var(--yellow-l);color:#4A3600;font-size:11px;padding:2px 8px' }, 'Lacking info')) : null),
        showAll ? h('td', null, k.room) : null,
        h('td', null, k.age != null ? k.age : ''),
        h('td', null, lastCheckIn(k, i)),
        h('td', null, i.lastWeek ? h('span', { class:'pill', style:'background:var(--g-l);color:var(--g-t)' }, 'Was here') : h('span', { class:'muted' }, 'No')),
        h('td', null, h('span', { class:'dot', style:'background:' + L.dot, 'aria-hidden':'true' }), ' ' + L.label),
        parentCell(k, p => p.name),
        parentCell(k, p => h('span', { class: p.connect ? null : 'muted' }, connectText(p.connect))),
        parentCell(k, p => p.phones && p.phones.length ? p.phones.map(ph => h('a', { href:'tel:' + ph.dial, class:'plink' }, ph.text.replace(/ \((Mobile|Home|Work|Other)\)$/, ''))) : h('span', { class:'muted' }, 'No phone')),
        parentCell(k, p => p.email ? h('a', { href:'mailto:' + p.email, class:'plink' }, p.email) : h('span', { class:'muted' }, 'No email')),
        h('td', null, !staff ? '—' : kidHasHealth(k) ? h('button', { class:'linkcell', type:'button', style:'color:var(--r-t)', onclick: () => openKid(k.id) }, 'See health info') : h('span', { class:'muted' }, 'None')));
    })));
  return h('div', { class:'card', style:'padding:8px' },
    h('div', { class:'row', style:'padding:6px 8px;flex-wrap:wrap' },
      h('span', { class:'muted' }, rows.length + ' kids' + (showAll ? '' : ' in ' + S.room) + '. Tap a name for health and care notes.'),
      h('div', { style:'display:flex;gap:8px;flex-wrap:wrap' },
        h('button', { class:'btn solid small', type:'button', 'aria-expanded': S.blast ? 'true':'false', onclick: () => { S.blast = S.blast ? null : { subject:'', body:'' }; renderKidList(); } }, 'Message parents'),
        h('button', { class:'btn small', type:'button', onclick: () => exportCsv(rows) }, 'Download CSV'))),
    S.blast ? blastPanel(rows) : null,
    h('div', { class:'tablewrap' }, tbl));
}

// ---------- message parents (opens your own email / messages app; nothing is sent from here) ----------
function blastAudience(rows){
  const emails = new Set(), mobiles = new Map();
  let kids = 0, noContact = 0;
  rows.forEach(({ k }) => {
    if (!staffOf(k.room)) return;
    kids++;
    const ps = (S.kidPriv[k.id] && S.kidPriv[k.id].parents) || [];
    let any = false;
    ps.forEach(p => {
      if (p.email){ emails.add(p.email.toLowerCase()); any = true; }
      (p.phones || []).filter(ph => /\(Mobile\)$/.test(ph.text)).forEach(ph => { mobiles.set(ph.dial, true); any = true; });
    });
    if (!any) noContact++;
  });
  return { kids, emails:[...emails], mobiles:[...mobiles.keys()], noContact };
}
const chunks = (a, n) => { const out = []; for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n)); return out; };
function blastPanel(rows){
  const B = S.blast, A = blastAudience(rows);
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const subj = textInput('bl-subj', B.subject, 'e.g. Favor Kids this Sunday');
  subj.addEventListener('input', () => { B.subject = subj.value; });
  const body = h('textarea', { id:'bl-body', rows:'4', placeholder:'Hi! It’s the ' + (S.room === 'All' ? 'Favor Kids' : S.room) + ' team from Favor Kids…' });
  body.value = B.body; body.addEventListener('input', () => { B.body = body.value; });
  const copy = (list, what) => {
    const t = list.join(what === 'emails' ? ', ' : '\n');
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(() => toast('Copied ' + list.length + ' ' + what + '.'), () => toast('Couldn’t copy. Try Download CSV.'));
  };
  const mail = list => 'mailto:?bcc=' + encodeURIComponent(list.join(',')) + '&subject=' + encodeURIComponent(B.subject) + '&body=' + encodeURIComponent(B.body);
  const sms = list => isIOS ? 'sms:/open?addresses=' + list.join(',') + '&body=' + encodeURIComponent(B.body) : 'sms:' + list.join(',') + '?body=' + encodeURIComponent(B.body);
  const emailGroups = chunks(A.emails, 50), textGroups = chunks(A.mobiles, 15);
  return h('section', { class:'blast', 'aria-label':'Message parents' },
    h('strong', null, 'Message parents of these ' + A.kids + ' kids'),
    h('p', { class:'muted', style:'margin:0' }, A.emails.length + ' parent emails · ' + A.mobiles.length + ' mobile numbers' + (A.noContact ? ' · ' + A.noContact + ' kids have no parent contact' : '') +
      '. Change the filter above (e.g. “Here last week”) to change who gets it.'),
    field('Subject (email)', subj),
    h('div', { class:'field' }, h('label', { for:'bl-body' }, 'Message'), body),
    h('div', { class:'blastbtns' },
      emailGroups.length ? emailGroups.map((g, i) => h('a', { class:'btn solid small', href: mail(g), onclick: () => toast('Opening your email app. Parents are in BCC, so they can’t see each other.') },
        emailGroups.length > 1 ? 'Email group ' + (i + 1) + ' (' + g.length + ')' : 'Email ' + g.length + ' parents')) : h('span', { class:'muted' }, 'No parent emails here.'),
      A.emails.length ? h('button', { class:'btn small', type:'button', onclick: () => copy(A.emails, 'emails') }, 'Copy emails') : null),
    h('div', { class:'blastbtns' },
      textGroups.length ? textGroups.map((g, i) => h('a', { class:'btn small', href: sms(g) },
        textGroups.length > 1 ? 'Text batch ' + (i + 1) + ' (' + g.length + ')' : 'Text ' + g.length + ' parents')) : h('span', { class:'muted' }, 'No mobile numbers here.'),
      A.mobiles.length ? h('button', { class:'btn small', type:'button', onclick: () => copy(A.mobiles, 'numbers') }, 'Copy numbers') : null),
    h('p', { class:'muted', style:'margin:0' }, 'Nothing is sent from this app: your own email or messages app opens with the parents filled in, and you press send. A group text shows everyone’s number to each other, so for a big blast, email (BCC) or paste the copied numbers into a broadcast tool.'));
}
function exportCsv(rows){
  const esc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const lines = [['Kid','Room','Age','Last check-in','Was here last week','Status','Lacking','Parent','Connect leader / overseer','Phone','Email'].map(esc).join(',')];
  rows.forEach(({ k, i }) => {
    const priv = staffOf(k.room) ? S.kidPriv[k.id] : null;
    const ps = priv && priv.parents && priv.parents.length ? priv.parents : [null];
    ps.forEach(p => lines.push([k.name, k.room, k.age, lastCheckIn(k, i), i.lastWeek ? 'Yes' : 'No', KID[i.level].label, priv ? priv.lacking : '',
      p ? p.name : '', p ? connectText(p.connect) : '', p ? (p.phones || []).map(x => x.text).join('; ') : '', p ? p.email : ''].map(esc).join(',')));
  });
  const a = h('a', { href: URL.createObjectURL(new Blob([lines.join('\n')], { type:'text/csv' })), download: 'favor-kids-' + (S.room === 'All' ? 'all-rooms' : slug(S.room)) + '-' + ymd(today()) + '.csv' });
  document.body.append(a); a.click(); a.remove();
}

// ---------- kids: detail sheet ----------
// focus: 'note' opens ready to write a note, 'update' ready to post a live update.
function openKid(id, focus){
  S.kidOpen = id;
  S.kform = { tags:[], note:'', contact:false, saving:false, upd:'', utype:'Health', usaving:false, hedit:null, applyId:null, focus: focus || null };
  renderKid();
}
// Health shown = Rock's record, overridden field by field by anything entered in this app.
function kidHealthView(k){
  const rock = (S.kidPriv[k.id] && S.kidPriv[k.id].health) || {}, app = S.kidHealth[k.id] || {};
  const out = {};
  HEALTH_FIELDS.forEach(([f]) => { out[f] = app[f] != null ? app[f] : (rock[f] || ''); });
  return { fields: out, rock, app };
}
const kidHasHealth = k => !!((S.kidPriv[k.id] || {}).hasHealth || HEALTH_FIELDS.some(([f]) => (S.kidHealth[k.id] || {})[f]));
const UPDATE_FIELD = { Health:'conditions', Medication:'meds', Allergy:'conditions', Injury:'other', 'Pick-up':'other', Other:'other' };

function updateComposer(k){
  const f = S.kform;
  const ta = h('textarea', { id:'kupd', rows:'3', placeholder:'e.g. Mum said he had a fever last night. No medicine given yet. Call her if he’s warm.' });
  ta.value = f.upd; ta.addEventListener('input', () => { f.upd = ta.value; });
  const btn = h('button', { class:'save', type:'button', disabled: f.usaving || null, onclick: async () => {
    if (f.usaving) return;
    const text = f.upd.trim(); if (!text){ ta.focus(); return; }
    f.usaving = true; btn.disabled = true; btn.textContent = 'Posting…';
    try {
      await addDoc(collection(S.db, 'kidUpdates'), { kidId:k.id, room:k.room, type:f.utype, text, status:'new', by:S.user.uid, byName:S.me.name, at:new Date().toISOString() });
      f.upd = ''; f.usaving = false; renderKid(); toast('Update posted for ' + String(k.name).split(' ')[0] + '. The room team can see it now.');
    } catch(e){ f.usaving = false; btn.disabled = false; btn.textContent = 'Post update'; failWrite(); }
  } }, 'Post update');
  return h('section', { class:'card', style:'display:flex;flex-direction:column;gap:10px;border:2px solid var(--orange)' },
    h('div', null, h('strong', null, 'Post a live update'), h('div', { class:'muted' }, 'When a parent tells you something today about their child.')),
    h('div', { class:'tagpick', role:'group', 'aria-label':'What kind of update' }, UPDATE_TYPES.map(t =>
      h('button', { type:'button', 'aria-pressed': f.utype === t ? 'true':'false', onclick: () => { f.utype = t; renderKid(); } }, t))),
    h('label', { for:'kupd', class:'sr' }, 'Update'), ta, btn);
}
function updatesList(k, staff){
  const list = S.kidUpdates.filter(u => u.kidId === k.id);
  if (!list.length) return null;
  const f = S.kform;
  return h('section', { class:'card', style:'display:flex;flex-direction:column;gap:8px' },
    h('strong', null, staff ? 'Live updates' : 'Updates you posted'),
    list.slice(0, 15).map(u => h('div', { class:'hist', style:'flex-direction:column;gap:6px' + (u.status === 'new' ? ';background:var(--o-l);border-radius:12px;padding:10px;border-top:none' : '') },
      h('div', { class:'row' },
        h('span', null, h('span', { class:'pill', style:'background:#fff;color:var(--o-t)' }, u.type), ' ' + (u.by === S.user.uid ? 'You' : u.byName || 'A volunteer') + ' · ' + updatedAgo(u.at)),
        h('span', { class:'muted' }, u.status === 'applied' ? 'Added to health info' + (u.doneByName ? ' by ' + u.doneByName : '') : u.status === 'seen' ? 'Seen' + (u.doneByName ? ' by ' + u.doneByName : '') : 'New')),
      h('div', { style:'white-space:pre-line' }, u.text),
      staff && u.status === 'new' ? h('div', { style:'display:flex;gap:8px;flex-wrap:wrap' },
        h('button', { class:'btn solid small', type:'button', onclick: () => {
          const v = kidHealthView(k).fields, field = UPDATE_FIELD[u.type] || 'other';
          f.hedit = { ...v };
          f.hedit[field] = (v[field] ? v[field] + '\n' : '') + fmt(new Date(u.at)) + ' (' + u.type.toLowerCase() + ', from parent): ' + u.text;
          f.applyId = u.id; f.focus = 'health'; renderKid();
        } }, 'Add to health info'),
        h('button', { class:'btn small', type:'button', onclick: async e => {
          e.target.disabled = true;
          try { await updateDoc(doc(S.db, 'kidUpdates', u.id), { status:'seen', doneBy:S.user.uid, doneByName:S.me.name, doneAt:new Date().toISOString() }); }
          catch(err){ e.target.disabled = false; failWrite(); }
        } }, 'Mark seen')) : null)));
}
function healthBlock(k){
  const f = S.kform, H = kidHealthView(k), rock = H.rock;
  if (f.hedit){
    const inputs = HEALTH_FIELDS.map(([key, label]) => {
      const ta = h('textarea', { id:'kh-' + key, rows:'3' }); ta.value = f.hedit[key] || '';
      ta.addEventListener('input', () => { f.hedit[key] = ta.value; });
      return field(label, ta);
    });
    return h('section', { class:'card', id:'healthEdit', style:'display:flex;flex-direction:column;gap:10px;background:var(--r-l)' },
      h('strong', null, 'Edit health & needs'),
      h('p', { class:'muted', style:'margin:0' }, 'Saved in this app for the room team. It doesn’t change Rock.'),
      inputs,
      h('div', { style:'display:flex;gap:8px;flex-wrap:wrap' },
        h('button', { class:'btn solid', type:'button', onclick: async e => {
          e.target.disabled = true;
          const data = { room:k.room, updatedAt:new Date().toISOString(), updatedBy:S.user.uid, updatedByName:S.me.name };
          HEALTH_FIELDS.forEach(([key]) => { data[key] = (f.hedit[key] || '').trim(); });
          try {
            await setDoc(doc(S.db, 'kidHealth', k.id), data);
            if (f.applyId) await updateDoc(doc(S.db, 'kidUpdates', f.applyId), { status:'applied', doneBy:S.user.uid, doneByName:S.me.name, doneAt:data.updatedAt });
            S.kidHealth[k.id] = data; f.hedit = null; f.applyId = null; renderKid(); toast('Health info saved.');
          } catch(err){ e.target.disabled = false; failWrite(); }
        } }, 'Save health info'),
        h('button', { class:'btn', type:'button', onclick: () => { f.hedit = null; f.applyId = null; renderKid(); } }, 'Cancel')));
  }
  const rowsH = HEALTH_FIELDS.map(([key, label]) => [label, H.fields[key]]).filter(x => x[1]);
  return h('section', { class:'card', style:'display:flex;flex-direction:column;gap:6px' + (rowsH.length ? ';background:var(--r-l)' : '') },
    h('div', { class:'row' }, h('strong', null, 'Health & needs'),
      h('button', { class:'btn small', type:'button', onclick: () => { f.hedit = { ...H.fields }; f.focus = 'health'; renderKid(); } }, 'Edit')),
    rowsH.length ? rowsH.map(([t, v]) => h('div', null, h('div', { class:'label' }, t), h('div', { style:'white-space:pre-line' }, v))) : h('p', { class:'muted', style:'margin:0' }, 'Nothing recorded yet.'),
    H.app.updatedAt ? h('div', { class:'muted' }, 'Updated in this app by ' + (H.app.updatedByName || 'a leader') + ', ' + fmt(new Date(H.app.updatedAt), true) + '.') : null,
    h('div', { class:'muted' }, 'Emergency care consent: ' + (rock.emergencyConsent || 'not given') + ' · Photo consent: ' + (rock.photoConsent ? 'yes' : 'not given')));
}
function closeKid(){ S.kidOpen = null; S.kform = null; $('modal').textContent = ''; document.body.style.overflow = ''; }
function attendanceDots(k){
  const weeks = new Set(k.weeks || []), ls = lastSunday();
  const dots = [];
  for (let i = 7; i >= 0; i--){
    const d = addDays(ls, -7*i), on = weeks.has(ymd(d));
    dots.push(h('div', { class:'wk' }, h('span', { class:'wdot', style:'background:' + (on ? 'var(--g)' : '#DADDE3'), 'aria-hidden':'true' }), h('span', { class:'muted' }, fmt(d))));
  }
  return h('div', { class:'weeks', role:'img', 'aria-label':'Attended ' + (k.weeks || []).filter(w => parseYmd(w) > addDays(ls, -56)).length + ' of the last 8 Sundays' }, dots);
}
function renderKid(){
  const k = S.kids.find(x => x.id === S.kidOpen);
  const box = $('modal');
  const prev = box.querySelector('.sheet[data-kid="' + S.kidOpen + '"]'), keepTop = prev ? prev.scrollTop : 0;
  box.textContent = '';
  if (!k) return;
  document.body.style.overflow = 'hidden';
  const i = kidInfo(k), L = KID[i.level], f = S.kform, priv = S.kidPriv[k.id], staff = staffOf(k.room);
  const sections = [];
  if (isVolunteer()){
    sections.push(updateComposer(k), updatesList(k, false));
  } else {
  if (staff) sections.push(updatesList(k, true));
  sections.push(h('section', { class:'lastbox', style:'background:' + L.bg + ';color:' + L.fg },
    h('span', { class:'bigdot', style:'background:' + L.dot, 'aria-hidden':'true' }),
    h('div', null,
      h('div', { style:'font-size:20px;font-weight:600' }, L.label + ' · ' + awayText(i)),
      h('div', { style:'font-size:14px' }, 'Last check-in: ' + lastCheckIn(k, i) + '. ' + (i.lastWeek ? 'Was here last week. ' : '') + (i.consistent ? 'Coming consistently.' : i.recent + ' of the last 4 Sundays.')))));
  sections.push(h('section', { class:'card' }, h('strong', null, 'Last 8 Sundays'), attendanceDots(k)));
  if (!staff){
    sections.push(h('section', { class:'card' }, h('p', { class:'muted', style:'margin:0' }, 'Parents’ contacts, health and care notes are only shown to the ' + k.room + ' room head and service captains.')));
  } else {
    // parents
    const parents = (priv && priv.parents) || [];
    sections.push(h('section', { class:'card', style:'display:flex;flex-direction:column;gap:8px' },
      h('div', { class:'row' }, h('strong', null, 'Parents'), k.lacking ? h('span', { class:'pill', style:'background:var(--yellow-l);color:#4A3600' }, 'Lacking info') : null),
      priv && priv.lacking ? h('div', { class:'notice' }, 'Missing: ' + priv.lacking + '. Reach out to complete it.') : null,
      !priv ? h('p', { class:'muted', style:'margin:0' }, 'Loading…') : !parents.length ? h('p', { class:'muted', style:'margin:0' }, 'No parent on file in Rock.') :
        parents.map(p => h('div', { class:'parent' },
          h('div', { style:'font-weight:600' }, p.name),
          h('div', { class:'muted' }, connectText(p.connect)),
          p.phones && p.phones.length ? p.phones.map(ph => h('a', { href:'tel:' + ph.dial, class:'plink' }, ph.text)) : h('span', { class:'muted' }, 'No phone'),
          p.email ? h('a', { href:'mailto:' + p.email, class:'plink' }, p.email) : h('span', { class:'muted' }, 'No email')))));
    sections.push(healthBlock(k));
    // care tags + note
    const tagBtns = h('div', { class:'tagpick', role:'group', 'aria-label':'Care tags' }, CARE_TAGS.map(t =>
      h('button', { type:'button', 'aria-pressed': f.tags.includes(t) ? 'true':'false', onclick: () => { f.tags = f.tags.includes(t) ? f.tags.filter(x => x !== t) : f.tags.concat(t); renderKid(); } }, t)));
    const note = h('textarea', { id:'knote', rows:'3', placeholder:'What happened, what helps, who to talk to…' });
    note.value = f.note; note.addEventListener('input', () => { f.note = note.value; });
    const saveBtn = h('button', { class:'save', type:'button', disabled: f.saving || null, onclick: async () => {
      if (f.saving) return;
      if (!f.tags.length && !f.note.trim() && !f.contact){ toast('Pick a tag, write a note or mark the family as contacted.'); return; }
      f.saving = true; saveBtn.disabled = true; saveBtn.textContent = 'Saving…';
      try {
        await addDoc(collection(S.db, 'kidNotes'), { kidId:k.id, room:k.room, tags:f.tags, note:f.note.trim() || null, contact:!!f.contact, by:S.user.uid, byName:S.me.name, at:new Date().toISOString(), date:ymd(new Date()) });
        S.kform = { tags:[], note:'', contact:false, saving:false }; renderKid(); toast('Saved for ' + String(k.name).split(' ')[0] + '.');
      } catch(e){ f.saving = false; saveBtn.disabled = false; saveBtn.textContent = 'Save'; failWrite(); }
    } }, 'Save');
    sections.push(h('section', { class:'card', style:'display:flex;flex-direction:column;gap:10px' },
      h('div', { class:'row' }, h('strong', null, 'Care tags & notes'), h('span', { class:'muted' }, 'Shared with the room team')),
      i.tags.length ? h('div', { class:'tagrow' }, i.tags.map(t => h('span', { class:'pill tagp' }, t))) : null,
      tagBtns,
      h('label', { for:'knote', class:'sr' }, 'Note'), note,
      h('button', { class:'flag', type:'button', 'aria-pressed': f.contact ? 'true':'false', style:'border-color:var(--blue)' + (f.contact ? ';background:var(--blue-l)' : ''), onclick: () => { f.contact = !f.contact; renderKid(); } },
        f.contact ? 'Family contacted ✓' : 'I contacted the family'),
      saveBtn));
    if (i.notes.length) sections.push(h('section', { style:'display:flex;flex-direction:column;gap:8px;padding:4px' }, h('strong', { class:'muted' }, 'History'),
      i.notes.slice(0, 20).map(n => h('div', { class:'hist', style:'flex-direction:column;gap:4px' },
        h('div', { class:'row' }, h('span', null, fmt(parseYmd(n.date)) + ' · ' + (n.by === S.user.uid ? 'You' : n.byName || 'Someone') + (n.contact ? ' · contacted family' : '')),
          (n.by === S.user.uid || isAdmin()) ? h('button', { class:'btn ghost small', type:'button', style:'color:var(--r-t)', onclick: async () => { try { await deleteDoc(doc(S.db, 'kidNotes', n.id)); } catch(e){ failWrite(); } } }, 'Delete') : null),
        (n.tags || []).length ? h('div', { class:'tagrow' }, n.tags.map(t => h('span', { class:'pill tagp' }, t))) : null,
        n.note ? h('div', { style:'white-space:pre-line' }, n.note) : null))));
    sections.push(updateComposer(k));
  }
  }
  const parentNames = ((priv && priv.parents) || []).map(p => p.name).join(' & ');
  sections.push(h('div', null, reportBtn({ type:'family', id:k.id, name: parentNames ? parentNames + ' (' + k.name + '’s family)' : k.name + '’s family', room:k.room })));
  const sheet = h('div', { class:'sheet', role:'dialog', 'aria-modal':'true', 'aria-labelledby':'kTitle', 'data-kid': k.id },
    h('header', null,
      h('div', { class:'row' }, h('span', { class:'eyebrow' }, String(k.room).toUpperCase()), h('button', { class:'chip', type:'button', onclick: closeKid }, 'Close')),
      h('h1', { id:'kTitle', style:'font-size:44px' }, k.name),
      h('p', { class:'sub' }, [k.age != null ? 'Age ' + k.age : null, 'Rock #' + k.id].filter(Boolean).join(' · '))),
    h('div', { class:'body' }, sections));
  const ov = h('div', { class:'overlay', onclick: e => { if (e.target === ov) closeKid(); } }, sheet);
  box.append(ov);
  sheet.scrollTop = keepTop;
  if (f.focus){
    const el = f.focus === 'note' ? $('knote') : f.focus === 'update' ? $('kupd') : $('healthEdit');
    if (el){ el.scrollIntoView({ block:'center' }); (f.focus === 'health' ? el.querySelector('textarea') : el).focus({ preventScroll:true }); }
    f.focus = null;
  }
}

// ---------- pastoral care ----------
// Anyone signed in can report a pastoral care need. Only pastors read reports and add updates.
// Admin sees a summary report only (pastoralIndex: category, status, dates, no names or details).
const canSeePastoralReport = () => isPastor() || isAdmin();
function startPastoralListeners(){
  if (isPastor()) S.unsubs.push(onSnapshot(collection(S.db, 'pastoral'), snap => {
    const before = new Set(S.pastoral.map(p => p.id)), first = !S.pastoral.length;
    S.pastoral = snap.docs.map(d => ({ ...d.data(), id: d.id })).sort((a,b) => (b.urgent === true) - (a.urgent === true) || (a.at < b.at ? 1 : -1));
    const fresh = S.pastoral.filter(p => !before.has(p.id));
    if (!first && fresh.length) toast('New pastoral care report: ' + fresh[0].category + (fresh[0].urgent ? ' (urgent)' : '') + '.');
    renderHeader(); if (S.view === 'pastoral') renderPastoralView(); if (S.pCase) renderCase();
  }, () => {}));
  if (canSeePastoralReport()) S.unsubs.push(onSnapshot(collection(S.db, 'pastoralIndex'), snap => {
    S.pIndex = snap.docs.map(d => ({ ...d.data(), id: d.id }));
    if (S.view === 'pastoral') renderPastoralView();
  }, () => {}));
}
// about = { type:'family'|'volunteer'|'other', id, name, room }
function openReport(about){ S.pForm = { about: about || { type:'other', id:null, name:'', room:null }, category:'', urgent:false, text:'', saving:false }; renderReportForm(); }
function closeReport(){ S.pForm = null; $('pastoral').textContent = ''; if (!S.kidOpen && !S.open) document.body.style.overflow = ''; }
function renderReportForm(){
  const box = $('pastoral'); box.textContent = '';
  const F = S.pForm; if (!F) return;
  document.body.style.overflow = 'hidden';
  const who = textInput('pr-who', F.about.name, 'Who is this about?');
  who.addEventListener('input', () => { F.about.name = who.value; });
  const ta = h('textarea', { id:'pr-text', rows:'5', placeholder:'What happened, and how can the pastors help? Include anything they need to know.' });
  ta.value = F.text; ta.addEventListener('input', () => { F.text = ta.value; });
  const send = h('button', { class:'save', type:'button', disabled: F.saving || null, onclick: async () => {
    if (!F.about.name.trim()){ who.focus(); return; }
    if (!F.category){ toast('Pick what it’s about.'); return; }
    if (!F.text.trim()){ ta.focus(); return; }
    F.saving = true; send.disabled = true; send.textContent = 'Sending…';
    const at = new Date().toISOString();
    try {
      const ref = doc(collection(S.db, 'pastoral'));
      const b = writeBatch(S.db);
      b.set(ref, { aboutType:F.about.type, aboutId:F.about.id || null, aboutName:F.about.name.trim(), room:F.about.room || null,
        category:F.category, urgent:!!F.urgent, text:F.text.trim(), status:'open', by:S.user.uid, byName:S.me.name, at });
      b.set(doc(S.db, 'pastoralIndex', ref.id), { category:F.category, urgent:!!F.urgent, status:'open', aboutType:F.about.type, room:F.about.room || null, at, closedAt:null, by:S.user.uid });
      await b.commit();
      closeReport(); toast('Sent to the pastors. Thank you for caring.');
    } catch(e){ F.saving = false; send.disabled = false; send.textContent = 'Send to pastors'; failWrite(); }
  } }, 'Send to pastors');
  const sheet = h('div', { class:'sheet', role:'dialog', 'aria-modal':'true', 'aria-labelledby':'prTitle' },
    h('header', { style:'background:#4B2A8A;color:#fff' },
      h('div', { class:'row' }, h('span', { class:'eyebrow' }, 'PASTORAL CARE'), h('button', { class:'chip', type:'button', onclick: closeReport }, 'Close')),
      h('h1', { id:'prTitle', style:'font-size:40px' }, 'Report a care need'),
      h('p', { class:'sub' }, 'Only the pastors will see this.')),
    h('div', { class:'body' },
      h('section', { class:'card', style:'display:flex;flex-direction:column;gap:10px' },
        field('About', who),
        h('div', { class:'muted' }, F.about.type === 'family' ? 'A Favor Kids family' + (F.about.room ? ' (' + F.about.room + ')' : '') : F.about.type === 'volunteer' ? 'A volunteer' : 'Anyone'),
        h('strong', null, 'What is it about?'),
        h('div', { class:'tagpick', role:'group', 'aria-label':'Category' }, PASTORAL_CATS.map(c =>
          h('button', { type:'button', 'aria-pressed': F.category === c ? 'true':'false', onclick: () => { F.category = c; renderReportForm(); } }, c))),
        h('label', { for:'pr-text', class:'sr' }, 'Details'), ta,
        h('button', { class:'flag', type:'button', 'aria-pressed': F.urgent ? 'true':'false', onclick: () => { F.urgent = !F.urgent; renderReportForm(); } },
          F.urgent ? 'Urgent ✓ (pastors will see it first)' : 'Mark as urgent')),
      send));
  const ov = h('div', { class:'overlay', style:'z-index:12', onclick: e => { if (e.target === ov) closeReport(); } }, sheet);
  box.append(ov);
}
const reportBtn = about => h('button', { class:'btn', type:'button', style:'border-color:#7A5AC8;color:#4B2A8A', onclick: () => openReport(about) }, 'Report a pastoral care need');

// Pastor inbox + report
function pastoralReport(rows){
  const n = { open:0, progress:0, closed:0 }, cats = {}, months = {};
  let urgentOpen = 0, closeDays = [];
  rows.forEach(r => {
    n[r.status] = (n[r.status] || 0) + 1;
    cats[r.category] = (cats[r.category] || 0) + 1;
    const m = String(r.at).slice(0, 7); months[m] = (months[m] || 0) + 1;
    if (r.urgent && r.status !== 'closed') urgentOpen++;
    if (r.closedAt) closeDays.push((new Date(r.closedAt) - new Date(r.at)) / 864e5);
  });
  const avg = closeDays.length ? (closeDays.reduce((a,b) => a + b, 0) / closeDays.length).toFixed(1) : null;
  const last6 = []; const t = today();
  for (let i = 5; i >= 0; i--){ const d = new Date(t.getFullYear(), t.getMonth() - i, 1); const k = d.getFullYear() + '-' + pad(d.getMonth() + 1); last6.push([d.toLocaleDateString('en-US', { month:'short' }), months[k] || 0]); }
  const maxM = Math.max(1, ...last6.map(x => x[1]));
  return h('section', { class:'card', 'aria-label':'Pastoral care report' },
    h('div', { class:'row' }, h('div', { class:'label' }, 'Pastoral care report'), h('span', { class:'muted' }, rows.length + ' reports in total')),
    h('div', { class:'grid4' },
      h('div', { class:'stat s-r' }, h('b', null, n.open), h('span', null, 'Open')),
      h('div', { class:'stat s-y' }, h('b', null, n.progress), h('span', null, 'In progress')),
      h('div', { class:'stat s-g' }, h('b', null, n.closed), h('span', null, 'Closed')),
      h('div', { class:'stat s-o' }, h('b', null, urgentOpen), h('span', null, 'Urgent, not closed'))),
    h('p', { class:'muted', style:'margin:10px 0 4px' }, avg ? 'Average ' + avg + ' days from report to closed.' : 'No closed cases yet.'),
    h('div', { class:'label', style:'margin-top:8px' }, 'Reports per month'),
    h('div', { class:'bars', role:'img', 'aria-label': last6.map(x => x[0] + ' ' + x[1]).join(', ') }, last6.map(([m, c]) =>
      h('div', { class:'bar' }, h('span', { class:'muted' }, String(c)), h('div', { style:'height:' + Math.round(c / maxM * 70 + 2) + 'px' }), h('span', { class:'muted' }, m)))),
    h('div', { class:'label', style:'margin-top:12px' }, 'By category'),
    h('div', { class:'tagrow' }, Object.entries(cats).sort((a,b) => b[1] - a[1]).map(([c, k]) => h('span', { class:'pill tagp' }, c + ' · ' + k))));
}
function pastoralCsv(){
  const esc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const lines = [['Reported','About','Type','Room','Category','Urgent','Status','Reported by','Details'].map(esc).join(',')];
  S.pastoral.forEach(p => lines.push([p.at.slice(0, 10), p.aboutName, p.aboutType, p.room, p.category, p.urgent ? 'Yes' : 'No', PSTATUS[p.status][0], p.byName, p.text].map(esc).join(',')));
  const a = h('a', { href: URL.createObjectURL(new Blob([lines.join('\n')], { type:'text/csv' })), download:'pastoral-care-' + ymd(today()) + '.csv' });
  document.body.append(a); a.click(); a.remove();
}
function renderPastoralView(){
  const box = $('pastoralView'); box.textContent = '';
  if (!S.me || !canSeePastoralReport()) return;
  box.append(pastoralReport(isPastor() ? S.pastoral : S.pIndex));
  if (!isPastor()){
    box.append(h('div', { class:'notice' }, 'Names and details are for pastors only. You see the numbers.'));
    return;
  }
  const rows = S.pastoral.filter(p => S.pFilter === 'all' || p.status === S.pFilter);
  box.append(
    h('div', { class:'sectionhead' }, h('h2', { class:'display' }, 'CARE NEEDS'), h('button', { class:'btn small', type:'button', onclick: pastoralCsv }, 'Download CSV')),
    h('div', { class:'filters', role:'group', 'aria-label':'Show' }, [['open','Open'], ['progress','In progress'], ['closed','Closed'], ['all','All']].map(([k, t]) =>
      h('button', { class:'fchip', type:'button', 'aria-pressed': S.pFilter === k ? 'true':'false', onclick: () => { S.pFilter = k; renderPastoralView(); } }, t + ' (' + (k === 'all' ? S.pastoral.length : S.pastoral.filter(p => p.status === k).length) + ')'))),
    rows.length ? h('div', { class:'list' }, rows.map(p => {
      const st = PSTATUS[p.status];
      return h('div', { class:'person' },
        h('span', { class:'edge', style:'background:' + (p.urgent && p.status !== 'closed' ? 'var(--r)' : '#7A5AC8'), 'aria-hidden':'true' }),
        h('button', { class:'open', type:'button', onclick: () => openCase(p.id) },
          h('span', { class:'grow' },
            h('div', { class:'pname' }, p.aboutName),
            h('div', { class:'muted' }, p.category + (p.room ? ' · ' + p.room : '') + ' · ' + updatedAgo(p.at) + ' · from ' + (p.byName || 'someone')),
            h('div', { class:'tagrow' }, p.urgent ? h('span', { class:'pill', style:'background:var(--r);color:#fff' }, 'Urgent') : null,
              h('span', { class:'pill', style:'background:' + st[1] + ';color:' + st[2] }, st[0])))));
    })) : h('div', { class:'empty' }, S.pFilter === 'open' ? 'No open care needs right now.' : 'Nothing here.'));
}
function openCase(id){
  S.pCase = { id, note:'', saving:false };
  if (S.pUnsub) S.pUnsub();
  S.pUpdates = [];
  S.pUnsub = onSnapshot(query(collection(S.db, 'pastoral', id, 'updates'), orderBy('at', 'asc')), snap => {
    S.pUpdates = snap.docs.map(d => d.data()); if (S.pCase && document.activeElement && document.activeElement.id !== 'pc-note') renderCase();
  }, () => {});
  renderCase();
}
function closeCase(){ if (S.pUnsub) S.pUnsub(); S.pUnsub = null; S.pCase = null; $('pastoral').textContent = ''; document.body.style.overflow = ''; }
async function setCaseStatus(p, status){
  const at = new Date().toISOString();
  const b = writeBatch(S.db);
  b.update(doc(S.db, 'pastoral', p.id), { status, statusAt:at, statusBy:S.user.uid, statusByName:S.me.name });
  b.update(doc(S.db, 'pastoralIndex', p.id), { status, closedAt: status === 'closed' ? at : null });
  b.set(doc(collection(S.db, 'pastoral', p.id, 'updates')), { text:'Marked ' + PSTATUS[status][0].toLowerCase(), by:S.user.uid, byName:S.me.name, at, system:true });
  try { await b.commit(); } catch(e){ failWrite(); }
}
function renderCase(){
  const p = S.pastoral.find(x => x.id === (S.pCase && S.pCase.id));
  const box = $('pastoral'); box.textContent = '';
  if (!p) return;
  document.body.style.overflow = 'hidden';
  const C = S.pCase, st = PSTATUS[p.status];
  const note = h('textarea', { id:'pc-note', rows:'3', placeholder:'Called the family, visited, prayed, next step…' });
  note.value = C.note; note.addEventListener('input', () => { C.note = note.value; });
  const add = h('button', { class:'btn solid', type:'button', onclick: async () => {
    const text = C.note.trim(); if (!text){ note.focus(); return; }
    add.disabled = true;
    try {
      await addDoc(collection(S.db, 'pastoral', p.id, 'updates'), { text, by:S.user.uid, byName:S.me.name, at:new Date().toISOString() });
      if (p.status === 'open') await setCaseStatus(p, 'progress');
      C.note = ''; renderCase();
    } catch(e){ add.disabled = false; failWrite(); }
  } }, 'Add update');
  const sheet = h('div', { class:'sheet', role:'dialog', 'aria-modal':'true', 'aria-labelledby':'pcTitle' },
    h('header', { style:'background:#4B2A8A;color:#fff' },
      h('div', { class:'row' }, h('span', { class:'eyebrow' }, 'PASTORAL CARE · PASTORS ONLY'), h('button', { class:'chip', type:'button', onclick: closeCase }, 'Close')),
      h('h1', { id:'pcTitle', style:'font-size:40px' }, p.aboutName),
      h('p', { class:'sub' }, p.category + (p.room ? ' · ' + p.room : '') + ' · reported by ' + (p.byName || 'someone') + ', ' + fmt(new Date(p.at), true))),
    h('div', { class:'body' },
      h('section', { class:'card', style:'display:flex;flex-direction:column;gap:8px' + (p.urgent ? ';border:2px solid var(--r)' : '') },
        h('div', { class:'tagrow' }, p.urgent ? h('span', { class:'pill', style:'background:var(--r);color:#fff' }, 'Urgent') : null, h('span', { class:'pill', style:'background:' + st[1] + ';color:' + st[2] }, st[0])),
        h('div', { style:'white-space:pre-line;font-size:16px;line-height:1.45' }, p.text)),
      h('section', { class:'card', style:'display:flex;flex-direction:column;gap:8px' },
        h('strong', null, 'Updates'),
        S.pUpdates.length ? S.pUpdates.map(u => h('div', { class:'hist', style:'flex-direction:column;gap:2px' },
          h('span', { class:'muted' }, (u.by === S.user.uid ? 'You' : u.byName || 'A pastor') + ' · ' + fmt(new Date(u.at), true)),
          h('span', { style:'white-space:pre-line' + (u.system ? ';color:var(--grey)' : '') }, u.text))) : h('p', { class:'muted', style:'margin:0' }, 'No updates yet.'),
        h('label', { for:'pc-note', class:'sr' }, 'Update'), note, h('div', null, add)),
      h('section', { class:'card', style:'display:flex;gap:8px;flex-wrap:wrap;align-items:center' },
        h('strong', { style:'margin-right:auto' }, 'Status'),
        Object.entries(PSTATUS).map(([k, v]) => h('button', { class:'fchip', type:'button', 'aria-pressed': p.status === k ? 'true':'false', onclick: () => { if (p.status !== k) setCaseStatus(p, k); } }, v[0])))));
  const ov = h('div', { class:'overlay', style:'z-index:12', onclick: e => { if (e.target === ov) closeCase(); } }, sheet);
  box.append(ov);
}

// ---------- trends (weekly Rock metrics, this year vs the two before) ----------
// This year is Favor blue; earlier years are greys, each labelled at the line end, so identity never rests on colour alone.
const YEAR_COLORS = ['#C3C8D3', '#8A93A6', '#0035E3'];   // two years ago, last year, this year
function sv(tag, attrs, ...kids){
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs || {}) if (attrs[k] != null) el.setAttribute(k, attrs[k]);
  kids.flat().forEach(c => { if (c != null) el.append(c.nodeType ? c : document.createTextNode(String(c))); });
  return el;
}
const weekOfYear = d => { const t = parseYmd(d), s = new Date(t.getFullYear(), 0, 1); return Math.floor((t - s) / 864e5 / 7) + 1; };
// Round axis: step of 1, 2, 2.5 or 5 x 10^k giving at most 5 gridlines.
function niceScale(v){
  if (v <= 0) return { max:10, step:2.5 };
  const raw = v / 4, p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw);
  return { max: Math.ceil(v / step) * step, step };
}
// Push end-of-line labels apart so they never overlap.
function spreadLabels(items, gap){
  items.sort((a, b) => a.y - b.y);
  for (let i = 1; i < items.length; i++) if (items[i].y - items[i-1].y < gap) items[i].y = items[i-1].y + gap;
  return items;
}
const avgOf = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
function trendYears(){ const y = today().getFullYear(); return [y - 2, y - 1, y]; }

// Year-over-year line chart. series: [{ label, color, current, points:[[x, y, tip]] }]
function lineChart({ series, xMax, xLabel, unit }){
  const W = 640, H = 240, L = 44, R = 56, T = 14, B = 30;
  const sc = niceScale(Math.max(1, ...series.flatMap(s => s.points.map(p => p[1])))), yMax = sc.max;
  const X = x => L + (x - 1) / (xMax - 1) * (W - L - R), Y = y => T + (1 - y / yMax) * (H - T - B);
  const svg = sv('svg', { viewBox:'0 0 ' + W + ' ' + H, class:'chart', role:'img', 'aria-label': series.map(s => s.label).join(', ') });
  for (let v = 0; v <= yMax + 1e-9; v += sc.step){
    svg.append(sv('line', { x1:L, x2:W - R, y1:Y(v), y2:Y(v), stroke:'#E4E6EB', 'stroke-width':1 }),
      sv('text', { x:L - 8, y:Y(v) + 4, 'text-anchor':'end', class:'axis' }, Math.round(v).toLocaleString()));
  }
  const months = xLabel === 'month' ? ['J','F','M','A','M','J','J','A','S','O','N','D'] : null;
  for (let m = 0; m < 12; m++){
    const x = months ? X(m + 1) : X(1 + m * 52 / 12);
    svg.append(sv('text', { x, y:H - 8, 'text-anchor':'middle', class:'axis' }, months ? months[m] : new Date(2000, m, 1).toLocaleDateString('en-US', { month:'short' })));
  }
  const ends = [];
  series.forEach(s => {
    if (!s.points.length) return;
    const d = s.points.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join(' ');
    svg.append(sv('path', { d, fill:'none', stroke:s.color, 'stroke-width': s.current ? 2.5 : 2, 'stroke-linejoin':'round', 'stroke-linecap':'round' }));
    const last = s.points[s.points.length - 1];
    ends.push({ s, x:X(last[0]) + 6, y:Y(last[1]) + 4 });
  });
  spreadLabels(ends, 13).forEach(e => svg.append(sv('text', { x:e.x, y:e.y, class:'serieslabel', 'font-weight': e.s.current ? 700 : 500 }, e.s.label)));
  // hover: crosshair + tooltip listing every year at that point
  const tip = h('div', { class:'charttip', hidden:true });
  const cross = sv('line', { y1:T, y2:H - B, stroke:'#52565F', 'stroke-width':1, 'stroke-dasharray':'3 3', visibility:'hidden' });
  const dots = series.map(s => sv('circle', { r:4.5, fill:s.color, stroke:'#fff', 'stroke-width':2, visibility:'hidden' }));
  svg.append(cross, ...dots);
  const hit = sv('rect', { x:L, y:T, width:W - L - R, height:H - T - B, fill:'transparent' });
  const wrap = h('div', { class:'chartwrap' }, svg, tip);
  const move = e => {
    const r = svg.getBoundingClientRect(), px = (e.clientX - r.left) / r.width * W;
    const x = Math.max(1, Math.min(xMax, Math.round(1 + (px - L) / (W - L - R) * (xMax - 1))));
    cross.setAttribute('x1', X(x)); cross.setAttribute('x2', X(x)); cross.setAttribute('visibility', 'visible');
    const lines = [];
    series.forEach((s, i) => {
      const p = s.points.find(q => q[0] === x);
      if (p){ dots[i].setAttribute('cx', X(x)); dots[i].setAttribute('cy', Y(p[1])); dots[i].setAttribute('visibility', 'visible'); lines.push([s, p]); }
      else dots[i].setAttribute('visibility', 'hidden');
    });
    tip.textContent = '';
    if (!lines.length){ tip.hidden = true; return; }
    lines.slice().reverse().forEach(([s, p]) => tip.append(h('div', null, h('span', { class:'dot', style:'background:' + s.color }), ' ' + s.label + ': ', h('strong', null, p[1].toLocaleString()), ' ' + unit + (p[2] ? ' · ' + p[2] : ''))));
    tip.hidden = false;
    const left = X(x) / W * r.width;
    tip.style.left = Math.min(Math.max(left - 90, 0), r.width - 190) + 'px';
  };
  hit.addEventListener('mousemove', move);
  hit.addEventListener('mouseleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); dots.forEach(d => d.setAttribute('visibility', 'hidden')); });
  svg.append(hit);
  return wrap;
}
// Grouped bars: one group per service time, one bar per year.
function barChart({ groups, series, unit }){
  const W = 640, H = 240, L = 44, R = 12, T = 14, B = 30;
  const sc = niceScale(Math.max(1, ...series.flatMap(s => groups.map(g => s.values[g] || 0)))), yMax = sc.max;
  const Y = y => T + (1 - y / yMax) * (H - T - B), gw = (W - L - R) / groups.length, bw = Math.min(28, (gw - 16) / series.length - 2);
  const svg = sv('svg', { viewBox:'0 0 ' + W + ' ' + H, class:'chart', role:'img', 'aria-label':'Volunteers per service by year' });
  for (let v = 0; v <= yMax + 1e-9; v += sc.step){
    svg.append(sv('line', { x1:L, x2:W - R, y1:Y(v), y2:Y(v), stroke:'#E4E6EB', 'stroke-width':1 }), sv('text', { x:L - 8, y:Y(v) + 4, 'text-anchor':'end', class:'axis' }, Math.round(v)));
  }
  const tip = h('div', { class:'charttip', hidden:true });
  groups.forEach((g, gi) => {
    const x0 = L + gi * gw + (gw - series.length * (bw + 2)) / 2;
    series.forEach((s, si) => {
      const v = s.values[g]; if (!v) return;
      const x = x0 + si * (bw + 2), y = Y(v), hgt = H - B - y;
      const bar = sv('path', { d:'M' + x + ' ' + (H - B) + 'V' + (y + 4) + 'q0 -4 4 -4h' + (bw - 8) + 'q4 0 4 4V' + (H - B) + 'Z', fill:s.color });
      const hitb = sv('rect', { x:x - 1, y:T, width:bw + 2, height:H - T - B, fill:'transparent' });
      hitb.addEventListener('mouseenter', () => { tip.textContent = ''; tip.append(h('div', null, h('strong', null, g), ' · ' + s.label), h('div', null, h('strong', null, v.toFixed(0)), ' ' + unit)); tip.hidden = false; tip.style.left = Math.max(0, (x / W) * svg.getBoundingClientRect().width - 60) + 'px'; });
      hitb.addEventListener('mouseleave', () => { tip.hidden = true; });
      svg.append(bar, hitb);
      if (hgt < 2) bar.setAttribute('d', '');
    });
    svg.append(sv('text', { x:L + gi * gw + gw / 2, y:H - 8, 'text-anchor':'middle', class:'axis' }, g));
  });
  return h('div', { class:'chartwrap' }, svg, tip);
}
function legend(series){
  return h('div', { class:'legend' }, series.map(s => h('span', null, h('i', { style:'background:' + s.color }), s.label)));
}
function statTiles(label, perYear, fmt){
  const [a, b, c] = perYear, ch = b ? Math.round((c - b) / b * 100) : null;
  return h('div', { class:'grid3', style:'margin-top:4px' }, trendYears().map((y, i) =>
    h('div', { class:'stat', style:'background:' + (i === 2 ? 'var(--blue-l)' : '#F3F4F7') },
      h('b', null, fmt(perYear[i])), h('span', null, y + (i === 2 && ch != null ? ' · ' + (ch >= 0 ? '+' : '') + ch + '% vs ' + (y - 1) : '') + ' · ' + label))));
}
function renderTrends(){
  const box = $('kTrends'); box.textContent = '';
  if (!S.me || isVolunteer()) return;
  const T = S.trends;
  if (!T || !T.weeks || !T.weeks.length) return;
  const years = trendYears(), byYear = years.map(y => T.weeks.filter(w => w.d.startsWith(String(y))));
  const room = S.room === 'All' ? null : S.room;
  const val = (w, k) => k === 'room' ? (w.rooms || {})[room] : w[k];
  const perYearAvg = k => byYear.map(ws => Math.round(avgOf(ws.map(w => val(w, k)).filter(v => v != null && v > 0))));
  const weekly = k => years.map((y, i) => ({ label:String(y), color:YEAR_COLORS[i], current:i === 2,
    points: byYear[i].filter(w => val(w, k) != null && val(w, k) > 0).map(w => [weekOfYear(w.d), val(w, k), fmt(parseYmd(w.d))]) }));
  const monthly = k => years.map((y, i) => {
    const m = {}; byYear[i].forEach(w => { const mm = +w.d.slice(5, 7); m[mm] = (m[mm] || 0) + (w[k] || 0); });
    const upTo = i === 2 ? today().getMonth() + 1 : 12;
    return { label:String(y), color:YEAR_COLORS[i], current:i === 2, points: Object.keys(m).map(Number).filter(mm => mm <= upTo).sort((a,b) => a - b).map(mm => [mm, m[mm]]) };
  });
  // per service: the average per Sunday at each service time, per year
  const svcOrder = ['9AM', '10AM', '11:30AM', '1PM', '3PM', '4PM', '5:30PM'];
  const perService = k => years.map((y, i) => {
    const sums = {}, counts = {};
    byYear[i].forEach(w => Object.entries(w.svc || {}).forEach(([sv, v]) => { if (v[k]){ sums[sv] = (sums[sv] || 0) + v[k]; counts[sv] = (counts[sv] || 0) + 1; } }));
    const values = {}; Object.keys(sums).forEach(sv => { values[sv] = sums[sv] / counts[sv]; });
    return { label:String(y), color:YEAR_COLORS[i], values, counts };
  });
  const groupsOf = series => svcOrder.filter(sv => series.some(x => x.values[sv])).concat(Object.keys(Object.assign({}, ...series.map(x => x.values))).filter(sv => !svcOrder.includes(sv)));
  const chartCard = (title, note, tiles, chart, series) => h('section', { class:'card', style:'display:flex;flex-direction:column;gap:8px' },
    h('div', null, h('strong', { style:'font-size:17px' }, title), h('div', { class:'muted' }, note)), tiles, chart, legend(series));
  const kidsS = weekly('kids'), volS = weekly('vols'), newS = monthly('kidsNew'), uS = weekly('uvols');
  const kidSvc = perService('kids'), volSvc = perService('vols');
  // New kids: compare the same stretch of each year (Jan to this week), so an unfinished year isn't "down".
  const nowWeek = weekOfYear(ymd(today()));
  const newToDate = byYear.map(ws => ws.filter(w => weekOfYear(w.d) <= nowWeek).reduce((a, w) => a + (w.kidsNew || 0), 0));
  const open = lsGet('care.trends') !== 'closed';
  const det = h('details', { class:'trends', open: open || null },
    h('summary', null, h('h2', { class:'display', style:'display:inline;font-size:28px' }, 'TRENDS'),
      h('span', { class:'muted' }, ' · ' + (room ? room + ' and all of Favor Kids' : 'Favor Kids Manila') + ', this year and the two before')));
  det.addEventListener('toggle', () => lsSet('care.trends', det.open ? 'open' : 'closed'));
  box.append(det);
  det.append(h('div', { class:'card row', style:'padding:10px 14px;margin-top:10px' },
    h('span', { class:'muted' }, 'Kids: check-ins in Rock’s MNL Favor Kids group · Volunteers: Rock’s MNL Kids Volunteers count · Manila only · updated ' + updatedAgo(T.updatedAt)),
    h('button', { class:'btn small', type:'button', onclick: () => { S.tTable = !S.tTable; renderTrends(); } }, S.tTable ? 'Show graphs' : 'Show as table')));
  if (S.tTable){ det.append(trendsTable(byYear, years)); return; }
  const roomS = room ? weekly('room') : null;
  det.append(h('div', { class:'trendgrid', style:'margin-top:12px' },
    room ? chartCard(room + ' attendance', 'Kids now in ' + room + ' who checked in each Sunday. Earlier years only count kids who are still in this room, so they read low.', statTiles('avg / Sunday', perYearAvg('room'), v => v.toLocaleString()), lineChart({ series:roomS, xMax:53, unit:'kids' }), roomS) : null,
    chartCard('Kids attendance', 'Different kids checked in each Sunday, all services, all rooms', statTiles('avg / Sunday', perYearAvg('kids'), v => v.toLocaleString()), lineChart({ series:kidsS, xMax:53, unit:'kids' }), kidsS),
    chartCard('New kids', 'A child’s first-ever check-in, totalled by month. Tiles compare January to this week in each year.', statTiles('new kids Jan–now', newToDate, v => v.toLocaleString()), lineChart({ series:newS, xMax:12, xLabel:'month', unit:'new kids' }), newS),
    chartCard('Kids per service', 'Average kids checked in per Sunday at each service time. Service times changed over the years.', null, barChart({ groups:groupsOf(kidSvc), series:kidSvc, unit:'kids on average' }), kidSvc),
    chartCard('Volunteer check-ins', 'Volunteers serving each Sunday, all services', statTiles('avg / Sunday', perYearAvg('vols'), v => v.toLocaleString()), lineChart({ series:volS, xMax:53, unit:'check-ins' }), volS),
    chartCard('Unique volunteers', 'Different volunteers who served each Sunday', statTiles('avg / Sunday', perYearAvg('uvols'), v => v.toLocaleString()), lineChart({ series:uS, xMax:53, unit:'volunteers' }), uS),
    chartCard('Volunteers per service', 'Average volunteers per Sunday at each service time.', null, barChart({ groups:groupsOf(volSvc), series:volSvc, unit:'volunteers on average' }), volSvc)));
}
function trendsTable(byYear, years){
  const rows = [];
  years.forEach((y, i) => byYear[i].forEach(w => rows.push(w)));
  return h('div', { class:'card', style:'padding:8px;margin-top:12px' }, h('div', { class:'tablewrap' }, h('table', { class:'roomtbl' },
    h('thead', null, h('tr', null, ['Sunday', 'Kids', 'Kid check-ins', 'New kids'].concat(ROOMS, ['Volunteers', 'Unique volunteers', 'Kids · volunteers by service']).map(t => h('th', { scope:'col' }, t)))),
    h('tbody', null, rows.slice().reverse().map(w => h('tr', null,
      h('th', { scope:'row' }, fmt(parseYmd(w.d)) + ', ' + w.d.slice(0, 4)), h('td', null, w.kids || ''), h('td', null, w.checkins || ''), h('td', null, w.kidsNew || ''),
      ROOMS.map(r => h('td', null, (w.rooms || {})[r] || '')),
      h('td', null, w.vols || ''), h('td', null, w.uvols == null ? '' : w.uvols),
      h('td', null, Object.entries(w.svc || {}).map(([sv, v]) => sv + ' ' + (v.kids || 0) + ' · ' + (v.vols || 0)).join('  /  '))))))));
}

// ---------- kids rooms: volunteers by team ----------
function renderKidTeams(){
  const box = $('kTeams'); box.textContent = '';
  if (!S.me || isVolunteer() || !S.got.people) return;
  const rooms = S.room === 'All' ? ROOMS : [S.room];
  const vols = activePeople().filter(p => rooms.includes(personRoom(p)));
  if (!vols.length) return;
  const teams = TEAMS.concat('No team yet');
  const tOf = p => teamOf(p) || 'No team yet';
  const sec = h('section', { class:'card', 'aria-label':'Volunteers by team', style:'display:flex;flex-direction:column;gap:8px' },
    h('div', { class:'row' }, h('strong', { style:'font-size:17px' }, 'Volunteers by team'),
      h('span', { class:'muted' }, vols.length + ' in ' + (S.room === 'All' ? 'all rooms' : S.room) + ' · team from the Rock roster unless tagged')));
  if (S.room === 'All'){
    const count = (r, t) => vols.filter(p => personRoom(p) === r && tOf(p) === t).length;
    sec.append(h('div', { class:'tablewrap' }, h('table', { class:'live' },
      h('thead', null, h('tr', null, h('th', { scope:'col' }, 'Team'), ROOMS.map(r => h('th', { scope:'col' }, r)), h('th', { scope:'col' }, 'Total'))),
      h('tbody', null, teams.filter(t => vols.some(p => tOf(p) === t)).map(t => h('tr', null, h('th', { scope:'row' }, t),
        ROOMS.map(r => h('td', null, count(r, t) || h('span', { class:'muted' }, '–'))),
        h('td', null, h('b', null, vols.filter(p => tOf(p) === t).length))))))));
    sec.append(h('p', { class:'muted', style:'margin:0' }, 'Open a room to see who’s on each team.'));
  } else {
    teams.filter(t => vols.some(p => tOf(p) === t)).forEach(t => {
      const ps = vols.filter(p => tOf(p) === t);
      sec.append(h('details', { class:'rroom', open: true },
        h('summary', null, h('strong', null, t), h('span', { class:'muted' }, ' · ' + ps.length)),
        h('div', { class:'tagrow', style:'margin:6px 0 4px' }, ps.map(p => {
          const f = servingFlags(p)[0];
          return h('button', { class:'pill teamp', type:'button', style: f ? 'background:' + f.bg + ';color:' + f.fg : null, title: f ? f.text : null, onclick: () => openPerson(p.id) }, p.name + (f ? ' · ' + f.text : ''));
        }))));
    });
  }
  box.append(sec);
}

// ---------- check in (time-stamped) ----------
// Saved to Firestore with the server's clock. It never writes to Rock.
const SVC_START = { '9AM':9, '11:30AM':11.5, '3PM':15, '5:30PM':17.5 };
function nearestService(){
  const n = new Date(), hr = +n.toLocaleString('en-GB', { hour:'2-digit', hour12:false, timeZone:'Asia/Manila' }) + n.getMinutes() / 60;
  let pick = SERVICES[0];
  SERVICES.forEach(sv => { if (SVC_START[sv] - 0.75 <= hr) pick = sv; });
  return pick;
}
const ciTime = d => { const t = d.ts && d.ts.toDate ? d.ts.toDate() : new Date(d.at); return t.toLocaleTimeString('en-US', { hour:'numeric', minute:'2-digit', timeZone:'Asia/Manila' }); };
// ---------- while serving: heads-ups and checking teammates in ----------
const HU_TYPES = ['Sick', 'Allergy', 'Pick-up', 'Other'];
const dismissed = () => { try { return JSON.parse(lsGet('care.hu') || '[]'); } catch(e){ return []; } };
function renderNotif(){
  const box = $('notif'); if (!box) return; box.textContent = '';
  if (!S.me) return;
  const gone = dismissed();
  const list = S.headsUp.filter(x => x.by !== S.user.uid && !gone.includes(x.id)).slice(0, 4);
  list.forEach(x => box.append(h('div', { class:'hu', role:'status' },
    h('span', { class:'hutype' }, '⚠ ' + x.type),
    h('span', { class:'hutext' }, h('b', null, x.kid), ' · ' + x.room + ' — ' + x.text, h('span', { class:'muted' }, ' · ' + x.byName + ' ' + ciTime(x))),
    h('button', { class:'huclose', type:'button', 'aria-label':'Dismiss heads-up', onclick: () => { lsSet('care.hu', JSON.stringify(gone.concat(x.id).slice(-60))); renderNotif(); } }, '×'))));
}
async function postHeadsUp(btn){
  const f = S.hu; const kid = (f.kid || '').trim(), text = (f.text || '').trim();
  if (!kid || !text){ toast('Add the child’s first name and what you heard.'); return; }
  btn.disabled = true;
  try {
    await addDoc(collection(S.db, 'headsUp'), { date:ymd(today()), room:f.room || S.me.room || '', kid:kid.split(/\s+/)[0].slice(0, 40), type:f.type, text:text.slice(0, 200), by:S.user.uid, byName:S.realMe ? S.realMe.name : S.me.name, at:new Date().toISOString(), ts:serverTimestamp() });
    S.hu = { type:f.type, room:f.room, kid:'', text:'' }; toast('Heads-up sent to everyone serving today.'); renderCheckin();
  } catch(e){ btn.disabled = false; toast('That didn’t send. Check your connection and try again.'); }
}
async function checkOtherIn(m, btn){
  const c = S.ci; btn.disabled = true;
  const day = ymd(today()), who = 'p_' + m.id;
  try {
    await setDoc(doc(S.db, 'selfCheckins', day + '_' + c.svc + '_' + who), { by:S.user.uid, byName:S.realMe ? S.realMe.name : S.me.name, who, name:m.name, date:day, svc:c.svc, room:c.room || '', at:new Date().toISOString(), ts:serverTimestamp() });
    toast(m.name + ' is checked in for ' + c.svc + '.');
  } catch(e){ btn.disabled = false; toast('That didn’t save. They may already be checked in for ' + c.svc + '.'); }
}
async function checkMeIn(btn){
  const c = S.ci; btn.disabled = true;
  const day = ymd(today()), id = day + '_' + c.svc + '_' + S.user.uid;
  try {
    await setDoc(doc(S.db, 'selfCheckins', id), { by:S.user.uid, byName:S.realMe ? S.realMe.name : S.me.name, email:S.user.email, date:day, svc:c.svc, room:c.room || '', at:new Date().toISOString(), ts:serverTimestamp() });
    toast('Checked in for ' + c.svc + '.');
  } catch(e){ btn.disabled = false; toast('That didn’t save. You may already be checked in for ' + c.svc + '.'); }
}
async function checkKidIn(k, btn){
  btn.disabled = true;
  const c = S.ci, day = ymd(today());
  try {
    await setDoc(doc(S.db, 'kidCheckins', day + '_' + c.svc + '_' + k.id), { kidId:k.id, name:k.name, room:k.room, by:S.user.uid, byName:S.realMe ? S.realMe.name : S.me.name, date:day, svc:c.svc, at:new Date().toISOString(), ts:serverTimestamp() });
    toast(k.name.split(' ')[0] + ' checked in for ' + c.svc + '.');
  } catch(e){ btn.disabled = false; failWrite(); }
}
// Rock embedded in the app: department heads roster and tag volunteers in Rock's own screens, so changes land in Rock straight away.
// Rock only allows framing from *.favor.church ; sign-in works in the frame only on the same site.
const ROCK_BASE = 'https://rock.favor.church';
const ROCK_PAGES = [['Scheduler', '/GroupScheduler'], ['Kids team', '/Group/19098'], ['Kids check-in group', '/Group/31692']];
const canFrameRock = () => /(^|\.)favor\.church$/.test(location.hostname);
function renderRock(){
  const el = $('rockView'); el.textContent = '';
  S.rockPage = S.rockPage != null ? S.rockPage : 0;
  const url = ROCK_BASE + ROCK_PAGES[S.rockPage][1];
  add(el, [h('div', { class:'seg' }, ...ROCK_PAGES.map(([label], i) =>
      h('button', { class:'segb', type:'button', 'aria-pressed': S.rockPage === i ? 'true':'false', onclick: () => { S.rockPage = i; renderRock(); } }, label))),
    canFrameRock()
      ? h('iframe', { class:'rockframe', src: url, title:'Rock: ' + ROCK_PAGES[S.rockPage][0], referrerpolicy:'strict-origin-when-cross-origin' })
      : h('div', { class:'card' }, h('p', null, 'Rock opens inside this app once the app is at a favor.church address. For now it opens in a new tab.')),
    h('a', { class:'btn', href: url, target:'_blank', rel:'noopener' }, 'Open in Rock (new tab)'),
    h('p', { class:'muted' }, 'You sign in with your own Rock login. Rock decides what you can change, and changes show in Rock immediately.')]);
}
function renderCheckin(){
  const box = $('checkinView'); box.textContent = '';
  if (!S.me) return;
  if (!S.ci) S.ci = { mode:'me', svc:nearestService(), room:'', q:'' };
  const c = S.ci;
  if (!c.room) c.room = S.me.room || ROOMS[0];
  const canKid = !isVolunteer() && (seesAllKids() || isRoomStaff());
  if (!canKid) c.mode = 'me';
  const day = ymd(today());
  const mineToday = S.selfCI.filter(x => x.by === S.user.uid && !x.who).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const svcChips = h('div', { class:'filters', role:'group', 'aria-label':'Service' }, SERVICES.map(sv =>
    h('button', { class:'fchip', type:'button', 'aria-pressed': c.svc === sv ? 'true':'false', onclick: () => { c.svc = sv; renderCheckin(); } }, sv)));
  if (canKid) box.append(h('div', { class:'seg' }, [['me', 'I’m serving'], ['kid', 'Check in a kid']].map(([m, label]) =>
    h('button', { class:'segb', type:'button', 'aria-pressed': c.mode === m ? 'true':'false', onclick: () => { c.mode = m; renderCheckin(); } }, label))));
  if (c.mode === 'me'){
    const done = mineToday.find(x => x.svc === c.svc);
    const roomSel = h('select', { id:'ci-room', class:'inp', 'aria-label':'Room' }, ROOMS.map(r => h('option', { value:r }, r)), h('option', { value:'' }, 'Another team'));
    roomSel.value = c.room; roomSel.addEventListener('change', () => { c.room = roomSel.value; });
    const btn = h('button', { class:'bigcheck', type:'button', onclick: e => checkMeIn(e.currentTarget) }, 'Check me in');
    if (done) btn.disabled = true;
    box.append(h('section', { class:'card', style:'text-align:center;display:flex;flex-direction:column;gap:12px' },
      h('div', { class:'muted' }, fmt(today(), true)), h('div', { class:'display', style:'font-size:46px;line-height:1' }, c.svc), svcChips,
      field('Where are you serving?', roomSel),
      done ? h('div', { class:'doneci' }, '✅ Checked in at ' + ciTime(done), h('div', { class:'muted' }, c.svc + (done.room ? ' · ' + done.room : ''))) : btn,
      h('div', { class:'muted' }, 'The time is stamped when you tap. It’s saved here and doesn’t change Rock.'),
      h('a', { class:'btn', href:'https://rsvp.favor.church', target:'_blank', rel:'noopener' }, 'Check in with RSVP too')));
    if (mineToday.length) box.append(h('section', { class:'card' }, h('div', { class:'label' }, 'Your check-ins today'),
      mineToday.map(x => h('div', { class:'adminrow' }, h('span', null, h('b', null, x.svc), h('span', { class:'muted' }, x.room ? ' · ' + x.room : '')), h('span', null, ciTime(x))))));
    if (!isVolunteer()){
      const team = S.selfCI.filter(x => x.svc === c.svc && (!c.room || x.room === c.room)).sort((a, b) => String(a.at).localeCompare(String(b.at)));
      box.append(h('section', { class:'card' }, h('div', { class:'label' }, 'Here now · ' + c.svc + (c.room ? ' · ' + c.room : '')),
        !team.length ? h('p', { class:'muted', style:'margin:8px 0 0' }, 'Nobody has checked in through the app yet.') : null,
        team.map(x => h('div', { class:'adminrow' }, h('span', null, h('b', null, x.name || x.byName), x.who ? h('span', { class:'muted' }, ' · by ' + x.byName) : null), h('span', { class:'muted' }, ciTime(x))))));
    }
    // teammates: tap to check them in, whoever is serving with you
    const mates = (S.roster[c.room] || []).filter(m => !(isVolunteer() && m.name === S.me.name));
    if (c.room && mates.length){
      const inNow = new Map(S.selfCI.filter(x => x.svc === c.svc && x.who).map(x => [x.who, x]));
      box.append(h('section', { class:'card' }, h('div', { class:'label' }, 'Check in teammates · ' + c.svc + ' · ' + c.room),
        mates.map(m => { const d = inNow.get('p_' + m.id);
          return h('div', { class:'kidrow' }, h('span', { class:'avatar', 'aria-hidden':'true' }, initials(m.name)),
            h('div', { style:'flex:1;min-width:0' }, h('div', { class:'pname' }, m.name), m.team ? h('div', { class:'muted' }, m.team) : null),
            d ? h('span', { class:'pill', style:'background:var(--g-l);color:var(--g-t)' }, 'In · ' + ciTime(d))
              : h('button', { class:'btn solid small', type:'button', onclick: e => checkOtherIn(m, e.currentTarget) }, 'Check in')); })));
    }
    // a parent tells you something: tell everyone serving
    if (!S.hu) S.hu = { type:'Sick', room:'', kid:'', text:'' };
    const hu = S.hu; if (!hu.room) hu.room = c.room || S.me.room || ROOMS[0];
    const kidIn = h('input', { id:'hu-kid', class:'inp', placeholder:'Child’s first name', maxlength:'40', 'aria-label':'Child’s first name' }); kidIn.value = hu.kid || ''; kidIn.addEventListener('input', () => { hu.kid = kidIn.value; });
    const txtIn = h('textarea', { id:'hu-text', class:'inp', rows:'2', maxlength:'200', placeholder:'e.g. Mum says she had a fever last night', 'aria-label':'What you heard' }); txtIn.value = hu.text || ''; txtIn.addEventListener('input', () => { hu.text = txtIn.value; });
    const hroom = h('select', { class:'inp', 'aria-label':'Room' }, ROOMS.map(r => h('option', { value:r }, r))); hroom.value = hu.room; hroom.addEventListener('change', () => { hu.room = hroom.value; });
    box.append(h('section', { class:'card', style:'display:flex;flex-direction:column;gap:10px' }, h('div', { class:'label' }, 'Heads-up for the team'),
      h('div', { class:'muted' }, 'A parent says a child is sick or has a need? Everyone serving today sees it at the top of the app. First name and room only; it clears tomorrow.'),
      h('div', { class:'filters', role:'group', 'aria-label':'Type' }, HU_TYPES.map(t => h('button', { class:'fchip', type:'button', 'aria-pressed': hu.type === t ? 'true':'false', onclick: () => { hu.type = t; renderCheckin(); } }, t))),
      kidIn, hroom, txtIn, h('button', { class:'btn solid', type:'button', onclick: e => postHeadsUp(e.currentTarget) }, 'Send heads-up')));
  } else {
    const q = (c.q || '').toLowerCase();
    const kids = S.kids.filter(k => staffOf(k.room) && (!q || String(k.name).toLowerCase().includes(q)) && (S.room === 'All' || k.room === S.room || true));
    const si = h('input', { id:'ci-q', type:'search', placeholder:'Search a kid', 'aria-label':'Search a kid' }); si.value = c.q || '';
    si.addEventListener('input', () => { c.q = si.value; const pos = si.selectionStart; renderCheckin(); const n = $('ci-q'); n.focus(); n.setSelectionRange(pos, pos); });
    box.append(h('section', { class:'card', style:'display:flex;flex-direction:column;gap:10px' }, h('div', { class:'label' }, 'Service'), svcChips, si));
    box.append(h('section', { class:'card' }, h('div', { class:'label' }, kids.length + ' kids'),
      kids.slice(0, 60).map(k => {
        const done = S.kidCI.find(x => x.kidId === k.id && x.svc === c.svc);
        return h('div', { class:'kidrow' }, h('span', { class:'avatar', 'aria-hidden':'true' }, initials(k.name)),
          h('div', { style:'flex:1;min-width:0' }, h('div', { class:'pname' }, k.name), h('div', { class:'muted' }, k.room + (k.age != null ? ' · Age ' + k.age : ''))),
          done ? h('span', { class:'pill', style:'background:var(--g-l);color:var(--g-t)' }, 'In · ' + ciTime(done))
               : h('button', { class:'btn solid small', type:'button', onclick: e => checkKidIn(k, e.currentTarget) }, 'Check in'));
      }), kids.length > 60 ? h('p', { class:'muted' }, 'Search to narrow the list.') : null));
  }
}

// ---------- people: contacts you're allowed to see ----------
function peopleRows(){
  const rows = [];
  if (S.pplTab === 'parents'){
    S.kids.filter(k => staffOf(k.room)).forEach(k => ((S.kidPriv[k.id] || {}).parents || []).forEach(p => rows.push({
      name:p.name, sub:'Parent of ' + k.name, where:k.room, phones:(p.phones || []).map(x => x.dial ? x : { text:x.text, dial:'' }), email:p.email || '', address:p.address || '', last:'' })));
  } else {
    activePeople().forEach(p => {
      const pr = S.peoplePriv[p.id], room = personRoom(p);
      if (!pr && !seesAllKids()) return;
      rows.push({ name:p.name, sub:[p.rockId && p.connect ? p.connect.role : null].filter(Boolean).join(''), where:[room, teamOf(p)].filter(Boolean).join(' · '),
        phones: pr ? pr.phones || [] : [], email: (pr && pr.email) || p.email || '', address: pr ? pr.address || '' : '', last: p.serving && p.serving.last ? p.serving.last : '', hasPriv: !!pr });
    });
  }
  return rows;
}
function renderPeople(){
  const box = $('peopleView'); box.textContent = '';
  if (!S.me || !canSeePeople()) return;
  S.pplTab = S.pplTab || 'vols'; S.pplQ = S.pplQ || '';
  const all = peopleRows(), q = S.pplQ.toLowerCase();
  const rows = all.filter(r => !q || (r.name + ' ' + r.email + ' ' + r.phones.map(p => p.text).join(' ')).toLowerCase().includes(q)).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const si = h('input', { id:'ppl-q', type:'search', placeholder:'Search name, phone or email', 'aria-label':'Search people' }); si.value = S.pplQ;
  si.addEventListener('input', () => { S.pplQ = si.value; const pos = si.selectionStart; renderPeople(); const n = $('ppl-q'); n.focus(); n.setSelectionRange(pos, pos); });
  box.append(h('section', { class:'card', style:'display:flex;flex-direction:column;gap:10px' },
    h('div', { class:'seg', style:'margin:0;box-shadow:none;background:var(--bg)' }, [['vols', 'Volunteers'], ['parents', 'Parents']].map(([id, label]) =>
      h('button', { class:'segb', type:'button', 'aria-pressed': S.pplTab === id ? 'true':'false', onclick: () => { S.pplTab = id; renderPeople(); } }, label))),
    si,
    h('div', { class:'row' }, h('span', { class:'muted' }, rows.length + ' people'),
      h('button', { class:'btn small', type:'button', onclick: () => peopleCsv(rows) }, 'Download CSV'))));
  const phoneCell = r => r.phones.length ? r.phones.map(p => p.dial ? h('div', null, h('a', { href:'tel:' + p.dial }, p.text)) : h('div', null, p.text)) : h('span', { class:'muted' }, '—');
  const dash = () => h('span', { class:'muted' }, '—');
  const body = rows.slice(0, 300).map(r => h('tr', null,
    h('th', { scope:'row' }, r.name, r.sub ? h('div', { class:'muted' }, r.sub) : null),
    h('td', null, r.where || '—'),
    h('td', null, phoneCell(r)),
    h('td', null, r.email ? h('a', { href:'mailto:' + r.email }, r.email) : dash()),
    h('td', null, r.address || dash()),
    h('td', null, S.pplTab === 'parents' ? '' : (r.last ? fmt(parseYmd(r.last)) : h('span', { class:'muted' }, 'Not lately')))));
  const heads = ['Name', S.pplTab === 'parents' ? 'Child · room' : 'Room · team', 'Phone', 'Email', 'Address', S.pplTab === 'parents' ? '' : 'Last served'];
  const table = h('table', { class:'roomtbl' }, h('thead', null, h('tr', null, heads.map(t => h('th', { scope:'col' }, t)))), h('tbody', null, body));
  box.append(h('section', { class:'card', style:'padding:8px' }, h('div', { class:'tablewrap' }, table)));
  if (rows.length > 300) box.append(h('p', { class:'muted' }, 'Showing 300. Search to narrow.'));
  box.append(h('p', { class:'muted', style:'margin:0 4px' }, '🔒 Contacts come from each person’s Rock profile and are shown only to the roles allowed to see them. Nothing here is written back to Rock.'));
}
function peopleCsv(rows){
  const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const lines = [['Name', 'Detail', 'Room · team', 'Phone', 'Email', 'Address'].map(q).join(',')].concat(rows.map(r => [r.name, r.sub, r.where, r.phones.map(p => p.text).join(' / '), r.email, r.address].map(q).join(',')));
  const a = h('a', { href:'data:text/csv;charset=utf-8,' + encodeURIComponent(lines.join('\n')), download:'favor-kids-' + (S.pplTab === 'parents' ? 'parents' : 'volunteers') + '.csv' });
  document.body.append(a); a.click(); a.remove();
}

// ---------- volunteers: this Sunday's roster ----------
function renderRoster(){
  const box = $('roster'); box.textContent = '';
  if (!S.me || !S.live || !S.live.vols) return;
  const sun = liveSunday(), isToday = ymd(sun) === ymd(today());
  const by = {};
  Object.values(S.live.vols).forEach(v => (v.slots || []).forEach(sl => {
    const r = ROOMS.includes(sl.room) ? sl.room : 'Other teams';
    (by[r] = by[r] || []).push({ name:v.name, ...sl });
  }));
  const mine = S.me.room || '';
  const ST = { attended:['Checked in','var(--g-l)','var(--g-t)'], confirmed:['Confirmed','var(--blue-l)','var(--blue-d)'], pending:['Not confirmed','var(--y-l)','var(--y-t)'], declined:['Declined','var(--r-l)','var(--r-t)'] };
  box.append(h('section', { class:'card', 'aria-label':'Roster' },
    h('div', { class:'row' }, h('div', null, h('div', { class:'label' }, isToday ? 'Roster · today' : 'Roster · this Sunday'), h('div', { style:'font-size:18px;font-weight:600;margin-top:2px' }, fmt(sun, true))),
      h('span', { class:'muted' }, 'From Rock · updated ' + updatedAgo(S.live.updatedAt))),
    ROOMS.concat('Other teams').filter(r => by[r]).map(r => h('details', { class:'rroom', open: r === mine || null },
      h('summary', null, h('strong', null, r), h('span', { class:'muted' }, ' · ' + by[r].filter(x => x.status !== 'declined').length + ' rostered')),
      SERVICES.filter(s => by[r].some(x => x.svc === s)).map(s => h('div', { class:'rsvc' },
        h('div', { class:'label', style:'margin:8px 0 4px' }, s),
        by[r].filter(x => x.svc === s).sort((a,b) => String(a.position).localeCompare(String(b.position))).map(x => {
          const st = ST[x.status] || ST.pending;
          return h('div', { class:'adminrow' }, h('span', null, h('div', { style:'font-weight:600' }, x.name), h('div', { class:'muted' }, x.position || '')),
            h('span', { class:'pill', style:'background:' + st[1] + ';color:' + st[2] }, st[0]));
        })))))));
}

async function quickCheck(p, btn){
  btn.disabled = true;
  try {
    const ref = await addDoc(collection(S.db, 'checkins'), { personId:p.id, by:S.user.uid, byName:S.me.name, at:new Date().toISOString(), date:ymd(new Date()), rating:null, concern:false, resolved:false, quick:true });
    toast(p.name.split(' ')[0] + ' marked as checked on.', async () => { try { await deleteDoc(ref); } catch(e){ failWrite(); } });
  } catch(err){ btn.disabled = false; failWrite(); }
}

// ---------- person sheet ----------
function openPerson(id, noteFirst){
  S.open = id; S.form = { rating:null, note:'', concern:false, msg:'', saving:false, tpl:-1 }; renderModal();
  if (noteFirst){ const n = $('note'); if (n){ n.scrollIntoView({ block:'center' }); n.focus({ preventScroll:true }); } }
}
function closePerson(){ S.open = null; S.form = null; $('modal').textContent = ''; document.body.style.overflow = ''; }
const MSGS = [
  'Hi {n}! Just thinking of you this week. Thank you for everything you pour into our kids. How are you doing, really? Anything I can pray for?',
  'Hey {n}! Checking in on you. How’s your week been? Thank you for serving with Favor Kids, it means a lot. Let me know how I can pray for you.',
  'Hi {n}! You crossed my mind today. How are you and your family? Would love to grab coffee after service soon.',
  'Hello {n}! Just wanted to say we’re so grateful for you. How’s your heart these days? Anything going on that I can pray about?',
  'Hi {n}! Hope your week is going well. How are you holding up with everything? I’m here if you ever want to talk.'
];
function myNotesBlock(p){
  const mine = S.myNotes.filter(n => n.personId === p.id);
  if (!mine.length) return h('section', { class:'card' }, h('strong', null, 'Your last note'), h('p', { class:'muted', style:'margin:6px 0 0' }, 'You haven’t written a note for ' + p.name.split(' ')[0] + ' yet.'));
  const [last, ...older] = mine;
  return h('section', { class:'card', style:'background:var(--blue-l)' },
    h('div', { class:'row' }, h('strong', null, 'Your last note'), h('span', { class:'muted' }, 'Only you and pastors see this')),
    h('div', { class:'muted', style:'margin-top:6px' }, fmt(parseYmd(last.date), true) + (last.rating != null ? ' · ' + last.rating + '/10' : '')),
    h('p', { style:'margin:6px 0 0;font-size:16px;line-height:1.4;white-space:pre-line' }, last.note),
    older.length ? h('details', { style:'margin-top:10px' }, h('summary', { style:'cursor:pointer;font-weight:600;min-height:32px' }, 'Your earlier notes (' + older.length + ')'),
      older.slice(0, 20).map(n => h('div', { class:'hist' }, h('span', { style:'white-space:pre-line' }, n.note), h('span', { class:'muted' }, fmt(parseYmd(n.date)))))) : null);
}
function pastorNotesBlock(p){
  const ck = Object.fromEntries(S.checkins.map(c => [c.id, c]));
  const byName = Object.fromEntries(S.checkins.map(c => [c.id, c.byName]));
  const notes = S.allNotes.filter(n => n.personId === p.id && !(ck[n.checkinId] && ck[n.checkinId].by === S.user.uid));
  return h('section', { class:'card' },
    h('div', { class:'row' }, h('strong', null, 'Everyone’s notes'), h('span', { class:'muted' }, 'Pastors only')),
    notes.length ? notes.slice(0, 20).map(n => h('div', { class:'hist', style:'flex-direction:column;gap:2px' },
      h('span', { class:'muted' }, fmt(parseYmd(n.date)) + ' · ' + (byName[n.checkinId] || 'A leader') + (n.rating != null ? ' · ' + n.rating + '/10' : '')),
      h('span', { style:'white-space:pre-line' }, n.note))) : h('p', { class:'muted', style:'margin:6px 0 0' }, 'No other leader has written a note yet.'));
}
function servingBlock(p){
  const s = p.serving, flags = servingFlags(p);
  const card = h('section', { class:'card', style:'display:flex;flex-direction:column;gap:8px' });
  card.append(h('div', { class:'row' }, h('strong', null, 'Serving'), h('span', { class:'muted' }, s ? 'From the Rock roster' : 'Not linked to Rock')));
  if (p.rockId) card.append(h('div', { class:'msg', style:'background:var(--yellow-l)' },
    h('strong', null, connectText(p.connect)), p.connect && p.connect.group ? h('div', { class:'muted' }, p.connect.group) : null));
  if (s){
    card.append(h('div', { class:'muted' }, [
      s.last ? 'Last served ' + fmt(parseYmd(s.last), true) : 'No serve in the last 12 weeks',
      s.streak ? s.streak + ' Sunday' + (s.streak === 1 ? '' : 's') + ' in a row' : null,
      s.count12 != null ? s.count12 + ' Sundays in 12 weeks' : null].filter(Boolean).join(' · ')));
    if (s.next) card.append(h('div', { class:'msg' }, 'Next: ' + fmt(parseYmd(s.next.date), true) + ' · ' + s.next.svc + ' · ' + (s.next.position || s.next.room || '') + ' · ' + (s.next.status === 'declined' ? 'declined' : s.next.status === 'confirmed' ? 'confirmed' : 'not confirmed yet')));
    if (flags.length) card.append(h('div', { class:'tagrow' }, flags.map(f => h('span', { class:'pill', style:'background:' + f.bg + ';color:' + f.fg }, f.text))));
  }
  if (canTagPeople()){
    const room = h('select', { id:'v-room', class:'inp' }, h('option', { value:'' }, p.rosterRoom ? 'From roster (' + p.rosterRoom + ')' : '—'), ROOMS.map(r => h('option', { value:r }, r)), h('option', { value:'Other' }, 'Other team'));
    room.value = p.room || '';
    const team = h('select', { id:'v-team', class:'inp' }, h('option', { value:'' }, p.rosterTeam ? 'From roster (' + p.rosterTeam + ')' : '—'), TEAMS.map(t => h('option', { value:t }, t)));
    team.value = TEAMS.includes(p.team) ? p.team : '';
    const cap = h('input', { id:'v-cap', type:'checkbox' }); cap.checked = !!p.capacity;
    card.append(h('div', { class:'formgrid' }, field('Room', room), field('Team', team)),
      h('label', { for:'v-cap', style:'display:flex;gap:10px;align-items:center;min-height:44px' }, cap, h('span', null, 'Has capacity to serve a lot (no “in a row” flag)')),
      h('div', null, h('button', { class:'btn small', type:'button', onclick: async e => {
        e.target.disabled = true;
        try { await updateDoc(doc(S.db, 'people', p.id), { room: room.value || null, team: team.value || null, capacity: cap.checked }); toast('Saved ' + p.name.split(' ')[0] + '’s room and team.'); setTimeout(() => { if (S.open === p.id) renderModal(); }, 0); }
        catch(err){ failWrite(); }
        e.target.disabled = false;
      } }, 'Save room & team')));
  } else if (personRoom(p)) card.append(h('div', { class:'muted' }, 'Room: ' + personRoom(p) + (teamOf(p) ? ' · ' + teamOf(p) : '')));
  return card;
}
function renderModal(){
  const p = S.people.find(x => x.id === S.open);
  const box = $('modal'); box.textContent = '';
  if (!p) return;
  document.body.style.overflow = 'hidden';
  const f = S.form, r = round(), i = info(p), L = LEVEL[i.level];
  const fit = [p.pool ? 'Any ' + (p.pool === 'Women' ? 'woman' : 'man') : null, p.careBy || null].filter(Boolean).join(' · ') || 'Anyone';
  const scale = h('div', { class:'scale', role:'group', 'aria-label':'Rating from 1 to 10' });
  for (let n = 1; n <= 10; n++) scale.append(h('button', { type:'button', 'aria-pressed': f.rating === n ? 'true':'false', onclick: () => { f.rating = (f.rating === n ? null : n); renderModal(); } }, String(n)));
  const note = h('textarea', { id:'note', rows:'4', placeholder:'Prayer needs, wins, what’s going on…' });
  note.value = f.note; note.addEventListener('input', () => { f.note = note.value; });
  let msgBlock = null;
  if (f.msg){
    const copyBtn = h('button', { class:'btn solid small', type:'button', onclick: () => {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(f.msg).then(() => { copyBtn.textContent = 'Copied'; }, () => { copyBtn.textContent = 'Select & copy above'; });
      else copyBtn.textContent = 'Select & copy above';
    } }, 'Copy');
    msgBlock = h('div', { style:'display:flex;flex-direction:column;gap:8px;margin-top:12px' }, h('div', { class:'msg' }, f.msg), h('div', null, copyBtn));
  }
  const genBtn = h('button', { class:'btn small', type:'button', onclick: () => { f.tpl = (f.tpl + 1) % MSGS.length; f.msg = MSGS[f.tpl].replace('{n}', p.name.split(' ')[0]); renderModal(); } }, f.msg ? 'Try another' : 'Generate a message');
  const saveBtn = h('button', { class:'save', type:'button', disabled: f.saving || null, onclick: async () => {
    if (f.saving) return;
    f.saving = true; saveBtn.disabled = true; saveBtn.textContent = 'Saving…';
    try {
      const at = new Date().toISOString(), date = ymd(new Date());
      const ref = await addDoc(collection(S.db, 'checkins'), { personId:p.id, by:S.user.uid, byName:S.me.name, at, date, rating:f.rating, concern:!!f.concern, resolved:false });
      const txt = f.note.trim();
      if (txt) await setDoc(doc(S.db, 'users', S.user.uid, 'notes', ref.id), { personId:p.id, checkinId:ref.id, at, date, note:txt, rating:f.rating });
      closePerson(); toast('Check-in saved for ' + p.name.split(' ')[0] + '.');
    } catch(err){ f.saving = false; saveBtn.disabled = false; saveBtn.textContent = 'Save check-in'; failWrite(); }
  } }, 'Save check-in');
  const hist = i.all.slice(0, 8).map(c => h('div', { class:'hist' },
    h('span', null, fmt(parseYmd(c.date)) + ' · ' + whoName(c) + (c.concern ? (c.resolved ? ' · concern handled' : ' · raised') : '')),
    h('strong', null, c.rating != null ? c.rating + '/10' : '✓')));
  const sheet = h('div', { class:'sheet', role:'dialog', 'aria-modal':'true', 'aria-labelledby':'pTitle' },
    h('header', null,
      h('div', { class:'row' }, h('span', { class:'eyebrow' }, (p.dept || 'Unassigned') + (p.dept2 ? ' + ' + p.dept2 : '')),
        h('button', { class:'chip', type:'button', onclick: closePerson }, 'Close')),
      h('h1', { id:'pTitle', style:'font-size:44px' }, p.name),
      h('p', { class:'sub' }, (p.team ? p.team + ' · ' : '') + 'Best fit: ' + fit),
      p.confirm ? h('div', { style:'margin-top:10px' }, h('span', { class:'pill', style:'background:var(--yellow);color:var(--ink)' }, 'To confirm: ' + p.confirm)) : null),
    h('div', { class:'body' },
      h('section', { class:'lastbox', style:'background:' + L.bg + ';color:' + L.fg, 'aria-label':'Last check-in' },
        h('span', { class:'bigdot', style:'background:' + L.dot, 'aria-hidden':'true' }),
        h('div', null,
          h('div', { style:'font-size:20px;font-weight:600' }, L.label + ' · ' + ago(i.days)),
          h('div', { style:'font-size:14px' }, i.last ? 'Last checked on ' + fmt(parseYmd(i.last.date), true) + ' by ' + whoName(i.last) + (i.rating != null ? ' · last rating ' + i.rating + '/10' : '') : 'No check-ins yet. Be the first!'))),
      servingBlock(p),
      myNotesBlock(p),
      isPastor() ? pastorNotesBlock(p) : null,
      h('section', { class:'card' }, h('div', { class:'row' }, h('strong', null, 'Reach out'), genBtn), msgBlock),
      planBlock(p),
      h('section', { class:'card' }, h('div', { class:'row' }, h('strong', null, 'How are they?'), h('span', { class:'muted' }, '1 struggling · 10 thriving')), scale),
      h('section', { class:'card' }, h('label', { for:'note', style:'font-weight:600;display:block;margin-bottom:4px' }, 'Anything to note?'),
        h('div', { class:'muted', style:'margin-bottom:8px' }, 'Private: only you and pastors can see your notes.'), note),
      h('section', { class:'card' },
        h('strong', null, 'Big concern?'),
        h('p', { class:'muted', style:'margin:4px 0 10px' }, f.concern ? 'This will show at the top of the page and go on the ' + fmt(r.huddle) + ' huddle agenda.' : 'A crisis, a hospital stay, a family loss? Raise it so it’s seen right away.'),
        h('button', { class:'flag', type:'button', 'aria-pressed': f.concern ? 'true':'false', onclick: () => { f.concern = !f.concern; renderModal(); } }, f.concern ? 'Concern raised' : 'Raise a concern'),
        h('div', { style:'margin-top:8px' }, reportBtn({ type:'volunteer', id:p.id, name:p.name, room: personRoom(p) || null }))),
      saveBtn,
      hist.length ? h('section', { style:'display:flex;flex-direction:column;gap:8px;padding:4px' }, h('strong', { class:'muted' }, 'Past check-ins'), hist) : null));
  const ov = h('div', { class:'overlay', onclick: e => { if (e.target === ov) closePerson(); } }, sheet);
  box.append(ov);
}

// ---------- meetups + Google Calendar ----------
const todayStart = () => { const d = new Date(); d.setHours(0,0,0,0); return d; };
function nextPlan(p){ const t = todayStart(); return S.plans.find(x => x.personId === p.id && new Date(x.when) >= t); }
function planLabel(pl){
  const d = new Date(pl.when);
  return d.toLocaleDateString('en-US', { weekday:'short', month:'short', day:'numeric' }) + ' · ' + d.toLocaleTimeString('en-US', { hour:'numeric', minute:'2-digit' }) + (pl.byName ? ' with ' + pl.byName : '');
}
function gcalUrl(title, start, end, details, location, guest){
  const z = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const u = new URL('https://calendar.google.com/calendar/render');
  u.searchParams.set('action', 'TEMPLATE');
  u.searchParams.set('text', title);
  u.searchParams.set('dates', z(start) + '/' + z(end));
  if (details) u.searchParams.set('details', details);
  if (location) u.searchParams.set('location', location);
  if (guest) u.searchParams.set('add', guest);
  return u.toString();
}
function planBlock(p){
  const f = S.form, first = p.name.split(' ')[0].replace(/\(.*?\)/g,'');
  const existing = nextPlan(p);
  const card = h('section', { class:'card', style:'display:flex;flex-direction:column;gap:10px' });
  card.append(h('div', { class:'row' }, h('strong', null, 'Set a date'), h('span', { class:'muted' }, 'Adds it to Google Calendar')));
  if (existing){
    const mine = existing.by === S.user.uid || isAdmin();
    card.append(h('div', { class:'msg', style:'display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap' },
      h('span', null, h('strong', null, existing.what || 'Meetup'), h('br'), planLabel(existing) + (existing.where ? ' · ' + existing.where : '')),
      mine ? h('button', { class:'btn small', type:'button', onclick: async e => {
        e.target.disabled = true;
        try { await deleteDoc(doc(S.db, 'plans', existing.id)); toast('Meetup removed here. Delete it in Google Calendar too.'); renderModal(); }
        catch(err){ e.target.disabled = false; failWrite(); }
      } }, 'Remove') : null));
  }
  if (!f.plan) f.plan = { open:false, date: ymd(addDays(new Date(), 1)), time:'19:00', mins:'60', what:'Catch up with ' + first, where:'' };
  const P = f.plan;
  if (!P.open){
    card.append(h('div', null, h('button', { class:'btn solid', type:'button', onclick: () => { P.open = true; renderModal(); } }, existing ? 'Set another date' : 'Set a date')));
    return card;
  }
  const date = h('input', { id:'pl-date', type:'date', class:'inp' }); date.value = P.date; date.addEventListener('input', () => P.date = date.value);
  const time = h('input', { id:'pl-time', type:'time', class:'inp' }); time.value = P.time; time.addEventListener('input', () => P.time = time.value);
  const mins = h('select', { id:'pl-mins', class:'inp' }, h('option', { value:'30' }, '30 minutes'), h('option', { value:'60' }, '1 hour'), h('option', { value:'90' }, '1½ hours'), h('option', { value:'120' }, '2 hours'));
  mins.value = P.mins; mins.addEventListener('change', () => P.mins = mins.value);
  const what = textInput('pl-what', P.what); what.addEventListener('input', () => P.what = what.value);
  const where = textInput('pl-where', P.where, 'e.g. Coffee shop, after service'); where.addEventListener('input', () => P.where = where.value);
  card.append(
    h('div', { class:'formgrid' }, field('Date', date), field('Time', time), field('How long', mins), field('Where (optional)', where)),
    field('What', what),
    h('p', { class:'muted', style:'margin:0' }, p.email ? 'Google Calendar will open with ' + first + ' (' + p.email + ') added as a guest. Tap Save, then Send so they get the invite.' : 'Google Calendar will open so you can save it. ' + first + ' has no email yet, so no invite is sent. Ed can add emails in Admin.'),
    h('div', { style:'display:flex;gap:8px;flex-wrap:wrap' },
      h('button', { class:'btn solid', type:'button', onclick: async e => {
        if (!P.date || !P.time){ toast('Pick a date and time.'); return; }
        const start = new Date(P.date + 'T' + P.time), end = new Date(start.getTime() + parseInt(P.mins, 10) * 60000);
        const title = (P.what || 'Catch up with ' + first).trim();
        const url = gcalUrl(title, start, end, 'Favor Kids Care check-in with ' + p.name + ', from ' + S.me.name + '.', P.where.trim(), p.email);
        window.open(url, '_blank', 'noopener');
        e.target.disabled = true;
        try {
          await addDoc(collection(S.db, 'plans'), { personId:p.id, by:S.user.uid, byName:S.me.name, when:start.toISOString(), mins:parseInt(P.mins, 10), what:title, where:P.where.trim() || null, createdAt:new Date().toISOString() });
          f.plan = null; renderModal(); toast('Meetup saved. Finish adding it in Google Calendar.');
        } catch(err){ e.target.disabled = false; failWrite(); }
      } }, 'Add to Google Calendar'),
      h('button', { class:'btn', type:'button', onclick: () => { P.open = false; renderModal(); } }, 'Cancel')));
  return card;
}

// ---------- admin ----------
function openAdmin(tab){ S.admin = { tab, editing:null, importText:'', importMsg:'' }; renderAdmin(); }
function closeAdmin(){ S.admin = null; $('admin').textContent = ''; document.body.style.overflow = ''; }
const DEFAULT_DEPTS = [
  { name:'Experience', lead:'Ricki' }, { name:'People', lead:'Alecks' }, { name:'Curriculum', lead:'Billy' },
  { name:'Operations', lead:'Tanya, with Aina & Marco' }, { name:'Rooms', lead:'Claud' }
];
function deptSelect(id, value, withAll, withNone){
  const sel = h('select', { id, class:'inp' });
  const opts = (withNone ? [''] : []).concat(withAll ? ['All'] : []).concat(depts().map(d => d.name));
  opts.forEach(o => sel.append(h('option', { value:o }, o || '—')));
  sel.value = value || '';
  return sel;
}
function field(label, input){ return h('div', { class:'field' }, h('label', { for:input.id }, label), input); }
function textInput(id, value, ph){ const i = h('input', { id, class:'inp', placeholder: ph || null }); i.value = value || ''; return i; }

function renderAdmin(){
  const box = $('admin'); box.textContent = '';
  if (!S.admin || !isAdmin()) return;
  document.body.style.overflow = 'hidden';
  const A = S.admin;
  const tab = (key, label) => h('button', { class:'fchip', type:'button', 'aria-pressed': A.tab === key ? 'true':'false', onclick: () => { A.tab = key; A.editing = null; renderAdmin(); } }, label);
  const body = h('div', { class:'body' }, h('div', { class:'tabs' }, tab('people', 'People'), tab('leaders', 'Leaders'), tab('settings', 'Settings')));

  if (A.tab === 'people'){
    if (A.editing){
      const p = A.editing === 'new' ? { active:true } : (S.people.find(x => x.id === A.editing) || {});
      const name = textInput('a-name', p.name), email = textInput('a-email', p.email, 'For calendar invites'), team = textInput('a-team', p.team), careBy = textInput('a-care', p.careBy, 'e.g. Ricki or Claud'), confirm = textInput('a-confirm', p.confirm);
      const d1 = deptSelect('a-dept', p.dept, false, true), d2 = deptSelect('a-dept2', p.dept2, false, true);
      const pool = h('select', { id:'a-pool', class:'inp' }, h('option', { value:'' }, 'Anyone'), h('option', { value:'Women' }, 'Any woman'), h('option', { value:'Men' }, 'Any man'));
      pool.value = p.pool || '';
      body.append(h('section', { class:'card', style:'display:flex;flex-direction:column;gap:10px' },
        h('strong', { style:'font-size:18px' }, A.editing === 'new' ? 'Add a person' : 'Edit ' + p.name),
        field('Name', name),
        h('div', { class:'formgrid' }, field('Department', d1), field('Also in', d2), field('Team', team), field('Who can check in', pool)),
        field('Email (optional)', email),
        field('Cared for by (optional)', careBy), field('Note to confirm (optional)', confirm),
        h('div', { style:'display:flex;gap:8px;flex-wrap:wrap' },
          h('button', { class:'btn solid', type:'button', onclick: async e => {
            const nm = name.value.trim(); if (!nm) { name.focus(); return; }
            e.target.disabled = true;
            const data = { name:nm, dept:d1.value, dept2:d2.value || null, team:team.value.trim() || null, pool:pool.value || null, careBy:careBy.value.trim() || null, confirm:confirm.value.trim() || null, email:email.value.trim().toLowerCase() || null, active:true };
            const id = A.editing === 'new' ? (S.people.some(x => x.id === slug(nm)) ? slug(nm) + '-' + Date.now().toString(36) : slug(nm)) : A.editing;
            try { await setDoc(doc(S.db, 'people', id), data, { merge:true }); A.editing = null; renderAdmin(); toast('Saved ' + nm + '.'); }
            catch(err){ e.target.disabled = false; toast('Couldn’t save. Try again.'); }
          } }, 'Save'),
          h('button', { class:'btn', type:'button', onclick: () => { A.editing = null; renderAdmin(); } }, 'Cancel'),
          A.editing !== 'new' ? h('button', { class:'btn', style:'border-color:var(--r);color:var(--r-t)', type:'button', onclick: async () => {
            try { await updateDoc(doc(S.db, 'people', A.editing), { active:false }); A.editing = null; renderAdmin(); toast(p.name + ' removed from the list.'); }
            catch(err){ toast('Couldn’t remove. Try again.'); }
          } }, 'Remove from list') : null)));
    } else {
      const ta = h('textarea', { id:'a-import', rows:'6', placeholder:'Name | Department | Also in | Team | Any woman/Any man | Cared for by | Email' });
      ta.value = A.importText; ta.addEventListener('input', () => { A.importText = ta.value; });
      body.append(
        h('div', { style:'display:flex;gap:8px;flex-wrap:wrap' }, h('button', { class:'btn solid', type:'button', onclick: () => { A.editing = 'new'; renderAdmin(); } }, 'Add a person')),
        h('section', { class:'card', style:'display:flex;flex-direction:column;gap:8px' },
          h('strong', null, 'Import a list'),
          h('p', { class:'muted', style:'margin:0' }, 'One person per line: Name | Department | Also in | Team | Any woman or Any man | Cared for by | Email. Only the name is required. People already on the list are updated.'),
          ta, A.importMsg ? h('div', { class:'ok' }, A.importMsg) : null,
          h('div', null, h('button', { class:'btn', type:'button', onclick: e => importList(e.target) }, 'Import'))),
        h('section', { class:'card' },
          h('strong', null, 'Everyone (' + activePeople().length + ')'),
          activePeople().map(p => h('div', { class:'adminrow' },
            h('span', null, h('div', { style:'font-weight:600' }, p.name), h('div', { class:'muted' }, [p.dept || 'Unassigned', p.dept2, p.team].filter(Boolean).join(' · '))),
            h('button', { class:'btn small', type:'button', onclick: () => { A.editing = p.id; renderAdmin(); } }, 'Edit')))));
    }
  }

  if (A.tab === 'leaders'){
    const email = textInput('l-email', '', 'name@email.com'), name = textInput('l-name', '', 'e.g. Tanya');
    email.type = 'email';
    const dept = deptSelect('l-dept', 'All', true, false);
    const role = h('select', { id:'l-role', class:'inp' }, ROLES.map(([v, t]) => h('option', { value:v }, t)));
    role.value = 'lead';
    const room = h('select', { id:'l-room', class:'inp' }, h('option', { value:'' }, '—'), ROOMS.map(r => h('option', { value:r }, r)));
    const svc = h('select', { id:'l-svc', class:'inp' }, h('option', { value:'' }, 'All services'), SERVICES.map(s => h('option', { value:s }, s)));
    body.append(
      h('section', { class:'card', style:'display:flex;flex-direction:column;gap:10px' },
        h('strong', { style:'font-size:18px' }, 'Add or update a leader'),
        h('p', { class:'muted', style:'margin:0' }, 'Only emails on this list can create an account and sign in. Room heads and captains see their room’s parents’ contacts, health and care notes. Pastors see everything, including notes.'),
        h('div', { class:'formgrid' }, field('Email', email), field('Name', name), field('Role', role), field('Department', dept), field('Room (room heads, captains, volunteers)', room), field('Service (captains)', svc)),
        h('div', null, h('button', { class:'btn solid', type:'button', onclick: async e => {
          const em = email.value.trim().toLowerCase(), nm = name.value.trim();
          if (!em || em.indexOf('@') < 1){ email.focus(); return; }
          if (!nm){ name.focus(); return; }
          if (['roomhead', 'captain', 'volunteer'].includes(role.value) && !room.value){ toast('Pick their room.'); room.focus(); return; }
          e.target.disabled = true;
          try { await setDoc(doc(S.db, 'allowlist', em), { name:nm, dept:dept.value, role:role.value, room:room.value || null, service: role.value === 'captain' ? (svc.value || null) : null }); toast(nm + ' can now create an account with ' + em + '.'); renderAdmin(); }
          catch(err){ e.target.disabled = false; toast('Couldn’t add. Try again.'); }
        } }, 'Save leader'))),
      h('section', { class:'card' },
        h('strong', null, 'Leaders (' + S.allowlist.length + ')'),
        S.allowlist.map(l => h('div', { class:'adminrow' },
          h('span', null, h('div', { style:'font-weight:600' }, l.name + ' · ' + roleName(l.role)), h('div', { class:'muted' }, [l.id, l.dept || 'All', l.room, l.service].filter(Boolean).join(' · '))),
          l.id === S.me.email ? h('span', { class:'muted' }, 'You') : h('button', { class:'btn small', type:'button', onclick: async () => {
            try { await deleteDoc(doc(S.db, 'allowlist', l.id)); toast(l.name + ' removed.'); } catch(err){ toast('Couldn’t remove. Try again.'); }
          } }, 'Remove')))));
  }

  if (A.tab === 'settings'){
    if (!S.config){
      body.append(h('section', { class:'card', style:'display:flex;flex-direction:column;gap:10px' },
        h('strong', null, 'First-time setup'),
        h('p', { class:'muted', style:'margin:0' }, 'Creates the five departments (Experience, People, Curriculum, Operations, Rooms) and starts two-week rounds this week.'),
        h('div', null, h('button', { class:'btn solid', type:'button', onclick: async e => {
          e.target.disabled = true;
          const t = today(); const monday = addDays(t, -((t.getDay() + 6) % 7));
          try { await setDoc(doc(S.db, 'config', 'main'), { roundStart: ymd(monday), roundDays:14, huddleOffset:13, depts: DEFAULT_DEPTS }); toast('All set up.'); }
          catch(err){ e.target.disabled = false; toast('Couldn’t set up. Check the Firestore rules.'); }
        } }, 'Set up departments'))));
    } else {
      const start = h('input', { id:'s-start', type:'date', class:'inp' }); start.value = S.config.roundStart || '';
      const days = h('select', { id:'s-days', class:'inp' }, h('option', { value:'7' }, 'Every week'), h('option', { value:'14' }, 'Every 2 weeks'), h('option', { value:'28' }, 'Every 4 weeks'));
      days.value = String(S.config.roundDays || 14);
      const dl = h('textarea', { id:'s-depts', rows:'6' });
      dl.value = depts().map(d => d.name + ' | ' + (d.lead || '')).join('\n');
      body.append(h('section', { class:'card', style:'display:flex;flex-direction:column;gap:10px' },
        h('strong', { style:'font-size:18px' }, 'Settings'),
        h('div', { class:'formgrid' }, field('A round started on', start), field('Rounds', days)),
        h('p', { class:'muted', style:'margin:0' }, 'The huddle is the last day of each round.'),
        field('Departments (Name | Lead), one per line', dl),
        h('div', null, h('button', { class:'btn solid', type:'button', onclick: async e => {
          const list = dl.value.split('\n').map(l => l.split('|').map(x => x.trim())).filter(x => x[0]).map(x => ({ name:x[0], lead:x[1] || '' }));
          const nd = parseInt(days.value, 10);
          e.target.disabled = true;
          try { await updateDoc(doc(S.db, 'config', 'main'), { roundStart: start.value || S.config.roundStart, roundDays: nd, huddleOffset: nd - 1, depts: list }); toast('Settings saved.'); e.target.disabled = false; }
          catch(err){ e.target.disabled = false; toast('Couldn’t save. Try again.'); }
        } }, 'Save settings'))));
    }
  }

  const sheet = h('div', { class:'sheet', role:'dialog', 'aria-modal':'true', 'aria-labelledby':'adTitle' },
    h('header', null, h('div', { class:'row' }, h('h1', { id:'adTitle', style:'font-size:40px;margin:0' }, 'ADMIN'), h('button', { class:'chip', type:'button', onclick: closeAdmin }, 'Close'))),
    body);
  const ov = h('div', { class:'overlay', onclick: e => { if (e.target === ov) closeAdmin(); } }, sheet);
  box.append(ov);
}
async function importList(btn){
  const A = S.admin;
  const lines = (A.importText || '').split('\n').map(l => l.trim()).filter(Boolean);
  if (!lines.length) return;
  btn.disabled = true;
  const known = new Set(depts().map(d => d.name.toLowerCase()));
  const deptName = v => { const x = (v || '').trim(); if (!x) return ''; const m = depts().find(d => d.name.toLowerCase() === x.toLowerCase()); return m ? m.name : x; };
  try {
    let batch = writeBatch(S.db), n = 0, total = 0;
    for (const line of lines){
      const c = line.split('|').map(x => x.trim());
      if (!c[0]) continue;
      const poolRaw = (c[4] || '').toLowerCase();
      const data = { name:c[0], dept:deptName(c[1]), dept2:deptName(c[2]) || null, team:c[3] || null,
        pool: poolRaw.includes('wom') ? 'Women' : (poolRaw.includes('man') || poolRaw.includes('men') ? 'Men' : null),
        careBy:c[5] || null, active:true };
      if (c[6]) data.email = c[6].toLowerCase();
      batch.set(doc(S.db, 'people', slug(c[0])), data, { merge:true });
      n++; total++;
      if (n === 400){ await batch.commit(); batch = writeBatch(S.db); n = 0; }
    }
    if (n) await batch.commit();
    A.importText = ''; A.importMsg = 'Imported ' + total + (total === 1 ? ' person.' : ' people.');
    renderAdmin();
  } catch(err){ btn.disabled = false; toast('Couldn’t import. Check the format and try again.'); }
  void known;
}

// ---------- wiring ----------
$('search').addEventListener('input', e => { S.q = e.target.value; renderList(); });
document.querySelectorAll('.fchip[data-f]').forEach(b => b.addEventListener('click', () => { S.filter = b.dataset.f; renderList(); }));
$('kSearch').addEventListener('input', e => { S.kq = e.target.value; renderKidList(); });
document.querySelectorAll('.fchip[data-k]').forEach(b => b.addEventListener('click', () => { S.kfilter = b.dataset.k; renderKidList(); }));
document.querySelectorAll('.fchip[data-km]').forEach(b => b.addEventListener('click', () => {
  S.kmode = b.dataset.km; lsSet('care.kmode', S.kmode);
  if (S.kmode === 'table') S.kfilter = 'all';   // the room list starts with every kid
  renderKidList();
}));
document.addEventListener('keydown', e => { if (e.key === 'Escape'){ if (S.pForm) closeReport(); else if (S.pCase) closeCase(); else if (S.kidOpen) closeKid(); else if (S.open) closePerson(); else if (S.admin) closeAdmin(); } });

function boot(){
  renderAll();
  const cfg = window.FIREBASE_CONFIG;
  if (!cfg || !cfg.apiKey){ LG.step = 'setup'; renderLogin(); return; }
  const app = initializeApp(cfg);
  S.auth = getAuth(app); S.db = getFirestore(app);
  LG.step = 'loading'; renderLogin();
  onAuthStateChanged(S.auth, u => { afterAuth(u); });
}
boot();
