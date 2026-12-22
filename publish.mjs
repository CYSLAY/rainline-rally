// GitHub Pages build. Process public replays strictly as data, never as code.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {verifyRun,unpackChallenge} from './proof.mjs';
import split from './split.mjs';

const dir='public';
const page=await readFile('index.html','utf8');
await mkdir(dir,{recursive:true});
const drivers=new Map();
for(let p=1;;p++){
  const res=await fetch('https://api.github.com/repos/CYSLAY/rainline-rally/issues?state=all&per_page=100&page='+p+'&sort=created&direction=asc',{
    headers:{Authorization:'Bearer '+process.env.GH_TOKEN,Accept:'application/vnd.github+json'},
    redirect:'error',signal:AbortSignal.timeout(25000)
  });
  if(!res.ok)throw Error('Cannot read race submissions ('+res.status+')');
  const batch=await res.json();
  if(!Array.isArray(batch))throw Error('Unexpected response');
  for(const entry of batch){
    if(entry.pull_request || entry.user?.type!=='User' || !Number.isSafeInteger(entry.user.id) ||
       !entry.title?.startsWith('[RAINLINE SS01]') || !entry.body || entry.body.length>12000)continue;
    const packet=entry.body.match(/(?:^|\n)RL1 ([a-zA-Z0-9_-]{20,7800})(?:\r?\n|$)/);
    if(!packet)continue;
    const key=entry.user.id;
    try{
      const {id,name,trace}=unpackChallenge('#ss01='+packet[1]);
      const run=verifyRun(trace),prev=drivers.get(key);
      if(!run||prev&&prev.ms<=run.ms)continue;
      drivers.set(key,{id,name,tag:'@'+entry.user.login,order:entry.number,ms:run.ms,penalty:run.penalty})
    }catch{ /* Invalid payloads are not eligible. */ }
  }
  if(batch.length<100)break
}
const sorted=Array.from(drivers.values()).sort((a,b)=>a.ms-b.ms||a.order-b.order);
const scores={stage:'ss01',updated:new Date().toISOString(),rows:sorted};
await writeFile(dir+'/scores.json',JSON.stringify(scores));
await writeFile(dir+'/rainline.html',page);
await writeFile(dir+'/index.html',await split(page,dir));
console.log('Rainline built with '+sorted.length+' verified drivers.');
