const BASE='http://127.0.0.1:8825';
const suffix=Math.random().toString(36).slice(2,7).replace(/[0-9]/g,'x');
const username='search'+suffix;
const r=await fetch(BASE+'/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password:'multiverse-123',ageConfirmed:true})});
const cookie=r.headers.getSetCookie().find(e=>e.startsWith('mv_session=')).split(';')[0];
const name='raider'+suffix;
const created=await fetch(BASE+'/api/characters',{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify({name,species:'vaelin',origin:'verdant-frontier',background:'street-orphan',alignment:'balance',attributes:{str:4,vit:6}})});
console.log('status',created.status);
const text=await created.text();
console.log(text.slice(0,200));
const payload=JSON.parse(text);
// promote
const {execSync}=await import('node:child_process');
execSync(`node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('/tmp/admintest/test.db');db.exec('PRAGMA busy_timeout=5000');db.prepare(\\\"UPDATE users SET role='admin' WHERE username_lower=?\\\").run('${username.toLowerCase()}');db.close();"`);
const res=await fetch(BASE+`/api/admin/players?query=${encodeURIComponent(username)}`,{headers:{Cookie:cookie}});
console.log('list status',res.status);
console.log(await res.text());
