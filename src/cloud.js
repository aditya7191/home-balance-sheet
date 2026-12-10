/* Firebase cloud layer for Home Balance Sheet. Bundled to firebase-bundle.js (see firebase/README). */
import { initializeApp } from 'firebase/app';
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult,
  onAuthStateChanged, signOut, browserLocalPersistence, setPersistence
} from 'firebase/auth';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, onSnapshot, writeBatch, arrayUnion
} from 'firebase/firestore';

var config = {
  apiKey: 'AIzaSyDdodXhH1-uMYhy09JIQ6waKY2jEuLBWj0',
  authDomain: 'hbs-family-7191.firebaseapp.com',
  projectId: 'hbs-family-7191',
  storageBucket: 'hbs-family-7191.firebasestorage.app',
  messagingSenderId: '834873499525',
  appId: '1:834873499525:web:2f92e4b340f5ae5ea1eeec'
};

var app = initializeApp(config);
var auth = getAuth(app);
var db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
});

var CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
function randomCode() {
  var out = '';
  var buf = new Uint32Array(6);
  crypto.getRandomValues(buf);
  for (var i = 0; i < 6; i++) out += CODE_CHARS.charAt(buf[i] % CODE_CHARS.length);
  return out;
}
function randomId() {
  var out = '';
  var buf = new Uint32Array(20);
  crypto.getRandomValues(buf);
  var chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  for (var i = 0; i < 20; i++) out += chars.charAt(buf[i] % chars.length);
  return 'f' + out;
}
function cleanCode(c) { return String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }

function userInfo(u) {
  var name = (u.displayName || (u.email || '').split('@')[0] || 'User').trim().slice(0, 60);
  return { uid: u.uid, name: name, email: u.email || '', photo: u.photoURL || '' };
}

var provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });

function signIn() {
  return setPersistence(auth, browserLocalPersistence).catch(function () {}).then(function () {
    return signInWithPopup(auth, provider);
  }).catch(function (err) {
    if (err && (err.code === 'auth/popup-blocked' || err.code === 'auth/operation-not-supported-in-this-environment')) {
      return signInWithRedirect(auth, provider);
    }
    throw err;
  });
}

function onAuth(cb) {
  getRedirectResult(auth).catch(function () {});
  return onAuthStateChanged(auth, function (u) { cb(u ? userInfo(u) : null); });
}

function currentUser() { return auth.currentUser ? userInfo(auth.currentUser) : null; }

function getMyFamilyId(uid) {
  return getDoc(doc(db, 'users', uid)).then(function (s) { return s.exists() ? s.data().familyId : null; });
}

function createFamily(user, familyName) {
  function attempt(n) {
    var fid = randomId();
    var code = randomCode();
    var now = Date.now();
    var b = writeBatch(db);
    b.set(doc(db, 'households', fid), {
      name: familyName || 'Family', createdBy: user.uid, createdAt: now, inviteCode: code,
      customExpense: [], customIncome: []
    });
    b.set(doc(db, 'households', fid, 'members', user.uid), {
      name: user.name, email: user.email, role: 'owner', joinedAt: now
    });
    b.set(doc(db, 'invites', code), { familyId: fid, createdBy: user.uid });
    b.set(doc(db, 'users', user.uid), { familyId: fid, updatedAt: now });
    return b.commit().then(function () { return { familyId: fid, code: code }; }).catch(function (err) {
      if (n < 3 && err && err.code === 'permission-denied') return attempt(n + 1); // code collision, try new
      throw err;
    });
  }
  return attempt(0);
}

function joinFamily(user, rawCode) {
  var code = cleanCode(rawCode);
  if (code.length !== 6) return Promise.reject({ code: 'hbs/bad-code' });
  return getDoc(doc(db, 'invites', code)).then(function (s) {
    if (!s.exists()) throw { code: 'hbs/bad-code' };
    var fid = s.data().familyId;
    var now = Date.now();
    var b = writeBatch(db);
    b.set(doc(db, 'households', fid, 'members', user.uid), {
      name: user.name, email: user.email, role: 'member', joinedAt: now, joinCode: code
    });
    b.set(doc(db, 'users', user.uid), { familyId: fid, updatedAt: now });
    return b.commit().then(function () { return { familyId: fid }; });
  });
}

function leaveFamily(user, fid) {
  var b = writeBatch(db);
  b.delete(doc(db, 'users', user.uid));
  b.delete(doc(db, 'households', fid, 'members', user.uid));
  return b.commit();
}

function listen(fid, h) {
  var unsubs = [];
  unsubs.push(onSnapshot(doc(db, 'households', fid), function (s) {
    h.onHousehold(s.exists() ? s.data() : null, s.metadata);
  }, h.onError));
  unsubs.push(onSnapshot(collection(db, 'households', fid, 'members'), function (s) {
    var arr = [];
    s.forEach(function (d) { var x = d.data(); x.uid = d.id; arr.push(x); });
    h.onMembers(arr);
  }, h.onError));
  unsubs.push(onSnapshot(collection(db, 'households', fid, 'entries'), function (s) {
    var arr = [];
    s.forEach(function (d) {
      var x = d.data(); x.id = d.id;
      x._pending = d.metadata.hasPendingWrites;
      arr.push(x);
    });
    h.onEntries(arr, { fromCache: s.metadata.fromCache, pending: s.metadata.hasPendingWrites });
  }, h.onError));
  return function () { unsubs.forEach(function (u) { u(); }); };
}

function entryDoc(user, e) {
  var d = {
    type: e.type, amount: e.amount, category: e.category, note: e.note || '', date: e.date,
    createdAt: typeof e.createdAt === 'number' ? e.createdAt : Date.now(),
    addedBy: (e.addedBy && String(e.addedBy).slice(0, 60)) || user.name,
    addedByUid: user.uid
  };
  if (typeof e.updatedAt === 'number') d.updatedAt = e.updatedAt;
  if (e.updatedBy) d.updatedBy = String(e.updatedBy).slice(0, 60);
  return d;
}

function addEntry(fid, user, e) {
  return setDoc(doc(db, 'households', fid, 'entries', e.id), entryDoc(user, e));
}
function updateEntry(fid, user, e) {
  return updateDoc(doc(db, 'households', fid, 'entries', e.id), {
    type: e.type, amount: e.amount, category: e.category, note: e.note || '', date: e.date,
    updatedAt: Date.now(), updatedBy: user.name
  });
}
function deleteEntry(fid, id) { return deleteDoc(doc(db, 'households', fid, 'entries', id)); }

function chunked(list, size, fn) {
  var p = Promise.resolve();
  for (var i = 0; i < list.length; i += size) {
    (function (part) { p = p.then(function () { return fn(part); }); })(list.slice(i, i + size));
  }
  return p;
}
function putEntries(fid, user, entries) {
  return chunked(entries, 400, function (part) {
    var b = writeBatch(db);
    part.forEach(function (e) { b.set(doc(db, 'households', fid, 'entries', e.id), entryDoc(user, e)); });
    return b.commit();
  });
}
function deleteEntries(fid, ids) {
  return chunked(ids, 400, function (part) {
    var b = writeBatch(db);
    part.forEach(function (id) { b.delete(doc(db, 'households', fid, 'entries', id)); });
    return b.commit();
  });
}
function addCategory(fid, type, name) {
  var f = {}; f[type === 'income' ? 'customIncome' : 'customExpense'] = arrayUnion(name);
  return updateDoc(doc(db, 'households', fid), f);
}

window.HBSCloud = {
  ready: true,
  signIn: signIn, signOut: function () { return signOut(auth); }, onAuth: onAuth, currentUser: currentUser,
  getMyFamilyId: getMyFamilyId, createFamily: createFamily, joinFamily: joinFamily, leaveFamily: leaveFamily,
  listen: listen, addEntry: addEntry, updateEntry: updateEntry, deleteEntry: deleteEntry,
  putEntries: putEntries, deleteEntries: deleteEntries, addCategory: addCategory
};
