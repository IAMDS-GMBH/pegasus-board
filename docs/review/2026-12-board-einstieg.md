# Board-Einstieg je Mitglied — Board-Teil, Umsetzung und Nachweis

| | |
|---|---|
| **Story** | PEGA-172: Der Hub legt je Nutzer fest, ab welcher Spalte er das Board sieht (Board-Einstieg). Spalten davor und ihre Karten sind für ihn verborgen, wie eingeschränkte Spalten für Mitglieder ohne `LEAD_READ_INTAKE` (PEGA-170, Nachtrag 26.11.2026). Eine Änderung wirkt live (18804). Hier: der **Board-Teil** |
| **Bezug** | Hub-Teil: `pegasus-hub` Branch `th_PEGA-172` (ab635e6 „set from which board column a Führungskraft sees the board“, c315b8d). [Register der Fork-Eingriffe](../fork-eingriffe.md#pega-172--board-einstieg-je-mitglied), [Betriebshandbuch](../board-einrichtung.md#board-einstieg-je-mitglied-pega-172) |
| **Stand** | 2026-12-01, Fork `IAMDS-GMBH/pegasus-board`, Branch `th_PEGA-172` von `main` @ `9e7a640e` (Migration daher 0071) |
| **Autor** | IAMDS |

Pfadangaben beziehen sich auf die Repo-Wurzel.

---

## 0. Ergebnis auf einer Seite

| Abnahmekriterium | Befund im Board |
|---|---|
| Der Snapshot nimmt je Nutzer `entryColumn` an (Slug oder `null`, optional; fehlend = `null`) und `GET …/users` gibt es zurück | **Erfüllt.** Gespeichert in `pegasus_user_scope.entry_column` (Migration 0071, idempotent). Leerer Text, nur Leerzeichen und mehr als 200 Zeichen ergeben 400. Ein Snapshot ohne das Feld (älterer Hub) speichert `null`. Die OpenAPI-Beschreibung der Operation ist byteweise gleich mit dem Kaneo-Snapshot des Hubs. |
| Spalten vor der Einstiegsspalte und ihre Karten sieht das Mitglied nirgends | **Erfüllt.** Über die eine Regel, die auch eingeschränkte Spalten verbirgt (`column-hidden-condition.ts`). Belegt je Lesepfad: Board, Spaltenliste, Karte per ID, Link, Beschreibung, Verlauf und Kommentaren (404), Suche, Projektstatistik, „Meine Aufgaben“ und Zähler, Unteraufgaben und Verknüpfungen, Verlauf und Workspace-Feed, Aktivitätssuche, Anhänge, Export, Feldwerte, Workflow-Regeln, Spalte bearbeiten oder löschen (404), Benachrichtigungen. |
| Eine Karte lässt sich nicht in eine verborgene Spalte legen | **Erfüllt.** Statuswechsel, volles Update, Umsortieren, Sammeländern, Verschieben in ein anderes Projekt, Anlegen (auch in eine zugleich gesperrte Spalte) und Import antworten 400 `Invalid status`, nie `COLUMN_LOCKED`, und ändern nichts. In die Einstiegsspalte und dahinter geht es. |
| Slug einer umbenannten Spalte, unbekannter Slug | **Erfüllt.** Einstieg `unbearbeitet` zeigt die Spalte „Qualifizierung“ und alles dahinter. Ein Slug, den ein Projekt nicht hat, setzt dort keine Grenze; das Board warnt beim Push im Log je Projekt (ohne E-Mail-Adresse). |
| Owner, Instanz-Admins und das Systemkonto sehen alles | **Erfüllt**, auch wenn der Snapshot für das Systemkonto einen Einstieg nennt. In Workspaces, die der Hub nicht verwaltet, gilt kein Einstieg. |
| Eine Änderung wirkt ohne Reload und ohne Abmelden (18804) | **Erfüllt (API und Web-Cache, per Test).** Ein Snapshot, der Einstieg, Einheiten, Modus oder Rechte eines Mitglieds ändert oder es streicht, meldet `pegasus_scope.updated`. Das Mitglied bekommt `PROJECT_ACCESS_CHANGED` (Listen, Capabilities), jedes offene Board des Workspace `PROJECT_UPDATED` (Spalten und Karten neu über die gefilterten Endpunkte). Ein unveränderter Snapshot meldet nichts. Ein Browser-Nachweis steht aus (Abschnitt 3). |

**Entscheidung 1: Eine Regel für beide Gründe.** Eine Spalte ist verborgen, wenn sie eingeschränkt ist (falls das Mitglied `LEAD_READ_INTAKE` nicht hat) oder wenn im selben Projekt eine Spalte mit dem Einstiegs-Slug eine größere Position hat. Die SQL steht einmal in `task-scope/column-hidden-condition.ts` und ist null-sicher (`is true`, `exists`), damit Workflow-Regeln ohne Spalte sichtbar bleiben. Alle Stellen aus dem PEGA-170-Nachtrag bauen darauf auf. Ein neuer Lesepfad braucht deshalb nichts Eigenes für den Einstieg.

**Entscheidung 2: Live über ein eigenes Ereignis, Zustellung über bewährte Nachrichten.** Statt `project_access.updated` je Nutzer (das bei jedem Nutzer alle Projekte anstößt; bei einem ersten Snapshot mit Hunderten Nutzern zu viel) gibt es ein Ereignis je Snapshot mit allen betroffenen Nutzer-IDs. Die Nachrichten an die Clients sind die vorhandenen: `PROJECT_ACCESS_CHANGED` an das Mitglied, `PROJECT_UPDATED` an die Boards. `PROJECT_UPDATED` geht an alle offenen Boards des Workspace, auch an nicht betroffene Mitglieder, die dann einmal neu laden. Das ist der Preis dafür, dass das Web für Boards unverändert bleibt; ein Snapshot ändert sich selten.

**Entscheidung 3: Warnung beim Push, nicht beim Lesen.** Ein unbekannter Slug wird einmal je Push und Projekt geloggt. Beim Lesen zu warnen hieße eine Warnung je Request.

**Entscheidung 4: Das öffentliche Board kennt keinen Einstieg.** Es hat kein Mitglied. Es blendet weiter nur eingeschränkte Spalten aus.

---

## 1. Verhalten

### API (Vertrag mit dem Hub)

| Thema | Verhalten |
|---|---|
| Schreiben | `PUT /pegasus-visibility/workspace/{workspaceId}/users`, je Nutzer `entryColumn`: `["string","null"]`, `minLength 1`, `maxLength 200`, optional, getrimmt |
| Lesen | `GET …/users`, je Nutzer `entryColumn: string \| null`, Pflichtfeld, zwischen `permissions` und `updatedAt` |
| Wirkung | in jedem Projekt des Workspace: Spalten mit kleinerer Position als die Spalte mit dem Slug, und ihre Karten, sind verborgen; zusätzlich zu Einheiten, Modus und `LEAD_READ_INTAKE` |
| Ausnahmen | Owner, Instanz-Admins, `PEGASUS_HUB_USER_ID`; Workspaces ohne Hub |
| Unbekannter Slug | keine Grenze im Projekt, `console.warn` beim Push |

### Realtime

| Auslöser | Nachricht |
|---|---|
| Snapshot ändert Einstieg, Einheiten, Modus oder Rechte eines Mitglieds, streicht es oder ist der erste | `PROJECT_ACCESS_CHANGED` an das Mitglied (lokal und über Redis), `PROJECT_UPDATED` an jedes offene Board des Workspace |
| Umsortieren nennt eine Karte, die der Empfänger nicht sieht | `PROJECT_UPDATED` statt `TASKS_REORDERED` (wie PEGA-170) |
| Übrige Kartenereignisse | tragen nur die ID; das Nachladen antwortet 404, das Board lädt neu (wie PEGA-170) |

Web: `PROJECT_ACCESS_CHANGED` lädt zusätzlich die Capabilities (`["workspace-capabilities", workspaceId]`) neu, damit geänderte Rechte ohne Reload greifen.

---

## 2. Umsetzung

- Datenmodell: `pegasusUserScopeTable.entryColumn`, Migration `apps/api/drizzle/0071_pegasus_entry_column.sql`.
- Vertrag: `pegasus-visibility/schema.ts`; `replace-user-scopes.ts` speichert, `get-user-scopes.ts` liefert; `apps/docs/openapi.json`.
- Sichtbereich: `TaskScope.entryColumnSlug` (`task-scope.ts`, `compose-task-scope.ts`, `load-task-scopes.ts`); neu `column-hidden-condition.ts`; umgestellt `column-visible-condition.ts`, `task-visible-condition.ts`, `status-change-visible-condition.ts`, `assert-columns-visible.ts`, `require-column-visible.ts`, `task/controllers/get-tasks.ts`, `workflow-rule/controllers/get-workflow-rules.ts`.
- Live: neu `pegasus-visibility/{changed-scope-emails,diff-stored-scopes,announce-scope-changes}.ts`, Abonnent in `ws/index.ts`, Web `hooks/use-user-websocket.ts`.
- Warnung: neu `pegasus-visibility/warn-unknown-entry-columns.ts`.

---

## 3. Grenzen und Folgearbeiten

- **Browser-Nachweis offen.** Der Live-Pfad ist durch Tests belegt: Ereignis beim Push (Integration), Zustellung an Nutzer und Boards (WebSocket-Unit-Test), Cache-Invalidierung im Web (Unit-Test). `PROJECT_UPDATED` → Board neu laden ist der bestehende, seit PEGA-90 im Browser geprüfte Pfad. Ein Playwright-Lauf gegen die E2E-Umgebung (zwei Kontexte, Push als Systemkonto, Board im zweiten Kontext ohne Navigation) steht aus.
- **Migration 0071 kollidiert mit PR #25** (PEGA-123, `0071_custom_field_hub_properties`). Wer als Zweiter merged, nummeriert um; die SQL ist idempotent.
- **Hub-Snapshot und `main` sind nicht deckungsgleich.** Die Operation `replacePegasusUserScopes`/`getPegasusUserScopes` ist byteweise gleich. Der übrige Kaneo-Snapshot im Hub (`th_PEGA-172`) kennt noch nicht die seit PEGA-66 und PEGA-80 gemergten Teile (`/task/overdue`, `notificationSettingsUrl`, `manageIntegrations`, Fehlertexte „member the Pegasus Hub governs“). Der nächste `kaneo:spec:pull` holt sie; für PEGA-172 ist er ein leerer Diff.
- Mehrere Spalten mit demselben Slug in einem Projekt (Kaneo verhindert das nicht per Index): maßgeblich ist die hinterste.

---

## 4. Nachweis

### 4.1 Automatisierte Tests

Testgetrieben: Jeder Test schlug zuerst aus dem erwarteten Grund fehl. Danach folgte der Code.

| Verhalten | Rot (vor dem Code) | Grün |
|---|---|---|
| `entryColumn` speichern und liefern, fehlend und `null` = `null`; `""`, `"   "`, 201 Zeichen abgelehnt (`pegasus-visibility-api.test.ts`, 4 Fälle) | `entryColumn` fehlte in der Antwort; `expected 200 to be 400` | 22/22 in der Datei |
| `composeTaskScope` mit Einstieg, kombiniert, `null`/fehlend, ohne Hub (`compose-task-scope.test.ts`, 5 neue Fälle; bestehende Erwartungen um `entryColumnSlug: null` ergänzt) | `expected null to deeply equal { … }`; die bestehenden Fälle wegen des neuen Felds | 16/16 |
| 16 Lesepfade, Messung je Projekt, umbenannte Spalte, Einstieg hinter eingeschränkten Spalten, neuer Einstieg ab dem nächsten Request (`column-entry.test.ts`) | je Pfad Assertion-Fehler, z. B. `expected [ 'to-do', … ] to deeply equal [ 'beratung', 'abschluss' ]`, `expected 200 to be 404`, `expected [ 'L1', 'L2' ] to deeply equal [ 'L2' ]` | 40/40 |
| Acht Wege in eine verborgene Spalte, Karte herausholen (404) | `expected 200 to be 400`; bei der zugleich gesperrten Spalte `expected 403 to be 400` | in 40/40 |
| Unbekannter Slug: keine Grenze, Warnung je Projekt ohne E-Mail | `expected '' to contain '<projectId>'` | in 40/40 |
| `pegasus_scope.updated` bei geändertem Einstieg, Einheiten, Modus, Rechten, gestrichenem Mitglied; nichts bei gleichem Snapshot | `expected [] to deeply equal [ { … } ]` | in 40/40 |
| Owner, Instanz-Admin, Systemkonto (mit Einstieg im Snapshot) sehen alles; Snapshot mit `entryColumn: null` | lief bereits grün; Schutz gegen eine zu weite Regel | in 40/40 |
| Änderungserkennung (`tests/api/pegasus-visibility/changed-scope-emails.test.ts`, 8 Fälle) | Modul fehlte; danach Gegenprobe mit einer Implementierung, die Einstieg und Einheiten-Reihenfolge ignoriert: 3 rot | 8/8 |
| Zustellung an Nutzer und Boards, Redis-Fan-out (`tests/api/ws/scope-change.test.ts`) | `expected [] to deeply equal [ { … } ]` (2 rot) | 2/2, Ordner 77/77 |
| Benachrichtigungen bei Statuswechsel durch Spalten vor dem Einstieg (`notification-hub-scope.test.ts`, 2 Fälle) | liefen grün, weil der Filter schon umgestellt war; Gegenprobe mit dem Filter von `main`: `expected { … } to be null`, `expected [ { … } ] to deeply equal []` | 10/10 |
| Web: Capabilities neu laden (`use-user-websocket-lifecycle.test.tsx`) | `expected "vi.fn()" to be called with arguments` | 16/16 |

Ein Testfehler wurde offen korrigiert: Im WebSocket-Test gab die Datenbank-Attrappe für die Projektabfrage ein Promise zurück statt eines Objekts mit `limit`. Nach der Korrektur war der Test ohne den Abonnenten wieder rot (2 Fälle) und mit ihm grün.

---

## 5. Gelaufen

| Befehl | Ergebnis |
|---|---|
| `pnpm --filter @kaneo/api exec vp test run --config vitest.integration.config.ts ../../tests/api-integration/column-entry.test.ts` | 40 passed |
| Nachbarn: `column-restricted`, `pegasus-visibility-api`, `notification-hub-scope`, `task-view-hub-scope`, `hub-permissions`, `hub-membership`, `hub-push-api-guard`, `project-visibility-scope`, `column-lock` (mit `column-entry`) | 10 Dateien, 261 passed |
| `pnpm --filter @kaneo/api exec vp test run --config vitest.config.ts` | 176 Dateien, 1330 passed |
| `pnpm --filter @kaneo/web exec vp test run --config vitest.config.ts src/hooks/use-user-websocket` | 16 passed |
| `pnpm test:integration` | 176 Dateien, 2102 passed, 3 skipped |
| `pnpm --filter @kaneo/api typecheck`, `pnpm --filter @kaneo/web typecheck` | ohne Fehler |
| `pnpm exec vp check` (alle geänderten Dateien) | pass |
| `pnpm openapi:check:fix`; `diff` der Operation gegen `pegasus-hub` `th_PEGA-172` | neu erzeugt; Operation identisch |

---

## 6. Konfliktpotenzial

Gering bis mittel. Neu sind fünf kleine Module unter `pegasus-visibility/` und `task-scope/column-hidden-condition.ts`. Geändert sind fast nur Fork-Dateien (`task-scope/`, `pegasus-visibility/`). Upstream-Stellen: `get-tasks.ts` (eine Bedingung), `get-workflow-rules.ts`, `ws/index.ts` (ein Abonnent), `use-user-websocket.ts` (ein Query-Key). Details: [Register](../fork-eingriffe.md#pega-172--board-einstieg-je-mitglied).
