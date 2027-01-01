// tests/test_check_catalog.js
// Tests für tools/check_catalog.js (Katalog-Wächter)
// Aufruf: node tests/test_check_catalog.js
// Exit 0 = alle Tests bestanden, Exit 1 = Fehler

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const os = require('os');

const SHA256 = '0123456789abcdef'.repeat(4);
const SHA256_UPPER = SHA256.toUpperCase();
const CHECK = path.join(__dirname, '..', 'tools', 'check_catalog.js');
let tmpDir;
let failures = 0;
let passed = 0;

function setup(content) {
  const f = path.join(tmpDir, 'catalog.json');
  fs.writeFileSync(f, content);
  return f;
}

function runCheck(file) {
  try {
    const out = execFileSync('node', [CHECK, file], { encoding: 'utf8', stdio: ['ignore','pipe','pipe'] });
    return { ok: true, out };
  } catch (e) {
    return { ok: false, out: e.stdout || '', err: e.stderr || '' };
  }
}

function test(name, fn) {
  try {
    fn();
    console.log('  PASS: ' + name);
    passed++;
  } catch (e) {
    console.error('  FAIL: ' + name + ' — ' + e.message);
    failures++;
  }
}

function expectOk(name, file) {
  test(name, () => {
    const r = runCheck(file);
    if (!r.ok) throw new Error('Erwartete Exit 0, bekam: ' + (r.err || r.out));
  });
}

function expectFail(name, file, msg) {
  test(name, () => {
    const r = runCheck(file);
    if (r.ok) throw new Error('Erwartete Fehler, aber Exit 0');
    if (msg && !r.err.includes(msg)) throw new Error('Erwartete Fehlermeldung: ' + msg);
  });
}

function main() {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-catalog-'));
  try {
    // --- Gültiger Katalog ---
    const valid = JSON.stringify({
      store: 'SelfStore',
      updated: '2026-10-13',
      apps: [
        { id: 'com.test.a', name: 'Test A', apk: 'https://example.com/a.apk', sha256: SHA256, versionName: '1.0.0' },
        { id: 'com.test.b', name: 'Test B', apk: 'https://example.com/b.apk', sha256: SHA256_UPPER, versionName: '2.0.0' },
      ]
    });
    const f1 = setup(valid);
    expectOk('gültiger Katalog → Exit 0', f1);

    // --- Leere oder null Quellfelder ---
    const validAbis = {
      'arm64-v8a': 'https://example.com/arm64.apk',
      'armeabi-v7a': 'https://example.com/armeabi.apk',
    };
    const apkNullWithAbis = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.apk.null', name: 'APK null mit ABIs', apk: null, abis: validAbis }]
    });
    expectOk('apk null mit gültigen ABIs → Exit 0', setup(apkNullWithAbis));

    const apkEmptyWithAbis = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.apk.empty', name: 'Leere APK mit ABIs', apk: '', abis: validAbis }]
    });
    expectOk('leere apk mit gültigen ABIs → Exit 0', setup(apkEmptyWithAbis));

    const apkEmptyWithoutAbis = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.apk.empty.only', name: 'Leere APK ohne ABIs', apk: '' }]
    });
    expectFail('leere apk ohne abis → Fehler', setup(apkEmptyWithoutAbis), 'weder "apk" noch "abis"');

    const apkNullWithoutAbis = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.apk.null.only', name: 'APK null ohne ABIs', apk: null }]
    });
    expectFail('apk null ohne abis → Fehler', setup(apkNullWithoutAbis), 'weder "apk" noch "abis"');

    const emptyApkInvalidSha = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.apk.empty.sha', name: 'Ungültige Prüfsumme bei leerer APK', apk: '', abis: validAbis, sha256: SHA256.slice(1) }]
    });
    expectFail('ungültiges sha256 bei leerer apk → Fehler', setup(emptyApkInvalidSha), '64 hexadezimal');

    // --- Normale Universal- und ABI-Fälle ---
    const universalAndAbi = JSON.stringify({
      store: 'SelfStore',
      apps: [
        { id: 'com.test.universal', name: 'Universal-App', apk: 'https://example.com/universal.apk', sha256: SHA256 },
        { id: 'com.test.native', name: 'Native-App', abis: validAbis },
      ]
    });
    expectOk('normale Universal- und ABI-Fälle → Exit 0', setup(universalAndAbi));

    // --- Absolute HTTPS-Adressen mit Host ---
    const normalUrls = JSON.stringify({
      store: 'SelfStore',
      apps: [
        { id: 'com.test.url.apk', name: 'Normale APK-Adresse', apk: 'https://example.com:8443/releases/a.apk?channel=stable', sha256: SHA256 },
        { id: 'com.test.url.abis', name: 'Normale ABI-Adressen', abis: {
          'arm64-v8a': 'https://example.com/releases/arm64.apk',
          'armeabi-v7a': 'https://example.com:8443/releases/armeabi.apk?channel=stable',
        } },
      ]
    });
    expectOk('normale apk- und abis-Adressen mit Host → Exit 0', setup(normalUrls));

    const invalidUrls = [
      ['ohne Host', 'https://'],
      ['relativ', '/releases/a.apk'],
      ['ungültig', 'keine URL'],
    ];
    for (const [label, url] of invalidUrls) {
      const invalidApk = JSON.stringify({
        store: 'SelfStore',
        apps: [{ id: 'com.test.url.apk.invalid', name: 'Ungültige APK-Adresse', apk: url, sha256: SHA256 }]
      });
      expectFail(`apk-Adresse ${label} → Fehler`, setup(invalidApk), 'apk-URL');

      const invalidAbi = JSON.stringify({
        store: 'SelfStore',
        apps: [{ id: 'com.test.url.abis.invalid', name: 'Ungültige ABI-Adresse', abis: {
          'arm64-v8a': 'https://example.com/releases/arm64.apk',
          'armeabi-v7a': url,
        } }]
      });
      expectFail(`abis-Adresse ${label} → Fehler`, setup(invalidAbi), 'abis.armeabi-v7a-URL');
    }

    const universalNullAbis = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.universal.null', name: 'Universal mit abis null', apk: 'https://example.com/universal.apk', sha256: SHA256, abis: null }]
    });
    expectOk('Universal mit abis null → Exit 0', setup(universalNullAbis));

    const universalEmptyAbis = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.universal.empty', name: 'Universal mit leerem abis', apk: 'https://example.com/universal.apk', sha256: SHA256, abis: '' }]
    });
    expectOk('Universal mit leerem abis → Exit 0', setup(universalEmptyAbis));

    // --- Fehlende id ---
    const noId = JSON.stringify({
      store: 'SelfStore',
      apps: [{ name: 'Keine ID', apk: 'https://example.com/x.apk', sha256: SHA256 }]
    });
    const f3 = setup(noId);
    expectFail('fehlende id → Fehler', f3, 'id');

    // --- Fehlende name ---
    const noName = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.n', apk: 'https://example.com/y.apk', sha256: SHA256 }]
    });
    const f4 = setup(noName);
    expectFail('fehlende name → Fehler', f4, 'name');

    // --- Fehlende apk und abis ---
    const noApk = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.ap', name: 'Keine APK', sha256: SHA256 }]
    });
    const f5 = setup(noApk);
    expectFail('weder apk noch abis → Fehler', f5, 'apk');

    // --- Fehlende sha256 bei apk ---
    const noSha = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.sh', name: 'Kein SHA', apk: 'https://example.com/s.apk' }]
    });
    const f6 = setup(noSha);
    expectFail('fehlende sha256 → Fehler', f6, 'sha256');

    // --- Ungültige sha256-Werte ---
    const invalidHashes = [
      ['abgeschnitten', SHA256.slice(1)],
      ['zu lang', SHA256 + 'a'],
      ['nicht hexadezimal', 'g'.repeat(64)],
    ];
    for (const [label, value] of invalidHashes) {
      const invalidSha = JSON.stringify({
        store: 'SelfStore',
        apps: [{ id: 'com.test.sha', name: 'Prüfsumme ' + label, apk: 'https://example.com/sha.apk', sha256: value }]
      });
      expectFail('sha256 ' + label + ' → Fehler', setup(invalidSha), '64 hexadezimal');
    }
    const abiInvalidSha = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.abi.sha', name: 'ABI Prüfsumme', abis: { 'arm64-v8a': 'https://example.com/a.apk' }, sha256: SHA256.slice(1) }]
    });
    expectFail('ungültiges sha256 bei abis → Fehler', setup(abiInvalidSha), 'sha256');

    // --- APK-URL nicht HTTPS ---
    const noHttps = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.h', name: 'Kein HTTPS', apk: 'http://example.com/h.apk', sha256: SHA256 }]
    });
    const f7 = setup(noHttps);
    expectFail('APK-URL nicht HTTPS → Fehler', f7, 'HTTPS');

    // --- Jede ABI-URL muss HTTPS sein ---
    const abiNoHttps64 = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.abi.h64', name: 'ABI 64', abis: {
        'arm64-v8a': 'http://example.com/arm64.apk',
        'armeabi-v7a': 'https://example.com/armeabi.apk',
      } }]
    });
    expectFail('ABI arm64 nicht HTTPS → Fehler', setup(abiNoHttps64), 'abis.arm64-v8a-URL ist nicht HTTPS');
    const abiNoHttps32 = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.abi.h32', name: 'ABI 32', abis: {
        'arm64-v8a': 'https://example.com/arm64.apk',
        'armeabi-v7a': 'http://example.com/armeabi.apk',
      } }]
    });
    expectFail('ABI armeabi nicht HTTPS → Fehler', setup(abiNoHttps32), 'abis.armeabi-v7a-URL ist nicht HTTPS');

    // --- Form von abis und ABI-Adressen ---
    const badAbisForm = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.abi.form', name: 'ABI Form', abis: 'https://example.com/a.apk' }]
    });
    expectFail('abis muss ein Objekt sein → Fehler', setup(badAbisForm), 'abis muss ein Objekt');
    const badAbiValue = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.abi.value', name: 'ABI Wert', abis: { 'arm64-v8a': 42 } }]
    });
    expectFail('ABI-Adresse muss eine URL sein → Fehler', setup(badAbiValue), 'abis.arm64-v8a-URL');
    const emptyAbis = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.abi.empty', name: 'Leere ABIs', abis: {} }]
    });
    expectFail('leeres abis-Objekt → Fehler', setup(emptyAbis), 'mindestens eine ABI-Adresse');

    // --- Doppelte id ---
    const dupId = JSON.stringify({
      store: 'SelfStore',
      apps: [
        { id: 'com.test.dup', name: 'Dup 1', apk: 'https://example.com/d1.apk', sha256: SHA256 },
        { id: 'com.test.dup', name: 'Dup 2', apk: 'https://example.com/d2.apk', sha256: SHA256 },
      ]
    });
    const f8 = setup(dupId);
    expectFail('doppelte id → Fehler', f8, 'doppelte id');

    // --- BOM ---
    const bomJson = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.bom', name: 'BOM', apk: 'https://example.com/bom.apk', sha256: SHA256 }]
    });
    const f9 = path.join(tmpDir, 'bom.json');
    fs.writeFileSync(f9, Buffer.from('\uFEFF' + bomJson, 'utf8'));
    expectFail('BOM → Fehler', f9, 'BOM');

    // --- Merge-Konfliktmarker ---
    const cfJson = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.cf', name: 'CF', apk: 'https://example.com/cf.apk', sha256: SHA256 }]
    });
    const f10 = path.join(tmpDir, 'conflict.json');
    fs.writeFileSync(f10, '<<<<<<< HEAD\n' + cfJson + '\n>>>>>>> other');
    expectFail('Merge-Konfliktmarker → Fehler', f10, 'Konflikt');

    // --- Ungültiges JSON ---
    const badJson = path.join(tmpDir, 'bad.json');
    fs.writeFileSync(badJson, '{ invalid json: }');
    expectFail('ungültiges JSON → Fehler', badJson, 'JSON');

    // --- leere apps-Array ---
    const emptyApps = JSON.stringify({ store: 'SelfStore', apps: [] });
    const f11 = setup(emptyApps);
    expectOk('leeres apps-Array → Exit 0', f11);

    // --- versionName kein SemVer ---
    const badVer = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.v', name: 'Bad Ver', apk: 'https://example.com/v.apk', sha256: SHA256, versionName: 'v1.5.7' }]
    });
    const f13 = setup(badVer);
    expectFail('versionName kein SemVer -> Fehler', f13, 'SemVer');
    // --- versionName gültig ---
    const goodVer = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.gv', name: 'Good Ver', apk: 'https://example.com/gv.apk', sha256: SHA256, versionName: '1.5.7-beta.1' }]
    });
    const f14 = setup(goodVer);
    expectOk('versionName gültiges SemVer -> Exit 0', f14);
    // --- Gültiger ABI-Katalog ohne sha256 ---
    const abis = JSON.stringify({
      store: 'SelfStore',
      apps: [{ id: 'com.test.ab', name: 'ABIs', abis: {
        'arm64-v8a': 'https://example.com/a.apk',
        'armeabi-v7a': 'https://example.com/aarm.apk',
      } }]
    });
    const f12 = setup(abis);
    expectOk('gültiger ABI-Katalog ohne sha256 → Exit 0', f12);

  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  console.log('\n' + passed + ' passed, ' + failures + ' failed');
  if (failures > 0) process.exit(1);
}

main();
