import { readdirSync } from 'node:fs';
import { REST_IO } from '../../../tools/src/meshes/death-rest-pass.ts'; import { Rig, tracksOf, clipRange } from '../../../tools/src/meshes/motion/rig.ts';
const io=REST_IO(); const files=process.argv.slice(2);
for(const f of files){try{const d=await io.read(f);const r=new Rig(d);
const names=d.getRoot().listNodes().map((n:any)=>n.getName());const men=names.filter((n:string)=>/_foot_L$/.test(n)).map((n:string)=>n.slice(0,-7));
for(const c of d.getRoot().listAnimations().filter((a:any)=>/^fall/.test(a.getName()))){const tr=tracksOf(c),[t0,t1]=clipRange(tr);const out:string[]=[];
for(const m of men){let best=0,bt=0,both=0,bbt=0,knee=0,up=0;const w0=r.worlds(r.sample(tr,t0));const kneeH=w0(m+'_shin_L').t[1];const N=Math.round((t1-t0)*48);let on=0;let face=0;
for(let i=0;i<=N;i++){const t=t0+i/48;const w=r.worlds(r.sample(tr,Math.min(t,t1)));const p=w(m+'_pelvis').t[1];const a=w(m+'_foot_L').t[1],b=w(m+'_foot_R').t[1];if(p<0.55*w0(m+'_pelvis').t[1]){if(Math.max(a,b)>best){best=Math.max(a,b);bt=t;}if(Math.min(a,b)>both){both=Math.min(a,b);bbt=t;}if(Math.min(a,b)>kneeH)up+=1/48;}}
out.push(m+' '+best.toFixed(2)+'@'+bt.toFixed(2)+' both '+both.toFixed(2)+'@'+bbt.toFixed(2)+' over knee '+up.toFixed(2)+'s');}
console.log(f.split('/').pop()!.replace('.glb','').padEnd(18),c.getName().padEnd(8),(t1-t0).toFixed(2)+'s',out.join(' | '));}}catch(e:any){console.log(f,e.message.slice(0,80));}}
