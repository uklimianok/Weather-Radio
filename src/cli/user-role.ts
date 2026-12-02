// npm run user:role -- <login> <user|moderator|admin>
// The only way to create the first admin/moderator (there is no UI for it on purpose).
import { createPool } from '../server/db/pool.ts';
import { UsersRepository } from '../server/modules/users/users.repository.ts';
import type { Role } from '../shared/types.ts';

const [login, role] = process.argv.slice(2);
const roles: Role[] = ['user', 'moderator', 'admin'];

if (!login || !roles.includes(role as Role)) {
  console.log('Usage: npm run user:role -- <login> <user|moderator|admin>');
  process.exit(1);
}

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set (copy .env.example to .env)');
const db = createPool(url);
const ok = await new UsersRepository(db).setRole(login, role as Role);
console.log(ok ? `${login} is now ${role}. They need to reload the page.` : `No user with login "${login}".`);
await db.end();
process.exit(ok ? 0 : 1);
