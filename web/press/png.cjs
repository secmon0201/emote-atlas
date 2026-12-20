'use strict';
// Accept square, transparent, non-interlaced canvas PNGs only. Bound compressed
// size, decompressed size and number of chunks before doing any persistence.
const {inflateSync} = require('node:zlib');
const MAX = 1100000;
const crcTable = Array.from({length:256},(_,v)=>{
  for(let j=0;j<8;j++) v=(v&1)?(v>>>1)^0xedb88320:v>>>1;
  return v>>>0;
});
function crc(buf,start,end){
  let c=-1;
  for(let i=start;i<end;i++) c=(c>>>8)^crcTable[(c^buf[i])&255];
  return (c^-1)>>>0;
}
function check(v){if(!v)throw new Error('PNG')}
function paeth(a,b,c){
  const x=Math.abs(b-c),y=Math.abs(a-c),z=Math.abs(a+b-2*c);
  return x<=y&&x<=z?a:y<=z?b:c;
}
const signature=Buffer.from('89504e470d0a1a0a','hex');
function readPNG(buf){
  check(buf.length>=57&&buf.length<=MAX&&signature.equals(buf.subarray(0,8)));
  const w=buf.readUInt32BE(16),h=buf.readUInt32BE(20);
  check(w===h&&(w===240||w===512)&&buf.subarray(24,29).equals(Buffer.from([8,6,0,0,0])));
  const parts=[],keep=[signature];
  let pos=8,end=false,count=0;
  while(pos+12<=buf.length&&!end){
    const len=buf.readUInt32BE(pos),next=pos+12+len;
    check(++count<=1024&&next<=buf.length);
    const tag=buf.toString('latin1',pos+4,pos+8);
    check(crc(buf,pos+4,next-4)===buf.readUInt32BE(next-4));
    if(pos===8)check(tag==='IHDR'&&len===13);
    else if(tag==='IDAT')parts.push(buf.subarray(pos+8,next-4));
    else if(tag==='IEND'){check(len===0&&parts.length);end=true}
    else {
      // Drop all optional metadata, including text/EXIF and ICC profiles.
      // Tagged sRGB canvas pixels remain sRGB. Never accept APNG frames.
      check(/^[a-z][A-Za-z]{3}$/.test(tag)&&!['acTL','fcTL','fdAT'].includes(tag));
      pos=next;continue;
    }
    keep.push(buf.subarray(pos,next));pos=next;
  }
  check(end&&pos===buf.length);
  const row=w*4,limit=(1+row)*w,stream=Buffer.concat(parts);
  const {buffer,engine}=inflateSync(stream,{maxOutputLength:limit,info:true});
  check(buffer.length===limit&&engine.bytesWritten===stream.length);
  const pixels=Buffer.alloc(w*row);
  for(let y=0;y<w;y++){
    const filter=buffer[y*(row+1)];check(filter<5);
    for(let x=0;x<row;x++){
      const i=y*row+x,left=x>=4?pixels[i-4]:0,up=y?pixels[i-row]:0,corner=y&&x>=4?pixels[i-row-4]:0;
      const delta=filter===0?0:filter===1?left:filter===2?up:filter===3?(left+up)>>1:paeth(left,up,corner);
      pixels[i]=buffer[i+y+1]+delta;
    }
  }
  return {pixels,w,bytes:Buffer.concat(keep)};
}
// The deployment builds a compact colour/alpha reference for each blank
// sticker. Compare the scaled drawing, allowing for text over part of it.
// This discourages unrelated uploads. It is not an authentication mechanism.
const N=14;
function sample({pixels:p,w},side=512,top=false){
  const size=side*w/512,dx=(w-size)/2,dy=top?w-size:0;
  const samples=Buffer.alloc(N*N*4);
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){
    const i=(y*N+x)*4;
    const y0=Math.round(dy+y*size/N),y1=Math.round(dy+(y+1)*size/N);
    const x0=Math.round(dx+x*size/N),x1=Math.round(dx+(x+1)*size/N);
    let r=0,g=0,b=0,a=0;
    for(let v=y0;v<y1;v++)for(let u=x0;u<x1;u++){
      const j=(v*w+u)*4,f=p[j+3];a+=f;r+=p[j]*f;g+=p[j+1]*f;b+=p[j+2]*f;
    }
    const div=(x1-x0)*(y1-y0);
    samples[i]=Math.round(r/(div*255));samples[i+1]=Math.round(g/(div*255));
    samples[i+2]=Math.round(b/(div*255));samples[i+3]=Math.round(a/div);
  }
  return samples;
}
function match(image,mark,side,top){
  const a=sample(image,side,top),b=Buffer.from(mark,'base64');
  check(a.length===b.length);
  let same=0,visible=0,clear=0;
  for(let i=0;i<a.length;i+=4){
    if(a[i+3]<65)clear++;
    if(b[i+3]<70)continue;
    visible++;
    if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])+Math.abs(a[i+3]-b[i+3])<84)same++;
  }
  return visible>5&&clear>=2&&same/visible>=.34;
}
module.exports={MAX,readPNG,sample,match};
