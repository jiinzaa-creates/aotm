const BASE='http://127.0.0.1:8825';
async function reg(name){
  const suffix=Math.random().toString(36).slice(2,7).replace(/[0-9]/g,'x');
  const username='search'+suffix;
  const r=await fetch(BASE+'/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password:'multiverse-123',ageConfirmed:true})});
  const cookie=r.headers.getSetCookie().find(e=>e.startsWith('mv_session=')).split(';')[0];
  const created=await fetch(BASE+'/api/characters',{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify({name,species:'vaelin',origin:'verdant-frontier',background:'street-orphan',alignment:'balance',attributes:{str:4,vit:6}})});
  const payload=await created.json();
  return {cookie,username,charId:payload.state.character.id,name};
}
const player=await reg('raider');
const admin=await reg('warden');
// promote admin via db? Instead call not possible. Let's just query listPlayers as admin? Need admin role. Use sqlite update.
console.log('player',player.username,player.charId);
console.log('admin',admin.username,admin.charId);
