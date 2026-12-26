import {member,finish,games,create,launch,project,act,expire,blank,reward,cost,dates,dayGame,check} from './shared.mjs'
const url=Deno.env.get('SUPABASE_URL')+'/rest/v1/'
const secret=JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')||'{}').default||Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
const keys=Object.values(JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')||'{}')).filter(x=>typeof x==='string'&&x.startsWith('sb_publishable_'))
if(!secret||!keys.length)throw Error('environment')
const hdr={apikey:secret,'content-type':'application/json',prefer:'return=representation',...(!secret.startsWith('sb_secret_')?{authorization:'Bearer '+secret}:{})}
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'apikey, content-type, authorization, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
const send=x=>Response.json(x,{headers:cors})
const hex=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('')
const code=n=>Array.from(crypto.getRandomValues(new Uint8Array(n)),b=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b%32]).join('')
const clean=s=>String(s||'').normalize('NFKC').replace(/[^\p{L}\p{N} \-]/gu,'').trim().slice(0,18)||'فارس'
async function db(path,body=null,method=body?'POST':'GET'){
 const r=await fetch(url+path,{method,headers:hdr,body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(8000)})
 if(!r.ok){const x=await r.json().catch(()=>null);if(r.status===409||x?.code==='40001')throw Error('retry');throw Error('store')}
 return r.json()
}
const profiles='lubb_k_player?',rooms='lubb_k_round?',fields='select=code,rev,data&',row=async path=>(await db(path))[0];
const ranks=(week,kind,buddies=[])=>db('rpc/lubb_k_ranks',{currentweek:week,kind,buddies})
function byId(p){return {code:p.code,name:p.data.name,avatar:p.data.avatar}}
async function main(q,req){
 const {action,token}=q,now=Date.now(),{day,week}=dates(now);
 check(typeof token==='string'&&/^[a-f0-9]{64}$/.test(token),'auth')
 const pass=await hex('kingdom-access-v1:'+token)
 if(action!=='watch'){
  const ip=(req.headers.get('x-forwarded-for')||'shared').split(',')[0].trim()
  const special=['create','register','join'].includes(action)
  const id=special?await hex('kg-net:'+ip):pass
  check(await db('rpc/lubb_gate_v1',{p_id:'kg'+id,p_limit:special?96:170,p_clean:false}),'rate')
 }
 let p=await row(profiles+fields+'pass=eq.'+pass)
 if(!p&&action==='register'){
  check(typeof q.name==='string'&&q.name.trim().length>0,'name')
  const data=blank(clean(q.name));data.friends=[]
  p=(await db(profiles+'select=code,data,rev',{code:code(9),pass,data}))[0]
 }
 const guest=!p
 if(guest){check(['join','watch','create','start','leave','move'].includes(action),'auth');p={code:'g'+pass.slice(0,24),data:blank(clean(q.name))}}
 const a=p.data,publicProfile=()=>({...a,code:p.code});
 if(['me','register','profile','friend','equip'].includes(action)){
  let changed=false;
  if(action==='profile'){check(typeof q.name==='string'&&q.name.trim(),'name');a.name=clean(q.name);changed=true}
  if(action==='friend'){
   check(typeof q.peer==='string'&&/^[A-Z2-9]{9}$/.test(q.peer)&&q.peer!==p.code,'friend')
   if(a.friends.includes(q.peer))a.friends=a.friends.filter(c=>c!==q.peer);
   else{check(a.friends.length<50&&await row(profiles+'select=code&code=eq.'+q.peer),'friend');a.friends.push(q.peer)}
   changed=true
  }
  if(action==='equip'){
   check(Number.isInteger(q.avatar)&&q.avatar>=0&&q.avatar<cost.length)
   if(!a.owned.includes(q.avatar)){check(a.coins>=cost[q.avatar],'coins');a.coins-=cost[q.avatar];a.owned.push(q.avatar)}
   a.avatar=q.avatar;changed=true
  }
  if(action==='me'&&a.week&&a.week<week&&!a.stamps.includes(7)){
    const top=await ranks(a.week,'week');if(top.some(t=>t.code===p.code&&t.score===top[0]?.score)){a.stamps.push(7);changed=true}
  }
  if(changed)check((await db(profiles+'code=eq.'+p.code+'&rev=eq.'+p.rev+'&select=code',{data:a,rev:p.rev+1},'PATCH')).length,'retry')
  return {profile:publicProfile(),day,week}
 }
 if(action==='ranks'){
  check(['week','world','friends'].includes(q.kind));
  let people=await ranks(week,q.kind,[p.code,...a.friends]);
  return {people:people.map(x=>({...x,code:x.code===p.code||a.friends.includes(x.code)?x.code:null})),day,week}
 }
 const output=(room,m,i)=>({code:room,state:project(m,i,now),...(m.status==='done'&&!guest?{profile:publicProfile()}:{})})
 if(action==='create'){
  const daily=q.daily===true,solo=q.solo===true||daily;
  check(!solo||!guest,'auth');check(typeof q.ticket==='string'&&/^[a-f0-9]{32}$/.test(q.ticket));
  const ticket=await hex(pass+':'+(daily?'daily'+day:q.ticket))
  const old=await row(rooms+'select=code,data&ticket=eq.'+ticket)
  if(old)return output(old.code,old.data,0)
  const seed=daily?parseInt((await hex(secret+':daily:'+day)).slice(0,8),16):crypto.getRandomValues(new Uint32Array(1))[0];
  const m=create(daily?dayGame(day):q.id,daily?1:q.start,seed,byId(p),day,daily);
  if(solo)launch(m,now,true)
  const room=code(7);
  await db(rooms+'select=code',{code:room,ticket,data:m,expires_at:new Date(now+48*3600000).toISOString()})
  if(seed%12===0)await db(rooms+'expires_at=lt.'+new Date(now).toISOString()+'&select=code',null,'DELETE').catch(()=>{})
  return output(room,m,0)
 }
 check(typeof q.code==='string'&&/^[A-Z2-9]{7}$/.test(q.code),'room')
 const rec=await row(rooms+fields+'expires_at=gt.'+new Date(now).toISOString()+'&code=eq.'+q.code)
 check(rec,'room');const m=rec.data,find=()=>m.roster.findIndex(x=>x.code===p.code);
 let i=find(),write=false;
 if(action==='join'&&i<0){
  check(!m.solo&&m.status==='lobby'&&m.roster.length<4,'full');
  m.roster.push(member(byId(p)));i=find();write=true
 }
 check(i>=0&&!m.roster[i].quit,'seat')
 const done=m.status==='done';
 if(!done&&expire(m,now))write=true
 else if(action==='start'&&m.status==='lobby'){check(i===0,'host');launch(m,now);write=true}
 else if(action==='move'&&!done&&m.tick===q.move?.tick&&m.moves?.[i]===q.move?.seq){act(m,i,q.move,now);write=true}
 else if(action==='leave'&&!done){
   if(m.status==='lobby'){m.roster.splice(i,1);if(!m.roster.length)finish(m,true)}
   else{m.roster[i].quit=true;finish(m,true)}
   write=true
 }
 if(write){
  let updates=[];
  if(m.status==='done'&&!done&&!m.forfeit){
    const ids=m.roster.filter(t=>!t.bot&&!t.code.startsWith('g')&&t.tries>0).map(t=>t.code)
    if(ids.length){
     updates=await db(profiles+fields+'code=in.('+ids.join(',')+')')
     for(const r of updates){
        reward(r.data,m,m.roster.findIndex(z=>z.code===r.code),now);
        if(r.code===p.code)Object.assign(a,r.data)
     }
    }
  }
  check(await db('rpc/lubb_k_save',{roomcode:q.code,expected:rec.rev,newstate:m,changed:updates}),'retry')
 }
 return action==='leave'?{left:true}:{...output(q.code,m,i),rev:rec.rev+Number(write)}
}
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors})
 try{
  check(req.method==='POST'&&keys.includes(req.headers.get('apikey')),'access');
  check(Number(req.headers.get('content-length'))<=4096&&req.headers.get('content-type')?.startsWith('application/json'));
  const reader=req.body.getReader(),dec=new TextDecoder();let n=0,s='';
  while(true){const r=await reader.read();if(r.done)break;n+=r.value.length;check(n<=4096);s+=dec.decode(r.value,{stream:true})}
  const q=JSON.parse(s+dec.decode())
  for(let j=0;j<4;j++){try{return send(await main(q,req))}catch(e){if(j===3||e.message!=='retry')throw e}}
 }catch(e){const x=String(e.message);return send({error:/^(invalid|retry|auth|room|friend|coins|host|name|access|store|full|seat|stale|weigh|code|teams|rate|lobby)$/.test(x)?x:'store'})}
})
