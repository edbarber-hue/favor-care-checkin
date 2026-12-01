// Demo sign-in: ?demo=roomhead (or admin, pastor, depthead, captain, lead) picks who you are.
import { DEMO_ROLE } from './data.js';

let current = null, cbs = [];
const user = () => ({ uid: 'u-' + DEMO_ROLE, email: DEMO_ROLE + '@demo.favor', emailVerified: true, reload: async () => {}, getIdToken: async () => 'demo' });

export function getAuth(){ return { get currentUser(){ return current; } }; }
export function onAuthStateChanged(auth, cb){ cbs.push(cb); current = user(); setTimeout(() => cb(current), 0); return () => {}; }
export async function signInWithEmailAndPassword(){ current = user(); cbs.forEach(cb => cb(current)); }
export async function createUserWithEmailAndPassword(){ current = user(); return { user: current }; }
export async function sendEmailVerification(){}
export async function sendPasswordResetEmail(){}
export async function signOut(){ current = null; cbs.forEach(cb => cb(null)); }
