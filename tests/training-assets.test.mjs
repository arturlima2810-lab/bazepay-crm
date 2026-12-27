import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const ids=['rotina','whatsapp','conversas','seller-ativo','agenda','resultados'];
const directory=new URL('../training/',import.meta.url);
const script=readFileSync(new URL('lessons.js',directory),'utf8');
const assignment=/^\s*window\.CrmTrainingLessons\s*=\s*([\s\S]+);\s*$/.exec(script);
assert.ok(assignment,'the public catalog is a JSON assignment without executable helpers');
const catalog=JSON.parse(assignment[1]);
const normalized=value=>value.replace(/\s+/g,' ').trim();

function boxes(bytes,start=0,end=bytes.length){
  const result=[];let offset=start;
  while(offset<end){
    assert.ok(offset+8<=end,'a complete MP4 atom header is required');
    let size=bytes.readUInt32BE(offset),header=8;
    if(size===1){assert.ok(offset+16<=end);const extended=bytes.readBigUInt64BE(offset+8);assert.ok(extended<=BigInt(Number.MAX_SAFE_INTEGER));size=Number(extended);header=16;}
    else if(size===0)size=end-offset;
    assert.ok(size>=header && offset+size<=end,'MP4 atoms cannot overlap or exceed their container');
    result.push({type:bytes.toString('ascii',offset+4,offset+8),offset,start:offset+header,end:offset+size});offset+=size;
  }
  assert.equal(offset,end);return result;
}
function requiredBox(bytes,parent,type){const result=boxes(bytes,parent.start,parent.end).find(box=>box.type===type);assert.ok(result,`missing MP4 ${type} atom`);return result;}
function movieDuration(bytes,box){
  const version=bytes[box.start];assert.ok(version===0 || version===1);
  const scaleOffset=box.start+(version===1?20:12),durationOffset=box.start+(version===1?24:16);assert.ok(durationOffset+(version===1?8:4)<=box.end);
  const scale=bytes.readUInt32BE(scaleOffset),duration=version===1?Number(bytes.readBigUInt64BE(durationOffset)):bytes.readUInt32BE(durationOffset);assert.ok(scale>0 && duration>0);return duration/scale;
}
function inspectMovie(bytes){
  const top=boxes(bytes),ftyp=top.find(box=>box.type==='ftyp'),moov=top.find(box=>box.type==='moov'),mdat=top.find(box=>box.type==='mdat');
  assert.ok(ftyp && moov && mdat,'MP4 contains file type, movie metadata and media data');assert.equal(top[0],ftyp);assert.ok(ftyp.end-ftyp.start>=8);assert.ok(moov.end<=mdat.offset,'faststart places complete movie metadata before media bytes');assert.ok(mdat.end>mdat.start);
  const tracks=boxes(bytes,moov.start,moov.end).filter(box=>box.type==='trak').map(track=>{
    const mdia=requiredBox(bytes,track,'mdia'),hdlr=requiredBox(bytes,mdia,'hdlr');assert.ok(hdlr.start+12<=hdlr.end);
    const kind=bytes.toString('ascii',hdlr.start+8,hdlr.start+12),minf=requiredBox(bytes,mdia,'minf'),stbl=requiredBox(bytes,minf,'stbl'),stsd=requiredBox(bytes,stbl,'stsd');assert.ok(stsd.start+8<=stsd.end);assert.ok(bytes.readUInt32BE(stsd.start+4)>0);
    const samples=boxes(bytes,stsd.start+8,stsd.end);assert.ok(samples.length>0);
    const tkhd=requiredBox(bytes,track,'tkhd');assert.ok(tkhd.end-tkhd.start>=8);
    return{kind,codecs:samples.map(sample=>sample.type),width:bytes.readUInt32BE(tkhd.end-8)/65536,height:bytes.readUInt32BE(tkhd.end-4)/65536};
  });
  return{duration:movieDuration(bytes,requiredBox(bytes,moov,'mvhd')),tracks};
}
function jpegDimensions(bytes){
  assert.equal(bytes.readUInt16BE(0),0xffd8,'JPEG starts with SOI');assert.equal(bytes.readUInt16BE(bytes.length-2),0xffd9,'JPEG ends with EOI');let offset=2;
  const frames=new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf]);
  while(offset<bytes.length-2){
    assert.equal(bytes[offset++],0xff);while(bytes[offset]===0xff)offset++;const marker=bytes[offset++];
    if(marker===0xda || marker===0xd9)break;
    if(marker===0x01 || marker>=0xd0 && marker<=0xd7)continue;
    assert.ok(offset+2<=bytes.length);const length=bytes.readUInt16BE(offset);assert.ok(length>=2 && offset+length<=bytes.length);
    if(frames.has(marker)){assert.ok(length>=8);return{height:bytes.readUInt16BE(offset+3),width:bytes.readUInt16BE(offset+5)};}
    offset+=length;
  }
  assert.fail('JPEG has no valid frame dimensions');
}
function vttTime(value){
  const match=/^(?:(\d{2,}):)?(\d{2}):(\d{2})\.(\d{3})$/.exec(value);assert.ok(match,`invalid WebVTT timestamp ${value}`);assert.ok(Number(match[2])<60 && Number(match[3])<60);return Number(match[1]||0)*3600+Number(match[2])*60+Number(match[3])+Number(match[4])/1000;
}
function captions(bytes){
  const text=bytes.toString('utf8').replace(/\r\n?/g,'\n');assert.match(text,/^WEBVTT\n\n/);
  return text.trim().split(/\n{2,}/).slice(1).map(block=>{
    const lines=block.split('\n');if(!lines[0].includes('-->'))lines.shift();const timing=/^(\S+) --> (\S+)(?:\s+.*)?$/.exec(lines.shift() || '');assert.ok(timing,'every caption has valid timing');const body=lines.join('\n');assert.ok(body.trim());return{start:vttTime(timing[1]),end:vttTime(timing[2]),text:body};
  });
}

test('the final catalog contains exactly the six coherent narrated lessons and public asset hashes',()=>{
  assert.ok(Array.isArray(catalog));assert.deepEqual(catalog.map(lesson=>lesson.id),ids);assert.equal(new Set(catalog.map(lesson=>lesson.id)).size,6);
  for(const lesson of catalog){
    for(const key of ['title','description','transcript'])assert.ok(typeof lesson[key]==='string' && lesson[key].trim(),`${lesson.id} ${key}`);
    assert.ok(Number.isFinite(lesson.durationSeconds) && lesson.durationSeconds>0);assert.ok(Array.isArray(lesson.steps));assert.equal(lesson.steps.length,4);
    for(const step of lesson.steps)for(const key of ['title','text'])assert.ok(typeof step[key]==='string' && step[key].trim());
    for(const [key,extension,checksum] of [['video','mp4','videoSha256'],['poster','jpg','posterSha256'],['captions','vtt','captionsSha256']]){assert.equal(lesson[key],`/api/training/${lesson.id}-v1.${extension}`);assert.match(lesson[checksum],/^[a-f0-9]{64}$/);}
  }
});

for(const id of ids)test(`real ${id} assets match their hashes, faststart audiovisual structure, portrait dimensions and timed narration`,()=>{
  const lesson=catalog.find(item=>item.id===id);assert.ok(lesson,`missing ${id} catalog entry`);
  const assets={};for(const [extension,checksum] of [['mp4','videoSha256'],['jpg','posterSha256'],['vtt','captionsSha256']]){const bytes=readFileSync(new URL(`${id}-v1.${extension}`,directory));assert.ok(bytes.length>0);assert.equal(createHash('sha256').update(bytes).digest('hex'),lesson[checksum],`${id}.${extension} hash`);assets[extension]=bytes;}
  const movie=inspectMovie(assets.mp4);assert.ok(Math.abs(movie.duration-lesson.durationSeconds)<.05,'catalog duration matches the native movie header');
  const video=movie.tracks.find(track=>track.kind==='vide'),audio=movie.tracks.find(track=>track.kind==='soun');assert.ok(video && audio,'each narrated lesson has video and audio tracks');assert.ok(video.codecs.includes('avc1') || video.codecs.includes('avc3'),'H.264 video');assert.ok(audio.codecs.includes('mp4a'),'AAC narration');assert.equal(video.width,720);assert.equal(video.height,1280);
  assert.deepEqual(jpegDimensions(assets.jpg),{width:720,height:1280});
  const cues=captions(assets.vtt);assert.equal(cues.length,lesson.steps.length);let previousEnd=0;
  for(const cue of cues){assert.ok(cue.start>=previousEnd-.001 && cue.end>cue.start,'captions are ordered and non-overlapping');assert.ok(cue.end<=movie.duration+.05,'captions finish within the movie');previousEnd=cue.end;}
  assert.equal(normalized(cues.map(cue=>cue.text).join(' ')),normalized(lesson.transcript),'the transcript matches the actual caption narration');
});
