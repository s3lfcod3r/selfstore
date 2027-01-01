// Regressionstest für tools/build_landing_i18n.js
// Aufruf: node tests/test_build_landing_i18n.js
// Alle Dateien werden in einem temporären Ordner verändert.

'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

// Diese manuellen Teile müssen auch nach jeder Generator-Ausführung exakt
// erhalten bleiben. Sie enthalten Plattform-Filter, Theme, SHA und Copy.
const manualBlock = `  // TV-Boxen erkennen: nur TV-fähige Apps zeigen (Katalogfeld "platforms").
  function isTV() {
    var ua = (navigator.userAgent || "").toLowerCase();
    return /android\\s+t?v|androidtv|fire\\s+t?v/i.test(ua);
  }

  function renderApps(lang) {
    var cat = STORE.cat;
    if (!cat) return;
    var tv = isTV();
    (cat.apps || []).forEach(function (a) {
      // Plattform-Filter: nur auf TV zeigen, wenn "tv" in platforms ist.
      if (a.platforms && Array.isArray(a.platforms)) {
        if (tv && a.platforms.indexOf("tv") < 0) return;
        if (!tv && a.platforms.indexOf("phone") < 0) return;
      }
      var apk = a.apk;
      if (a.sha256) {
        var sh = document.createElement("div");
        sh.className = "sha";
        sh.textContent = "sha256: " + a.sha256.slice(0, 16) + "…";
      }
      var copyBtn = document.createElement("span");
      copyBtn.className = "copy";
      copyBtn.addEventListener("click", function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        navigator.clipboard.writeText(apk);
      });
    });
  }

  // Theme Toggle: Dark/Light mit gespeicherter Einstellung.
  var themeBtn = document.getElementById("theme-toggle");
  if (themeBtn) {
    var savedTheme = localStorage.getItem("selfstore-theme");
    var prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    themeBtn.addEventListener("click", function () {
      localStorage.setItem("selfstore-theme", savedTheme === "dark" ? "light" : "dark");
    });
  }
`;

const initialAppJs = `// Test-Grundgerüst mit veralteten Sprachdaten
(function () {
  "use strict";
  var LANGS = [{"code":"de","label":"Deutsch"}];
  var CODES = LANGS.map(function (l) { return l.code; });
  var I18N = {
      "de": {
          "htmlLang": "de",
          "title": "Alter Titel"
      }
  };

${manualBlock}})();
`;

const requiredSnippets = [
  'function isTV()',
  'a.platforms',
  'a.sha256',
  'var copyBtn',
  'ev.preventDefault()',
  'ev.stopPropagation()',
  'navigator.clipboard.writeText(apk)',
  'Theme Toggle',
  'selfstore-theme',
  'prefers-color-scheme: dark'
];

function runGenerator(dir) {
  return execFileSync(process.execPath, [path.join(dir, 'tools', 'build_landing_i18n.js')], {
    encoding: 'utf8'
  });
}

function shortHash(value) {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 8);
}

function assertManualParts(appJs) {
  for (const snippet of requiredSnippets) {
    assert(appJs.includes(snippet), 'Manueller Bestandteil fehlt: ' + snippet);
  }
  assert(
    appJs.endsWith(manualBlock + '})();\n'),
    'Der manuelle app.js-Block wurde verändert oder entfernt'
  );
  assert(appJs.includes('var CODES = LANGS.map'), 'CODES-Zuweisung fehlt');
}

function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'selfstore-i18n-test-'));
  try {
    const toolsDir = path.join(tmpDir, 'tools');
    fs.mkdirSync(toolsDir);
    for (const file of ['build_landing_i18n.js', 'i18n-data.json']) {
      fs.copyFileSync(path.join(ROOT, 'tools', file), path.join(toolsDir, file));
    }

    const appPath = path.join(tmpDir, 'app.js');
    const indexPath = path.join(tmpDir, 'index.html');
    const dataPath = path.join(toolsDir, 'i18n-data.json');
    const catalogPath = path.join(tmpDir, 'catalog.json');
    fs.writeFileSync(appPath, initialAppJs, 'utf8');
    fs.writeFileSync(indexPath, '<script src="app.js?v=alt"></script>\n', 'utf8');

    const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    const fallbackI18n = {};
    for (const lang of Object.keys(data.appTexts)) {
      fallbackI18n[lang] = {
        tagline: 'Vorhandener Text ' + lang + ' für SelfBike',
        description: 'Bereits vorhandene Beschreibung ' + lang + ' — ohne Datenquelle',
        category: 'Werkzeuge'
      };
    }
    const catalog = {
      updated: '2026-01-15',
      apps: [{
        id: 'com.selfstore.app',
        name: 'Prüf-App «Müller» & Söhne ' + 'X'.repeat(120),
        tagline: 'Test für Ümläute, Leerzeichen & Sonderzeichen',
        description: '',
        versionName: '1.2.3',
        category: 'Test',
        apk: 'https://example.invalid/downloads/Prüf-App Müller v1.2.3.apk',
        sha256: 'a'.repeat(64),
        platforms: ['phone'],
        taglineEn: 'remove me',
        descriptionEn: 'remove me',
        categoryEn: 'remove me'
      }, {
        id: 'de.selfcoder.selfbike',
        name: 'SelfBike',
        tagline: 'Bosch eBike auslesen und einstellen',
        description: 'Liest dein Bosch eBike über USB aus.',
        versionName: '1.0.2',
        category: 'Werkzeuge',
        apk: 'https://example.invalid/downloads/SelfBike-1.0.2.apk',
        sha256: 'b'.repeat(64),
        i18n: fallbackI18n
      }]
    };
    fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 2) + '\n', 'utf8');

    runGenerator(tmpDir);
    const firstApp = fs.readFileSync(appPath, 'utf8');
    assertManualParts(firstApp);
    const firstHash = shortHash(firstApp);
    assert(
      fs.readFileSync(indexPath, 'utf8').includes('app.js?v=' + firstHash),
      'Cache-Busting-Hash nach dem ersten Lauf ist falsch'
    );

    const firstCatalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
    assert.strictEqual(firstCatalog.apps[0].taglineEn, undefined, 'taglineEn wurde nicht entfernt');
    assert.strictEqual(
      firstCatalog.apps[0].i18n.en.tagline,
      data.appTexts.en['com.selfstore.app'].tagline,
      'Katalog-i18n wurde nicht erzeugt'
    );
    assert.deepStrictEqual(
      firstCatalog.apps[1].i18n,
      fallbackI18n,
      'Vorhandenes i18n ohne Datenquelle wurde verändert'
    );
    console.log('PASS: manuelle Funktionen und Katalog-i18n bleiben erhalten');
    console.log('PASS: vorhandene i18n-Texte ohne Datenquelle bleiben unverändert');

    // Eine geänderte Übersetzung muss weiterhin in die app.js geschrieben werden.
    data.ui.en.title = 'Regressionstest-Titel';
    fs.writeFileSync(dataPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
    runGenerator(tmpDir);
    const secondApp = fs.readFileSync(appPath, 'utf8');
    assertManualParts(secondApp);
    assert(secondApp.includes('"title": "Regressionstest-Titel"'), 'i18n-Aktualisierung fehlt');
    const secondHash = shortHash(secondApp);
    const secondIndex = fs.readFileSync(indexPath, 'utf8');
    assert(secondIndex.includes('app.js?v=' + secondHash), 'Cache-Busting-Hash ist nicht aktualisiert');
    assert.notStrictEqual(secondHash, firstHash, 'Cache-Busting-Hash hat sich nicht geändert');
    console.log('PASS: i18n-Erzeugung und Cache-Busting funktionieren');

    // Ein weiterer Lauf ohne Datenänderung darf nichts verändern oder löschen.
    runGenerator(tmpDir);
    assert.strictEqual(fs.readFileSync(appPath, 'utf8'), secondApp, 'Zweiter Lauf veränderte app.js');
    assert.strictEqual(fs.readFileSync(indexPath, 'utf8'), secondIndex, 'Zweiter Lauf veränderte index.html');
    assertManualParts(secondApp);
    console.log('PASS: Wiederholter Lauf verliert keine manuellen Funktionen');

    // Fehlt auch der vorhandene Fallback für eine Sprache, bleibt der Fehler.
    const missingCatalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
    const missingApp = missingCatalog.apps[1];
    delete missingApp.i18n.en;
    missingCatalog.apps = [missingApp];
    fs.writeFileSync(catalogPath, JSON.stringify(missingCatalog, null, 2) + '\n', 'utf8');
    assert.throws(
      () => runGenerator(tmpDir),
      (error) => String(error.stderr || error.message).includes('App-Text fehlt: en/de.selfcoder.selfbike')
    );
    console.log('PASS: fehlende Texte ohne Fallback bleiben ein Fehler');

    // Leere und unvollständige vorhandene Einträge sind kein gültiger Fallback.
    const invalidFallbacks = [
      { name: 'leeres i18n.en', value: {} },
      {
        name: 'leeres tagline',
        value: { tagline: '   ', description: 'Beschreibung für Müller', category: 'Werkzeuge' }
      },
      {
        name: 'fehlendes tagline',
        value: { description: 'Beschreibung für Müller', category: 'Werkzeuge' }
      },
      {
        name: 'fehlende description',
        value: { tagline: 'Tagline für Müller', category: 'Werkzeuge' }
      },
      {
        name: 'fehlende category',
        value: { tagline: 'Tagline für Müller', description: 'Beschreibung für Müller' }
      }
    ];
    for (const testCase of invalidFallbacks) {
      const invalidApp = JSON.parse(JSON.stringify(missingApp));
      invalidApp.i18n = JSON.parse(JSON.stringify(fallbackI18n));
      invalidApp.i18n.en = testCase.value;
      const invalidCatalog = Object.assign({}, missingCatalog, { apps: [invalidApp] });
      fs.writeFileSync(catalogPath, JSON.stringify(invalidCatalog, null, 2) + '\n', 'utf8');
      assert.throws(
        () => runGenerator(tmpDir),
        (error) => String(error.stderr || error.message).includes('App-Text fehlt: en/de.selfcoder.selfbike'),
        testCase.name
      );
      console.log('PASS: ' + testCase.name + ' bleibt ein Fehler');
    }

    // Vollständige vorhandene Texte bleiben auch nach den Fehlerfällen unverändert.
    const validApp = JSON.parse(JSON.stringify(missingApp));
    validApp.i18n = JSON.parse(JSON.stringify(fallbackI18n));
    const validCatalog = Object.assign({}, missingCatalog, { apps: [validApp] });
    fs.writeFileSync(catalogPath, JSON.stringify(validCatalog, null, 2) + '\n', 'utf8');
    runGenerator(tmpDir);
    const validCatalogResult = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
    assert.deepStrictEqual(
      validCatalogResult.apps[0].i18n,
      fallbackI18n,
      'Vollständiges vorhandenes i18n ohne Datenquelle wurde verändert'
    );
    console.log('PASS: vollständige Fallbacks ohne Datenquelle bleiben unverändert');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

try {
  main();
} catch (error) {
  console.error('FAIL: ' + error.message);
  process.exit(1);
}
