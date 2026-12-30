# Kundenintegrität und Kundennummern

Basis: GitHub main a1a1d26143a51922f214adc01405ece467546989.

## Ursache

Die bisherigen vier Kundenanlagepfade nutzen die lokale max+1-Nummernvergabe.
Der relationale Kunden-RPC übernahm die vom Client gelieferte Nummer; eine
mandantenbezogene Eindeutigkeitsregel fehlte. Somit konnten zwei Geräte auch
mit verschiedenen stabilen IDs und idempotenten Mutation-IDs dieselbe Nummer
vergeben. Die konkrete Produktionshistorie ist ohne Datenbankzugang nicht verifiziert.

## Neue Regeln

- Kundennummern werden im bestehenden Mutation-RPC unter einem
  transaktionsgebundenen mandantenspezifischen Advisory Lock vergeben.
  Die höchste numerische Nummer einschließlich Tombstones bleibt Grundlage.
- Die Eindeutigkeit wird über einen normalisierten Index und einen Trigger
  abgesichert. Führende Nullen zählen nicht als unterschiedliche Zahlen.
  Nichtleere nichtnumerische Altwerte werden ebenfalls auf Eindeutigkeit geprüft.
- Vorhandene Doppelnummern werden nicht automatisch verändert. Ein historischer
  zusätzlicher Datensatz wird als Ausnahme markiert; der Index enthält einen
  Repräsentanten pro Gruppe. Der Trigger verhindert neue Ausnahmen und weitere
  Vergaben in einer vorhandenen Gruppe. Bis zur manuellen Bereinigung bleiben
  historische Nummern bewusst nicht vollständig eindeutig.
- Name, Firma, E-Mail, Telefonnummern und optional Organisationsnummer werden
  mandantengebunden verglichen. Telefon-Suffixe sind nur Warnsignale, keine
  hinreichenden Identitätsnachweise. Ein ähnlicher Name allein führt nie zur
  automatischen Zusammenführung.
- Offline-Entwürfe bleiben im vorhandenen Mutation Journal und in der Queue.
  Serverkonflikte benötigen eine explizite Bestätigung; die neue Mutation-ID
  für die Freigabe behält die ursprüngliche Entity-ID. Abhängige Mutationen
  warten. Die Nummer wird erst nach Bestätigung durch den Server angezeigt.
- Bei historischen Doppelnummern können Admins nach Prüfung entweder zwei
  Kunden zusammenführen oder einem tatsächlich anderen Kunden eine neue
  Nummer zuweisen. Die alte Nummer, Zeit und der ausführende Nutzer bleiben
  in typisierten Feldern erhalten. Ausgestellte Rechnungen blockieren eine
  Änderung der Nummer des betreffenden Kunden.
- Zusammenführungen sind mandantenbezogen, transaktional, revisionsgeprüft und
  nur mit Vorschau und Bestätigung (tenant.admin) möglich. Zielstammdaten
  bleiben führend; die Quellstammdaten bleiben als Tombstone mit Ziel-ID,
  Zeitpunkt und Benutzer erhalten. Kontakte bleiben vollständig erhalten;
  ein zweiter Primärkontakt wird sekundär.
- Aufträge, Objekte, Berichte, Rechnungsentwürfe, Nachrichten, Kundenkonditionen
  und Medien werden über existierende Relationen erhalten. Unveränderliche
  ausgestellte Rechnungen oder alte Lagerbewegungen müssen beim Zielkunden
  verbleiben. Falls beide Kunden solche Historie haben, ist die Zusammenführung
  nicht freigegeben. Aktive Portalzugänge und überlappende Kundenkonditionen
  müssen vorab fachlich geprüft werden. Keine automatische Erweiterung
  von Portalberechtigungen. Unbekannte Fremdschlüssel blockieren den Vorgang.

## Release-Gates

1. Keine Produktionsmutation im Rahmen dieser Implementierung.
2. Staging mit dem aktuellen Schema und synthetischen Testdaten verwenden.
3. Beide neuen Migrationen in Reihenfolge, Daten- und Revisionsabgleich,
   SQL-Test und Paralleltest ausführen. Bestehende Doppelnummern vor/nach
   Migration zählen, keine historischen Nummern ohne Freigabe verändern.
4. App-Tests auf Desktop und iPhone einschließlich Offline-Queue, Abbruch,
   Freigabe, Neuvergabe, Portalgrenzen und Zusammenführung. Auth/RLS und
   Backup/Restore gegen echtes Staging erneut prüfen.
5. Nur nach Freigabe und geprüftem Backup Migration und kompatiblen App-Code
   koordiniert bereitstellen. Main-Push kann automatisch veröffentlichen.
   Keine Anwendungsversion ausrollen, deren neue SELECT-Spalten im Schema fehlen.
6. Erst danach konkrete Produktionsdubletten gemeinsam fachlich prüfen und
   ausschließlich bestätigte Einzelaktionen ausführen.

Die relationalen Tabellen bleiben allein maßgeblich; kein Legacy-Abschnittssync.
