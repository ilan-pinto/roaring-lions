/** GH-3213: "Players per day" on /stats as a line chart, drawn by the page's own script from the answers it already has. The three
 *  parts go into `stats-page.ts` as text. The script is text and not a function's `toString()`, because the bundler adds calls of its
 *  own helper to a function that holds others, and the page has no such helper. */
import { EVENTS_RETENTION_MS } from './ingest';

export const PLAYERS_LINE_CSS = `
.pl-read{display:flex;flex-wrap:wrap;gap:2px 18px;margin:0 0 10px;min-height:1.5em}@media(max-width:560px){.pl-read{min-height:calc(3em + 2px);align-content:start}}.pl-read svg{width:26px;height:10px;vertical-align:middle;margin-right:6px}
.pl-box{padding:6px 22px 26px 40px}.pl-plot{position:relative;height:200px;cursor:crosshair;touch-action:pan-y pinch-zoom;outline-offset:6px}.pl-plot>svg{display:block;width:100%;height:100%;overflow:visible}
.pl-plot path,.pl-read path{fill:none;stroke-width:2;stroke-linejoin:round;vector-effect:non-scaling-stroke}.pl-plot .pl-grid{stroke:var(--rule);stroke-width:1}
.pl-new{stroke:var(--accent)}.pl-returning{stroke:var(--ink);stroke-dasharray:6 4}.pl-plot path.pl-lone{stroke-width:8;stroke-linecap:round;stroke-dasharray:none}.pl-plot path.pl-returning.pl-lone{stroke-linecap:square;stroke-width:7}
.pl-tick{position:absolute;color:var(--muted);font:12px 'IBM Plex Mono',monospace;white-space:nowrap}.pl-tick.y{right:calc(100% + 8px);transform:translateY(-50%)}.pl-tick.x{top:calc(100% + 8px);transform:translateX(-50%)}
.pl-at{position:absolute;top:0;bottom:0;width:1px;background:var(--muted)}.pl-dot{position:absolute;width:12px;height:12px;margin:-6px;border:2px solid var(--ground);background:var(--accent);border-radius:50%}.pl-dot.returning{background:var(--ink);border-radius:0}
`;

export const PLAYERS_LINE_HTML = `<div id="players-line" hidden>
<p class="pl-read"><b id="pl-day"></b><span><svg viewBox="0 0 26 10" aria-hidden="true"><path class="pl-new" d="M0 5H26"/></svg>New <b id="pl-new"></b></span><span><svg viewBox="0 0 26 10" aria-hidden="true"><path class="pl-returning" d="M0 5H26"/></svg>Returning <b id="pl-returning"></b></span><span class="muted" id="pl-part"></span></p>
<div class="pl-box"><div class="pl-plot" id="pl-plot" tabindex="0" role="slider" aria-label="Players per day: the day shown" aria-valuemin="1"></div></div>
<p class="muted" id="pl-note" hidden></p></div>
<p class="muted" id="pl-none" hidden>No players on any day the data covers.</p>
`;

export const PLAYERS_LINE_JS = `
/* The days of the chart, one after the other up to today. rows: the listed days; reach: /stats/api/reach (null: it did not answer);
   max: the most days drawn. A listed day has its figures. A day with no players is not listed: it is 0 where the data covers the whole
   of it, and null (a gap in the lines) where it does not: before the range starts, before the oldest event that was read, past the
   days events are kept, and from the time on that telemetry is held back.
   off: listed days the chart has no place for. */
function playerDays(rows,range,reach,now,max){
  const DAY=864e5,today=Math.floor(now/DAY),listed=new Map(rows.map((r)=>[Date.parse(r.day+'T00:00:00Z')/DAY,r]));
  const back=range==='7d'?7:range==='30d'?30:0,since=Math.max(now-${EVENTS_RETENTION_MS},back?now-back*DAY:0);
  const before=reach?reach.events.before??-1:Infinity,held=reach&&reach.held?reach.held.since:Infinity;
  const first=back?today-back:Math.min(today,...[...listed.keys()].filter((d)=>d<=today));
  const days=[];
  for(let d=Math.max(first,today-max+1);d<=today;d++){
    const r=listed.get(d),whole=d*DAY>=since&&d*DAY>before&&(d+1)*DAY<=held;
    listed.delete(d);
    days.push({at:d*DAY,new:r?Number(r.new):whole?0:null,returning:r?Number(r.returning):whole?0:null,whole,today:d===today});
  }
  return {days,off:listed.size};
}
/* The steps of the figures' axis: whole numbers from 0 to the first step that holds the most, five at most. */
function playerSteps(most){
  let step=1;
  for(let i=0;most/step>4;i++)step=[2,5,10][i%3]*10**Math.floor(i/3);
  return Array.from({length:Math.max(1,Math.ceil(most/step))+1},(_,i)=>i*step);
}
const dayName=(t,year)=>new Date(t).toLocaleDateString('en-GB',{timeZone:'UTC',day:'numeric',month:'short',...(year?{year:'numeric'}:{})});
let playerDay=()=>{},playerAt=0,playerLast=0;
function drawPlayers(rows,range,reach,now){
  const {days,off}=playerDays(rows,range,reach,now,LISTS.days),n=days.length;
  $('players-line').hidden=rows.length===0;$('pl-none').hidden=rows.length>0;
  const steps=playerSteps(Math.max(1,...days.map((d)=>Math.max(d.new??0,d.returning??0)))),top=steps[steps.length-1];
  const x=(i)=>n<2?50:100*i/(n-1),y=(v)=>100-100*v/top;
  /* One path for each unbroken run of days; a run of one day is a dot, since a line needs two. */
  const line=(key)=>{
    let line='',lone='';
    days.forEach((d,i)=>{
      if(d[key]===null)return;
      const open=i>0&&days[i-1][key]!==null,on=i<n-1&&days[i+1][key]!==null,p=x(i)+' '+y(d[key]);
      if(open||on)line+=(open?'L':'M')+p;else lone+='M'+p+'h0';
    });
    return (line?'<path class="pl-'+key+'" d="'+line+'"/>':'')+(lone?'<path class="pl-'+key+' pl-lone" d="'+lone+'"/>':'');
  };
  const parts=Math.min(4,n-1),marks=[...new Set(Array.from({length:parts+1},(_,k)=>parts?Math.round(k*(n-1)/parts):0))];
  $('pl-plot').innerHTML='<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="pl-grid" d="'+steps.map((v)=>'M0 '+y(v)+'H100').join('')+'"/>'+line('new')+line('returning')+'</svg>'
    +steps.map((v)=>'<span class="pl-tick y" style="top:'+y(v)+'%">'+v+'</span>').join('')+marks.map((i)=>'<span class="pl-tick x" style="left:'+x(i)+'%">'+dayName(days[i].at)+'</span>').join('')
    +'<i class="pl-at"></i><i class="pl-dot new"></i><i class="pl-dot returning"></i>';
  $('pl-note').textContent=[days.some((d)=>d.new===null)?!reach?'Where the lines stop no players are listed, and this page could not check that the data covers the day.':'Where the lines stop, the data does not cover the whole day.':'',off?fmt(off,0)+' listed day'+(off>1?'s are':' is')+' not on the chart, which ends today and shows at most '+LISTS.days+' days.':''].filter(Boolean).join(' ');
  $('pl-note').hidden=$('pl-note').textContent==='';
  playerLast=n-1;
  playerDay=(i)=>{
    playerAt=Math.max(0,Math.min(n-1,i));
    const d=days[playerAt],gap=d.new===null,plot=$('pl-plot');
    $('pl-day').textContent=dayName(d.at,true);$('pl-new').textContent=fmt(d.new,0);$('pl-returning').textContent=fmt(d.returning,0);
    $('pl-part').textContent=gap?'No figures for this day.':!d.whole?'May be incomplete.':d.today?'So far today.':'';
    plot.querySelector('.pl-at').style.left=x(playerAt)+'%';
    for(const key of ['new','returning']){const dot=plot.querySelector('.pl-dot.'+key);dot.hidden=gap;dot.style.left=x(playerAt)+'%';dot.style.top=y(d[key]??0)+'%'}
    plot.setAttribute('aria-valuemax',n);plot.setAttribute('aria-valuenow',playerAt+1);
    plot.setAttribute('aria-valuetext',$('pl-day').textContent+': '+(gap?'':fmt(d.new,0)+' new, '+fmt(d.returning,0)+' returning. ')+$('pl-part').textContent);
  };
  playerDay(n-1);
}
for(const on of ['pointermove','pointerdown'])$('pl-plot').addEventListener(on,(e)=>{const box=$('pl-plot').getBoundingClientRect();playerDay(Math.round(playerLast*(e.clientX-box.left)/box.width))});
$('pl-plot').addEventListener('keydown',(e)=>{
  const to={ArrowLeft:playerAt-1,ArrowDown:playerAt-1,ArrowRight:playerAt+1,ArrowUp:playerAt+1,PageDown:playerAt-7,PageUp:playerAt+7,Home:0,End:playerLast}[e.key];
  if(to===undefined||e.metaKey||e.ctrlKey||e.altKey)return;
  e.preventDefault();playerDay(to);
});
`;
