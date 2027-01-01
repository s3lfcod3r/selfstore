"use strict";
const fs = require("fs");
const path = require("path");

const REPO = path.join(__dirname, "..");
const DATA = require(path.join(__dirname, "i18n-data.json"));

// Anzeige-Reihenfolge im Sprachwaehler; label = nativer Sprachname.
const LANGS = [
  { code: "de", label: "Deutsch" },
  { code: "en", label: "English" },
  { code: "fr", label: "Français" },
  { code: "es", label: "Español" },
  { code: "it", label: "Italiano" },
  { code: "nl", label: "Nederlands" },
  { code: "pl", label: "Polski" },
  { code: "pt", label: "Português" },
  { code: "sv", label: "Svenska" },
  { code: "da", label: "Dansk" },
  { code: "cs", label: "Čeština" },
  { code: "el", label: "Ελληνικά" },
];
// Sprachen mit uebersetzten App-Texten (Basis-Feld selbst = Deutsch).
const APP_LANGS = ["en", "fr", "es", "it", "nl", "pl", "pt", "sv", "da", "cs", "el"];
const APP_TEXT_FIELDS = ["tagline", "description", "category"];

function isCompleteAppText(text) {
  return text && typeof text === "object" && !Array.isArray(text) &&
    APP_TEXT_FIELDS.every((field) => typeof text[field] === "string" && text[field].trim().length > 0);
}

// --- I18N-Objekt fuer app.js zusammenbauen (htmlLang ergaenzen) ---
const I18N = {};
for (const { code } of LANGS) {
  const ui = DATA.ui[code];
  if (!ui) throw new Error("UI fehlt: " + code);
  I18N[code] = Object.assign({ htmlLang: code }, ui);
}

// Jedes Zeichen > 127 in \uXXXX escapen -> app.js bleibt reines ASCII (charset-sicher).
function asciiLiteral(obj, indent) {
  return JSON.stringify(obj, null, indent).replace(/[\s\S]/g, function (c) {
    const code = c.charCodeAt(0);
    return code > 127 ? "\\u" + code.toString(16).padStart(4, "0") : c;
  });
}

// Finde das Semikolon am Ende einer Zuweisung, ohne Strings oder Kommentare
// mitzuzaehlen. So bleiben auch manuelle Funktionen ausserhalb des Blocks erhalten.
function findStatementEnd(source, start, name) {
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  for (let i = start; i < source.length; i++) {
    const c = source[i];
    const next = source[i + 1];

    if (lineComment) {
      if (c === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (c === "*" && next === "/") {
        blockComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (c === "\\") {
        escaped = true;
      } else if (c === quote) {
        quote = null;
      }
      continue;
    }
    if (c === "/" && next === "/") {
      lineComment = true;
      i++;
      continue;
    }
    if (c === "/" && next === "*") {
      blockComment = true;
      i++;
      continue;
    }
    if (c === "\"" || c === "'" || c === "`") {
      quote = c;
      continue;
    }
    if (c === "{" || c === "[" || c === "(") depth++;
    if (c === "}" || c === "]" || c === ")") depth--;
    if (depth < 0) throw new Error("Ungueltiger Wert fuer " + name);
    if (c === ";" && depth === 0) return i;
  }
  throw new Error("Ende von " + name + " in app.js nicht gefunden");
}

// Ersetze nur den Wert einer generierten Zuweisung. Der Rest der app.js,
// einschliesslich manueller Funktionen und des Kopier-Fixes, bleibt unveraendert.
function replaceGeneratedValue(source, name, value) {
  const pattern = new RegExp("(^|\\n)([ \\t]*)var[ \\t]+" + name + "[ \\t]*=[ \\t]*", "g");
  let match;
  let found = null;
  let count = 0;
  while ((match = pattern.exec(source)) !== null) {
    count++;
    found = match;
  }
  if (count !== 1) {
    throw new Error("Erwartet genau ein var " + name + " in app.js, gefunden: " + count);
  }
  const start = found.index + found[0].length;
  const end = findStatementEnd(source, start, name);
  return source.slice(0, start) + value + source.slice(end);
}

function buildAppJs(source) {
  let updated = replaceGeneratedValue(source, "LANGS", asciiLiteral(LANGS, 0));
  updated = replaceGeneratedValue(
    updated,
    "I18N",
    asciiLiteral(I18N, 4).replace(/\n/g, "\n  ")
  );
  return updated;
}

// Keine komplette app.js aus einem Template neu schreiben: Die vorhandene Datei
// ist die manuelle Basis. Nur LANGS und I18N sind generierte Bestandteile.
const appJsPath = path.join(REPO, "app.js");
const currentAppJs = fs.readFileSync(appJsPath, "utf8");
const APP_JS = buildAppJs(currentAppJs);
if (APP_JS !== currentAppJs) {
  fs.writeFileSync(appJsPath, APP_JS, "utf8");
  console.log("app.js aktualisiert (" + APP_JS.length + " Bytes)");
} else {
  console.log("app.js unveraendert (" + APP_JS.length + " Bytes)");
}

// Cache-Busting: index.html laedt app.js mit ?v=<Kurz-Hash>. Ohne Anpassung
// zeigt der Browser (und der 10-Minuten-CDN-Cache) nach einer Regenerierung
// weiterhin die alte Datei.
const APP_JS_HASH = require("crypto").createHash("sha256").update(APP_JS).digest("hex").slice(0, 8);
const indexPath = path.join(REPO, "index.html");
let indexHtml = fs.readFileSync(indexPath, "utf8");
const indexPatched = indexHtml.replace(/app\.js(\?v=[A-Za-z0-9]+)?/g, "app.js?v=" + APP_JS_HASH);
if (indexPatched !== indexHtml) {
  fs.writeFileSync(indexPath, indexPatched, "utf8");
  console.log("index.html: app.js?v=" + APP_JS_HASH);
} else {
  console.log("index.html: Versionsstempel unveraendert (" + APP_JS_HASH + ")");
}

// --- catalog.json patchen: *En raus, i18n rein ---
const catPath = path.join(REPO, "catalog.json");
const cat = JSON.parse(fs.readFileSync(catPath, "utf8"));
let patched = 0;
for (const app of cat.apps || []) {
  delete app.taglineEn;
  delete app.descriptionEn;
  delete app.categoryEn;
  const existingI18n = app.i18n || {};
  const i18n = Object.assign({}, existingI18n);
  for (const lang of APP_LANGS) {
    const tx = DATA.appTexts[lang] && DATA.appTexts[lang][app.id];
    const existing = existingI18n[lang];
    const merged = tx ? Object.assign({}, existing, tx) : existing;
    if (!isCompleteAppText(merged)) {
      throw new Error("App-Text fehlt: " + lang + "/" + app.id);
    }
    i18n[lang] = merged;
  }
  app.i18n = i18n;
  patched++;
}
cat._note =
  "Fester Katalog - nur Self-Projekte. Neue App = neuen Block in 'apps' anhaengen. " +
  "'apk' = Universal-APK (laeuft auf armv7 UND armv8). Fuer Apps mit Native-Libs stattdessen " +
  "'abis' nutzen: {\"armeabi-v7a\": \"...\", \"arm64-v8a\": \"...\"}. 'id' MUSS die echte " +
  "applicationId sein, sonst funktioniert die Update-Erkennung nicht. Das 'i18n'-Feld " +
  "(pro Sprache tagline/description/category) ist nur fuer die Landing-Sprachumschaltung; " +
  "die App ignoriert es und zeigt die deutschen Basis-Felder.";

fs.writeFileSync(catPath, JSON.stringify(cat, null, 2) + "\n", "utf8");
console.log("catalog.json gepatcht (" + patched + " Apps, i18n mit " + APP_LANGS.length + " Sprachen)");
