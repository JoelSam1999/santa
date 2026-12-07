/**
 * Secret Santa — Google Sheets backend (Google Apps Script)
 *
 * Paste this whole file into Extensions → Apps Script of your Google Sheet,
 * set ORGANISER_PASSWORD below, then Deploy → New deployment → Web app
 * (Execute as: Me, Who has access: Anyone). See README.md for the full steps.
 *
 * The sheet gets three tabs, created automatically on first use:
 *   Settings     – event name, close date, budget, exchange day, note
 *   Members      – everyone who enrolled (PINs are stored hashed, never in plain text)
 *   Assignments  – who drew whom (hidden tab; organiser, don't peek!)
 */

const ORGANISER_PASSWORD = 'change-me'; // ← change this before deploying

const TAB_SETTINGS = 'Settings';
const TAB_MEMBERS = 'Members';
const TAB_ASSIGN = 'Assignments';
const MEMBER_COLS = ['id', 'name', 'pinHash', 'helper1Name', 'helper1Contact', 'helper2Name', 'helper2Contact', 'wishes', 'joinedAt', 'updatedAt'];
const ASSIGN_COLS = ['santaId', 'elfId', 'drawnAt'];
const SETTING_KEYS = ['title', 'closeAt', 'exchangeOn', 'budget', 'note', 'drawnAt', 'drawnIds'];

/* ---------- entry points ---------- */

function doGet() {
  return out(handle({ action: 'state' }));
}

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return out(fail('Bad request.')); }
  return out(handle(req));
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function handle(r) {
  try {
    if (!r || typeof r !== 'object') return fail('Bad request.');
    if (r.action === 'state') return Object.assign({ ok: true }, publicState());
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      switch (r.action) {
        case 'enrol': return enrol(r);
        case 'login': return login(r);
        case 'update': return update(r);
        case 'leave': return leave(r);
        case 'admin': return admin(r);
        default: return fail('Unknown action.');
      }
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    if (err && err.userMsg) return fail(err.userMsg);
    console.error(err);
    return fail('Something went wrong. Please try again.');
  }
}

/* ---------- participant actions ---------- */

function enrol(r) {
  const s = getSettings();
  if (!s.closeAt) throw userError('Enrolment hasn\'t opened yet.');
  if (isClosed(s)) throw userError('Enrolment has closed.');
  const name = cleanName(r.name);
  const pin = cleanPin(r.pin);
  const helpers = cleanHelpers(r.helpers);
  const wishes = cleanWishes(r.wishes);
  const members = readMembers();
  if (findByName(members, name)) throw userError('Someone called "' + name + '" has already joined. If that\'s you, sign in instead — or add your surname initial.');
  const id = Utilities.getUuid().replace(/-/g, '').slice(0, 10);
  const now = new Date().toISOString();
  const m = { id: id, name: name, pinHash: hashPin(id, pin), helpers: helpers, wishes: wishes, joinedAt: now, updatedAt: now };
  sheet(TAB_MEMBERS, MEMBER_COLS).appendRow(memberToRow(m));
  return { ok: true, me: memberView(m), elf: null };
}

function login(r) {
  const m = auth(r);
  return { ok: true, me: memberView(m), elf: elfView(m, getSettings()) };
}

function update(r) {
  const m = auth(r);
  const members = readMembers();
  if (r.newName !== undefined) {
    const nn = cleanName(r.newName);
    const other = findByName(members, nn);
    if (other && other.id !== m.id) throw userError('Someone else is already called "' + nn + '".');
    m.name = nn;
  }
  if (r.helpers !== undefined) m.helpers = cleanHelpers(r.helpers);
  if (r.wishes !== undefined) m.wishes = cleanWishes(r.wishes);
  m.updatedAt = new Date().toISOString();
  sheet(TAB_MEMBERS, MEMBER_COLS).getRange(m.row, 1, 1, MEMBER_COLS.length).setValues([memberToRow(m)]);
  return { ok: true, me: memberView(m), elf: elfView(m, getSettings()) };
}

function leave(r) {
  const m = auth(r);
  if (isClosed(getSettings())) throw userError('Enrolment has closed, so you can\'t leave now. Ask the organiser.');
  sheet(TAB_MEMBERS, MEMBER_COLS).deleteRow(m.row);
  return { ok: true };
}

/* ---------- organiser actions ---------- */

function admin(r) {
  if (ORGANISER_PASSWORD === 'change-me') throw userError('Set ORGANISER_PASSWORD in the Apps Script code first, then redeploy.');
  throttle('admin');
  if (String(r.password || '') !== ORGANISER_PASSWORD) { failedAttempt('admin'); throw userError('That organiser password isn\'t right.'); }
  const op = r.op;
  if (op === 'settings') {
    const s = getSettings();
    const closeAt = String(r.closeAt || '');
    if (!closeAt || isNaN(new Date(closeAt))) throw userError('Pick when enrolment closes.');
    s.title = clip(r.title, 80) || 'Secret Santa';
    s.closeAt = new Date(closeAt).toISOString();
    s.exchangeOn = /^\d{4}-\d{2}-\d{2}$/.test(r.exchangeOn || '') ? r.exchangeOn : '';
    s.budget = clip(r.budget, 40);
    s.note = clip(r.note, 500);
    saveSettings(s);
  } else if (op === 'remove') {
    const m = readMembers().filter(function (x) { return x.id === r.id; })[0];
    if (m) sheet(TAB_MEMBERS, MEMBER_COLS).deleteRow(m.row);
  } else if (op === 'resetPin') {
    const m = readMembers().filter(function (x) { return x.id === r.id; })[0];
    if (!m) throw userError('That person isn\'t in the list any more.');
    m.pinHash = hashPin(m.id, cleanPin(r.pin));
    m.updatedAt = new Date().toISOString();
    sheet(TAB_MEMBERS, MEMBER_COLS).getRange(m.row, 1, 1, MEMBER_COLS.length).setValues([memberToRow(m)]);
  } else if (op === 'draw') {
    draw();
  } else if (op !== 'load') {
    throw userError('Unknown organiser action.');
  }
  return adminState();
}

function draw() {
  const s = getSettings();
  if (!isClosed(s)) throw userError('Close enrolment before drawing names.');
  const ids = readMembers().map(function (m) { return m.id; });
  if (ids.length < 3) throw userError('You need at least 3 people to draw names.');
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = ids[i]; ids[i] = ids[j]; ids[j] = t;
  }
  const now = new Date().toISOString();
  const sh = sheet(TAB_ASSIGN, ASSIGN_COLS);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, ASSIGN_COLS.length).clearContent();
  sh.getRange(2, 1, ids.length, ASSIGN_COLS.length).setValues(ids.map(function (id, i) { return [id, ids[(i + 1) % ids.length], now]; }));
  try { sh.hideSheet(); } catch (err) { /* already hidden */ }
  s.drawnAt = now;
  s.drawnIds = ids.slice().sort().join(',');
  saveSettings(s);
}

function adminState() {
  const s = getSettings();
  const members = readMembers();
  const ids = members.map(function (m) { return m.id; }).sort().join(',');
  return {
    ok: true,
    settings: { title: s.title, closeAt: s.closeAt, exchangeOn: s.exchangeOn, budget: s.budget, note: s.note, drawnAt: s.drawnAt },
    closed: isClosed(s),
    stale: !!s.drawnAt && ids !== s.drawnIds,
    members: members.map(function (m) { return { id: m.id, name: m.name, wishCount: m.wishes.length, joinedAt: m.joinedAt }; })
      .sort(function (a, b) { return a.name.localeCompare(b.name); })
  };
}

/* ---------- views ---------- */

function publicState() {
  const s = getSettings();
  const names = readMembers().map(function (m) { return m.name; }).sort(function (a, b) { return a.localeCompare(b); });
  return {
    settings: { title: s.title || 'Secret Santa', closeAt: s.closeAt, exchangeOn: s.exchangeOn, budget: s.budget, note: s.note },
    open: !!s.closeAt && !isClosed(s),
    closed: isClosed(s),
    drawn: !!s.drawnAt,
    members: names
  };
}

function memberView(m) {
  return { name: m.name, helpers: m.helpers, wishes: m.wishes };
}

function elfView(m, s) {
  if (!s.drawnAt) return null;
  const row = readAssign().filter(function (a) { return a.santaId === m.id; })[0];
  if (!row) return { notInDraw: true };
  const elf = readMembers().filter(function (x) { return x.id === row.elfId; })[0];
  if (!elf) return { left: true };
  return { name: elf.name, helpers: elf.helpers, wishes: elf.wishes };
}

/* ---------- auth ---------- */

function auth(r) {
  const name = cleanName(r.name);
  const key = 'login:' + name.toLowerCase();
  throttle(key);
  const m = findByName(readMembers(), name);
  const pin = String(r.pin || '').trim();
  if (!m || hashPin(m.id, pin) !== m.pinHash) {
    failedAttempt(key);
    throw userError('That name and PIN don\'t match. Check the spelling of your name, or ask the organiser to reset your PIN.');
  }
  return m;
}

function hashPin(id, pin) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'santa:' + id + ':' + pin);
  return Utilities.base64Encode(bytes);
}

function throttle(key) {
  const n = Number(CacheService.getScriptCache().get('fail:' + key) || 0);
  if (n >= 8) throw userError('Too many wrong tries. Wait 10 minutes and try again.');
}

function failedAttempt(key) {
  const c = CacheService.getScriptCache();
  const n = Number(c.get('fail:' + key) || 0) + 1;
  c.put('fail:' + key, String(n), 600);
}

/* ---------- validation ---------- */

function userError(msg) { const e = new Error(msg); e.userMsg = msg; return e; }
function fail(msg) { return { ok: false, error: msg }; }
function clip(v, n) { return String(v == null ? '' : v).trim().slice(0, n); }

function cleanName(v) {
  const n = clip(v, 60).replace(/\s+/g, ' ');
  if (!n) throw userError('Add your name.');
  return n;
}

function cleanPin(v) {
  const p = String(v == null ? '' : v).trim();
  if (!/^\d{4,6}$/.test(p)) throw userError('Your PIN needs to be 4 to 6 digits.');
  return p;
}

function cleanHelpers(v) {
  if (!Array.isArray(v) || v.length !== 2) throw userError('Add two hint helpers.');
  return v.map(function (h, i) {
    const x = { name: clip(h && h.name, 60), contact: clip(h && h.contact, 100) };
    if (!x.name || !x.contact) throw userError('Helper ' + (i + 1) + ' needs both a name and a way to reach them.');
    return x;
  });
}

function cleanWishes(v) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 20).map(function (w) {
    const link = clip(w && w.link, 500);
    return { t: clip(w && w.t, 200), link: /^https:\/\//i.test(link) ? link : '' };
  }).filter(function (w) { return w.t; });
}

/* ---------- sheet access ---------- */

function sheet(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, sh.getMaxRows(), Math.max(headers.length, 2)).setNumberFormat('@');
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    if (name === TAB_ASSIGN) sh.hideSheet();
  }
  return sh;
}

function rows(sh, width) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, width).getValues();
}

function readMembers() {
  return rows(sheet(TAB_MEMBERS, MEMBER_COLS), MEMBER_COLS.length).map(function (r, i) {
    let wishes = [];
    try { wishes = JSON.parse(r[7] || '[]'); } catch (err) { wishes = []; }
    return {
      row: i + 2, id: String(r[0]), name: String(r[1]), pinHash: String(r[2]),
      helpers: [{ name: String(r[3]), contact: String(r[4]) }, { name: String(r[5]), contact: String(r[6]) }],
      wishes: wishes, joinedAt: String(r[8]), updatedAt: String(r[9])
    };
  }).filter(function (m) { return m.id; });
}

function memberToRow(m) {
  return [m.id, m.name, m.pinHash, m.helpers[0].name, m.helpers[0].contact, m.helpers[1].name, m.helpers[1].contact, JSON.stringify(m.wishes), m.joinedAt, m.updatedAt];
}

function findByName(members, name) {
  const k = name.toLowerCase();
  return members.filter(function (m) { return m.name.toLowerCase() === k; })[0];
}

function readAssign() {
  return rows(sheet(TAB_ASSIGN, ASSIGN_COLS), ASSIGN_COLS.length).map(function (r) {
    return { santaId: String(r[0]), elfId: String(r[1]) };
  });
}

function getSettings() {
  const s = {};
  rows(sheet(TAB_SETTINGS, ['key', 'value']), 2).forEach(function (r) { s[String(r[0])] = String(r[1]); });
  SETTING_KEYS.forEach(function (k) { if (s[k] === undefined) s[k] = ''; });
  return s;
}

function saveSettings(s) {
  const sh = sheet(TAB_SETTINGS, ['key', 'value']);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 2).clearContent();
  sh.getRange(2, 1, SETTING_KEYS.length, 2).setValues(SETTING_KEYS.map(function (k) { return [k, s[k] || '']; }));
}

function isClosed(s) {
  return !!s.closeAt && Date.now() >= new Date(s.closeAt).getTime();
}

/** Run once from the editor (▶ Run → setup) to create the tabs and approve access. */
function setup() {
  sheet(TAB_SETTINGS, ['key', 'value']);
  sheet(TAB_MEMBERS, MEMBER_COLS);
  sheet(TAB_ASSIGN, ASSIGN_COLS);
}
