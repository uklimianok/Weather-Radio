// npm run feedback — the latest messages from the feedback form.
// Handy when e-mail isn't set up, or to check what was sent.
import { createPool } from '../server/db/pool.ts';
import { migrate } from '../server/db/migrate.ts';
import { FeedbackService } from '../server/modules/feedback/feedback.service.ts';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set (copy .env.example to .env)');
const db = createPool(url);
await migrate(db);
const rows = await new FeedbackService({ db, mailer: null }).latest(Number(process.argv[2]) || 20);
if (rows.length === 0) console.log('No feedback yet.');
for (const f of rows.reverse()) {
  console.log(`\n#${f.id}  ${f.createdAt.toLocaleString()}  ${f.category.toUpperCase()}  from ${f.login ?? 'a guest'}` +
    `${f.contactEmail ? ` <${f.contactEmail}>` : ''}  ${f.emailedAt ? '✉ e-mailed' : '(not e-mailed)'}`);
  console.log(f.message.replace(/^/gm, '   '));
}
await db.end();
