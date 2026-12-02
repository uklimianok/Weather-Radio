// npm run db:migrate — the server also does this on start.
import { createPool } from '../server/db/pool.ts';
import { migrate } from '../server/db/migrate.ts';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set (copy .env.example to .env)');

const db = createPool(url);
const applied = await migrate(db, console.log);
console.log(applied.length ? `Done, ${applied.length} migration(s) applied.` : 'Database is up to date.');
await db.end();
