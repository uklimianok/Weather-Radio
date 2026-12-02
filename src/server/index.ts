import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { migrate } from './db/migrate.ts';

const config = loadConfig();
const app = await buildApp(config);

await migrate(app.db, (msg) => app.http.log.info(msg));
await app.radio.listenForMusicChanges(config.DATABASE_URL);
await app.radio.start();
await app.http.listen({ port: config.PORT, host: '0.0.0.0' });

app.http.log.info(`Weather Radio is on air → http://localhost:${config.PORT}`);

// Ctrl+C / docker stop: finish cleanly instead of being killed mid-request.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    app.http.log.info(`${signal} received, shutting down`);
    await app.close();
    process.exit(0);
  });
}
