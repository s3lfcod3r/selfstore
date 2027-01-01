// tests/test_app_copy.js
// Regressionstest für den Copy-Knopf in app.js (renderApps).
// Aufruf: node tests/test_app_copy.js
// Exit 0 = alle Tests bestanden, Exit 1 = Fehler
//
// Der Copy-Knopf (span.copy) liegt innerhalb des APK-<a>-Links.
// Ein Klick darauf darf NUR die Adresse kopieren:
// - writeText wird mit der APK-Adresse aufgerufen
// - preventDefault + stopPropagation trennen den Klick vom Link ab
// - es folgt keine Download-/Link-Navigation
// Ein normaler Klick auf den APK-Link selbst bleibt unverändert (Navigation).
//
// Gegenprobe gegen den alten Stand (muss Exit 1 liefern):
//   git show HEAD:app.js > /tmp/alt-app.js
//   APP_JS_PATH=/tmp/alt-app.js node tests/test_app_copy.js

const fs = require('fs');
const path = require('path');

const APP_JS = process.env.APP_JS_PATH || path.join(__dirname, '..', 'app.js');

// --- Minimale Mocks (keine Abhängigkeiten) ---

class MockEvent {
  constructor(type) {
    this.type = type;
    this.defaultPrevented = false;
    this.propagationStopped = false;
    this.target = null;
    this.currentTarget = null;
  }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.propagationStopped = true; }
}

class MockElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.listeners = {};
    this.attributes = {};
    this.style = {};
    this.className = '';
    this._text = '';
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  addEventListener(type, fn) {
    (this.listeners[type] = this.listeners[type] || []).push(fn);
  }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) {
    return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
  }
  removeAttribute(k) { delete this.attributes[k]; }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() {
    return this._text + this.children.map((c) => c.textContent).join('');
  }
}

// Klick mit Bubbling und Browser-Standardaktion:
// Ein nicht verhinderter Klick auf/nach einem <a href> löst Navigation aus.
function makeDispatch(navigations) {
  return function dispatch(target, event) {
    event.target = target;
    let node = target;
    while (node) {
      event.currentTarget = node;
      const ls = (node.listeners[event.type] || []).slice();
      for (const fn of ls) fn.call(node, event);
      if (event.propagationStopped) break;
      node = node.parentNode;
    }
    if (!event.defaultPrevented) {
      let n = target;
      while (n) {
        if (n.tagName === 'A' && n.href) {
          navigations.push(n.href);
          break;
        }
        n = n.parentNode;
      }
    }
    return event;
  };
}

function makeDocument() {
  const byId = {};
  return {
    documentElement: new MockElement('html'),
    title: '',
    getElementById(id) { return byId[id] || null; },
    createElement(tag) { return new MockElement(tag); },
    querySelectorAll() { return []; },
    register(id, el) { byId[id] = el; return el; }
  };
}

// Erfundener Katalog mit realistischen Testdaten:
// Umlaute, Sonderzeichen, leeres Feld, sehr langer Name.
function makeCatalog() {
  return {
    updated: '2026-01-15',
    apps: [
      {
        id: 'com.example.pruefapp',
        name: 'Prüf-App «Müller» & Söhne',
        tagline: 'Test für Ümläute, Leerzeichen & Sonderzeichen',
        description: '',
        versionName: '1.2.3',
        category: 'Test',
        apk: 'https://example.invalid/downloads/Prüf-App Müller v1.2.3.apk',
        sha256: 'a'.repeat(64),
        platforms: ['phone']
      },
      {
        id: 'com.example.lang',
        name: 'Sehr Lange Test-App ' + 'X'.repeat(120),
        tagline: 'Langer Fall',
        description: 'Beschreibung',
        versionName: '2.0.0',
        category: 'Test',
        apk: 'https://example.invalid/lang.apk'
      }
    ]
  };
}

function setup() {
  const navigations = [];
  const clipboardCalls = [];
  const timers = [];

  const doc = makeDocument();
  const appsHost = doc.register('apps', new MockElement('div'));
  doc.register('lang-select', new MockElement('select'));
  doc.register('self-url', new MockElement('code'));
  doc.register('updated', new MockElement('span'));
  doc.register('dl-self', new MockElement('a'));

  const store = {};
  const localStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); }
  };
  const navigator = {
    language: 'de-DE',
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) TestBrowser/1.0',
    clipboard: {
      writeText(text) { clipboardCalls.push(text); return Promise.resolve(); }
    }
  };
  const window = { matchMedia: () => ({ matches: false }) };
  const catalog = makeCatalog();
  const fetch = () => Promise.resolve({ json: () => Promise.resolve(catalog) });
  const setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };

  const src = fs.readFileSync(APP_JS, 'utf8');
  const run = new Function('document', 'navigator', 'window', 'localStorage', 'fetch', 'setTimeout', src);
  run(doc, navigator, window, localStorage, fetch, setTimeout);

  return {
    doc, appsHost, catalog, navigations, clipboardCalls, timers,
    dispatch: makeDispatch(navigations)
  };
}

async function flush() {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
}

async function main() {
  let passed = 0;
  let failures = 0;
  async function test(name, fn) {
    try {
      await fn();
      console.log('  PASS: ' + name);
      passed++;
    } catch (e) {
      console.error('  FAIL: ' + name + ' — ' + e.message);
      failures++;
    }
  }
  function assert(cond, msg) { if (!cond) throw new Error(msg); }
  function assertEqual(actual, expected, msg) {
    if (actual !== expected) {
      throw new Error(msg + ' (erwartet: ' + JSON.stringify(expected) + ', ist: ' + JSON.stringify(actual) + ')');
    }
  }

  const s = setup();
  await flush();

  await test('Gerüst: Katalog rendert zwei App-Karten', () => {
    assertEqual(s.appsHost.children.length, 2, 'Zwei App-Karten erwartet');
  });

  const card = s.appsHost.children[0];
  const link = card ? card.children.find((c) => c.tagName === 'A') : null;
  const copyBtn = link ? link.children.find((c) => c.className === 'copy') : null;
  if (!link || !copyBtn) {
    console.error('  FAIL: APK-Link oder Copy-Knopf nicht gefunden — Test abbrechen');
    process.exit(1);
  }
  const apkUrl = s.catalog.apps[0].apk;

  // Probe: erreicht ein Klick-EREIGNIS den APK-Link?
  let linkGotClick = false;
  link.addEventListener('click', () => { linkGotClick = true; });

  // Phase A: Klick auf den Copy-Knopf
  const copyEvent = s.dispatch(copyBtn, new MockEvent('click'));
  await flush();

  await test('Copy-Klick: writeText wird mit der APK-Adresse aufgerufen', () => {
    assertEqual(s.clipboardCalls.length, 1, 'writeText genau einmal');
    assertEqual(s.clipboardCalls[0], apkUrl, 'writeText muss die APK-Adresse erhalten');
  });

  await test('Copy-Klick: preventDefault und stopPropagation sind wirksam', () => {
    assert(copyEvent.defaultPrevented, 'preventDefault muss aufgerufen worden sein');
    assert(copyEvent.propagationStopped, 'stopPropagation muss aufgerufen worden sein');
    assert(!linkGotClick, 'Das Ereignis darf den APK-Link nicht erreichen');
  });

  await test('Copy-Klick: keine Download-/Link-Navigation folgt', () => {
    assertEqual(s.navigations.length, 0, 'Nach dem Copy-Klick darf es keine Navigation geben');
  });

  await test('Copy-Klick: Knopf zeigt nach dem Kopieren „ok“', () => {
    assertEqual(copyBtn.textContent, 'ok', 'Rückmeldung nach writeText');
  });

  // Phase B: normaler Klick auf den APK-Link selbst
  const linkEvent = s.dispatch(link, new MockEvent('click'));
  await flush();

  await test('Normaler APK-Link-Klick: Navigation zur APK-Adresse bleibt', () => {
    assertEqual(s.navigations.length, 1, 'Genau eine Navigation erwartet');
    assertEqual(s.navigations[0], apkUrl, 'Navigation muss zur APK-Adresse gehen');
    assert(!linkEvent.defaultPrevented, 'Link-Klick darf nicht verhindert werden');
  });

  await test('Normaler APK-Link-Klick: kopiert nicht', () => {
    assertEqual(s.clipboardCalls.length, 1, 'writeText darf durch Link-Klick nicht erneut aufgerufen werden');
  });

  console.log('\n' + passed + ' passed, ' + failures + ' failed');
  if (failures > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
