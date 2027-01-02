# Zattoo Bridge – HDHomeRun & XMLTV

Eine lokale Anwendung, die ein **eigenes Zattoo-Abo** als **HDHomeRun-Netzwerktuner** für den Medienserver bereitstellt – inklusive Senderverwaltung, bevorzugter HD-Qualität, konfigurierbarer Tuner-Anzahl und **XMLTV-EPG**.

> Inoffizielles Projekt. Keine Verbindung zu Zattoo oder SiliconDust. Nur für das eigene, gültige Abo und die Regionen/Inhalte verwenden, die der Tarif erlaubt. DRM-geschützte Sender werden über ihren Widevine-DASH-Stream mit einem lokalen Widevine-L3-CDM entschlüsselt; bei Zattoos Widevine-DRM-Limit (z. B. RTL-Gruppe) wird der 1080p-FairPlay-HLS-Stream (cbcs) mit denselben Widevine-Inhaltsschlüsseln entschlüsselt. PlayReady wird nicht verwendet.

![Übersicht der Zattoo Bridge](docs/screenshots/overview.png)

| Senderverwaltung | EPG & XMLTV | HDHomeRun | Einstellungen |
|---|---|---|---|
| [![Sender](docs/screenshots/channels.png)](docs/screenshots/channels.png) | [![EPG](docs/screenshots/epg.png)](docs/screenshots/epg.png) | [![HDHomeRun](docs/screenshots/hdhomerun.png)](docs/screenshots/hdhomerun.png) | [![Einstellungen](docs/screenshots/settings.png)](docs/screenshots/settings.png) |

## Funktionen

- **Zattoo-Anmeldung** über die beobachtete Web-API: App-Token, Session-`hello`, Login, Cookie-Sitzung und automatische Wiederanmeldung nach Ablauf.
- **Senderliste** mit Gruppen, Senderlogos und Qualitätsstufen. Standardmäßig wird **HD bevorzugt**. Als DRM-geschützt markierte Sender werden in **HD über Widevine-DASH** bzw. bei Zattoos Widevine-DRM-Limit über den **1080p-FairPlay-HLS-Stream (cbcs)** mit denselben Widevine-Schlüsseln entschlüsselt (lokales L3-CDM erforderlich); ohne CDM oder DRM-Stream wird der klare **HLS7-/HLS-/DASH-Stream** durchgereicht. Sender ohne abspielbaren Stream-Typ, ohne Widevine bei reinen PlayReady-Angeboten oder nicht im Abo enthaltene Sender bleiben außerhalb des Lineups.
- **HDHomeRun-Emulation** mit `discover.json`, `lineup.json`, `lineup.xml`, `lineup_status.json`, `device.xml` und Tuner-Status.
- **Einstellbare Tuner-Anzahl** von 1 bis 16. Die Grenze wird serverseitig durchgesetzt: Sind alle Tuner belegt, antwortet die Bridge mit HTTP 503. Laufende Streams werden beim Verringern der Anzahl nicht getrennt.
- **MPEG-TS-Streaming** über FFmpeg (Remux, kein Neukodieren der Zattoo-Streams; Widevine-CENC wird beim Remuxen mit den ermittelten Schlüsseln entschlüsselt). Clients erhalten einen klassischen `video/mp2t`-Stream unter `/auto/v<GuideNumber>`.
- **EPG als XMLTV** unter `/epg.xml` und `/epg.xml.gz`, inklusive korrekter Sommer-/Winterzeit-Offsets, Genres/Kategorien, Episodeninformationen, Bildern und Altersfreigaben, soweit Zattoo sie liefert.
- **EPG-Cache** mit automatischer Aktualisierung in 5-Stunden-Fenstern. Bei Teilausfällen bleiben vorhandene Daten erhalten.
- **M3U-Playlist** unter `/playlist.m3u` (inkl. `tvg-name`/`tvg-logo`) als Alternative für IPTV-Clients oder Tvheadend.
- **Qualität pro Sender:** Optional lässt sich in der Senderliste für einzelne Sender HD, SD oder die beste Qualität erzwingen – unabhängig von der globalen Einstellung.
- **Stream-Selbsttest in der Oberfläche:** Pro Sender testet die Bridge Auflösung und FFmpeg-Start kurz an und zeigt Stream-Typ, Dauer und ersten Datenblock (belegt dafür kurz einen Tuner).
- **Statistik-Dashboard:** Eigener Menüpunkt „Statistik“ mit Laufzeit, Streams gesamt/aktiv, Neustarts, übertragener Datenmenge, aktueller/Peak-Bandbreite, Bandbreiten- und Tuner-Verlauf der letzten Stunde als Diagramm, Top-Sendern, Tageswerten der letzten 30 Tage, System-/Quelleninfos inkl. Prozess-CPU-Auslastung (aktuell/Peak), Log-Level-Zählern und letzten Warnungen/Fehlern. Lifetime-Werte werden in `data/stats.json` persistiert.
- **Diagnose & Betrieb:** Optionaler Token-Schutz nur für `/api/*`, Rate-Limit für Anmeldeversuche, rotierende Logdatei mit Download, `/metrics` für Prometheus, Backup/Restore der Einstellungen ohne Geheimnisse, automatische `config.json`-Migrationen und optionale HDHomeRun-UDP-Discovery.
- **Stream-Stabilität:** Bricht FFmpeg mitten im Stream ab oder liefert es länger keine neuen Daten mehr (Stall-Watchdog, standardmäßig 20 s), löst die Bridge die Quelle neu auf und startet den Stream mit fortlaufendem MPEG-TS-Zeitstempel und Diskontinuitäts-Kennzeichnung neu – Spieler wiederholen so keine kurzen Abschnitte. Der erste Neustart erfolgt nach 250 ms, danach mit Backoff (1–30 s); nach 5 schnellen Fehlschlägen endet der Stream, damit der Client sauber neu verbindet. Restarts und Fehler erscheinen in `/api/status`.
- **Live-DASH-Proxy:** Live-DASH-Streams (MagentaTV/Zattoo) laufen über einen lokalen Proxy mit statischem, verankertem Manifest und erweitertem Segmentfenster. Init-Segmente werden gecacht. Noch nicht verfügbare Segmente werden wiederholt angefragt; verfügbare Segmente werden **sofort ohne zusätzliche Byte-Bremse** ausgeliefert. Separate Bremsen für Audio und Video addierten sich beim sequenziellen Lesen und verursachten dauerhaft zu langsame Ausgabe (lokal mit E-AC3 5.1 reproduziert: 0,687× Echtzeit trotz lückenloser Zeitstempel). FFmpeg liest Proxy-Quellen ohne `-re`. Nach Ende des Fensters wird die Quelle erneut aufgelöst; unterbrechungsfreie Übergänge sind damit nicht garantiert. Provider-Header (z. B. MagentaTV `CID`) setzt der Proxy bei allen Upstream-Abrufen; HLS behält `seg_max_retry=20` und `-re`.
- **Audio-Kompatibilität:** E-AC3/AC3-Audio (MagentaTV, 5.1) wird beim Remuxen zu **AAC stereo** transkodiert (Video bleibt `copy`), damit Jellyfin Web/Chrome und andere Browser Ton abspielen. AAC-Quellen werden unverändert durchgereicht.
- **HDHomeRun-Emulation:** `discover.json` meldet ein nicht-transkodierendes Modell (`HDHR5-2US`, kein „HDTC“/EXTEND). Bereits laufendes Jellyfin kann das alte Modell noch gespeichert haben und `?transcode=heavy` anfragen. Die Bridge liefert auch dann H.264/AAC; der Segmentgeschwindigkeits-Fix benötigt keinen Jellyfin-Neustart. Ein späterer Neustart kann den Modell-Cache aktualisieren.
- Schwere Arbeiten (XMLTV-Erzeugung, gzip, EPG-Cache) laufen asynchron mit Event-Loop-Yields bzw. im libuv-Threadpool.
- **Deutsche Weboberfläche** für Übersicht, Sender, EPG, HDHomeRun und Einstellungen – responsive, ohne externe CDN-Abhängigkeiten.
- **Demo-Modus** mit synthetischen Sendern, EPG und Teststream, um Oberfläche und Endpunkte ohne Zattoo-Konto auszuprobieren.
- **Sicherheit**: Zugangsdaten werden lokal mit AES-256-GCM verschlüsselt, Passwörter und Cookies verlassen den Server nicht, Logs redigieren URLs und Tokens.

## So funktioniert es

```text
Zattoo-Web-API
   │  Login / Session / Sender / Guide / klare HLS-URL
   ▼
Zattoo Bridge (Node.js)
   ├─ Senderverwaltung + Qualitätsauswahl (HD → SD-Fallback, DRM-Sender über Widevine/FairPlay-HLS)
   ├─ EPG-Cache + XMLTV-Generator
   ├─ Tuner-Manager (1–16 gleichzeitige Streams)
   ├─ Widevine-Helfer (pywidevine + L3-CDM) ──► CENC-/cbcs-Schlüssel
   ├─ FairPlay-Playlist-Proxy (entfernt skd://-Key-Zeilen) ──► 1080p-HLS
   └─ FFmpeg: HLS/DASH-Quelle (ggf. entschlüsselt) ──► MPEG-TS
                                           │
              HDHomeRun-Clients / Medienserver
              (/discover.json, /lineup.json, /auto/v…)
```

Die Login- und Watch-Reihenfolge orientiert sich an der beobachteten Zattoo-Web-API, wie sie auch in Telerising API, `pvr.zattoo` und `Emby.Zattoo` genutzt wird. Die Anwendung ist eine unabhängige Neuimplementierung in TypeScript.

## Voraussetzungen

- **Node.js 22 oder neuer**
- **FFmpeg** im `PATH` (oder alternativ der vollständige Pfad in den Einstellungen)
- Für DRM-Sender in HD: **Python 3** mit `pywidevine` (`pip install pywidevine`) und eine Widevine-L3-CDM-Gerätedatei unter `data/widevine.wvd` (oder per `TVPROXY_WIDEVINE_DEVICE`). Ohne CDM werden DRM-Sender nur über den klaren, meist niedriger aufgelösten HLS-/DASH-Stream durchgereicht.
- Ein gültiges **Zattoo-Abo** mit Zugang zu den gewünschten Sendern
- Der Medienserver sollte die Bridge im lokalen Netzwerk erreichen können
- Windows, Linux oder macOS; alternativ Docker

## Schnellstart unter Windows

Im Projektordner:

```powershell
.\start.ps1
```

Falls die Ausführung von PowerShell-Skripten blockiert ist:

```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

Danach **http://localhost:8300** öffnen.

Zum Ausprobieren ohne Zattoo-Konto:

```powershell
.\start.ps1 -Demo
```

Das Skript installiert bei Bedarf die Abhängigkeiten, baut die Anwendung, legt beim ersten Start eine `.env` aus `.env.example` an und startet den Server.

## Schnellstart unter Linux/macOS

```bash
chmod +x start.sh
./start.sh
# Demo:
./start.sh --demo
```

## Docker

```bash
docker compose up -d --build
docker compose logs -f
```

Die Oberfläche läuft anschließend unter `http://localhost:8300`. Die Daten liegen im lokalen Ordner `./data` (Konfiguration, verschlüsselte Zugangsdaten, Sender- und EPG-Cache).

Fertige Images werden per GitHub Actions nach `ghcr.io/gottschalkfelix4-source/zattoo-hdhomerun-bridge:latest` veröffentlicht (linux/amd64 und linux/arm64):

```bash
docker run -d --name zattoo-hdhomerun-bridge --restart unless-stopped -p 8300:8300 -v ./data:/app/data -e TZ=Europe/Berlin ghcr.io/gottschalkfelix4-source/zattoo-hdhomerun-bridge:latest
```

Für DRM-Sender in HD (Widevine bzw. 1080p-FairPlay-HLS) muss die Widevine-L3-CDM-Datei als `widevine.wvd` im Datenordner liegen (im Container `/app/data/widevine.wvd`). Der Pfad lässt sich über `TVPROXY_WIDEVINE_DEVICE` ändern.

### Unraid

Es gibt ein einziges Dockerman-Template ([`unraid/bridge.xml`](unraid/bridge.xml)) für Zattoo, MagentaTV 2.0 und den Demo-Modus. Die Quelle wird in der Weboberfläche gewählt und kann ohne Neustart gewechselt werden; `TVPROXY_SOURCE` ist nur der Startwert beim allerersten Start:

```text
https://raw.githubusercontent.com/gottschalkfelix4-source/zattoo-bridge/main/unraid/bridge.xml
```

`widevine.wvd` im App-Daten-Ordner ablegen. Die Container laufen als `99:100` (Unraid `nobody:users`).

Alternativ das Template per Einzeiler direkt in den Unraid-Template-Ordner legen (danach erscheint es unter **Docker → Container hinzufügen → Benutzerdefinierte Vorlagen**):

```bash
mkdir -p /boot/config/plugins/dockerMan/templates-user
curl -fsSL https://raw.githubusercontent.com/gottschalkfelix4-source/zattoo-bridge/main/unraid/bridge.xml -o /boot/config/plugins/dockerMan/templates-user/hdhomerun-bridge.xml
```

> **Wichtig bei Docker:** Öffne die Oberfläche für die Einrichtung über die LAN-IP des Hosts (z. B. `http://192.168.1.20:8300`) oder setze in den Einstellungen die **Öffentliche Basis-URL**, damit Lineup und XMLTV die für den Medienserver erreichbare Adresse enthalten. Im Container wird die automatische LAN-IP-Erkennung bewusst nicht verwendet.

Zugangsdaten können in `docker-compose.yml` als Umgebungsvariablen hinterlegt werden:

```yaml
environment:
  - TVPROXY_ZATTOO_EMAIL=deine@mail.de
  - TVPROXY_ZATTOO_PASSWORD=dein-passwort
```

Für den Demo-Modus in Docker: `TVPROXY_SOURCE=demo` setzen.

## Quelle wählen: Zattoo, MagentaTV oder Demo

Es gibt ein einziges Projekt und ein einziges Docker-Image. Die Quelle wird in der Weboberfläche (**Einstellungen → Quelle**) gewählt und lässt sich **ohne Neustart** wechseln. Gespeicherte Anmeldungen und Caches bleiben je Quelle erhalten; laufende Streams werden beim Wechsel beendet. `TVPROXY_SOURCE` (`zattoo`, `magenta` oder `demo`) ist nur der Startwert beim allerersten Start – danach gewinnt die in `config.json` gespeicherte Wahl.

- **Zattoo:** Anmeldung mit E-Mail/Benutzername und Passwort über die Web-API (siehe unten). Zugangsdaten werden lokal verschlüsselt gespeichert.
- **MagentaTV 2.0:** Anmeldung über den offiziellen Telekom-Geräte-Login: In den Einstellungen → Konto auf **Mit Telekom-Gerätecode anmelden** klicken, im geöffneten Fenster bei `telekom.de/tv-login` mit dem Telekom-Konto anmelden und den 8-stelligen Code bestätigen. Es wird kein Passwort in der Bridge gespeichert. Nach erfolgreicher Bestätigung wird die MagentaTV-Sitzung verschlüsselt in `magenta-session.enc` gespeichert, sodass Neustarts und Quellenwechsel ohne erneuten Login funktionieren. Senderliste, Streams (DASH) und EPG laufen über die MagentaTV-2.0-/thePlatform-APIs; die Streams sind Widevine-geschützt und werden mit `widevine.wvd` / `pywidevine` entschlüsselt. Für die **Mediathek/VOD** wird die bereits angemeldete MagentaTV-Session verwendet; die VOD-Tokens werden in `magenta-vod-session.enc` gespeichert. Falls keine Live-TV-Session verfügbar ist, kann der Telekom-Web-Login mit E-Mail/Passwort verwendet werden; die Zugangsdaten liegen verschlüsselt in `credentials-magenta.enc`.
- **Demo:** Synthetische Sender, EPG und Teststream zum Ausprobieren ohne Konto.

## Manuell starten

```bash
npm install
npm run build
npm start
# Entwicklung mit automatischem Neuladen:
npm run dev
```

## Erste Schritte in der Oberfläche

1. **Einstellungen → Quelle**: Zattoo, MagentaTV oder Demo wählen (ohne Neustart wechselbar). Dann im Konto anmelden: Zattoo mit E-Mail/Benutzername und Passwort, MagentaTV per Telekom-Gerätecode. Die Anwendung baut die Sitzung auf, lädt die Senderliste und startet den ersten EPG-Import im Hintergrund.
2. **Sender**: Prüfen, welche Sender im Abo freigeschaltet und frei empfangbar sind. Nicht benötigte Sender deaktivieren. Die HDHomeRun-`GuideNumber` bleibt dabei stabil.
3. **HDHomeRun**: Tuner-Anzahl und Gerätenamen festlegen. Die angezeigte Geräteadresse sowie die XMLTV-Adresse werden für den Medienserver verwendet.
4. **EPG & XMLTV**: Fortschritt und Abdeckung prüfen; die XMLTV-URL in den Medienserver eintragen.
5. **Medienserver**: HDHomeRun-Gerät mit der Geräteadresse hinzufügen und den XMLTV-Programmführer verknüpfen.

### Zugangsdaten

Die Zugangsdaten werden in `data/credentials.enc` verschlüsselt abgelegt. Der Schlüssel liegt standardmäßig in `data/master.key` oder kann über `TVPROXY_MASTER_KEY` vorgegeben werden. Wer die App auf einem Server betreibt, sollte die Zugangsdaten bevorzugt über `TVPROXY_ZATTOO_EMAIL` und `TVPROXY_ZATTOO_PASSWORD` setzen und die Dateirechte des Datenordners einschränken.

Konten mit Zwei-Faktor-Anmeldung werden derzeit nicht unterstützt.

## Medienserver einrichten

### Adressen

| Zweck | Adresse |
|---|---|
| HDHomeRun-Gerät (Basis-URL) | `http://<SERVER-IP>:8300` |
| Discovery | `http://<SERVER-IP>:8300/discover.json` |
| Senderliste (JSON) | `http://<SERVER-IP>:8300/lineup.json` |
| Senderliste (XML) | `http://<SERVER-IP>:8300/lineup.xml` |
| XMLTV | `http://<SERVER-IP>:8300/epg.xml` |
| XMLTV gzip | `http://<SERVER-IP>:8300/epg.xml.gz` |
| M3U-Playlist | `http://<SERVER-IP>:8300/playlist.m3u` |
| Tuner-Status | `http://<SERVER-IP>:8300/tuner0/status` |
| Healthcheck | `http://<SERVER-IP>:8300/healthz` |

Die Oberfläche zeigt die passenden Adressen mit der erkannten LAN-IP an. Über **Einstellungen → Öffentliche Basis-URL** kann eine feste Adresse (z. B. für einen Reverse-Proxy) vorgegeben werden.

> Optional kann die HDHomeRun-UDP-Discovery (Port 65001) mit `TVPROXY_DISCOVERY=1` aktiviert werden; in Docker/Unraid muss dafür zusätzlich UDP-Port 65001 veröffentlicht werden. Manche Clients erwarten HTTP auf Port 80 – falls die automatische Erkennung nicht greift, füge die Bridge **manuell per Adresse/URL** (inklusive Port 8300) hinzu.

### Jellyfin

1. **Admin-Panel → Live TV → Tuner-Geräte → +**.
2. Als Tuner-Typ **HDHomeRun** wählen (manuelle Einrichtung, falls keine automatische Erkennung stattfindet).
3. Als **Tuner IP Address** die Geräteadresse inklusive Port eintragen, z. B. `http://192.168.1.20:8300` (Jellyfin erwartet an dieser Stelle eine URL).
4. **TV Guide Data Providers → + → XMLTV** und die XMLTV-URL eintragen.
5. Guide aktualisieren und die Sender unter **Map Channels** zuordnen, falls sie nicht automatisch zugeordnet wurden.
6. **MagentaTV Mediathek:** Auf der Seite **Mediathek** den Telekom-Web-Login durchführen und **Jellyfin exportieren** wählen. Die Bridge erzeugt `data/jellyfin/Magenta Mediathek` mit zwei Oberordnern: **Filme** und **Serien**. Darin liegen STRM-Dateien, NFO-Metadaten sowie Serien/Staffeln/Episoden. Der automatische Sync läuft bei aktiver MagentaTV-Quelle periodisch; standardmäßig alle 60 Minuten und kann über `TVPROXY_VOD_SYNC_INTERVAL_MINUTES` (5–1440 Minuten) angepasst werden. Nach jedem erfolgreichen Export werden veraltete STRM-/NFO-Dateien und leere Serien-/Staffelordner entfernt. Einzeltitel, deren Telekom-Detail-Endpunkt HTTP 400/404 liefert, werden übersprungen; fehlende Anmeldungen bleiben als Fehler sichtbar. In Jellyfin diesen Ordner als separate Mediathek/Bibliothek einbinden und die Bibliothek neu scannen. Die STRM-Dateien verweisen auf `/stream/vod/...`; Widevine-DASH wird über FFmpeg entschlüsselt. Der Datenordner muss für Jellyfin auf dem Unraid-Server mounted werden; für die STRM-Adressen auf Unraid die **Öffentliche Basis-URL** auf `http://<UNRAID-IP>:8300` setzen.

### Emby

1. **Live TV → Tuner-Geräte → Hinzufügen → HDHomeRun**.
2. Die Geräteadresse inklusive Port eintragen.
3. Unter den Guide-Anbietern **XMLTV** hinzufügen und die XMLTV-URL eintragen.
4. Guide aktualisieren und Sender bei Bedarf manuell zuordnen.

### Plex

1. **Einstellungen → Live TV & DVR → Gerät einrichten → HDHomeRun**.
2. Die Bridge mit Host/IP und Port hinzufügen. Die gemeldete Tuner-Anzahl wird aus `discover.json` übernommen.
3. Plex nutzt standardmäßig seinen eigenen Guide. Ob deine Plex-Version eine XMLTV-Quelle direkt anbietet, hängt von Version und Region ab. Falls nicht, kannst du den Plex-eigenen Guide verwenden oder die XMLTV-Datei über eine XMLTV-fähige DVR-Lösung (z. B. Tvheadend) einbinden.

### Tvheadend

Da keine UDP-Erkennung stattfindet, ist der direkte Weg über M3U und XMLTV am zuverlässigsten:

- Unter **Configuration → DVB Inputs → Networks** ein **IPTV Automatic Network** anlegen und die M3U-URL als Playlist-URL eintragen. Die Streams darin zeigen auf `/auto/v…`.
- Unter **Configuration → Channel/EPG → EPG Grabber Modules** einen XMLTV-Grabber mit der XMLTV-URL bzw. der heruntergeladenen `epg.xml` konfigurieren.
- Die XMLTV-Channel-IDs entsprechen den `tvg-id`-Werten der M3U-Playlist.

### Weitere Clients

VLC, Kodi oder andere IPTV-Clients können die M3U-Playlist sowie die XMLTV-URL direkt verwenden. Für HDHomeRun-kompatible Clients sind `/discover.json` und `/lineup.json` relevant.

## Konfiguration

### In der Oberfläche

| Einstellung | Bedeutung |
|---|---|
| Bevorzugte Bildqualität | **HD bevorzugen** (Standard, mit SD-Fallback), **SD bevorzugen** oder **Beste verfügbare Qualität** (inkl. UHD, falls mit klarem Stream-Typ verfügbar); pro Sender in der Senderliste überschreibbar |
| Tuner-Anzahl | 1–16 gleichzeitige Streams; wird an HDHomeRun-Clients gemeldet und durchgesetzt |
| EPG-Tiefe | 1–14 Tage in die Zukunft |
| Vergangenheit | 0–48 Stunden rückwirkend |
| Aktualisierungsintervalle | Senderliste (5–1440 Min.), EPG (10–1440 Min.) |
| Zeitzone | Bestimmt die XMLTV-Zeitstempel inklusive Sommer-/Winterzeit |
| Stream-Start-Timeout | 5–90 Sekunden Wartezeit auf die ersten FFmpeg-Daten |
| Stall-Timeout | 5–120 Sekunden ohne neue Stream-Daten, bis der Watchdog den Stream neu startet (Standard: 20 s) |
| FFmpeg-Pfad | Executable oder vollständiger Pfad |
| Zattoo-Provider-URL | Standard `https://zattoo.com`; nur für Whitelabel-Anbieter ändern |
| Öffentliche Basis-URL | Optional, z. B. `http://192.168.1.20:8300` oder Reverse-Proxy-Adresse |
| Gerätename | Anzeigename in HDHomeRun-Clients |

### Umgebungsvariablen

| Variable | Standard | Beschreibung |
|---|---|---|
| `PORT` | `8300` | HTTP-Port |
| `HOST` | `0.0.0.0` | Bind-Adresse |
| `TVPROXY_DATA_DIR` | `./data` | Datenverzeichnis |
| `TVPROXY_SOURCE` | `zattoo` | Startwert der Quelle (`zattoo`, `magenta`, `demo`); in der Oberfläche danach ohne Neustart wechselbar |
| `TVPROXY_TRUST_PROXY` | – | `1` vertraut auf `X-Forwarded-Proto`/`Host` eines Reverse-Proxys |
| `TVPROXY_API_TOKEN` | – | Optionaler Token-Schutz nur für `/api/*` (Header `X-API-Token` oder `Authorization: Bearer …`); HDHomeRun/XMLTV/M3U bleiben offen |
| `TVPROXY_ALLOWED_HOSTS` | – | Optional: kommagetrennte Host-Header (Host oder Host:Port), die in generierten URLs übernommen werden dürfen; fremde Hosts fallen auf `localhost`/öffentliche Basis-URL zurück |
| `TVPROXY_DISCOVERY` | – | `1` aktiviert HDHomeRun-UDP-Discovery auf Port 65001 (Antwort enthält Device-ID, Tuner-Anzahl und Basis-URL) |
| `TVPROXY_DISCOVERY_PORT` | `65001` | Abweichender UDP-Port für die Discovery |
| `TVPROXY_LOG_FILE` | `tvproxy.log` | Logdatei im Datenordner (max. 2 MB, eine `.1`-Sicherung); `0` deaktiviert die Datei |
| `TVPROXY_DASH_PROXY` | aktiv | `0` deaktiviert den lokalen Live-DASH-Proxy (Fallback: Original-Manifest mit `-re`) |
| `TVPROXY_ZATTOO_EMAIL` | – | Zattoo-Login aus der Umgebung |
| `TVPROXY_ZATTOO_PASSWORD` | – | Zattoo-Passwort aus der Umgebung |
| `TVPROXY_MASTER_KEY` | – | Optionaler Schlüssel für die Credential-Verschlüsselung (Hex, Base64 oder Passphrase) |
| `FFMPEG_PATH` | `ffmpeg` | FFmpeg-Pfad als Startwert für die Konfiguration |
| `ZATTOO_APP_VERSION` | `3.2120.1` | Web-App-Version für den Session-`hello`-Aufruf |
| `TVPROXY_WIDEVINE_DEVICE` | `widevine.wvd` | Pfad zur Widevine-L3-CDM-Gerätedatei (`.wvd`), relativ zum Datenordner oder absolut |
| `TVPROXY_PYTHON` | `python` (Windows) / `python3` | Python-Executable für den Widevine-Helfer (`pywidevine` muss installiert sein) |
| `TVPROXY_LOG_LEVEL` | `info` | `debug`, `info`, `warn` oder `error` |
| `TVPROXY_DISABLE_LAN_AUTODETECT` | – | `1` deaktiviert das Ersetzen von `localhost` durch die erkannte LAN-IP in angezeigten URLs (im Docker-Image standardmäßig gesetzt) |
| `TZ` | System | Zeitzone für Logs (die XMLTV-Zeitzone wird separat in der Oberfläche gesetzt) |

## HDHomeRun- und Bridge-Endpunkte

### HDHomeRun-kompatibel

- `GET /discover.json` – Gerät, Firmware, `TunerCount`, `LineupURL`
- `GET /lineup_status.json` – Scan-Status (Kabelquelle)
- `GET /lineup.json` – Sender mit `GuideNumber`, `GuideName`, `URL`, `HD`
- `GET /lineup.xml` – Senderliste im älteren XML-Format
- `GET /device.xml` – UPnP-Gerätebeschreibung
- `GET /tuner<n>/status` – Status des Tuners `n` (0-basiert)
- `GET /tuner<n>/vchannel` – aktuell getunter Sender
- `GET /auto/v<GuideNumber>` – MPEG-TS-Stream (die URL aus `lineup.json`)
- `GET /stream/<cid-oder-GuideNumber>` – alternativer Stream-Aufruf
- `HEAD /auto/v<GuideNumber>` – Existenzprüfung ohne Tuner-Belegung

### Weitere Endpunkte

- `GET /epg.xml` (Aliase `/xmltv.xml`, `/guide.xml`) – XMLTV
- `GET /epg.xml.gz` (Aliase `/xmltv.xml.gz`, `/guide.xml.gz`) – gzip-komprimiertes XMLTV
- `GET /playlist.m3u` – M3U-Playlist der aktivierten Sender
- `GET /healthz` – Liveness-Healthcheck
- `GET /readyz` – Readiness (200 nur, wenn Quelle verbunden und FFmpeg verfügbar ist)
- `GET /metrics` – Prometheus-Metriken (Tuner, Streams, Restarts, Bytes, Sender, EPG, Verbindung, FFmpeg)
- `/api/status`, `/api/stats`, `/api/channels`, `/api/channels/:id/test`, `/api/settings`, `/api/source`, `/api/credentials`, `/api/backup`, `/api/backup/restore`, `/api/logs`, `/api/logs/download`, `/api/epg/refresh`, `/api/tuners/:id` – Verwaltungs-API der Oberfläche

**Zugriffsschutz:** Standardmäßig sind die HDHomeRun-Endpunkte und die Verwaltungs-API nicht passwortgeschützt – betreibe die Anwendung nur in einem vertrauenswürdigen Netzwerk und veröffentliche sie nicht direkt im Internet. Mit `TVPROXY_API_TOKEN` lässt sich die Verwaltungs-API (`/api/*`) per Token (Header `X-API-Token` oder `Authorization: Bearer …`) schützen; die Oberfläche fragt das Token dann beim ersten Zugriff ab. Fehlgeschlagene Token-Versuche werden pro Client-IP begrenzt (10 in 5 Minuten). HDHomeRun-, XMLTV-, M3U-, Health- und Metrics-Endpunkte bleiben für Medienserver offen. Anmelde- und OTP-Aufrufe sind zusätzlich auf 12 Versuche pro 5 Minuten begrenzt. Für Fernzugriff weiterhin einen Reverse-Proxy mit TLS verwenden.

## Senderauswahl und DRM

Die Auswahl erfolgt aus Qualitäten, die Zattoo für den angemeldeten Account als `available` meldet und die einen abspielbaren Stream-Typ anbieten.

- Bevorzugte Qualität wird nach der Einstellung sortiert; HD hat standardmäßig Vorrang vor SD.
- Qualitäten, die Zattoo als `drm_required` markiert, werden über **`dash_widevine`** abgespielt. Der Widevine-Helfer (`scripts/widevine-keys.py`) holt mit `pywidevine` und der CDM-Datei `data/widevine.wvd` die Inhaltsschlüssel von Zattoos Lizenz-URL. FFmpeg entschlüsselt den CENC-DASH-Stream damit direkt beim Remuxen.
- Begrenzt Zattoo den Widevine-Stream wegen der DRM-/HDCP-Anforderungen auf 720p (`drm_limit_applied`, z. B. RTL, VOX, ntv, Super RTL, Nitro), schaltet die Bridge automatisch auf den **FairPlay-HLS-Stream `hls7_fairplay`** um. Dieser enthält **1920×1080 bei 50 fps und 8 Mbit/s**, ist cbcs/SAMPLE-AES-verschlüsselt und nutzt dieselben KIDs und Inhaltsschlüssel wie der Widevine-Stream. Ein lokaler Playlist-Proxy entfernt die FairPlay-`skd://`-Key-Zeilen, FFmpeg entschlüsselt die cbcs-Segmente mit den Widevine-Schlüsseln – ein Apple-FairPlay-Zertifikat oder SPC/CKC ist nicht nötig.
- Ist kein CDM eingerichtet, Widevine nicht verfügbar oder scheitert die Lizenzabfrage, fällt die Bridge automatisch auf den klaren **HLS7-/HLS-/DASH-Stream** zurück. In der Oberfläche sind DRM-Sender mit **DRM** gekennzeichnet; der Hinweis zeigt den verwendeten Weg.
- Ist HD DRM-geschützt und wird SD bevorzugt, wird der **SD-Stream** genutzt und als **SD-Fallback** gekennzeichnet.
- Bietet eine Qualität ausschließlich PlayReady (`dash_playready`) ohne Widevine-, FairPlay-cbcs- oder klaren Stream, wird sie nicht verwendet.
- Radioangebote werden nicht als TV-Tuner bereitgestellt.
- `dash_widevine` und `hls7_fairplay` werden nur mit vorheriger Lizenzabfrage über die von Zattoo gelieferte `license_url` verwendet. `dash_playready` und Lizenz-URLs anderer DRM-Systeme werden nie angefordert. Liefert Zattoo auf eine klare Anfrage nur Streams mit Lizenz-URL, wird der Stream ohne Entschlüsselung abgelehnt.

Welche Sender verfügbar sind, hängt von Abo, Land und den aktuellen Zattoo-Rechten ab. Das ist keine Umgehung von Geo- oder DRM-Beschränkungen.

## EPG und XMLTV

- Der Guide wird in **5-Stunden-Fenstern** geladen (angelehnt an beobachtete Referenzimplementierungen), um stabile Antworten zu erhalten.
- Alle Sendungen werden dedupliziert, nach Startzeit sortiert und für die aktivierten Sender in XMLTV geschrieben.
- Zeiten werden in der konfigurierten Zeitzone mit dem korrekten Offset ausgegeben, z. B. `20260701200000 +0200`.
- Channel-ID ist die stabile Zattoo-`cid`; der Anzeigename entspricht dem gewählten Sender (z. B. „Das Erste HD“).
- Bei einem fehlgeschlagenen Zeitfenster bleiben vorhandene Einträge für diesen Bereich erhalten; die Oberfläche weist auf eine unvollständige Aktualisierung hin.
- Beschreibungen werden übernommen, wenn Zattoo sie direkt im Guide liefert. Eine zusätzliche Anreicherung über den separaten `power_details`-Endpunkt ist nicht implementiert.

XMLTV-Beispiel:

```xml
<tv generator-info-name="Zattoo HDHomeRun Bridge" source-info-name="Zattoo" date="20261227">
  <channel id="ard">
    <display-name lang="de">Das Erste HD</display-name>
    <icon src="https://images.zattic.com/logos/…/white/84x48.png"/>
  </channel>
  <programme start="20261227130000 +0100" stop="20261227133000 +0100" channel="ard">
    <title lang="de">Tagesschau</title>
    <sub-title lang="de">Nachrichten aus aller Welt</sub-title>
    <category lang="de">Nachrichten</category>
  </programme>
</tv>
```

## Sicherheit und Datenschutz

- **Verschlüsselung:** Zugangsdaten werden mit AES-256-GCM verschlüsselt (`data/credentials.enc`). Der Schlüssel liegt in `data/master.key` (Dateirechte 0600, soweit das Betriebssystem dies unterstützt) oder kommt aus `TVPROXY_MASTER_KEY`. Hex- und Base64-Schlüssel werden direkt verwendet; Klartext-Passphrasen werden per scrypt abgeleitet (der frühere SHA-256-Schlüssel bleibt nur zum Entschlüsseln bestehender Dateien erhalten).
- **Logdatei:** Logs werden zusätzlich rotierend in `data/tvproxy.log` geschrieben (max. 2 MB, eine Sicherung) und können in der Oberfläche heruntergeladen werden; URLs und Tokens werden dabei weiterhin redigiert.
- **Widevine-CDM:** `data/widevine.wvd` enthält die Geräteidentität (Client-ID und privaten Schlüssel) des Widevine-L3-CDM. Sie bleibt lokal, wird nie an Clients ausgeliefert und sollte nicht öffentlich geteilt werden. Lizenz-URLs werden nicht geloggt.
- **Kein Schlüssel-Backup?** Geht `master.key` verloren, kann `credentials.enc` nicht entschlüsselt werden. Zugangsdaten müssen dann neu eingegeben werden.
- **Kein Passwort im Browser:** Die API liefert nur E-Mail und Quelle (`stored`/`environment`) zurück. Das Passwortfeld ist immer leer.
- **Cookies** der Zattoo-Sitzung bleiben ausschließlich im Speicher des Servers und werden nicht persistiert.
- **Logs** redigieren URLs, Cookie-/Token-Werte und typische Geheimnis-Muster. Fehlermeldungen an Clients enthalten keine Stacktraces.
- **Stream-URLs:** Signierte Zattoo-URLs werden nicht geloggt, stehen aber – wie bei FFmpeg-Client-Implementierungen üblich – in der Prozessargumentliste des FFmpeg-Prozesses. Auf Mehrbenutzersystemen können lokale Prozesslisten sie daher sichtbar machen.
- **Master-Key in der Umgebung** ist für Container/Server gegenüber einer Schlüsseldatei im Datenordner zu bevorzugen, wenn der Datenordner gesichert oder geteilt wird.

Dieses Projekt ist kein offizielles Zattoo-Produkt. Die Nutzung erfolgt auf eigene Verantwortung und im Rahmen der Zattoo-Bedingungen. Die Lizenz dieses Repositories gilt nur für den eigenen Code und gewährt keine Rechte an Diensten, Inhalten oder Marken Dritter.

## Entwicklung und Tests

```bash
npm run typecheck        # TypeScript-Prüfung
npm test                 # 117 automatisierte Tests (nur Mocks und Demo-Modus, keine echten Logins)
npm run build            # Produktions-Build nach dist/
npm run dev              # Entwicklungsserver mit Neuladen
```

Die automatisierten Tests decken ab:

- Sender- und Qualitätsauswahl inklusive Widevine-DASH für DRM-Sender, FairPlay-HLS-Upgrade bei Zattoos Widevine-DRM-Limit, klarem Stream-Fallback, Ausschluss reiner PlayReady-Angebote und SD-Fallback
- FFmpeg-Argumente inklusive CENC-Schlüsselübergabe für Widevine-DASH und cbcs-Schlüsselübergabe für FairPlay-HLS
- Zattoo-Antwort-Mapping (Sender und Guide)
- Zattoo-Protokoll mit gemocktem HTTP: Token, Hello, Login, Cookies, Re-Authentifizierung, Widevine-DASH-/FairPlay-HLS-Auflösung, klare DRM-Durchreichung und Ablehnung reiner Lizenz-Streams
- XMLTV-Erzeugung, Zeitformatierung und Escaping
- EPG-Service: 5-Stunden-Fenster, Cache, Teilausfälle und Neustart
- Tuner-Limitierung und Änderung der Tuner-Anzahl
- Verschlüsselung der Zugangsdaten
- End-to-End im Demo-Modus: HDHomeRun-Endpunkte, Lineup, XMLTV plain/gzip, M3U, Sender-Toggles, Tuner-Anzahl, echte FFmpeg-MPEG-TS-Streams und Trennen über die API
- Quellenwechsel zur Laufzeit, Config-Migration und -Serialisierung, Qualitäts-Override pro Sender, Stream-Selbsttest, Backup/Restore, API-Token/Rate-Limit, Host-Allowlist, Logdatei/Download, Prometheus-Metriken und HDHomeRun-Discovery-Pakete

Die Tests im Demo-Modus verwenden echtes FFmpeg. Der Live-Abruf von Senderliste und EPG gegen `zattoo.com` sowie Token/`hello` wurden während der Entwicklung mit der beobachteten API geprüft; ein vollständiger Live-Login mit einem kostenpflichtigen Konto ist nicht Teil der automatisierten Tests, da kein Testkonto hinterlegt ist.

### Live-DASH-Dauertest

```bash
npm run build
node scripts/verify-dash-live.mjs 180
```

Benötigt `ffmpeg` und `ffprobe` im PATH (alternativ `FFMPEG_BIN`/`FFPROBE_BIN`).
Der Test erzeugt lokal ein synthetisches 50-fps-Testbild mit stummem E-AC3-5.1-Ton.
Ein lokaler HTTP-Server veröffentlicht Segmente im Live-Takt, darunter ein verspätetes
Segment. Die Bridge-Ausgabe wird zugleich mit Jellyfin-ähnlichen FFmpeg-Argumenten
in HLS remuxt. Geprüft werden Dauergeschwindigkeit nach der Startphase, eindeutige
Zeitstempel, Paketlücken, AAC stereo und HLS-Dauer. Konten oder Provider werden
nicht kontaktiert. Ein optionaler zweiter Parameter legt den Ausgabeordner fest;
`result.json` enthält Messwerte und Segmentabrufe. Dies ersetzt keinen
Wiedergabetest im tatsächlichen Jellyfin-Webclient.

### Oberflächen-Tests und Screenshots

Zuerst den Demo-Server auf Port 8310 starten:

```powershell
$env:TVPROXY_SOURCE='demo'; $env:PORT='8310'; $env:HOST='127.0.0.1'; npm run dev
```

In einem zweiten Terminal:

```bash
npm run test:ui          # Browser-Interaktionen (Sender, Filter, Tuner, Gerätename, Qualität, Kopieren, EPG, Stream-Stopp)
npm run screenshots      # Screenshots in docs/screenshots/
```

Die Skripte benötigen ein installiertes Google Chrome (`CHROME_PATH` kann überschrieben werden) und `playwright-core`. Der Demo-Server sollte dabei auf `http://127.0.0.1:8310` laufen (`UI_BASE_URL` überschreibt die Adresse).

### Projektstruktur

```text
src/
  index.ts                 Startpunkt, HTTP-Server, Shutdown
  app.ts                   Express-App, Middleware, Sicherheitsheader
  runtime.ts               Scheduler, Verbindungswiederholung, Synchronisation
  config.ts                Validierte Konfiguration (zod)
  domain/                  Typen + Sender-/Qualitätsauswahl
  epg/xmltv.ts             XMLTV-Generator und Zeitformatierung
  sources/
    zattoo-client.ts       Zattoo-Web-API-Client
    zattoo-mapper.ts       Normalisierung von Sendern und Guide
    zattoo-adapter.ts      Provider-Adapter
    demo-adapter.ts        Synthetische Demo-Quelle
  services/
    channels-service.ts    Sender-Cache, GuideNumbers, Aktivierung
    epg-service.ts         EPG-Cache, 5-Stunden-Fenster, XMLTV-Cache
    stats-service.ts       Nutzungsstatistiken, Durchsatz-Verlauf, stats.json
  streaming/
    tuners.ts              Tuner-Manager
    ffmpeg.ts              FFmpeg-Start, Fehlerausgabe, erster Ausgabeblock
    stream-service.ts      HTTP-Streaming und Aufräumen
  security/secret-box.ts   AES-256-GCM + CredentialStore
  http/                    HDHomeRun-Routen, API-Routen, Basis-URL
public/                    Weboberfläche (HTML, CSS, JS, Favicon)
tests/                     Vitest-Tests
scripts/                   Browser-Interaktions- und Screenshot-Skripte
docs/screenshots/          Screenshots der Oberfläche
```

## Fehlerbehebung

| Problem | Ursache / Lösung |
|---|---|
| **Keine Sender nach der Anmeldung** | Abo-Status und Region prüfen. Sender, die nur FairPlay/PlayReady ohne Widevine- oder klaren Stream anbieten oder nicht im Abo enthalten sind, werden bewusst nicht ins Lineup aufgenommen. Die Sender-Seite zeigt die Zähler und den Grund pro Sender. |
| **Anmeldung fehlgeschlagen (HTTP 401/403)** | Zugangsdaten prüfen. Konten mit 2FA werden nicht unterstützt. Bei wiederholten Versuchen Zattoo Rate-Limits beachten und einige Minuten warten. |
| **`Zattoo ist derzeit nicht erreichbar`** | Netzwerk, DNS, Firewall oder Provider-URL prüfen. Die App benötigt ausgehend HTTPS zu `zattoo.com` bzw. dem konfigurierten Provider. |
| **Sender öffnet sich nicht / HTTP 503** | Alle Tuner belegt, Sender nicht im Abo, nur DRM-Stream-Typen verfügbar oder Zattoo liefert keine klare URL. Logs auf der Übersichtsseite prüfen. |
| **FFmpeg nicht gefunden** | FFmpeg installieren bzw. Pfad in den Einstellungen setzen. `FFMPEG_PATH` kann als Startwert dienen. |
| **DRM-Sender nur in niedriger Auflösung (z. B. 768×432)** | Der Widevine-CDM fehlt oder die Lizenzabfrage schlägt fehl; die Bridge nutzt dann den klaren HLS7-Stream. `data/widevine.wvd` prüfen, `pip install pywidevine` ausführen, `TVPROXY_PYTHON` setzen und die Logs auf `widevine`-/`fairplay`-Meldungen prüfen. |
| **RTL/VOX nur 1280×720 statt 1920×1080** | Zattoo begrenzt den Widevine-Stream per `drm_limit_applied`. Die Bridge versucht dann automatisch das FairPlay-HLS-Upgrade (`hls7_fairplay`); die Logs zeigen `FairPlay-HLS (1080p) … aktiviert` bei Erfolg und `FairPlay-Upgrade … fehlgeschlagen` mit Grund beim Fallback auf Widevine-DASH. |
| **Stream startet, bricht aber ab** | Zattoo-Sitzung oder URL abgelaufen, Netzwerkproblem oder Codec vom Client nicht unterstützt. Die Bridge remuxt Video (`copy`) und transkodiert nur Audio zu AAC, wenn die Quelle kein AAC ist. Logs prüfen. |
| **EPG leer oder unvollständig** | Auf der EPG-Seite aktualisieren. Bei Teilfehlern werden vorhandene Daten behalten und eine Warnung angezeigt. EPG-Tiefe und Zeitzone in den Einstellungen prüfen. |
| **HDHomeRun-Gerät wird nicht automatisch gefunden** | `TVPROXY_DISCOVERY=1` aktivieren und UDP-Port 65001 veröffentlichen; manche Clients erwarten den HTTP-Port 80. Alternativ Gerät manuell mit der angezeigten URL inklusive Port hinzufügen. |
| **Medienserver erreicht die Bridge nicht** | `HOST=0.0.0.0`, Firewall-Regel für den Port (Standard 8300) und LAN-IP prüfen. Die App darf nicht nur auf `127.0.0.1` lauschen. |
| **Port 8300 belegt** | `PORT` in `.env` ändern und die neuen URLs im Medienserver anpassen. |
| **Zattoo ändert die API** | Die Web-API ist nicht dokumentiert. Ggf. `ZATTOO_APP_VERSION` anpassen oder ein Update der Anwendung verwenden. Logs zeigen den fehlgeschlagenen Schritt, ohne Zugangsdaten oder Tokens. |
| **Zugangsdaten können nicht gespeichert werden** | Bei gesetzten `TVPROXY_ZATTOO_EMAIL`/`TVPROXY_ZATTOO_PASSWORD` verwaltet die Oberfläche keine Zugangsdaten. Variablen entfernen oder dort ändern. |
| **`credentials.enc` nicht entschlüsselbar** | `master.key` bzw. `TVPROXY_MASTER_KEY` passt nicht oder fehlt. Zugangsdaten neu eingeben. |

## Rechtliches und Grenzen

- Dies ist eine inoffizielle Integration, die nicht von Zattoo unterstützt wird. Zattoo kann API, Stream-Formate oder verfügbare Sender jederzeit ändern.
- Sender mit `drm_required` werden über ihren Widevine-DASH-Stream mit einem lokalen L3-CDM entschlüsselt; bei Zattoos Widevine-DRM-Limit wird der 1080p-FairPlay-HLS-Stream (cbcs) mit denselben Widevine-Inhaltsschlüsseln entschlüsselt. Falls kein CDM verfügbar ist, wird der klare HLS-/DASH-Stream durchgereicht. PlayReady wird nicht entschlüsselt; eine Umgehung von Jugendschutz, Geo-Restriktionen oder Gerätebeschränkungen findet nicht statt.
- Aufnahmen und timeshiftende Funktionen von Zattoo sind nicht Bestandteil dieser Anwendung.
- Die Anwendung stellt ein lokales Verwaltungs-Interface ohne Login bereit. Bitte nicht ungeschützt ins Internet stellen.
- Die Wiedergabe erfolgt in Echtzeit über FFmpeg. Die CPU-Last hängt von der Anzahl gleichzeitiger Streams und dem jeweiligen Eingabematerial ab; es wird kein Transcoding durchgeführt.
- Die angezeigten Demo-Daten und -Streams sind vollständig synthetisch und enthalten keine Zattoo-Inhalte.

## Lizenz

[MIT](LICENSE) – der Code kann frei verwendet, geändert und weitergegeben werden. Marken und Dienste Dritter (Zattoo, HDHomeRun, SiliconDust, Jellyfin, Plex, Emby, Tvheadend) gehören ihren jeweiligen Inhabern.
