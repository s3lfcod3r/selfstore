// tests/test_pair_send.js
// Regressionstest für den Send-Knopf in pair/pair.js.
// Aufruf: node tests/test_pair_send.js
// Exit 0 = alle Tests bestanden, Exit 1 = Fehler
//
// PAIR_JS_PATH kann eine andere pair.js-Datei für Gegenproben nutzen.

const fs = require('fs');
const path = require('path');

const PAIR_JS = process.env.PAIR_JS_PATH || path.join(__dirname, '..', 'pair', 'pair.js');
const ENDPOINT = 'https://pairing.example.invalid';

class MockElement {
  constructor(id) {
    this.id = id;
    this.value = '';
    this.disabled = false;
    this.textContent = '';
    this.className = '';
    this.listeners = {};
    this.attributes = {};
  }
  addEventListener(type, fn) {
    (this.listeners[type] = this.listeners[type] || []).push(fn);
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
  }
}

function makeDocument() {
  const elements = {};
  ['lang-select', 'code', 'link', 'user', 'pw', 'name', 'send', 'msg'].forEach((id) => {
    elements[id] = new MockElement(id);
  });
  elements.send.setAttribute('data-i18n', 'send');
  return {
    documentElement: new MockElement('html'),
    title: '',
    elements,
    getElementById(id) { return elements[id] || null; },
    querySelectorAll(selector) {
      if (selector === '[data-i18n]') return [elements.send];
      return [];
    }
  };
}

function makeCrypto() {
  return {
    subtle: {
      importKey: async () => ({}),
      deriveKey: async () => ({}),
      encrypt: async () => new Uint8Array([4, 5, 6, 7]).buffer
    },
    getRandomValues(array) {
      array.fill(9);
      return array;
    }
  };
}

function setup(language, overrides) {
  const doc = makeDocument();
  const input = {
    code: 'TESTCODE-AB12',
    link: 'https://example.invalid/Prüfung Müller & Söhne',
    user: 'Benutzer Müller',
    pw: 'Geheimwort-ß!',
    name: 'Meine NextCloud – Ümläute'
  };
  Object.assign(input, overrides || {});
  Object.keys(input).forEach((id) => { doc.elements[id].value = input[id]; });

  const store = {};
  const localStorage = {
    getItem(key) { return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null; },
    setItem(key, value) { store[key] = String(value); }
  };
  const navigator = { language };
  const crypto = makeCrypto();
  const window = { crypto };
  const pairCalls = [];
  let resolvePair;
  let rejectPair;
  const pairPromise = new Promise((resolve, reject) => {
    resolvePair = resolve;
    rejectPair = reject;
  });
  const fetch = (url, options) => {
    if (url === '/catalog.json') {
      return Promise.resolve({
        json: () => Promise.resolve({ pairEndpoint: ENDPOINT })
      });
    }
    if (url === ENDPOINT + '/pair') {
      pairCalls.push({ url, options });
      return pairPromise;
    }
    return Promise.reject(new Error('Unerwartete Test-URL: ' + url));
  };
  const btoa = (value) => Buffer.from(value, 'binary').toString('base64');
  const source = fs.readFileSync(PAIR_JS, 'utf8');
  const run = new Function(
    'document', 'navigator', 'window', 'localStorage', 'fetch', 'crypto', 'TextEncoder', 'btoa',
    source
  );
  run(doc, navigator, window, localStorage, fetch, crypto, TextEncoder, btoa);

  return {
    doc,
    send: doc.elements.send,
    msg: doc.elements.msg,
    pairCalls,
    resolvePair,
    rejectPair,
    click() {
      if (!doc.elements.send.listeners.click || !doc.elements.send.listeners.click.length) {
        throw new Error('Click-Listener fehlt');
      }
      return doc.elements.send.listeners.click[0]();
    }
  };
}

async function flush() {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));
}

async function main() {
  let passed = 0;
  let failures = 0;

  async function test(name, fn) {
    try {
      await fn();
      console.log('  PASS: ' + name);
      passed++;
    } catch (error) {
      console.error('  FAIL: ' + name + ' — ' + error.message);
      failures++;
    }
  }

  function assert(condition, message) {
    if (!condition) throw new Error(message);
  }

  function assertEqual(actual, expected, message) {
    if (actual !== expected) {
      throw new Error(
        message + ' (erwartet: ' + JSON.stringify(expected) +
        ', ist: ' + JSON.stringify(actual) + ')'
      );
    }
  }

  async function perform(language, outcome, overrides) {
    const harness = setup(language, overrides);
    await flush();
    const pendingClick = harness.click();

    assertEqual(harness.send.disabled, true, 'Knopf muss während des Versands gesperrt sein');
    assertEqual(harness.send.textContent, 'Sendet …', 'Knopf muss während des Versands den Sende-Text zeigen');
    await flush();
    assertEqual(harness.pairCalls.length, 1, 'Der gestubbte Pairing-Endpunkt muss einmal aufgerufen werden');

    if (outcome === 'success') harness.resolvePair({ ok: true });
    if (outcome === 'http-error') harness.resolvePair({ ok: false });
    if (outcome === 'network-error') harness.rejectPair(new Error('Erfundener Netzwerkfehler'));

    await pendingClick;
    await flush();
    return harness;
  }

  function assertReset(harness, sendText, messageText, messageClass) {
    assertEqual(harness.send.disabled, false, 'Knopf muss nach dem Versand wieder enabled sein');
    assertEqual(harness.send.textContent, sendText, 'Knopf muss den normalen Send-Text zeigen');
    assertEqual(harness.msg.textContent, messageText, 'Meldungstext ist falsch');
    assertEqual(harness.msg.className, messageClass, 'Meldung muss sichtbar als Erfolg oder Fehler markiert sein');
  }

  await test('Erfolg auf Deutsch: Knopf und Erfolgstext', async () => {
    const harness = await perform('de-DE', 'success', { name: '' });
    assertReset(
      harness,
      'An den Fernseher senden',
      'Gesendet! Auf dem Fernseher erscheint die Quelle gleich automatisch.',
      'msg ok'
    );
  });

  await test('Erfolg auf Englisch: sprachabhängiger Knopftext und langer Name', async () => {
    const longName = 'Langname für Müller & Söhne – ' + 'X'.repeat(120);
    const harness = await perform('en-US', 'success', { name: longName });
    assertReset(
      harness,
      'Send to the TV',
      'Sent! The source will appear on the TV in a moment.',
      'msg ok'
    );
  });

  await test('HTTP-Fehler: Knopf wird wie bisher zurückgesetzt', async () => {
    const harness = await perform('de-DE', 'http-error');
    assertReset(
      harness,
      'An den Fernseher senden',
      'Senden fehlgeschlagen. Code korrekt? Sonst neu starten.',
      'msg err'
    );
  });

  await test('Netzfehler: Knopf wird wie bisher zurückgesetzt', async () => {
    const harness = await perform('en-US', 'network-error', { name: '' });
    assertReset(
      harness,
      'Send to the TV',
      'No connection to the service. Check your internet and try again.',
      'msg err'
    );
  });

  console.log('\n' + passed + ' passed, ' + failures + ' failed');
  if (failures > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
