// SS 01. Track and drive integrator shared with the 120 Hz browser simulation.
const PI=Math.PI, TAU=PI*2, S=Math.sin,C=Math.cos, abs=Math.abs,
 clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x)), mix=(a,b,x)=>a+(b-a)*x,
 damp=(a,b,r,dt)=>mix(a,b,1-Math.exp(-r*dt)), smooth=x=>(x=clamp(x),x*x*(3-2*x));
function rng(seed){return ()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)}
const LENGTH=3240,WIDTH=3.64, SPLITS=[1080,2160,LENGTH];
// Curves are specified by peak-independent heading change, in degrees, over arc length.
const bends=[[75,107,37],[231,121,-53],[401,83,40],[512,93,-25],[696,126,76],[878,110,-57],
 [1020,95,-39],[1156,86,50],[1281,98,-44],[1454,103,83],[1588,106,-68],
 [1756,136,40],[1958,92,34],[2089,135,-97],[2270,112,55],[2420,97,-40],
 [2605,95,-67],[2740,90,46],[2850,108,58],[3027,113,-42]].map(([start,len,degrees])=>{
 const rate=degrees*PI/180/(len*.78);
 return {start,len,degrees,rate,dir:Math.sign(degrees),grade:clamp(Math.round(7.35-268*abs(rate)),2,6)}});
function curvature(d){
 const turn=bends.find(t=>d>=t.start&&d<=t.start+t.len);
 if(!turn)return 0;let f=(d-turn.start)/turn.len;return turn.rate*smooth(Math.min(f,1-f)/.22)
}
function landHeight(d){return 2.1*S(.016*d-.7)+1.2*S(.027*d)+5*S(.009*d-1.4)+.15*S(.072*d+.9)}
function river(d){return smooth((d-1885)/11)*smooth((1963-d)/11)}
function rise(d){return mix(landHeight(d),mix(landHeight(1892),landHeight(1956),(d-1892)/64),river(d))}
const lines=[];
for(let i=-120,x=0,z=120,yaw=0;i<=LENGTH+360;i++){
 const k=curvature(i);lines[i+120]={x,z,yaw,k,h:rise(i)};x+=S(yaw+k*.5);z-=C(yaw+k*.5);yaw+=k;
}
function at(d){
 const n=clamp(Math.floor(d),-120,LENGTH+358),a=lines[n+120],b=lines[n+121],f=d-n;
 return {x:mix(a.x,b.x,f),y:mix(a.h,b.h,f),z:mix(a.z,b.z,f),yaw:mix(a.yaw,b.yaw,f),k:mix(a.k,b.k,f),slope:b.h-a.h}
}
function carInit(){return {d:0,x:0,speed:0,heading:0,rate:0,ax:0,steer:0,rpm:1050,gear:1,shift:0,
 elapsed:0,penalty:0,drift:0,driftM:0,slip:0,throttle:0,offroad:0,roll:0,pitch:0,hit:0,impact:0,
 top:0,split:[],wobble:0,lat:0,boost:0,shake:0}}
function physics(c,dt,input,event){
 const v=c.speed,tr=at(c.d),road=smooth((abs(c.x)-WIDTH+.7)/1.13);
 const gas=input.gas?1:0, brake=input.brake?1:0, hand=input.hand?1:0;
 const target=(input.right?1:0)-(input.left?1:0);
 c.steer=damp(c.steer,target,target===0?8.6:5.2,dt);
 c.throttle=damp(c.throttle,gas*(1-brake),10,dt);
 c.offroad=road;c.shift=Math.max(0,c.shift-dt);
 const accel=(8.25-.074*v)*c.throttle*(c.shift>.065?.18:1)*(1-.58*road);
 const drag=.43+.00212*v*v+road*(3.7+.32*v)+10*brake+hand*(4.1+.092*v)+abs(c.rate)*v*.15;
 const dv=accel-drag-5*tr.slope;
 c.speed=clamp(v+dv*dt,0,51);
 c.ax=damp(c.ax, v<.05&&dv<0?0:dv,7,dt);
 c.boost=damp(c.boost,c.throttle*smooth(v/29),4,dt);
 let gears=[0,0,13,22.5,31.8,40.2,51];
 let old=c.gear;
 if(c.gear<5&&v>gears[c.gear+1])c.gear++;
 else if(c.gear>1&&v<gears[c.gear]-2.7)c.gear--;
 if(old!==c.gear){c.shift=.16;event("shift")}
 c.rpm=damp(c.rpm,clamp(1050+6490*v/gears[c.gear+1]+c.throttle*560-980*c.shift/.16+hand*480,1080,8050),16,dt);
 // Separately integrate tyre travel direction and chassis yaw. Reduced rear grip starts a slide.
 let drift=hand*smooth((v-4)/10);
 c.drift=damp(c.drift,drift,hand?7:3.6,dt);
 const steerRate=c.steer*Math.min(v*.115, .78, 14/(v+1.9))*(1-.22*road)*(1+c.drift*.52);
 c.rate=damp(c.rate,steerRate,8.4-c.drift*3.7,dt);
 let slipAngle=c.drift*(.39*c.steer+.17*c.rate)+.042*c.rate;
 c.lat=damp(c.lat,slipAngle,hand?5.7:3.8,dt);
 c.slip=clamp(abs(c.lat)*2.5+.16*c.drift+smooth((abs(c.rate)*v-10)/7)*.23);
 // Steering centring mimics the caster and helps short keyboard taps settle after turn-in.
 let assist=(1-abs(c.steer))*(1-.86*c.drift);
 let follow=clamp((at(c.d+v*.26).yaw-tr.yaw)*.33-.038*c.x,-.14,.14);
 c.heading=clamp(c.heading+(c.rate+assist*(follow-c.heading)*1.95)*dt,-.85,.85);
 let ds=v*dt*C(c.heading)/Math.max(.8,1-tr.k*c.x);
 c.heading-=tr.k*ds;
 c.x+=v*dt*S(c.heading);
 c.roll=damp(c.roll,clamp(c.rate*v/14,-1,1),6.5,dt);
 c.pitch=damp(c.pitch,clamp(c.ax/10,-1,1),5.2,dt);
 c.hit=Math.max(0,c.hit-dt);c.impact*=Math.exp(-5*dt);
 if(abs(c.x)>WIDTH+.87){
  let side=Math.sign(c.x);c.x=side*(WIDTH+.84);
  if(c.hit<=0){
   c.hit=.8;c.impact=clamp(.17+v*.022);c.speed*=.62;c.penalty+=2;
   event("impact");
  }
  c.heading=-side*.25;c.rate=-side*.2;c.lat=0;c.steer*=.45;
 }
 c.top=Math.max(c.top,c.speed);c.shake+=ds;
 c.d+=ds;
 c.elapsed+=dt;
 if(c.slip>.29)c.driftM+=ds;
 if(c.d>=SPLITS[c.split.length]){
  let end=c.d>=LENGTH;
  if(end){c.elapsed-=(c.d-LENGTH)/Math.max(.001,ds)*dt;c.d=LENGTH}
  c.split.push(c.elapsed+c.penalty);event(end?'finish':'split')
 }
}

const MAX_TICKS=15*60*120;
const msOf=seconds=>Math.floor(seconds*1000+1e-5); // Matches the game clock.
const inputs=Array.from({length:32},(_,mask)=>({
  gas:!!(mask&1),brake:!!(mask&2),left:!!(mask&4),right:!!(mask&8),hand:!!(mask&16)
}));
const ignoreEvent=()=>{};

// Race-only run lengths include the tick that first crosses the line.
// Never accept a client-provided time, penalty or position.
export function verifyRun(trace){
  if(!Array.isArray(trace)||!trace.length||trace.length>15000)return null;
  let ticks=0;
  for(const pair of trace){
    if(!Array.isArray(pair)||pair.length!==2)return null;
    const [count,mask]=pair;
    if(!Number.isInteger(count)||count<1||!Number.isInteger(mask)||mask<0||mask>31)return null;
    ticks+=count;
    if(ticks>MAX_TICKS)return null;
  }
  // The most favourable theoretical advance per tick is 51 / (120 * 0.8) metres.
  if(ticks*51<LENGTH*120*.8)return null;
  const car=carInit();
  for(const [count,mask] of trace){
    const input=inputs[mask];
    for(let i=0;i<count;i++){
      physics(car,1/120,input,ignoreEvent);
      ticks--;
      if(car.d===LENGTH){
        if(ticks!==0||car.split.length!==3)return null;
        const splits=car.split.map(msOf);
        return {ms:splits[2],splits,penalty:msOf(car.penalty)};
      }
    }
  }
  return null;
}

const driverName=raw=>{
 if(typeof raw!=='string')return '';
 let n=raw.normalize('NFKC').trim().replace(/ +/g,' ');
 return /^[\p{L}\p{N}._ ·-]{1,14}$/u.test(n)&&/[\p{L}\p{N}]/u.test(n)?n:''
};
export function unpackChallenge(hash){
 if(hash.length>7806||!/^#ss01=[a-zA-Z0-9_-]{20,7800}$/.test(hash))throw Error('hash');
 const b=Uint8Array.from(atob(hash.slice(6).replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
 const id=Array.from(b.subarray(0,12),v=>v.toString(16).padStart(2,'0')).join('');
 let pos=13+b[12];
 if(b[12]>56||pos>=b.length)throw Error('header');
 const name=driverName(new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(13,pos)));
 if(!name)throw Error('name');
 const trace=[];
 let ticks=0;
 while(pos<b.length){
  let value=0,shift=0,byte;
  do{
   if(pos>=b.length||shift>21)throw Error('length');
   byte=b[pos++];value|=(byte&127)<<shift;shift+=7
  }while(byte&128);
  const count=(value>>>5)+1;
  if((ticks+=count)>MAX_TICKS)throw Error('duration');
  trace.push([count,value&31])
 }
 return {id,name,trace}
}
