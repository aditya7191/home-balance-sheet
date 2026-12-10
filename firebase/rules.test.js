const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const { doc, setDoc, getDoc, getDocs, updateDoc, deleteDoc, collection, writeBatch, collectionGroup, query } = require('firebase/firestore');

let passed = 0, failed = 0;
async function t(name, p, expectOk) {
  try { await (expectOk ? assertSucceeds(p()) : assertFails(p())); passed++; console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, String(e.message).slice(0, 200)); }
}
const ok = (n, p) => t(n, p, true), no = (n, p) => t(n, p, false);

(async () => {
  const env = await initializeTestEnvironment({ projectId: 'hbs-test', firestore: { rules: fs.readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 } });
  const ctx = (uid, email) => env.authenticatedContext(uid, { email, email_verified: true }).firestore();
  const aditya = ctx('u_a', 'a@gmail.com'), wife = ctx('u_w', 'w@gmail.com'), mallory = ctx('u_m', 'm@gmail.com');
  const anon = env.unauthenticatedContext().firestore();
  const unverified = env.authenticatedContext('u_x', { email: 'x@gmail.com', email_verified: false }).firestore();
  const FID = 'fam1234567890', CODE = 'ABC234';
  const now = Date.now();

  function createFamilyBatch(db, uid, email, fid, code, extra) {
    const b = writeBatch(db);
    b.set(doc(db, 'households', fid), Object.assign({ name: 'Family', createdBy: uid, createdAt: now, inviteCode: code, customExpense: [], customIncome: [] }, extra || {}));
    b.set(doc(db, 'households', fid, 'members', uid), { name: 'Aditya', email, role: 'owner', joinedAt: now });
    b.set(doc(db, 'invites', code), { familyId: fid, createdBy: uid });
    b.set(doc(db, 'users', uid), { familyId: fid, updatedAt: now });
    return b.commit();
  }
  const entry = (uid, extra) => Object.assign({ type: 'expense', amount: 50, category: 'Doodh', note: '', date: '2026-12-10', createdAt: now, addedBy: 'Aditya', addedByUid: uid }, extra || {});

  await no('anon cannot create family', () => createFamilyBatch(anon, 'x', 'x@x.com', FID, CODE));
  await no('unverified email cannot create family', () => createFamilyBatch(unverified, 'u_x', 'x@gmail.com', 'famXXXXXXXXXX', 'ZZZ234'));
  await no('bad invite code format rejected', () => createFamilyBatch(aditya, 'u_a', 'a@gmail.com', 'famBADCODE123', 'abc'));
  await no('household with extra field (members list) rejected', () => createFamilyBatch(aditya, 'u_a', 'a@gmail.com', 'famEXTRA12345', 'EXT234', { members: ['u_m'] }));
  await ok('aditya creates family (batch)', () => createFamilyBatch(aditya, 'u_a', 'a@gmail.com', FID, CODE));
  await no('mallory cannot reuse existing invite code', () => createFamilyBatch(mallory, 'u_m', 'm@gmail.com', 'famMALLORY123', CODE));

  await ok('aditya reads household', () => getDoc(doc(aditya, 'households', FID)));
  await no('mallory cannot read household', () => getDoc(doc(mallory, 'households', FID)));
  await no('anon cannot read household', () => getDoc(doc(anon, 'households', FID)));
  await no('cannot list households', () => getDocs(collection(aditya, 'households')));
  await no('cannot list invites', () => getDocs(collection(aditya, 'invites')));
  await ok('signed in user can get invite by code', () => getDoc(doc(mallory, 'invites', CODE)));
  await no('anon cannot get invite', () => getDoc(doc(anon, 'invites', CODE)));

  // mallory attacks
  await no('mallory cannot add himself as owner', () => setDoc(doc(mallory, 'households', FID, 'members', 'u_m'), { name: 'M', email: 'm@gmail.com', role: 'owner', joinedAt: now }));
  await no('mallory cannot join with wrong code', () => setDoc(doc(mallory, 'households', FID, 'members', 'u_m'), { name: 'M', email: 'm@gmail.com', role: 'member', joinedAt: now, joinCode: 'ZZZ999' }));
  await no('mallory cannot join with code of own other family', async () => {
    await createFamilyBatch(mallory, 'u_m', 'm@gmail.com', 'famMALLORY999', 'MAL234').catch(() => {});
    return setDoc(doc(mallory, 'households', FID, 'members', 'u_m'), { name: 'M', email: 'm@gmail.com', role: 'member', joinedAt: now, joinCode: 'MAL234' });
  });
  await no('mallory cannot join as someone else', () => setDoc(doc(mallory, 'households', FID, 'members', 'u_w'), { name: 'W', email: 'w@gmail.com', role: 'member', joinedAt: now, joinCode: CODE }));
  await no('mallory cannot join with a fake email', () => setDoc(doc(mallory, 'households', FID, 'members', 'u_m'), { name: 'M', email: 'boss@gmail.com', role: 'member', joinedAt: now, joinCode: CODE }));
  await no('mallory cannot read entries', () => getDocs(collection(mallory, 'households', FID, 'entries')));
  await no('mallory cannot write entries', () => setDoc(doc(mallory, 'households', FID, 'entries', 'e1'), entry('u_m')));
  await no('mallory cannot set users pointer without membership', () => setDoc(doc(mallory, 'users', 'u_m'), { familyId: FID, updatedAt: now }));

  // wife joins correctly
  await ok('wife joins with correct code (batch)', () => {
    const b = writeBatch(wife);
    b.set(doc(wife, 'households', FID, 'members', 'u_w'), { name: 'Priya', email: 'w@gmail.com', role: 'member', joinedAt: now, joinCode: CODE });
    b.set(doc(wife, 'users', 'u_w'), { familyId: FID, updatedAt: now });
    return b.commit();
  });
  await ok('wife reads household', () => getDoc(doc(wife, 'households', FID)));
  await ok('wife reads members', () => getDocs(collection(wife, 'households', FID, 'members')));
  await ok('wife reads own user pointer', () => getDoc(doc(wife, 'users', 'u_w')));
  await no('wife cannot read aditya pointer', () => getDoc(doc(wife, 'users', 'u_a')));

  // entries
  await ok('aditya adds entry', () => setDoc(doc(aditya, 'households', FID, 'entries', 'e1'), entry('u_a')));
  await ok('wife sees aditya entry', () => getDoc(doc(wife, 'households', FID, 'entries', 'e1')));
  await ok('wife lists entries', () => getDocs(collection(wife, 'households', FID, 'entries')));
  await ok('wife adds entry', () => setDoc(doc(wife, 'households', FID, 'entries', 'e2'), entry('u_w', { addedBy: 'Priya', type: 'income', amount: 1000.5 })));
  await no('entry cannot spoof addedByUid', () => setDoc(doc(wife, 'households', FID, 'entries', 'e3'), entry('u_a')));
  await no('negative amount rejected', () => setDoc(doc(wife, 'households', FID, 'entries', 'e4'), entry('u_w', { amount: -5 })));
  await no('string amount rejected', () => setDoc(doc(wife, 'households', FID, 'entries', 'e5'), entry('u_w', { amount: '50' })));
  await no('bad type rejected', () => setDoc(doc(wife, 'households', FID, 'entries', 'e6'), entry('u_w', { type: 'gift' })));
  await no('bad date rejected', () => setDoc(doc(wife, 'households', FID, 'entries', 'e7'), entry('u_w', { date: 'kal' })));
  await no('huge note rejected', () => setDoc(doc(wife, 'households', FID, 'entries', 'e8'), entry('u_w', { note: 'x'.repeat(201) })));
  await no('extra field rejected', () => setDoc(doc(wife, 'households', FID, 'entries', 'e9'), entry('u_w', { admin: true })));
  await ok('wife edits aditya entry (amount)', () => updateDoc(doc(wife, 'households', FID, 'entries', 'e1'), { amount: 60, updatedAt: now, updatedBy: 'Priya' }));
  await no('edit cannot change addedBy', () => updateDoc(doc(wife, 'households', FID, 'entries', 'e1'), { addedBy: 'Priya' }));
  await no('edit cannot change addedByUid', () => updateDoc(doc(wife, 'households', FID, 'entries', 'e1'), { addedByUid: 'u_w' }));
  await no('edit cannot make amount invalid', () => updateDoc(doc(wife, 'households', FID, 'entries', 'e1'), { amount: 0 }));
  await no('mallory cannot edit entry', () => updateDoc(doc(mallory, 'households', FID, 'entries', 'e1'), { amount: 1 }));
  await no('mallory cannot delete entry', () => deleteDoc(doc(mallory, 'households', FID, 'entries', 'e1')));
  await ok('wife deletes entry', () => deleteDoc(doc(wife, 'households', FID, 'entries', 'e2')));

  // household updates
  await ok('member adds custom category', () => updateDoc(doc(wife, 'households', FID), { customExpense: ['Gift'] }));
  await no('member cannot change inviteCode', () => updateDoc(doc(wife, 'households', FID), { inviteCode: 'HAX234' }));
  await no('member cannot change createdBy', () => updateDoc(doc(wife, 'households', FID), { createdBy: 'u_w' }));
  await no('member cannot delete household', () => deleteDoc(doc(wife, 'households', FID)));
  await no('mallory cannot update household', () => updateDoc(doc(mallory, 'households', FID), { customExpense: ['x'] }));
  await no('too many categories rejected', () => updateDoc(doc(wife, 'households', FID), { customExpense: Array.from({ length: 61 }, (_, i) => 'c' + i) }));
  await no('invite cannot be modified', () => updateDoc(doc(wife, 'invites', CODE), { familyId: 'other' }));
  await no('invite cannot be deleted', () => deleteDoc(doc(aditya, 'invites', CODE)));
  await no('member cannot make another member owner', () => updateDoc(doc(wife, 'households', FID, 'members', 'u_w'), { role: 'owner' }));
  await no('wife cannot remove aditya', () => deleteDoc(doc(wife, 'households', FID, 'members', 'u_a')));
  await no('wife cannot read other family via collectionGroup', () => getDocs(collectionGroup(wife, 'entries')));
  await ok('wife leaves family', () => { const b = writeBatch(wife); b.delete(doc(wife, 'users', 'u_w')); b.delete(doc(wife, 'households', FID, 'members', 'u_w')); return b.commit(); });
  await no('after leaving, wife cannot read entries', () => getDocs(collection(wife, 'households', FID, 'entries')));

  console.log(`\n${passed} passed, ${failed} failed`);
  await env.cleanup();
  process.exit(failed ? 1 : 0);
})();
