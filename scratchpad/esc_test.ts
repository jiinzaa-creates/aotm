const sql = `ESCAPE '\\'`;
console.log('length', sql.length);
for (let i=0;i<sql.length;i++) console.log(i, JSON.stringify(sql[i]));
