# Board-Einstieg je Karte (Paketweg): Board-Teil, Umsetzung und Nachweis

| | |
|---|---|
| **Story** | PEGA-61 (Paketweg): Der Hub leitet jeden Lead nach dem Paket seiner Kampagne. Bei Paket 1 übernimmt die Führungskraft ab „Qualifizierung“, bei Paket 2 ab „In Kontakt“, bei Paket 3 ab „Terminiert“. Ein eigener Board-Einstieg der Führungskraft (PEGA-172) geht vor. Ohne ihn verbirgt das Board jede Karte nach ihrem eigenen Paket. Hier: der **Board-Teil**, also nur, was das Board zeigt. Die Übergabe (Zuweisen, Abgeben) macht der Hub selbst. |
| **Bezug** | Hub-Teil: `pegasus-hub` Branch `th_PEGA-61`. Vorgänger: [Board-Einstieg je Mitglied](2026-12-board-einstieg.md). [Register der Fork-Eingriffe](../fork-eingriffe.md#pega-61--board-einstieg-je-karte-paketweg), [Betriebshandbuch](../board-einrichtung.md#board-einstieg-je-karte-pega-61-paketweg) |
| **Stand** | 2026-12-03, Branch `th_PEGA-61` von `th_PEGA-172` @ `c65ee090` (Migration daher 0072) |
| **Autor** | IAMDS |

Pfadangaben beziehen sich auf die Repo-Wurzel.

---

## 0. Ergebnis auf einer Seite

| Abnahmekriterium | Befund im Board |
|---|---|
| Je Karte nimmt die Push-API `entryColumn` an (einzeln und im Stapel; optional, `null` erlaubt; fehlend = `null`), speichert es und gibt es in `taskUnitResponse` zurück. `unitId: null` löscht die Zeile weiterhin. | **Erfüllt.** `pegasus_task_unit.entry_column` (Migration 0072, idempotent). Leerer Text, nur Leerzeichen und mehr als 200 Zeichen ergeben 400, einzeln wie im Stapel. Eine Einheit ohne Einstieg setzt ihn auf `null` zurück. |
| Je Nutzer nimmt der Snapshot `entryFromCard` an (optional, fehlend = `false`). `GET …/users` liefert es, und eine Änderung meldet das Board live. | **Erfüllt.** `pegasus_user_scope.entry_from_card`. `null` und Nicht-Boolean ergeben 400. Die Änderung zählt im Vergleich der Snapshots, das Mitglied bekommt `pegasus_scope.updated`. |
| Folgt ein Mitglied der Karte, ist eine Karte verborgen, solange ihre Spalte vor ihrer eigenen Einstiegsspalte steht. In der Einstiegsspalte und dahinter ist sie sichtbar. Die Spalten bleiben sichtbar. | **Erfüllt.** Belegt sind Board (Spalten, Karten, Gesamtzahl), Karte per ID, Ticket-ID, Verlauf und Kommentare (404), Suche nach Titel und Kommentar, „Meine Aufgaben“, Anhänge, Verlauf und Workspace-Feed, Aktivitätssuche und Benachrichtigungen (Anlegen, Liste, Zustellung). Der Kalender-Feed bleibt gesperrt (403). |
| Karte ohne Zeile, ohne Slug oder mit einem Slug, den das Projekt nicht hat: keine Grenze. | **Erfüllt.** Für einen unbekannten Slug warnt das Board beim Push im Log, einmal je Slug und Projekt, ohne Karten-ID oder Titel. |
| Der eigene Einstieg gewinnt. Ohne `entryFromCard`, in Workspaces ohne Hub, für Owner und für das Systemkonto gilt keine Grenze. | **Erfüllt**, je Fall belegt. |
| Ein Mitglied, das der Karte folgt, kann sie nicht vor ihren Einstieg verschieben. | **Erfüllt.** Statuswechsel, volles Update, Umsortieren, Sammeländern (auch gemischt mit einer freien Karte) und Verschieben in ein anderes Projekt antworten mit 403 und ändern nichts. In die Einstiegsspalte und dahinter geht es. Karten ohne Einstieg lassen sich frei verschieben, der Owner verschiebt alles. |

**Entscheidung 1: eine Regel neben der Spaltenregel.** `task-scope/card-entry-hidden-condition.ts` beantwortet nur eine Frage: Steht diese Spalte vor dem Einstieg dieser Karte? Kartensicht, Verlauf und Verschiebeschutz bauen alle darauf auf. Weil die Regel in `taskVisibleCondition` steckt, gilt sie in jedem Lesepfad, der dieses Prädikat nutzt, ohne eigenen Code.

**Entscheidung 2: 403 statt 400 beim Verschieben.** Die Story verlangte 403 „wie `require-column-visible.ts`“. Diese Middleware antwortet aber mit 404 und `assertColumnsVisible` mit 400 `Invalid status`. Beide verbergen eine Spalte, die das Mitglied nicht sehen darf. Hier ist die Zielspalte sichtbar, deshalb wäre „unbekannter Status“ irreführend. Umgesetzt ist 403 „A card cannot move before its entry column“. Geprüft wird nach der Sichtbarkeit und vor der Sperre.

**Entscheidung 3: Warnung im Projekt der Karte.** Anders als beim Einstieg je Mitglied, der in allen Projekten gilt, prüft das Board den Slug einer Karte nur in deren Projekt. Es warnt einmal je Slug und Projekt mit der Anzahl der Karten. Ein Stapel mit 10.000 Karten erzeugt so wenige Zeilen.

---

## 1. Verhalten

| Thema | Verhalten |
|---|---|
| Schreiben je Karte | `PUT /pegasus-visibility/task/{taskId}/unit` `{ unitId, entryColumn? }`, `PUT …/workspace/{workspaceId}/tasks` Einträge `{ taskId, unitId, entryColumn? }`. `entryColumn` ist `["string","null"]`, 1–200 Zeichen, getrimmt. |
| Antwort je Karte | `{ taskId, unitId, entryColumn }`. Nach `unitId: null` ist `entryColumn` `null`. |
| Schreiben je Nutzer | `PUT …/users`, je Nutzer `entryFromCard?: boolean` |
| Lesen je Nutzer | `GET …/users`, je Nutzer `entryFromCard: boolean`, Pflichtfeld |
| Wirkung | Folgt das Mitglied der Karte (`entryFromCard`, kein eigenes `entryColumn`, Workspace vom Hub verwaltet), ist die Karte verborgen, solange ihre Spalte eine kleinere Position hat als die Spalte mit dem Slug der Karte im selben Projekt. Das gilt zusätzlich zu Einheiten, Modus und `LEAD_READ_INTAKE`. |
| Verlauf | Statuswechsel, die eine Spalte vor dem Einstieg der Karte nennen, bleiben verborgen. |
| Verschieben | Eine bestehende Karte vor ihren Einstieg legen ergibt 403. |
| Ausnahmen | Owner, Instanz-Admins, `PEGASUS_HUB_USER_ID`, Workspaces ohne Hub |

---

## 2. Umsetzung

- Datenmodell: `pegasusTaskUnitTable.entryColumn`, `pegasusUserScopeTable.entryFromCard`, Migration `apps/api/drizzle/0072_pegasus_card_entry_column.sql`.
- Vertrag: `pegasus-visibility/schema.ts`. Gespeichert wird in `set-task-unit.ts`, `set-task-units.ts` und `replace-user-scopes.ts`, geliefert in `get-user-scopes.ts`. Dazu `apps/docs/openapi.json`.
- Sichtbereich: `TaskScope.entryFromCard` (`task-scope.ts`, `compose-task-scope.ts`, `load-task-scopes.ts`). Neu ist `card-entry-hidden-condition.ts`, genutzt in `task-visible-condition.ts` und `status-change-visible-condition.ts` (`StatusEntry.taskId`, fünf Aufrufer).
- Verschieben: `column-lock/column-change.ts` (`taskId`), neu `task-scope/assert-card-entries-kept.ts`, eingehängt in `task/controllers/require-column-unlocked.ts`.
- Live und Warnung: `changed-scope-emails.ts` (`entryFromCard`) und `warn-unknown-entry-columns.ts` (`warnUnknownTaskEntryColumns`).

---

## 3. Grenzen und Folgearbeiten

- **Neuer Einstieg einer Karte wirkt nicht live.** `setTaskUnit` und `setTaskUnits` melden kein Ereignis, wie schon bei einer Änderung der Einheit. Das Mitglied sieht den neuen Einstieg beim nächsten Laden. Die eigentliche Übergabe meldet der Hub über das Zuweisen ohnehin.
- **Karte erreicht ihren Einstieg durch die Bewegung eines anderen:** Das Board verhält sich wie beim Einstieg je Mitglied (PEGA-172). `TASKS_REORDERED` geht an das Mitglied, sobald die Karte sichtbar ist. Ein Browser-Nachweis dafür steht aus, wie bei PEGA-172.
- **Abweichung von der Story:** 403 statt der in `require-column-visible.ts` üblichen 404, siehe Entscheidung 2.
- Der Kaneo-Snapshot im Hub (`th_PEGA-61`) entsprach vor der Änderung byteweise `apps/docs/openapi.json`. Der nächste `kaneo:spec:pull` holt genau die Felder dieser Story.

---

## 4. Nachweis

### 4.1 Automatisierte Tests

Testgetrieben: Jeder Test schlug zuerst aus dem erwarteten Grund fehl. Danach folgte der Code.

| Verhalten | Rot (vor dem Code) | Grün |
|---|---|---|
| `composeTaskScope`: der Karte folgen, eigener Einstieg gewinnt, ohne Hub keine Wirkung (`compose-task-scope.test.ts`, 3 neue Fälle). Die bestehenden Erwartungen sind offen um `entryFromCard: false` ergänzt. | `expected null to deeply equal { … }`; bestehende Fälle: `- "entryFromCard": false` | 19/19 |
| Änderungserkennung mit `entryFromCard`, fehlend = `false` (`changed-scope-emails.test.ts`, 2 Fälle) | `expected [] to deeply equal [ 'fk@wwk.test' ]` | 10/10 |
| Vertrag: `entryFromCard` speichern und liefern, `null`/`"ja"` abgelehnt; `entryColumn` je Karte einzeln und im Stapel, `null` und fehlend, Löschen mit der Einheit, ungültige Slugs (`pegasus-visibility-api.test.ts`, 10 Fälle). Der bestehende Fall „sets and removes“ ist offen um `entryColumn: null` ergänzt. | `expected { …(2) } to deeply equal { …(3) }`, `expected 200 to be 400` | 31/31 |
| Sicht vor, in und nach dem Einstieg, Spalten bleiben, ohne Zeile, Slug oder bei unbekanntem Slug sichtbar, sichtbar ab Erreichen des Einstiegs (`card-entry.test.ts`) | `expected [ 'L1', … ] to not include 'L1'`, `expected 200 to be 404` | 24/24 |
| Lesepfade: Karte, Ticket, Verlauf, Kommentare, Suche, „Meine Aufgaben“, Anhang, Kalender-Feed, Verlauf und Feed, Aktivitätssuche | je Pfad, z. B. `expected [ 'L1', 'L2' ] to deeply equal [ 'L2' ]`, `expected 200 to be 403` | in 24/24 |
| Eigener Einstieg gewinnt; ohne `entryFromCard`; Workspace ohne Hub; Owner; Systemkonto | „eigener Einstieg gewinnt“ war rot, weil die Spalten fehlten. Die übrigen liefen grün und schützen gegen eine zu weite Regel. | in 24/24 |
| Fünf Wege vor den Einstieg verschieben (403), erlaubte Wege, Owner | `expected 200 to be 403` | in 24/24 |
| Warnung bei unbekanntem Slug je Karte; Live-Meldung bei geändertem `entryFromCard` | `expected 'broadcastToProject …' to contain '"gibt-es-nicht" not found in project …'` | in 24/24 |
| Benachrichtigungen: Erwähnung vor und ab Einstieg, Statuswechsel durch Spalten davor, ältere ausgeblendet und nicht zugestellt (`notification-hub-scope.test.ts`, 3 Fälle) | Liefen grün, weil die Regel schon in den Prädikaten steckte. Gegenprobe mit abgeschalteter Regel: `expected [ { … } ] to deeply equal []`, `expected { … } to be null` (3 rot) | 13/13 |

---

## 5. Gelaufen

| Befehl | Ergebnis |
|---|---|
| `pnpm --filter @kaneo/api exec vp test run --config vitest.config.ts` | 176 Dateien, 1335 passed |
| `… vitest.integration.config.ts ../../tests/api-integration/{card-entry,pegasus-visibility-api}.test.ts` | 55 passed |
| `… vitest.integration.config.ts ../../tests/api-integration/notification-hub-scope.test.ts` | 13 passed |
| `pnpm test:integration` | 177 Dateien, 2138 passed, 3 skipped |
| nach dem letzten Refactoring: `card-entry`, `pegasus-visibility-api`, `notification-hub-scope`, `column-entry` | 4 Dateien, 108 passed |
| `pnpm --filter @kaneo/api typecheck` | ohne Fehler |
| `pnpm exec vp check` (geänderte Dateien je Bereich) | pass |
| `pnpm openapi:check:fix`; `diff` gegen `pegasus-hub` `th_PEGA-61:apps/hub/openapi/kaneo.openapi.json` | neu erzeugt; Unterschied nur die Felder dieser Story |

---

## 6. Konfliktpotenzial

Gering. Neu sind zwei kleine Module unter `task-scope/`. Geändert sind fast nur Fork-Dateien (`task-scope/`, `pegasus-visibility/`, `column-lock/`, `require-column-unlocked.ts`). Upstream-Dateien bekommen je eine Zeile (`taskId` im Aufruf der Verlaufsregel): `get-activities.ts`, `get-workspace-activities.ts`, `get-notifications.ts`, `resource-access.ts`, `global-search.ts`. Details: [Register](../fork-eingriffe.md#pega-61--board-einstieg-je-karte-paketweg).
