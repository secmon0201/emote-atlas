// Node 20+ · 仅处理当前仓库里已有的文件。云端为临时取图函数安装锁定的官方存储 SDK。
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const dest = path.resolve(process.argv[3] || path.join(root, 'dist'));
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8').replace(/\r\n/g, '\n');
const single = fs.readFileSync(path.join(root, '表情图册.html'));
const html = single.toString('utf8').replace(/\r\n/g, '\n');
const version = html.match(/name="application-version" content="(\d+\.\d+(?:\.\d+)?)"/)?.[1];
assert(version && html.includes('<meta name="application-name" content="今天发什么">'), '需要可识别的今天发什么图册和版本号');
const data = JSON.parse(html.match(/^const DATA=(.*);$/m)[1]);
const artLine = html.match(/^const ART=(.*);$/m);
const art = JSON.parse(artLine[1]);
const roles = Object.values(data.groups).flat();
assert.equal(roles.length, 17);
assert.deepEqual(roles.slice().sort(), Object.keys(art.avatar).sort());
assert.deepEqual(data.formats,['配字_240x240','配字_512x512','无字_240x240','无字_512x512']);
assert.equal(new Set(data.rs.map(r=>r.id)).size, data.rs.length);
assert(data.rs.length >= 1042, '索引数量意外减少');
assert(html.includes('if(!loc&&(!hosted||!large))urls.push(toFile(p))'), '请复查图片同源加载策略');
assert(html.includes('https://github.com/secmon0201/emote-atlas/archive/refs/heads/main.zip'));
assert(!fs.existsSync(dest) || fs.readdirSync(dest).length === 0, '请使用空的输出目录');
const images = new Map(), pages = new Map();
function component(s) {
  assert(typeof s==='string' && s.length && s !== '.' && s !== '..' &&
    !/[\\/:*?"<>|\x00-\x1f]/.test(s), '文件名无效');
  return s;
}
let max = 0, bytes = 0;
for (const row of data.rs) {
  assert(data.groups[row.g].includes(row.n));
  assert(row.f.endsWith('.png'));
  for (const [i,format] of data.formats.entries()) {
    const rel = [row.g, row.n, format, row.f].map(component).join('/');
    const src = path.join(root, rel);
    assert(!images.has(rel), '图片路径重复 ' + rel);
    const stat = fs.lstatSync(src);
    assert(stat.isFile() && stat.size === row.z[i] && stat.size > 24, '图片缺失或大小不匹配 ' + rel);
    max = Math.max(max,stat.size); bytes += stat.size;
    images.set(rel, src);
  }
}
const avatar = {};
for (const [role, uri] of Object.entries(art.avatar)) {
  assert(uri.startsWith('data:image/webp;base64,'));
  const buf=Buffer.from(uri.split(',')[1],'base64');
  assert.equal(buf.toString('ascii',8,12),'WEBP');
  const file='portraits/'+sha(buf).slice(0,14)+'.webp';
  pages.set(file,buf);
  avatar[role]='./'+file;
}
let entry=html;
function swap(oldText,newText) {
  assert.equal(entry.split(oldText).length,2,'页面结构已变，需复查 '+oldText.slice(0,35));
  entry=entry.replace(oldText,()=>newText);
}
swap(artLine[0], 'const ART='+JSON.stringify({avatar,logo:art.logo})+';');
swap("$('emptyImg').src=ART.avatar['GLM'];", read('portraits.js').trim());
swap("if(src){let img=node('img');img.src=src;img.alt='';b.append(img)}","if(src)b.append(portrait(node('img'),src))");
swap("const img=node('img','avatar');img.src=ART.avatar[name];img.alt='';return img","return portrait(node('img','avatar'),ART.avatar[name])");
// 只有预览域名需要同源访问凭据。站外回退请求仍禁止携带凭据。
swap("fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal:ctl.signal})",
     "fetch(url,{credentials:location.hostname.endsWith('.edgeone.dev')?'same-origin':'omit',referrerPolicy:'no-referrer',signal:ctl.signal})");
// 原单文件按 GitHub 托管设计。新站的来源提示须和实际原图链接一致。
swap("src.kind==='local'?'同目录图片':'GitHub 原图'",
     "src.kind==='local'?'同目录图片':src.url?.startsWith(location.origin+'/')?'本站原图':'GitHub 原图'");
pages.set('index.html',entry);
pages.set('表情图册.html',single);
pages.set('download.html',read('download.html'));
pages.set('manifest.webmanifest',read('manifest.webmanifest'));
assert(/^data:image\/(png|webp);base64,[a-zA-Z\d+/=]+$/.test(art.logo));
pages.set('app-192.svg','<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192" width="192" height="192"><rect width="192" height="192" rx="44" fill="#fff0f4"/><image x="13" y="7" width="166" height="178" href="'+art.logo+'"/></svg>');
const app = data.rs.find(r=>r.id==='F02_4');
for(const [i,size] of [[2,240],[3,512]]) {
  const src = images.get([app.g,app.n,data.formats[i],app.f].join('/'));
  pages.set('app-'+size+'.png',fs.readFileSync(src));
}
const worker = read('sw.js').replaceAll('%%VERSION%%',version);
const signature=crypto.createHash('sha256').update(worker);
for(const [name,buf] of pages)signature.update(name).update(buf);
const rev=signature.digest('hex').slice(0,16);
pages.set('sw.js',worker.replace('%%SIGNATURE%%',rev));
assert(!pages.get('sw.js').includes('%%'));
assert(pages.size + images.size <= 20000);
assert(max <= 25000000 && [...pages.values()].every(x=>Buffer.byteLength(x)<=25000000));
// Makers 会把 dist 再复制到 .edgeone/assets。临时检出目录使用硬链接，
// 仅在构建时复用不可变 PNG，避免在共享内存盘上多占一整份图库。
// 普通本地构建仍写入独立副本，不会让输出目录中的编辑改到源文件。
const ephemeral = root.startsWith('/dev/shm/repo/') || process.env.ATLAS_EPHEMERAL_CHECKOUT === '1';
// 生成用于校验配字图的低分辨率比对数据，不把它放入静态站点。
if (ephemeral && process.env.ATLAS_REPLAY !== '1') require('./press/build.cjs')(root,data);
let linked=0;
for (const [file,src] of images) {
  const target=path.join(dest,file);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  if (ephemeral) {
    try {
      fs.linkSync(src,target);
      linked++;
      continue;
    } catch (error) {
      if (!['EXDEV','EPERM','EOPNOTSUPP','ENOSYS'].includes(error.code)) throw error;
    }
  }
  fs.copyFileSync(src,target,fs.constants.COPYFILE_EXCL);
}
for (const [file,buf] of pages) {
  const target=path.join(dest,file);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.writeFileSync(target,buf,{flag:'wx'});
}
console.log(JSON.stringify({version,rev,roles:roles.length,designs:data.rs.length,png:images.size,linked,bytes,max,files:images.size+pages.size,entry:Buffer.byteLength(entry),single:single.length}));
