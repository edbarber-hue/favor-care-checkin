// In-memory stand-in for the Firestore functions app.js uses. Demo only: made-up data, nothing is saved.
import { seed } from './data.js';

const store = new Map(Object.entries(seed()));   // path -> data
const listeners = new Set();
let auto = 0;

const segs = p => p.split('/');
const parentOf = p => segs(p).slice(0, -1).join('/');
const notify = () => queueMicrotask(() => listeners.forEach(l => l()));

export function getFirestore(){ return { demo:true }; }
export function doc(db, ...parts){
  if (db && db.kind === 'col' && !parts.length) parts = [db.path, 'demo' + (++auto) + Date.now().toString(36)];   // doc(collection) = new id
  const path = parts.join('/'); return { kind:'doc', path, id: segs(path).pop() };
}
export function collection(db, ...parts){ return { kind:'col', path: parts.join('/') }; }
export function collectionGroup(db, name){ return { kind:'group', name }; }
export function serverTimestamp(){ return new Date().toISOString(); }
export function where(field, op, value){ return { type:'where', field, op, value }; }
export function orderBy(field, dir){ return { type:'order', field, dir: dir || 'asc' }; }
export function limit(n){ return { type:'limit', n }; }
export function query(ref, ...cons){ return { ...ref, cons: (ref.cons || []).concat(cons) }; }

function rows(ref){
  let out = [];
  for (const [path, data] of store){
    if (ref.kind === 'col' && parentOf(path) === ref.path) out.push({ path, data });
    if (ref.kind === 'group' && segs(path).length % 2 === 0 && segs(path).slice(-2)[0] === ref.name) out.push({ path, data });
  }
  for (const c of ref.cons || []){
    if (c.type === 'where' && c.op === '==') out = out.filter(r => r.data[c.field] === c.value);
    if (c.type === 'order') out.sort((a,b) => (a.data[c.field] < b.data[c.field] ? -1 : 1) * (c.dir === 'desc' ? -1 : 1));
    if (c.type === 'limit') out = out.slice(0, c.n);
  }
  return out;
}
const snapDoc = (path, data) => ({ id: segs(path).pop(), exists: () => data !== undefined, data: () => data && JSON.parse(JSON.stringify(data)) });

export function onSnapshot(ref, cb){
  const fire = () => {
    if (ref.kind === 'doc') cb(snapDoc(ref.path, store.get(ref.path)));
    else cb({ docs: rows(ref).map(r => snapDoc(r.path, r.data)) });
  };
  listeners.add(fire); queueMicrotask(fire);
  return () => listeners.delete(fire);
}
export async function getDoc(ref){ return snapDoc(ref.path, store.get(ref.path)); }
export async function addDoc(col, data){ const id = 'demo' + (++auto) + Date.now().toString(36); store.set(col.path + '/' + id, data); notify(); return doc(null, col.path, id); }
export async function setDoc(ref, data, opts){ store.set(ref.path, opts && opts.merge ? { ...(store.get(ref.path) || {}), ...data } : data); notify(); }
export async function updateDoc(ref, data){ store.set(ref.path, { ...(store.get(ref.path) || {}), ...data }); notify(); }
export async function deleteDoc(ref){ store.delete(ref.path); notify(); }
export function writeBatch(){
  const ops = [];
  return { set: (r, d, o) => ops.push(() => setDoc(r, d, o)), update: (r, d) => ops.push(() => updateDoc(r, d)), delete: r => ops.push(() => deleteDoc(r)),
    commit: async () => { for (const op of ops) await op(); } };
}
