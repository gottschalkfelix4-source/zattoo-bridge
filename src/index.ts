import 'dotenv/config';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApplication } from './app.js';
import { Logger } from './util/logger.js';
import { APP_NAME, APP_VERSION } from './version.js';
import type { SourceKind } from './domain/types.js';

function parsePort(value: string | undefined): number {
  const port = Number(value ?? 8300);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('PORT muss eine ganze Zahl zwischen 0 und 65535 sein.');
  }
  return port;
}

async function main(): Promise<void> {
  const logger = new Logger();
  const env = process.env;
  const port = parsePort(env.PORT);
  const host = env.HOST?.trim() || '0.0.0.0';
  const dataDir = path.resolve(env.TVPROXY_DATA_DIR?.trim() || path.join(process.cwd(), 'data'));
  const requestedSource = env.TVPROXY_SOURCE?.trim().toLowerCase();
  const source: SourceKind = requestedSource === 'demo' ? 'demo' : requestedSource === 'magenta' ? 'magenta' : 'zattoo';

  const instance = await createApplication({ dataDir, source, env, logger });
  const { app, runtime } = instance;
  // Aktive Quelle kann in der Oberfläche gewechselt werden; der Startwert
  // kommt aus TVPROXY_SOURCE (nur beim allerersten Start).
  logger.info('server', `Startwert-Quelle: ${source}.`);

  const server = app.listen(port, host);
  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') logger.error('server', `Port ${port} ist bereits belegt. Bitte PORT in .env ändern.`);
    else logger.error('server', `Server konnte nicht gestartet werden: ${error.message}`);
    process.exitCode = 1;
  });

  server.on('listening', () => {
    const address = server.address() as AddressInfo | null;
    const actualPort = address?.port ?? port;
    logger.info('server', `${APP_NAME} ${APP_VERSION} ist bereit – Port ${actualPort}, Bind ${host}, Daten ${dataDir}.`);
    if (source === 'demo') logger.info('server', 'Demo-Modus aktiv: Es werden keine echten Zattoo-Daten verwendet.');
    else if (source === 'magenta') logger.info('server', 'Quelle: MagentaTV.');
    void runtime.start().catch((error) => {
      logger.error('server', `Initialisierung fehlgeschlagen: ${(error as Error).message}`);
    });
  });

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('server', `Signal ${signal} empfangen, beende Anwendung …`);
    void runtime.stop().finally(() => {
      instance.fairplay.close();
      instance.dashProxy.close();
      instance.discovery.stop();
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 4000).unref();
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error(`Start fehlgeschlagen: ${(error as Error).message}`);
  process.exit(1);
});
