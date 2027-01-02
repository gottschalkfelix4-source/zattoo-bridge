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
- Optionaler Token-Schutz nur für die Verwaltungs-API (`TVPROXY_API_TOKEN`, UI fragt das Token ab), Rate-Limit für Anmelde-/OTP-Versuche, Host-Allowlist (`TVPROXY_ALLOWED_HOSTS`), scrypt für `TVPROXY_MASTER_KEY`-Passphrasen mit Legacy-Fallback.
- Qualitäts-Override pro Sender (API + Senderliste), Stream-Selbsttest pro Sender, Backup/Restore der Einstellungen, Logdatei mit Rotation und Download, Prometheus-Metriken unter `/metrics`, Restart-/Fehleranzeige pro Tuner, periodischer FFmpeg-Check.
- `config.json` mit Versionsfeld und automatischer Migration von Version 1; neutraler Standard-Gerätename „HDHomeRun Bridge“; optionale HDHomeRun-UDP-Discovery (`TVPROXY_DISCOVERY=1`); M3U mit `tvg-name`; optionale EPG-Bilder in „Jetzt im TV“.
- Stall-Watchdog (`streamStallTimeoutSec`, Standard 20 s): Hängt FFmpeg ohne neue Daten, wird der Stream neu aufgelöst und gestartet. Neustarts setzen `output_ts_offset` und `initial_discontinuity`, damit MPEG-TS-Zeitstempel fortlaufen und Spieler keine kurzen Abschnitte wiederholen; Backoff 1–30 s, nach 5 schnellen Fehlschlägen kontrolliertes Stream-Ende. HTTP-Eingaben nutzen FFmpeg-Reconnect- und Timeout-Optionen. `config.json`-Version 3 mit Migration.
- Statistik-Dashboard als neuer Menüpunkt „Statistik“ mit Kennzahlen, Bandbreiten-/Tuner-Verlauf (1 h), Top-Sendern, Tageswerten (30 Tage), System-/Quelleninfos und Log-Übersicht; Backend `/api/stats` mit Persistenz in `data/stats.json`, Tuner-Lebenszyklus-Events und Log-Level-Zählern.
- Streaming-Pfad für DASH wieder auf die bewährten Standardoptionen des früheren MagentaTV-Images zurückgestellt; HLS behält `seg_max_retry=20`, erster Neustart nach 250 ms. XMLTV-Erzeugung und gzip sind asynchron (Yields + libuv-Threadpool), vorgewärmt im Hintergrund; EPG-Cache wird inkrementell geschrieben und EPG-Verarbeitung yieldet regelmäßig.
- **Live-DASH-Proxy gegen Loops, Lücken und Ruckler:** Live-DASH-Manifeste werden in ein statisches, verankertes Manifest mit großem Zukunfts-Zeitfenster umgewandelt; der lokale Proxy liefert Init-Segmente gecacht und Segmentrequests blockierend im Publikationstakt (byte-gepaced) aus. FFmpeg liest dadurch sequenziell wie VOD – ohne `-re`, ohne Live-Rand-Wiederholungen und ohne übersprungene Segmente. Bei Ablauf des Zeitfensters nahtloser Neustart mit neuer Quelle (auch bei regulärem Exit-Code 0). Abschaltbar per `TVPROXY_DASH_PROXY=0`.
- **Audio-Kompatibilität:** E-AC3/AC3 (MagentaTV) wird beim Remuxen zu AAC stereo transkodiert (Video bleibt Copy); AAC-Quellen bleiben Copy.
- **Jellyfin-Fix:** `discover.json` meldet `HDHR5-2US` statt `HDTC-2US` (HDHomeRun EXTEND). Jellyfin fragte wegen „hdtc“ `?transcode=heavy` an und nahm fälschlich AAC an – es kopierte E-AC3 5.1 ins HLS, was in Chrome zu Stille führte. Nach Update Jellyfin einmal neu starten.
- Statistik-Dashboard zeigt zusätzlich die CPU-Auslastung des Bridge-Prozesses (aktuell/Peak, 100 % = 1 Kern).
- Tests: 115 automatisierte Tests (nur Mocks und Demo-Modus, keine echten Logins), darunter Quellenwechsel-End-to-End, Config-Migration/-Serialisierung, Stream-Validierung, Watchdog-/EOF-Neustart, Auth/Rate-Limit, Backup/Restore, Discovery-Pakete, Streamtest, Statistik-Service und DASH-Live-Proxy (statisches Manifest, Blockieren auf zukünftige Segmente, Header-Weitergabe, Audio-Codec-Erkennung).
