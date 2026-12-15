const BASE='http://127.0.0.1:8825';
const suffix=Math.random().toString(36).slice(2,7).replace(/[0-9]/g,'x');
const username='search'+suffix;
const r=await fetch(BASE+'/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password:'multiverse-123',ageConfirmed:true})});
const cookie=r.headers.getSetCookie().find(e=>e.startsWith('mv_session=')).split(';')[0];
const created=await fetch(BASE+'/api/characters',{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify({name:'raider',species:'vaelin',origin:'verdant-frontier',background:'street-orphan',alignment:'balance',attributes:{str:4,vit:6}})});
console.log('status',created.status);
console.log(await created.text());
