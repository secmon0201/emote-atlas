'use strict';
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {readPNG,sample}=require('./png.cjs');
// These files stay in the build workspace. Neither the offline archive nor
// the static asset directory contains function dependencies or references.
module.exports=function build(root,data,install=true){
  if(install){
    execFileSync('npm',['ci','--ignore-scripts','--omit=dev','--no-fund','--no-audit',
      '--fetch-retries=2','--fetch-timeout=20000'],{cwd:__dirname,stdio:'inherit'});
  }
  const marks=Object.create(null);
  for(const r of data.rs){
    if(!/^[A-Z0-9_]{3,8}$/.test(r.id)||marks[r.id])throw Error('invalid card id');
    const file=path.join(root,r.g,r.n,data.formats[2],r.f);
    if(!file.startsWith(root+path.sep))throw Error('unexpected artwork path');
    const img=readPNG(fs.readFileSync(file));
    if(img.w!==240)throw Error('unexpected artwork size');
    marks[r.id]=sample(img).toString('base64');
  }
  if(Object.keys(marks).length<1042)throw Error('incomplete catalog');
  fs.writeFileSync(path.join(__dirname,'marks.json'),JSON.stringify(marks));
};
