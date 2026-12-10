// Made-up people for ?demo. Not real kids, parents or volunteers.
const params = new URLSearchParams(location.search);
export const DEMO_ROLE = ['admin', 'pastor', 'depthead', 'roomhead', 'captain', 'lead', 'volunteer'].includes(params.get('demo')) ? params.get('demo') : 'roomhead';

// ?sunday pretends today is the coming Sunday, so the live check-in view can be tried any day.
if (params.has('sunday')){ const d = new Date(); d.setDate(d.getDate() + (7 - d.getDay()) % 7); window.CARE_TODAY = d.toISOString(); }

const ROOMS = ['Junior Heroes', 'Big Heroes', 'Royals', 'Champions & Legends'];
const SERVICES = ['9AM', '11:30AM', '3PM', '5:30PM'];
const FIRST = ['Ava','Liam','Mia','Noah','Zoe','Ethan','Lia','Kai','Sofia','Gabe','Ella','Miguel','Isla','Theo','Luna','Paolo','Bea','Jude','Nina','Rafa','Cleo','Marco','Ivy','Enzo','Maya','Lucas','Tala','Rico','Aria','Seb'];
const LAST = ['Santos','Reyes','Cruz','Bautista','Garcia','Mendoza','Torres','Flores','Ramos','Villanueva','Castro','Rivera','Aquino','Navarro','Lim','Tan'];
const ADULT = ['Carla','Mark','Joy','Paul','Grace','Ben','Anne','Leo','Kat','Jon','Rose','Dan'];
let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
const pick = a => a[Math.floor(rnd() * a.length)];
const pad = n => n < 10 ? '0' + n : '' + n;
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth()+1) + '-' + pad(d.getDate());

export function seed(){
  const now = window.CARE_TODAY ? new Date(window.CARE_TODAY) : new Date();
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const lastSun = new Date(t); lastSun.setDate(t.getDate() - t.getDay());
  const liveSun = new Date(t); liveSun.setDate(t.getDate() + (7 - t.getDay()) % 7);
  const isSunday = ymd(liveSun) === ymd(t);
  const sun = i => { const d = new Date(lastSun); d.setDate(d.getDate() - 7*i); return ymd(d); };
  const D = {};
  const monday = new Date(t); monday.setDate(t.getDate() - ((t.getDay() + 6) % 7));
  D['config/main'] = { roundStart: ymd(monday), roundDays:14, huddleOffset:13, depts:[
    { name:'Experience', lead:'Ricki' }, { name:'People', lead:'Alecks' }, { name:'Curriculum', lead:'Billy' },
    { name:'Operations', lead:'Tanya, with Aina & Marco' }, { name:'Rooms', lead:'Claud' }] };
  const me = { admin:['Ed (demo admin)', 'All'], pastor:['Pastor Sam (demo)', 'All'], depthead:['Claud (demo dept head)', 'Rooms'],
    roomhead:['Jess (demo Royals room head)', 'Rooms'], captain:['Migs (demo Royals captain)', 'Rooms'], lead:['Lee (demo leader)', 'All'],
    volunteer:['Bea (demo Royals volunteer)', 'Rooms'] };
  for (const r in me) D['allowlist/' + r + '@demo.favor'] = { name: me[r][0], dept: me[r][1], role: r,
    room: ['roomhead', 'captain', 'volunteer'].includes(r) ? 'Royals' : null, service: r === 'captain' ? '11:30AM' : null };
  const upd = [['Health', 'Mum said she had a fever last night. No medicine given yet. Call her if she feels warm.'],
    ['Allergy', 'Dad says she reacted to peanuts this week. Please check snacks.']];

  // kids
  let id = 9000;
  const live = { date: ymd(liveSun), updatedAt: new Date(Date.now() - 3*60000).toISOString(), kids:{}, vols:{} };
  ROOMS.forEach((room, ri) => {
    for (let n = 0; n < 12 + ri * 2; n++){
      const kid = String(++id), last = pick(LAST), first = pick(FIRST);
      const pattern = rnd();          // how often they come
      const gap = pattern < .55 ? 0 : pattern < .7 ? 2 : pattern < .8 ? 3 : pattern < .92 ? 5 : 99;
      const weeks = [];
      for (let i = 0; i < 12; i++) if (i >= gap && rnd() < (pattern < .3 ? .95 : .6)) weeks.push(sun(i));
      if (gap === 0 && !weeks.includes(sun(0))) weeks.push(sun(0));
      weeks.sort();
      const svc = pick(SERVICES);
      const lackingKind = rnd() < .12 ? (rnd() < .6 ? 'no parent email' : 'no parent on file') : '';
      const parents = lackingKind === 'no parent on file' ? [] : [0, 1].slice(0, rnd() < .5 ? 1 : 2).map(j => ({
        name: pick(ADULT) + ' ' + last,
        connect: rnd() < .3 ? null : rnd() < .8 ? { role:'Member', overseerTitle:'Connect leader', overseer: pick(ADULT) + ' & ' + pick(ADULT) + ' ' + pick(LAST), group:'Adults // ' + pick(ADULT) + ' ' + pick(LAST) }
          : { role:'Connect leader', overseerTitle:'Regional head', overseer: pick(ADULT) + ' ' + pick(LAST), group:'Adults // ' + pick(ADULT) + ' ' + last },
        phones: [{ text:'+63 0900 000 ' + pad(Math.floor(rnd()*90)+10) + pad(j) + ' (Mobile)', dial:'+63900000' + pad(j) }],
        email: lackingKind ? null : (first + '.' + last + j).toLowerCase() + '@example.com',
        address: rnd() < .8 ? pick(['Alabang','BGC, Taguig','Las Piñas','Makati','Pasig','Parañaque']) + ' (demo)' : null }));
      const hasHealth = rnd() < .15;
      D['kids/' + kid] = { name: first + ' ' + last, room, age: [2,4,6,9][ri] + Math.floor(rnd()*2), weeks, lastAttended: weeks[weeks.length-1] || null, lastSvc: weeks.length ? svc : null, services:{ [svc]: weeks.length }, lacking: !!lackingKind };
      D['kidsPrivate/' + kid] = { room, parents, lacking: lackingKind, hasHealth,
        health: hasHealth ? { conditions: pick(['Mild asthma, has an inhaler','Peanut allergy','Eczema']), meds: rnd() < .5 ? 'Inhaler in the blue bag' : '', support: rnd() < .5 ? 'Gets overwhelmed by loud music' : '', emergencyConsent:'Yes', photoConsent:'v2' } : { emergencyConsent:'Yes' } };
      if (isSunday && gap === 0 && rnd() < .8) live.kids[kid] = { svc, venue:'Crowne', room, at: new Date().toISOString() };
      if (room === 'Royals' && n < upd.length) D['kidUpdates/u' + kid] = { kidId: kid, room, type: upd[n][0], text: upd[n][1], status:'new', by:'u-volunteer-other', byName:'Bea', at: new Date(Date.now() - (n+1)*9*60000).toISOString() };
      if (n % 7 === 3) D['kidNotes/n' + kid] = { kidId: kid, room, tags: [pick(['Runs away','Bites','Noise-sensitive (needs headphones)','Needs a buddy'])], note:'Settles quickly with a buddy at the craft table.', contact:false, by:'u-other', byName:'Claud', at: new Date(Date.now() - 6*864e5).toISOString(), date: sun(1) };
    }
  });

  // volunteers
  const positions = ['Service Captain','Small Group Leader','Safety Officer','Media','Stage Manager'];
  for (let n = 0; n < 26; n++){
    const pid = String(5000 + n), name = pick(ADULT) + ' ' + pick(LAST), room = ROOMS[n % 4];
    const kind = n % 6; // 0 steady, 1 three in a row, 2 gone quiet, 3 away told us, 4 four in a row with capacity, 5 new
    const streak = kind === 1 ? 3 : kind === 4 ? 4 : kind === 0 ? 1 : 0;
    const since = kind === 2 ? 4 : kind === 3 ? 3 : kind === 5 ? 12 : 0;
    const svc = SERVICES[n % 4];
    const crole = [['Member','Connect leader'], ['Connect leader','Regional head'], ['Regional head','Cluster head'], ['Member','Connect leader']][n % 4];
    D['people/rock-' + pid] = { name, dept: 'Rooms', team: null, rosterTeam: ['Service Captains','Small Group Leaders','Safety','Stage & Media','Stage & Media'][n % 5], active:true, source:'rock', rockId: Number(pid), room: n % 3 ? room : null, rosterRoom: room, capacity: kind === 4,
      connect: n % 7 === 6 ? null : { role: crole[0], overseerTitle: crole[1], overseer: pick(ADULT) + ' ' + pick(LAST), group: (crole[0] === 'Regional head' ? 'Region // ' : 'Adults // ') + name },
      serving: { last: since >= 12 ? null : sun(since), sinceWeeks: since, capped: since >= 12, toldUs: kind === 3, streak, maxOneDay: n === 7 ? 3 : 1, count12: 12 - since - (kind === 0 ? 4 : 0),
        next: { date: ymd(liveSun), svc, room, position: room + ' - ' + positions[n % 5], status: kind === 3 ? 'declined' : n % 2 ? 'confirmed' : 'pending' } } };
    D['peoplePrivate/rock-' + pid] = { name, room: n % 3 ? room : '', email: name.toLowerCase().replace(/[^a-z]+/g, '.') + '@example.com', phones: [{ text:'+63 0900 111 ' + pad(n) + '00 (Mobile)', dial:'+6390011100' + pad(n) }], address: n % 5 === 4 ? null : pick(['Alabang','BGC, Taguig','Las Piñas','Makati','Pasig']) + ' (demo)' };
    live.vols[pid] = { name, slots: [{ svc, venue:'Crowne', room, position: room + ' - ' + positions[n % 5], status: kind === 3 ? 'declined' : isSunday && n % 3 ? 'attended' : n % 2 ? 'confirmed' : 'pending' }] };
    if (n % 4 === 0) D['checkins/c' + pid] = { personId:'rock-' + pid, by:'u-other', byName:'Claud', at: new Date(Date.now() - n*864e5).toISOString(), date: sun(Math.floor(n/7)), rating: 7, concern:false, resolved:false };
  }
  D['live/' + ymd(liveSun)] = live;
  D['refreshAccess/github'] = { token:'demo' };
  ROOMS.forEach(room => { D['roster/' + room] = { room, members: Object.entries(D).filter(([k, v]) => k.startsWith('people/rock-') && v.rosterRoom === room).map(([k, v]) => ({ id: k.slice(7), name: v.name, team: v.rosterTeam || '' })) }; });
  D['headsUp/h1'] = { date: ymd(now), room:'Royals', kid:'Isla', type:'Sick', text:'Mum says she had a fever last night. Keep an eye on her.', by:'u-volunteer-other', byName:'Bea', at: new Date(Date.now() - 12*60000).toISOString(), ts: new Date(Date.now() - 12*60000) };

  // weekly trends, this year and the two before (made-up numbers)
  const tw = [];
  for (let y = t.getFullYear() - 2; y <= t.getFullYear(); y++){
    const d0 = new Date(y, 0, 1); d0.setDate(1 + (7 - d0.getDay()) % 7);
    for (let d = new Date(d0); d.getFullYear() === y && d <= t; d.setDate(d.getDate() + 7)){
      const season = 1 + 0.12 * Math.sin((d.getMonth() + 1) / 12 * 2 * Math.PI), yr = y - t.getFullYear();
      const kids = Math.round((150 + yr * 25) * season + (rnd() - .5) * 30), vols = Math.round((105 - yr * 12) * season + (rnd() - .5) * 14);
      const svcs = y === t.getFullYear() ? ['9AM','11:30AM','3PM','5:30PM'] : ['10AM','3PM','5:30PM'];
      const svc = {}; svcs.forEach((s, i) => { svc[s] = { kids: Math.round(kids * 1.04 / svcs.length), vols: Math.round(vols / svcs.length * (i === 0 ? 1.2 : .93)) }; });
      const rooms = { 'Junior Heroes': Math.round(kids * .14), 'Big Heroes': Math.round(kids * .18), 'Royals': Math.round(kids * .24), 'Champions & Legends': Math.round(kids * .38) };
      tw.push({ d: ymd(d), kids, checkins: Math.round(kids * 1.04), kidsNew: Math.round(4 + rnd() * 10), vols, uvols: Math.round(vols * .88), svc, rooms });
    }
  }
  D['stats/trends'] = { from: (t.getFullYear() - 2) + '-01-01', weeks: tw, updatedAt: new Date(Date.now() - 40*60000).toISOString() };

  // pastoral care reports (pastors only)
  const cases = [
    ['Carla Santos (Mia’s family)', 'family', 'Royals', 'Hospital or illness', true, 'open', 'Mia’s dad was admitted to hospital on Friday. Mum is on her own with three kids this week and is exhausted.', 0],
    ['Ben Garcia', 'volunteer', 'Big Heroes', 'Grief or loss', false, 'progress', 'Ben’s grandmother passed away last week. He still came to serve but seemed very quiet.', 5],
    ['Joy Reyes (Liam’s family)', 'family', 'Junior Heroes', 'Financial need', false, 'closed', 'Family mentioned they lost their main income this month and might stop coming because of transport costs.', 26],
    ['Paul Cruz', 'volunteer', 'Royals', 'Family or marriage', false, 'open', 'Asked for prayer for his marriage. Open to talking with a pastor.', 2]];
  cases.forEach(([name, type, room, cat, urgent, status, text, daysAgo], i) => {
    const at = new Date(Date.now() - daysAgo*864e5 - 3600e3).toISOString();
    D['pastoral/p' + i] = { aboutType:type, aboutId:null, aboutName:name, room, category:cat, urgent, text, status, by:'u-other', byName: i % 2 ? 'Jess' : 'Bea', at };
    D['pastoralIndex/p' + i] = { category:cat, urgent, status, aboutType:type, room, at, closedAt: status === 'closed' ? new Date(Date.now() - 20*864e5).toISOString() : null, by:'u-other' };
    if (status !== 'open') D['pastoral/p' + i + '/updates/u0'] = { text:'Called and prayed together. Will check in again Sunday.', by:'u-pastor-other', byName:'Pastor Sam', at: new Date(Date.now() - (daysAgo - 1)*864e5).toISOString() };
  });
  return D;
}
