# Kompost – Anlieferung erfassen

Mobile-first PWA zur Erfassung von Kompost-Anlieferungen. Statische App für GitHub Pages, ohne Build-Schritt. Der aktuelle Stand ist die ausgearbeitete UI mit einer lokalen Mock-API.

## Funktionen im aktuellen Stand

- **QR-Login per Token:** `https://…/komposter/#t=<TOKEN>` (Alternativ `?t=<TOKEN>`). Der Token wird sofort aus der URL entfernt, online geprüft und danach lokal gespeichert.
- **Formularauswahl:** Kostenlose Anlieferung Stadtgemeinde Perg, Marktgemeinde Naarn (jeweils bis 5 m³) oder kostenpflichtige Anlieferung über 5 m³.
- **Mengenerfassung:** Stepper für Perg/Naarn inkl. berechneter Gesamtmenge, 5-m³-Prüfung und Wechselhinweis zur kostenpflichtigen Anlieferung; m³-/Stück-Felder plus Baustelle für die kostenpflichtige Anlieferung.
- **Profile:** Beliebig viele lokale Privat- und Firmenprofile, umschaltbar in der Startseite, im Formular und unter „Profil“. Firmen können alle drei Formulare nutzen.
- **Lokaler Verlauf:** Jede abgesendete Anlieferung wird als Momentaufnahme (Profil, Kunde, Positionen) in IndexedDB gespeichert und mit Status, Referenz und Detailansicht angezeigt.
- **Offline-Warteschlange:** Offline erfasste Anlieferungen bleiben nach einem Neustart erhalten und werden automatisch, sequenziell und mit Idempotency-Key (`clientSubmissionId`) nachgesendet. Abgelehnte Einträge können bearbeitet und neu gesendet werden.
- **Token-Rotation:** Bei `401` wird der Zugang als abgelaufen markiert. Profile, Entwürfe und Warteschlange bleiben erhalten; nach erneutem Login sendet die Warteschlange automatisch weiter.
- **PWA:** Manifest, Icons, lokale Fonts und Service Worker; die App-Shell ist nach dem ersten Laden offline verfügbar.

## Mock-API

Die Mock-API liegt in `docs/js/api.js` und bildet die spätere HTTP-Schnittstelle über zwei Methoden ab:

```js
api.validateSession(token)                 // → { valid: true, allowedForms }
api.submit(token, idempotencyKey, payload) // → { id, reference, receivedAt }
```

Der Token ist `DEMO2026`. Die Demo lässt sich direkt auf dem Login-Bildschirm starten. Unter **Profil → Mock-API** gibt es Steuerungen für:

- **Offline simulieren** – Warteschlange und automatischen Versand testen
- **Nächste Sendung ablehnen** – Fehlerzustand und „Bearbeiten & erneut senden“ testen
- **Token rotieren** – neuer Demo-Code, alter Token wird ungültig
- **Demo zurücksetzen**

Der Mock-Zustand liegt getrennt von den lokalen Nutzerdaten in `localStorage` (`kompost.mockServer.v1`). Für die spätere echte API wird nur `docs/js/api.js` gegen `fetch`-Aufrufe getauscht; die App ruft weiterhin dieselben Methoden auf. Vorgesehen sind:

```http
GET  /v1/session
Authorization: Bearer <token>
→ 200 { "valid": true }
→ 401 { "error": "token_invalid" }

POST /v1/submissions
Authorization: Bearer <token>
Idempotency-Key: <clientSubmissionId>
Content-Type: application/json
→ 200/201 { "id", "reference", "receivedAt" }
→ 401 token_invalid | 422 validation_failed | 429 Retry-After | 5xx
```

## Entwicklung

```bash
npm install
npx playwright install chromium
npm run serve     # http://127.0.0.1:4173
npm test
```

Die App liegt im Ordner `docs/` und wird unverändert veröffentlicht. Der GitHub-Actions-Workflow `.github/workflows/pages.yml` testet und deployt nach GitHub Pages. Dafür muss im Repository unter **Settings → Pages** die Quelle **GitHub Actions** aktiv sein.

### Struktur

```text
docs/
  index.html            App-Shell, Icon-Sprite
  styles.css            Designsystem und Ansichten
  manifest.json         PWA-Manifest
  sw.js                 Service Worker (App-Shell-Cache)
  js/app.js             Zustände, Ansichten, Events, Warteschlange
  js/api.js             Mock-API
  js/store.js           IndexedDB-Zugriff
  js/forms.js           Formulare und Mengenlogik
  js/icons.js           Logo und Behälter-Illustrationen
  js/utils.js           Formatierung und Hilfsfunktionen
  assets/wappen/        Wappen Perg (SVG) und Naarn (WebP)
  assets/fonts/         DM Sans und Fraunces (lokal)
tests/smoke.spec.js     Browser-Tests für die Kernabläufe
```

## Daten und Datenschutz

Profile, Entwürfe, Warteschlange, Zugang und Verlauf liegen ausschließlich in IndexedDB auf dem Gerät. Es gibt keine Analytics, keine externen Schriften oder CDN-Abhängigkeiten. Beim Absenden wird eine Momentaufnahme erstellt; spätere Profiländerungen verändern alte oder wartende Einträge nicht.

Im aktuellen Mock-Stand verlassen keine Daten das Gerät.

## Quellen und Lizenzen

- **Wappen Stadtgemeinde Perg:** [AUT Perg COA.svg](https://commons.wikimedia.org/wiki/File:AUT_Perg_COA.svg), Wikimedia Commons, Quelle: Perger Gemeindezeitung. Gemeinfrei nach § 7 UrhG (amtliches Werk); Nutzungsregeln für Hoheitszeichen können zusätzlich gelten.
- **Wappen Marktgemeinde Naarn:** [AUT Naarn im Machlande COA.jpg](https://commons.wikimedia.org/wiki/File:AUT_Naarn_im_Machlande_COA.jpg), Wikimedia Commons, Quelle: Marktgemeinde Naarn. Gemeinfrei nach § 7 UrhG (amtliches Werk); für die App als freigestelltes WebP aufbereitet.
- **Schriften:** DM Sans und Fraunces, SIL Open Font License 1.1, lokal eingebunden.

Die Quellen sind außerdem in der App unter **Profil → Quellen & Hinweise** aufgeführt.
