import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { migrate } from './db/migrate.ts';

const config = loadConfig();
const app = await buildApp(config);

try {
  await migrate(app.db, (msg) => app.http.log.info(msg));
} catch (err) {
  const code = (err as { code?: string }).code;
  const hint =
    code === '28P01'
      ? 'PostgreSQL rejected the user/password from DATABASE_URL. Is another PostgreSQL using that port?'
      : code === 'ECONNREFUSED'
        ? 'Nothing is listening at DATABASE_URL. Did you run "docker compose up -d"?'
        : code === '3D000'
          ? 'The database in DATABASE_URL does not exist.'
          : null;
  if (!hint) throw err;
  console.error(`\nCannot connect to the database: ${hint}\nDATABASE_URL = ${config.DATABASE_URL.replace(/:[^:@/]+@/, ':****@')}\n`);
  process.exit(1);
}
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
