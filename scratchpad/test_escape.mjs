import { escapeLike } from '../server/game/playersearch.ts';
const r = escapeLike('a%b_c\\d');
console.log('len', r.length);
for (let i=0;i<r.length;i++) console.log(i, JSON.stringify(r[i]));
