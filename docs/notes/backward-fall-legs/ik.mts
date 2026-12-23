import { REST_IO } from '../../../tools/src/meshes/death-rest-pass.ts'; import { Rig, tracksOf, clipRange } from '../../../tools/src/meshes/motion/rig.ts';
const sm=(u:number)=>{u=Math.max(0,Math.min(1,u));return u*u*(3-2*u);};const D=(a:any,b:any)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
for(const [f,men] of [['mortar_team',['mtr_crew0','mtr_crew1','mtr_no3']],['inf_grenadier',['gre0','gre1','gre2']]] as any){const d=await REST_IO().read('art/meshes/'+f+'.glb');const r=new Rig(d);
const tr=tracksOf(d.getRoot().listAnimations().find((a:any)=>a.getName()==='fall')!),[t0,t1]=clipRange(tr);const W1=r.worlds(r.sample(tr,t1)),W0=r.worlds(r.sample(tr,t0));
for(const man of men)for(const L of ['L','R']){const A=man+'_foot_'+L,H=man+'_thigh_'+L,K=man+'_shin_'+L;const l1=D(W0(H).t,W0(K).t),l2=D(W0(K).t,W0(A).t);
let tl=0;for(let t=0.6;t<1.4;t+=1/96){if(r.worlds(r.sample(tr,t))(A).t[1]<0.18)tl=t;}
const a0=r.worlds(r.sample(tr,tl))(A).t,a1=W1(A).t;let out:string[]=[];for(const tb of [1.5,1.8,2.1]){let kn=0,an=0,sp=0,far=0,prev:any=null,hipmax=0;for(let t=tl;t<=t1;t+=1/96){const h=r.worlds(r.sample(tr,t))(H).t;const u=sm((t-tl)/(tb-tl));let a=[0,1,2].map(i=>a0[i]+(a1[i]-a0[i])*u);let q=D(h,a);const over=q-(l1+l2);if(over>0){far=Math.max(far,over);}q=Math.min(q,l1+l2);
const x=(l1*l1-l2*l2+q*q)/(2*q),y=Math.sqrt(Math.max(0,l1*l1-x*x));const dir=[0,1,2].map(i=>(a[i]-h[i])/D(h,a));const up=Math.sqrt(Math.max(0,1-dir[1]*dir[1]));kn=Math.max(kn,h[1]+dir[1]*x+up*y);an=Math.max(an,a[1]);if(prev)sp=Math.max(sp,D(a,prev)*96);prev=a;}
out.push('to '+tb+': boot '+an.toFixed(2)+' knee '+kn.toFixed(2)+' slides '+sp.toFixed(1)+' m/s short by '+(far*100).toFixed(0)+'cm');}
console.log(man,L,'leg',(l1+l2).toFixed(2),'knee stands at',W0(K).t[1].toFixed(2),'leaves ground',tl.toFixed(2),'way',D(a0,a1).toFixed(2),'|',out.join(' | '));}}
