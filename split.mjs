import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';

function replaceOne(s,pattern,text){
 let count=0;
 const out=s.replace(pattern,()=>{count++;return text});
 if(count!==1)throw new Error('Unexpected game source at '+pattern);
 return out;
}

// Keep the source download intact. Only the served version fetches sibling assets.
export default async function split(html,outdir){
 const block=/const ASSETS=(\{[^\n]*\});\n/;
 const assets=JSON.parse(html.match(block)?.[1]??'null');
 function extract(field,type){
  const prefix='data:'+type+';base64,';
  if(!assets?.[field]?.startsWith(prefix))throw Error('Missing inline '+field);
  const data=Buffer.from(assets[field].slice(prefix.length),'base64');
  if(!data.length||prefix+data.toString('base64')!==assets[field])throw Error('Malformed inline '+field);
  return data;
 }
 const texture=extract('trees','image/webp'),score=extract('score','audio/mpeg'),sky=extract('break','image/jpeg');
 const integrity='sha256-'+createHash('sha256').update(html,'utf8').digest('base64');
 const files=new Map(),models={},maps={};
 function publishAsset(key,data,extension){
  const digest=createHash('sha256').update(data).digest('hex').slice(0,16);
  const name=key+'-'+digest+'.'+extension;
  files.set(name,data);
  return './'+name
 }
 for(const key of ['cabin','pilot','trees','rocks']){
  const data=Buffer.from(assets.models[key],'base64');
  if(data.toString('base64')!==assets.models[key]||data.toString('ascii',0,4)!=='RLM1')throw Error('Invalid mesh '+key);
  models[key]=publishAsset(key,data,'rlm')
 }
 for(const group of ['bark','rock','road'])for(const channel of ['Base','Normal','ARM']){
  const key=group+channel,prefix='data:image/jpeg;base64,';
  const data=Buffer.from(assets.maps[key].slice(prefix.length),'base64');
  if(prefix+data.toString('base64')!==assets.maps[key]||data.readUInt16BE(0)!==0xffd8)throw Error('Invalid map '+key);
  maps[key]=publishAsset(key,data,'jpg')
 }
 const urls={trees:'./trees.webp',score:'./score.mp3',break:'./break.jpg',maps,models};
 let page=replaceOne(html,block,'const ASSETS='+JSON.stringify(urls)+';\n');
 // Start mesh transfers alongside the image decodes, before the first frame.
 page=replaceOne(page,/async function prepareSurfaces\(\)\{/g,
  `const meshBytes=new Map();
async function loadMeshes(){
 await Promise.all(Object.entries(ASSETS.models).map(async ([key,url])=>{
  const res=await fetch(url,{mode:'same-origin'});
  if(!res.ok)throw Error('Mesh '+key+' '+res.status);
  meshBytes.set(key,new Uint8Array(await res.arrayBuffer()))
 }))
}
async function prepareSurfaces(){`);
 page=replaceOne(page,/sky\.decode\(\),prepareSurfaces\(\)/g,'sky.decode(),prepareSurfaces(),loadMeshes()');
 page=replaceOne(page,/  const source=atob\(raw\),bytes=[\s\S]*?const header=JSON\.parse\(source\.slice\(8,start\)\);/g,
  `  const bytes=meshBytes.get(library),view=new DataView(bytes.buffer);
  if(view.getUint32(0)!==0x524c4d31)throw Error('Invalid mesh '+library);
  const start=8+view.getUint32(4,true);
  const header=JSON.parse(new TextDecoder().decode(bytes.subarray(8,start)));`);
 // Change only the live CSP meta, not the serialized offline template.
 if(!page.includes("connect-src 'self'"))page=page.replace('connect-src https://api.github.com;',"connect-src 'self' https://api.github.com;");
 if(!page.includes("connect-src 'self'"))throw Error('Unsupported CSP');
 page=replaceOne(page,/<meta name="color-scheme"/,
  `<link rel="preload" as="image" href="./trees.webp" type="image/webp" fetchpriority="high">
<link rel="preload" as="image" href="./break.jpg" type="image/jpeg">
<meta name="color-scheme"`);
 page=replaceOne(page,/    const data=ASSETS\.score;[\s\S]*?this\.recording=await this\.c\.decodeAudioData\(bytes\.buffer\);/g,
  `    const response=await fetch(ASSETS.score,{mode:'same-origin'});
    if(!response.ok)throw Error('Audio '+response.status);
    this.recording=await this.c.decodeAudioData(await response.arrayBuffer());`);
 page=page.replace("无法解码内置音乐，保留车辆和环境声。","音乐暂时不可用，已保留车辆和环境声。");
 page=replaceOne(page,/const gameScript=document\.currentScript;\nfunction makeChallengeFile\(profile\)\{/g,
  'async function makeChallengeFile(profile){');
 // An integrity check guards against mixing different deployed game versions.
 page=replaceOne(page,/ const header=challengeTemplate\[0\]\.replace\([^\n]*\n return new Blob\(\[header,[^\n]*/g,
  ` const res=await fetch('./rainline.html',{mode:'same-origin',cache:'no-cache',integrity:'${integrity}'});
 if(!res.ok)throw Error('Offline copy '+res.status);
 const file=await res.text(),marker='name="rainline-challenge" content=""';
 if(!file.includes(marker)||!file.includes('data:audio/mpeg;base64,'))throw Error('Offline copy missing');
 return new Blob([file.replace(marker,()=> 'name="rainline-challenge" content="'+encoded+'"')],{type:'text/html;charset=utf-8'});`);
 page=replaceOne(page,/ get\('challenge'\)\.onclick=\(\)=>\{\s*download\(makeChallengeFile\(profile\),[^\n]*\n[\s\S]*?\n \};/g,
  ` get('challenge').onclick=async()=>{
  const button=get('challenge');
  if(button.disabled)return;
  button.disabled=true;note.textContent='正在获取完整离线游戏…';
  try{
   download(await makeChallengeFile(profile),'雨线拉力赛-好友挑战.html');
   note.textContent='挑战文件已生成，包含游戏和前 20 位车手的昵称与战绩。'
  }catch{note.textContent='获取离线游戏失败，请联网刷新后重试，也可以复制挑战链接。'}
  finally{button.disabled=false}
 };`);
 if(page.includes('gameScript.text')||page.includes('const ASSETS={"trees": "data:'))throw Error('Asset rewrite incomplete');
 await mkdir(outdir,{recursive:true});
 await Promise.all([...files].map(([name,data])=>writeFile(join(outdir,name),data)));
 await Promise.all([writeFile(join(outdir,'trees.webp'),texture),writeFile(join(outdir,'score.mp3'),score),writeFile(join(outdir,'break.jpg'),sky)]);
 return page;
}
