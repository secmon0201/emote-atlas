'use strict';
const {randomBytes,createHash,createCipheriv,createDecipheriv}=require('node:crypto');
const {readPNG,match,MAX}=require('./png.cjs');
const marks=require('./marks.json');
const TTL=600000;
const ALLOW=new Set(['https://emote.secmon.cn','https://secmon0201.github.io']);
const cache='private, no-store, no-transform, max-age=0';
const common={'Cache-Control':cache,'CDN-Cache-Control':'no-store','Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow, noarchive','Vary':'Origin'};
const digest=v=>createHash('sha256').update(v).digest('hex');
const keyFor=(expiry,secret)=>'v1/'+expiry+'_'+digest(secret);
const routes=/^\/press\/(\d{13})-([a-zA-Z0-9_-]{43})\.png$/;
const allowedKey=/^v1\/(\d{13})_[a-f0-9]{64}$/;
const seen=new Map(),salt=randomBytes(16).toString('hex');
// Best-effort local throttling. No client addresses are persisted to storage.
function limited(ip,now){
  const key=digest(salt+(ip||'shared'));
  for(const [k,item] of seen)if(item.end<=now)seen.delete(k);
  if(seen.size>=2048&&!seen.has(key))return true;
  const item=seen.get(key)||{end:now+60000,count:0};
  item.count++;seen.set(key,item);
  return item.count>(ip?12:60);
}
// Only ciphertext is retained. The key lives in the temporary bearer URL,
// never in the object name, object contents, app logs or static repository.
function encrypt(secret,name,bytes){
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',secret,iv);
  cipher.setAAD(Buffer.from(name));
  const data=Buffer.concat([cipher.update(bytes),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),data]);
}
function decrypt(secret,name,value){
  const bytes=Buffer.from(value);
  const decipher=createDecipheriv('aes-256-gcm',secret,bytes.subarray(0,12));
  decipher.setAuthTag(bytes.subarray(12,28));decipher.setAAD(Buffer.from(name));
  return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]);
}
// The storage SDK has no object TTL. Enforce expiry on every read. Sweep
// expired ciphertext on new writes, with bounded work per request.
async function sweep(store,now){
  const {blobs}=await store.list({prefix:'v1/',limit:12,paginate:false,consistency:'strong'});
  const expired=blobs.filter(({key})=>Number(allowedKey.exec(key)?.[1])<=now);
  await Promise.allSettled(expired.map(({key})=>store.delete(key)));
}
function imageResponse(request,bytes,headers){
  const n=bytes.length;
  const resHeaders={...headers,'Content-Type':'image/png','Content-Disposition':'inline; filename="sticker.png"',
    'Content-Length':String(n),'Accept-Ranges':'bytes'};
  if(request.method==='HEAD')return new Response(null,{headers:resHeaders});
  const range=request.headers.get('Range');
  if(range){
    const parts=/^bytes=(\d*)-(\d*)$/.exec(range);
    const start=parts&&(parts[1]?+parts[1]:Math.max(0,n-Number(parts[2])));
    const last=parts&&(parts[1]&&parts[2]?Math.min(n-1,+parts[2]):n-1);
    if(!parts||!Number.isSafeInteger(start)||start<0||start>last||!Number.isSafeInteger(last))
      return new Response(null,{status:416,headers:{...headers,'Content-Range':'bytes */'+n}});
    resHeaders['Content-Range']='bytes '+start+'-'+last+'/'+n;
    resHeaders['Content-Length']=String(last-start+1);
    return new Response(bytes.subarray(start,last+1),{status:206,headers:resHeaders});
  }
  return new Response(bytes,{headers:resHeaders});
}
const MAX_BODY=Math.ceil(MAX/3)*4+100;
// Use one bounded JSON envelope. The production gateway and Node's local
// Request need not expose binary streams or custom headers in the same way.
async function receive(request){
  const text=await request.text();
  if(text.length>MAX_BODY)throw Error('size');
  const body=JSON.parse(text);
  if(!body||typeof body.png!=='string'||typeof body.card!=='string'||
     body.png.length>MAX_BODY||!/^iVBORw0KGgo[a-zA-Z0-9+/]+={0,2}$/.test(body.png))throw Error('payload');
  return body;
}
async function serve({request,clientIp},getStore,now=Date.now){
  const origin=request.headers.get('origin')||'';
  const headers={...common};
  if(ALLOW.has(origin))headers['Access-Control-Allow-Origin']=origin;
  const empty=(status,extra={})=>new Response(null,{status,headers:{...headers,...extra}});
  const json=(status,data)=>new Response(JSON.stringify(data),{status,headers:{...headers,'Content-Type':'application/json'}});
  const {pathname}=new URL(request.url),method=request.method;
  if(pathname==='/press/new'){
    if(method!=='OPTIONS'&&method!=='POST')return empty(405,{Allow:'OPTIONS, POST'});
    if(!ALLOW.has(origin))return empty(403);
    if(method==='OPTIONS')return empty(204,{'Access-Control-Allow-Methods':'POST, OPTIONS',
      'Access-Control-Allow-Headers':'content-type','Access-Control-Max-Age':'600'});
    if(request.headers.get('content-type')?.split(';')[0]!=='application/json')return empty(415);
    if(Number(request.headers.get('content-length'))>MAX_BODY)return empty(413);
    if(limited(clientIp,now()))return empty(429,{'Retry-After':'60'});
    let body,image;
    try{body=await receive(request)}catch{return json(400,{error:'request'})}
    const card=/^([A-Z0-9_]{3,8})\.(\d{4})\.([01])$/.exec(body.card);
    if(!card||!Object.hasOwn(marks,card[1])||+card[2]<2580||+card[2]>5120)return json(400,{error:'card'});
    try{image=readPNG(Buffer.from(body.png,'base64'))}catch{return json(400,{error:'png'})}
    if(!match(image,marks[card[1]],+card[2]/10,card[3]==='1'))return json(422,{error:'base'});
    let failure='storage';
    try{
      const store=getStore(),secret=randomBytes(32);
      failure='prepare';
      const stamp=now(),expiry=stamp+TTL;
      const name=keyFor(expiry,secret);
      const data=encrypt(secret,name,image.bytes);
      failure='write';
      await Promise.all([
        store.set(name,data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),{cacheControl:cache}),
        sweep(store,stamp).catch(()=>{})
      ]);
      const path='/press/'+expiry+'-'+secret.toString('base64url')+'.png';
      return json(201,{path,validForMs:expiry-now()});
    }catch{return json(503,{error:failure})}
  }
  const item=routes.exec(pathname);
  if(!item)return empty(404);
  if(method!=='GET'&&method!=='HEAD')return empty(405,{Allow:'GET, HEAD'});
  const expiry=Number(item[1]),secret=Buffer.from(item[2],'base64url'),time=now();
  if(secret.length!==32||secret.toString('base64url')!==item[2]||expiry>time+TTL+30000)return empty(404);
  if(expiry<=time)return empty(410);
  const name=keyFor(expiry,secret);
  let data;
  try{data=await getStore().get(name,{type:'arrayBuffer',consistency:'strong'})}
  catch{return empty(503)}
  if(!data)return empty(404);
  if(expiry<=now())return empty(410);
  try{return imageResponse(request,decrypt(secret,name,data),headers)}
  catch{return empty(404)}
}
module.exports={serve};
