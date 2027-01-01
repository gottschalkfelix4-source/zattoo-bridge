# Changelog

## Unreleased

- **Eine Quelle wählbar statt zwei Images:** Zattoo, MagentaTV 2.0 und Demo lassen sich in der Weboberfläche (`Einstellungen → Quelle`) ohne Neustart wechseln. Gespeicherte Anmeldungen und Sender-/EPG-Caches bleiben je Quelle erhalten; `TVPROXY_SOURCE` ist nur noch der Startwert beim allerersten Start.
- Ein einziges Unraid-Template (`unraid/bridge.xml`) ersetzt die bisherigen Zattoo- und MagentaTV-Templates.
- Legacy-Client `magenta-client.ts` entfernt (wurde nicht mehr verwendet); MagentaTV nutzt ausschließlich die 2.0-Geräte-Anmeldung.
- StreamService validiert Sender und FFmpeg, bevor ein Tuner belegt wird, und startet einen abgebrochenen Stream neu, solange der Client verbunden ist.
- EPG-Fenster werden parallel (max. 3) geladen; `Retry-After` von HTTP 429 wird respektiert.
- `ConfigStore` serialisiert parallele Updates; Zugangsdaten werden atomar geschrieben.
- `/readyz` (Readiness) neben `/healthz` (Liveness); `X-Forwarded-*` wird nur mit `TVPROXY_TRUST_PROXY=1` vertraut.
- Logger-Redaction erkennt auch kurze JWTs; Log-Level gilt jetzt auch für den Ringpuffer.
- Tests: 79 automatisierte Tests (nur Mocks und Demo-Modus, keine echten Logins), darunter Quellenwechsel-End-to-End, Config-Serialisierung und Stream-Validierung.
