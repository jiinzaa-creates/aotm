import { translateSql } from '../server/sql.ts';
const sql = `SELECT u.id FROM users u WHERE ? = '' OR u.username_lower LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM characters c WHERE c.user_id = u.id AND c.name_lower LIKE ? ESCAPE '\\')`;
const t = translateSql(sql);
console.log('text:', JSON.stringify(t.text));
console.log('params:', t.params);
