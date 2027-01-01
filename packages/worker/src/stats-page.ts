import palette from '../../../data/palette.json';
import { TELEMETRY_ORDER_VERBS } from '@lions/data/telemetry';
import { testerLink } from './tester-link';
import { NEW_COUNT_MAX } from './feedback-triage';
import { CRASHES_A_DAY } from './stat-day';
import { LIST_MAX } from './list-limits';
import { READ_MAX } from './recent-events';
import { PLAYERS_LINE_CSS, PLAYERS_LINE_HTML, PLAYERS_LINE_JS } from './players-line';
import { DESYNC_READ_MAX, MATCH_HAND_MAX, MATCH_READ_MAX } from './online-stats';

/** GH-3004: D1's size limit for a database on the Free plan, in megabytes, as the page shows it beside the size. */
export const DB_LIMIT_MB = 500;

const ramp = (name: string, i: number): string =>
  (palette as { ramps: Record<string, { colors: string[] }> }).ramps[name].colors[i];

/** The palette-derived CSS variables and self-hosted @font-face rules shared by
 *  the dashboard (stats-page.ts) and the login page (login-page.ts), so a page
 *  gated by a password looks like the page it is gating rather than a second
 *  design. Each caller wraps this in its own `<style>...</style>` plus its own
 *  page-specific rules. */
export const STATS_STYLE_HEAD = `
@font-face{font-family:Barlow;src:url(/fonts/barlow-latin-400.woff2) format('woff2');font-weight:400}
@font-face{font-family:Barlow;src:url(/fonts/barlow-latin-600.woff2) format('woff2');font-weight:600}
@font-face{font-family:'Big Shoulders Display';src:url(/fonts/big-shoulders-display-latin.woff2) format('woff2');font-weight:100 900}
@font-face{font-family:'IBM Plex Mono';src:url(/fonts/ibm-plex-mono-latin-400.woff2) format('woff2')}
:root{--ground:${ramp('limestone', 0)};--surface:${ramp('limestone', 1)};--ink:${ramp('shadow', 0)};--muted:${ramp('gunmetal', 2)};
--rule:${ramp('gunmetal', 0)};--accent:${ramp('olive', 1)};--bad:${ramp('terracotta', 1)};--good:${ramp('scrub', 1)}}
*{box-sizing:border-box}body{margin:0;padding:0 16px 64px;background:var(--ground);color:var(--ink);font:16px/1.5 Barlow,Arial,sans-serif}
main{max-width:1080px;margin:0 auto}h1{font:800 48px/1 'Big Shoulders Display',Impact,sans-serif;text-transform:uppercase;margin:32px 0 8px}
`;

export const STATS_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Roaring Lions Stats</title>
<style>${STATS_STYLE_HEAD}
h2{font:700 26px/1.1 'Big Shoulders Display',Impact,sans-serif;text-transform:uppercase;border-top:1px solid var(--rule);padding-top:14px;margin:40px 0 12px}
.controls{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0;align-items:center}select,button,input{font:inherit;padding:4px 8px}
#share-out{flex:1;min-width:220px;font-family:'IBM Plex Mono',monospace}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px}
.stat{background:var(--surface);border-top:3px solid var(--ink);padding:12px}.stat b{display:block;font:800 34px/1 'Big Shoulders Display',sans-serif}
.wrap{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:15px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--rule)}
th{font:600 12px 'IBM Plex Mono',monospace;text-transform:uppercase;color:var(--muted)}td.n{text-align:right;font-family:'IBM Plex Mono',monospace}
.bar{height:14px;background:var(--accent)}.drop{background:var(--bad)}.over{color:var(--bad)}.muted{color:var(--muted)}
.hdr{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:8px}
.hdr nav{display:flex;gap:16px;align-items:baseline}
.hdr a{color:var(--muted);font:600 13px 'IBM Plex Mono',monospace;text-transform:uppercase;text-decoration:none;border-bottom:1px solid var(--rule)}
.hdr a[aria-current]{color:var(--ink);border-bottom-color:var(--ink)}
.hdr form.logout{margin:0}.hdr form.logout button{background:none;border:0;border-bottom:1px solid var(--rule);padding:0;cursor:pointer;color:var(--muted);font:600 13px 'IBM Plex Mono',monospace;text-transform:uppercase}
.badge{background:var(--bad);color:var(--surface);padding:0 6px;margin-left:6px}.badge:empty{display:none}${PLAYERS_LINE_CSS}</style></head><body><main>
<div class="hdr"><h1>Roaring Lions Stats</h1><nav><a href="/stats" aria-current="page">Players</a><a href="/stats/feedback">Feedback<span class="badge" id="fb-new"></span></a><a href="/stats/members">Members</a><form method="post" action="/stats/logout" class="logout"><button type="submit">Sign out</button></form></nav></div>
<p class="muted">Anonymous telemetry from the deployed game. Sandbox traffic is excluded.</p>
<div class="controls">
<select id="range"><option value="7d">Last 7 days</option><option value="30d" selected>Last 30 days</option><option value="all">All time</option></select>
<select id="who"><option value="all">Everyone</option><option value="testers">Testers only</option></select>
<select id="tester"><option value="">Any tester</option></select>
</div>
<p data-cut="page" style="font-weight:600" hidden></p>
<p class="muted" id="db-size" hidden></p>
<p id="db-held" style="font-weight:600" hidden></p>
<p class="muted" data-cut="events" data-panel="summary" hidden></p><div class="stats" id="summary"></div>
<h2>Players per day</h2><p class="muted" data-cut="events" data-panel="perday" hidden></p><p class="muted" data-cut="more-days" hidden></p>${PLAYERS_LINE_HTML}<details><summary>Figures by day</summary><div class="wrap"><table id="perday"></table></div></details>
<h2>Campaign funnel</h2><p class="muted" data-cut="events" data-panel="funnel" hidden></p><div class="wrap"><table id="funnel"></table></div>
<h2>Tutorial funnel</h2><p class="muted" data-cut="events" data-panel="funnel" hidden></p><p class="muted" data-cut="more-steps" hidden></p><div class="wrap"><table id="tutorial"></table></div>
<h2>Tutorial funnel, legacy 14 steps (before the nine-beat cut)</h2><p class="muted" data-cut="events" data-panel="funnel" hidden></p><div class="wrap"><table id="tutorial-legacy"></table></div>
<h2>Missions</h2><p class="muted" data-cut="events" data-panel="missions" hidden></p><div class="wrap"><table id="missions"></table></div>
<h2>Brigade accounts</h2><p class="muted" data-cut="accounts" hidden></p><p class="muted" data-cut="more-accounts" hidden></p><div class="wrap"><table id="accounts"></table></div>
<h2>Loadouts</h2><p class="muted">A name the page does not know is counted as other: its figures are of different names, not of units, and all the names the game does not have are one name a report.</p><p class="muted" data-cut="events" data-panel="loadouts" hidden></p><div class="wrap"><table id="loadout-units"></table></div><div class="wrap"><table id="loadout-orders"></table></div>
<h2>Field health</h2>
<p class="muted">From the crash, frame-time and start-up events (GH-1410). A session is crash-free when it sent no error. Percentiles are the median of the samples' own, grouped by graphics-card family. A crash counts once for each report that held it: the game sends one as it happens.</p>
<p class="muted" data-cut="events" data-panel="health" hidden></p>
<div class="stats" id="health"></div>
<p class="muted" data-cut="more-errors" hidden></p>
<div class="wrap"><table id="health-errors"></table></div>
<div class="wrap"><table id="health-frames"></table></div>
<h2>Desktop crashes</h2>
<p class="muted">Reports from the packaged desktop build's own endpoint (GH-1414), stored only while the crash flag is open. The newest 50 in the range, then a count by kind, version and graphics-card family. Stack locations are inside the game's own files.</p>
<p class="muted" data-cut="crashes" hidden></p>
<p class="muted" data-cut="more-groups" hidden></p>
<div class="wrap"><table id="crash-groups"></table></div>
<div class="wrap"><table id="crash-latest"></table></div>
<h2>Online</h2>
<p class="muted">Finished versus matches with at least one signed-in player, friends' rooms and public matches together. Not counted: a match between two guests, and a match that ended with no result. A desync is a match whose two games stopped matching, whoever played; desyncs are kept 180 days. Only the range above applies here, not the tester filters.</p>
<p class="muted" id="online-note" hidden></p>
<div class="stats" id="online"></div>
<div class="wrap"><table id="online-days"></table></div>
<div class="wrap"><table id="online-endings"></table></div>
<div class="wrap"><table id="online-maps"></table></div>
<div class="wrap"><table id="online-desyncs"></table></div>
<h2>Testers</h2>
<div class="controls">
<input id="share-name" placeholder="tester name" maxlength="32" autocomplete="off">
<button id="share-make">Create link</button>
<input id="share-out" readonly placeholder="link appears here" aria-label="Tester link">
</div>
<p class="muted" id="share-msg" aria-live="polite"></p>
<p class="muted">The name sticks to the browser that opens the link, until its site data is cleared. Send each tester their own link.</p>
<p class="muted" data-cut="testers" hidden></p>
<p class="muted" data-cut="more-testers" hidden></p>
<div class="wrap"><table id="testers"></table></div>
<h2 id="tl-title" hidden>Timeline</h2><p class="muted" data-cut="timeline" hidden></p><p class="muted" data-cut="more-timeline" hidden></p><div class="wrap"><table id="timeline"></table></div>
<h2>Blank a name</h2>
<div class="controls">
<input id="blank-id" placeholder="public id (8 characters)" maxlength="8" autocomplete="off" aria-label="Public id">
<button id="blank-member">Blank a player's name</button>
<input id="blank-bot" placeholder="typed bot model name" maxlength="64" autocomplete="off" aria-label="Bot model name">
<button id="blank-bot-go">Blank a bot model name</button>
</div>
<p class="muted" id="blank-msg" aria-live="polite"></p>
</main><script>
const $=(id)=>document.getElementById(id);
const esc=(s)=>String(s??'').replace(/[&<>"]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const fmt=(n,d=1)=>n==null?'—':Number(n).toFixed(d);
const qs=()=>{const p=new URLSearchParams({range:$('range').value,who:$('who').value});if($('tester').value)p.set('tester',$('tester').value);return p};
const get=(path,p=qs())=>fetch('/stats/api/'+path+'?'+p).then((r)=>r.ok?r.json():Promise.reject(new Error('stats '+path+': '+r.status)));
const getOr=(path,fallback)=>Promise.resolve().then(()=>get(path)).catch(()=>fallback);
const table=(el,head,rows)=>{el.innerHTML='<tr>'+head.map((h)=>'<th>'+h+'</th>').join('')+'</tr>'+rows.join('')};
const OTHERS=(n)=>n?' <span class="muted">('+fmt(n,0)+' other)</span>':'';
const VERBS=${JSON.stringify(TELEMETRY_ORDER_VERBS)};
function accountRow(a){
  /* GH-3004: each list comes as the start of its stored text, with the count of all its names. A name is of the characters of an id,
     so it is whole between its quotes; the one the cut went through has no closing quote. A name the game does not have is stored as ~other in
     its place: those are counted, after the names. */
  const names=(text)=>Array.from(String(text).matchAll(/"([a-z0-9_.]+|~other)"/g),(m)=>m[1]);
  const shown=(found,all,label)=>{
    const known=found.filter((n)=>n!=='~other').map(label),others=found.length-known.length;
    const parts=known.concat(others>0?[fmt(others,0)+' other']:[]);
    return parts.length===0?(all>0?fmt(all,0)+' not shown':''):parts.join(', ')+(all>found.length?' and '+fmt(all-found.length,0)+' more':'');
  };
  const units=names(a.unlocks),tiers=names(a.tiers);
  return '<tr>'+'<td>'+esc(a.player)+'</td>'+'<td>'+esc(a.tester??'—')+'</td>'+'<td class="n">'+fmt(a.credits,0)+'</td>'+'<td class="n">'+fmt(a.earned,0)+'</td>'+'<td class="n" title="'+esc(shown(units,a.unlocked,(n)=>n))+'">'+fmt(a.unlocked,0)+'</td>'+'<td>'+esc(shown(tiers,a.upgrades,(t)=>t.replace(/\\./g,' ')))+'</td>'+'<td>'+esc(new Date(a.lastSeen).toISOString().slice(0,16).replace('T',' '))+'</td>'+'</tr>';
}
const utc=(t)=>new Date(t).toISOString().slice(0,16).replace('T',' ')+' UTC';
/* What the lists show: their limits, and the note of one that has more rows than that. */
const LISTS=${JSON.stringify(LIST_MAX)};
const MORE={days:'Only the newest '+LISTS.days+' days are listed. There are more.',steps:'Only the '+LISTS.steps+' steps the most players reached are listed, in both tutorial tables together. There are more.',
  accounts:'Only the '+LISTS.accounts+' newest snapshots are listed. There are more.',errors:'Only the first '+LISTS.errors+' crashes are listed. There are more.',groups:'Only the '+LISTS.groups+' largest groups are listed. There are more.',
  testers:'Only the '+LISTS.testers+' testers seen last are listed. There are more.',timeline:'Only the newest '+LISTS.timeline+' events are listed. There are more.'};
const moreNotes=(over)=>Object.fromEntries(Object.keys(MORE).map((k)=>['more-'+k,over[k]?MORE[k]:'']));
/* Once there are stored days: which figures of each event panel are totals over the whole range, and which are recent only. */
function totalNotes(r,max){
  const t=r.totals,before=r.events.before;
  const recent='recent only: '+(before==null?'they read the newest '+max+' stored events, which is everything stored':
    'they reach back to '+utc(before)+(r.events.inRange?', which is later than the chosen range starts, so counts are too low, and rates and medians cover the newer events only':', which covers the chosen range'))+'.';
  const gap=t.gap?' More than '+max+' events arrived after '+utc(t.through)+': those received up to '+utc(before)+' are not in the totals yet, so they are too low for now.':'';
  const d=t.crashes,cap=d.length?' On '+d[0]+(d.length>1?' and '+(d.length-1)+' more day'+(d.length>2?'s':''):'')+' there were more different crashes than the ${CRASHES_A_DAY} a day keeps: of the '+fmt(t.crashReports,0)+' crash reports received then, some are of crashes not listed, and the count of a listed one may be too high or too low.':'';
  return {panels:{
    summary:'Hours played is a total for the whole range.'+gap+' The other figures here are '+recent,
    perday:'These figures are '+recent+(r.events.inRange?' The first day shown may be incomplete.':''),
    funnel:'These figures are '+recent,
    missions:'Attempts, win rate, top loss cause, mean ROE and most-failed objective are totals for the whole range.'+gap+' Median minutes are '+recent,
    loadouts:'Every figure here is a total for the whole range. The means are over the runs with data, the number in brackets.'+gap,
    health:'Boots, the reports of a crash and the samples of a graphics-card family are totals for the whole range, and crashes are listed by their reports.'+gap+cap+' The other figures here, and the name and message of a crash, are '+recent
  }};
}
/* The telemetry database's size, in megabytes of a million bytes, against the plan's limit; '' when the read reported none. */
function dbLine(r){
  if(!r||typeof r.dbBytes!=='number')return '';
  const mb=r.dbBytes/1e6;
  return 'Telemetry database: '+fmt(mb,mb<10?1:0)+' of ${DB_LIMIT_MB} MB'+(typeof r.lineBytes==='number'?'. Reports are held back from '+fmt(r.lineBytes/1e6,0)+' MB.':'');
}
/* GH-3004: '' unless /api/events is holding telemetry back (r.held, from /stats/api/reach): since when, the last size a write read, and the last day whose test read none. */
function heldLine(r){
  const h=r&&r.held;
  if(!h)return '';
  const day=(d)=>new Date(d*864e5).toISOString().slice(0,10);
  return 'Telemetry is held back since '+new Date(h.since).toISOString().slice(0,16).replace('T',' ')+' UTC: the database reached its line. One report a day is stored to test the size.'
    +(h.size?' Last size read: '+fmt(h.size.bytes/1e6,0)+' MB on '+day(h.size.day)+'.':'')
    +(typeof h.failed==='number'?' Last test that read no size: '+day(h.failed)+'; that day stayed closed.':'');
}
/* What each note says about data the panels did not read; '' hides it. r is /stats/api/reach (null: it did not answer), cr the crash panel's answer; testers: the view is one of testers, which the daily totals do not tell apart. */
function cutNotes(r,cr,testers){
  const unknown='This page could not check whether older data was left out of these figures.';
  const max='${READ_MAX.toLocaleString('en-US')}',newest='only the newest '+max+' ';
  const back=(what,t,rest)=>t==null?'':what+' '+utc(t)+': '+newest+rest;
  const crashes=back('These counts reach back to',cr&&cr.before,'crash reports are read. Reports received earlier are not counted.');
  if(!r)return {page:unknown,events:unknown,testers:unknown,timeline:unknown,accounts:unknown,crashes};
  const events=(testers?'The testers view is recent only. ':'')+back('These figures reach back to',r.events.inRange?r.events.before:null,'stored events are read. The chosen range starts earlier, so counts are too low, rates and medians cover the newer events only, and the first day shown may be incomplete.');
  return {
    ...(r.totals?totalNotes(r,max):{}),
    events,
    testers:[back('Furthest won reaches back to',r.events.before,'stored events are read, so it can be too low or missing.'),
      back('This list reaches back to first visits on',r.players.before,'browsers are read, so a tester who first came earlier can be missing, or show too few missions and hours.')].filter(Boolean).join(' '),
    timeline:back('This timeline reaches back to',r.events.before,'stored events are searched. Earlier ones are not listed.'),
    accounts:back('This list reaches back to',r.accounts.before,'account snapshots are read. Older ones are not listed.'),
    crashes,
    page:(testers?'The testers view is recent only: its event figures read the newest '+max+' stored events, never the daily totals. ':'')+(r.totals?'Totals below count everything received up to '+utc(r.totals.through)+', and the newest events after that. They go by whole UTC days of receipt, from the day the range starts in. Figures marked recent only read the newest '+max+' stored events'+(r.events.before!=null?' and reach back to '+utc(r.events.before):'')+', and go by the clock of the player.':r.events.before!=null?'This page reads the newest '+max+' stored events: its figures reach back to '+utc(r.events.before)+'.':
      r.players.before!=null||r.accounts.before!=null||crashes?'This page reads the newest '+max+' rows of each kind, and some lists below are cut off: the note beside each says how far back it reaches.':'')
  };
}
${PLAYERS_LINE_JS.trim()}
async function load(){
  const range=$('range').value; // the one these requests carry
  const [s,days,fun,mis,tes,acc,loads,hl,cr,rc]=await Promise.all([getOr('summary',null),get('per-day'),get('funnel'),getOr('missions',null),get('testers'),getOr('accounts',[]),getOr('loadouts',{missions:[]}),getOr('health',null),getOr('crashes',null),getOr('reach',null)]);
  const over=(rows,limit)=>!!rows&&rows.length>limit;
  const notes={...cutNotes(rc,cr,$('who').value==='testers'||$('tester').value!==''),...moreNotes({days:over(days,LISTS.days),steps:fun.moreSteps,accounts:over(acc,LISTS.accounts),errors:over(hl&&hl.topErrors,LISTS.errors),groups:over(cr&&cr.groups,LISTS.groups),testers:over(tes,LISTS.testers)})};
  const down={summary:!s,missions:!mis};
  $('db-size').textContent=dbLine(rc);$('db-size').hidden=dbLine(rc)==='';
  $('db-held').textContent=heldLine(rc);$('db-held').hidden=heldLine(rc)==='';
  for(const p of document.querySelectorAll('[data-cut]')){if(p.dataset.cut==='more-timeline')continue;const n=down[p.dataset.panel]?'These figures could not be read.':(notes.panels&&notes.panels[p.dataset.panel])??notes[p.dataset.cut];p.textContent=n;p.hidden=n===''||(p.dataset.cut==='timeline'&&$('tl-title').hidden)}
  $('summary').innerHTML=!s?'':[['Players',s.players,0],['Sessions',s.sessions,0],['Hours played',s.hoursPlayed,1],['Median min / player',s.medianMinutesPerPlayer,0],['Came back another day',s.returnedDay2,0,' ('+Math.round(100*s.returnRate)+'%)']]
    .map(([l,v,d,suffix])=>'<div class="stat"><b>'+fmt(v,d)+(suffix||'')+'</b>'+l+'</div>').join('');
  const maxDay=Math.max(1,...days.slice(-LISTS.days).map((d)=>d.new+d.returning));
  table($('perday'),['Day','New','Returning',''],days.slice(-LISTS.days).map((d)=>'<tr><td>'+esc(d.day)+'</td><td class="n">'+fmt(d.new,0)+'</td><td class="n">'+fmt(d.returning,0)+'</td><td style="width:40%"><div class="bar" style="width:'+(100*(d.new+d.returning)/maxDay)+'%"></div></td></tr>'));
  drawPlayers(days.slice(-LISTS.days),range,rc,Date.now());
  const top=Math.max(1,fun.campaign[0]?.started||0);let worst=-1,worstAt=-1;
  fun.campaign.forEach((r,i)=>{if(i>0){const drop=fun.campaign[i-1].started-r.started;if(drop>worst){worst=drop;worstAt=i}}});
  table($('funnel'),['Mission','Started','Won','Reached'],fun.campaign.map((r,i)=>'<tr><td>'+esc(r.mission)+'</td><td class="n">'+fmt(r.started,0)+'</td><td class="n">'+fmt(r.won,0)+'</td><td style="width:35%"><div class="bar'+(i===worstAt?' drop':'')+'" style="width:'+(100*r.started/top)+'%"></div></td></tr>'));
  const tut=(rows)=>{const top=Math.max(1,rows[0]?.players||0);return rows.map((r)=>'<tr><td>'+fmt(r.step+1,0)+'</td><td>'+esc(r.id??'—')+'</td><td class="n">'+fmt(r.players,0)+'</td><td style="width:40%"><div class="bar" style="width:'+(100*r.players/top)+'%"></div></td></tr>')};
  table($('tutorial'),['Beat','Id','Players',''],tut(fun.tutorial.filter((r)=>!r.legacy)));
  table($('tutorial-legacy'),['Step','Id','Players',''],tut(fun.tutorial.filter((r)=>r.legacy)));
  table($('missions'),['Mission','Attempts','Win %','Median min','Target','Top loss cause','Mean ROE','Most-failed objective'],(mis??[]).map((m)=>'<tr><td>'+esc(m.mission)+'</td><td class="n">'+fmt(m.attempts,0)+'</td><td class="n">'+esc(m.winRate==null?'—':Math.round(100*m.winRate))+'</td><td class="n'+(m.medianWinMinutes!=null&&m.targetMinutes!=null&&m.medianWinMinutes>m.targetMinutes?' over':'')+'">'+fmt(m.medianWinMinutes)+'</td><td class="n">'+fmt(m.targetMinutes,0)+'</td><td>'+esc(m.topCause??'—')+OTHERS(m.otherCauses)+'</td><td class="n">'+fmt(m.meanRoe,0)+'</td><td>'+esc(m.mostFailedObjective??'—')+OTHERS(m.otherObjectives)+'</td></tr>'));
  table($('testers'),['Tester','Missions won','Furthest won','Hours','Last seen'],tes.slice(0,LISTS.testers).map((t)=>'<tr><td><button data-t="'+esc(t.tester)+'">'+esc(t.tester)+'</button> <button data-t="'+esc(t.tester)+'" data-share title="Create and copy a link for this tester">Share</button></td><td class="n">'+fmt(t.missionsWon,0)+'</td><td>'+esc(t.furthestWon??'—')+'</td><td class="n">'+fmt(t.hours)+'</td><td>'+esc(new Date(t.lastSeen).toISOString().slice(0,16).replace('T',' '))+'</td></tr>'));
  const sel=$('tester'),cur=sel.value;sel.innerHTML='<option value="">Any tester</option>'+tes.map((t)=>'<option'+(t.tester===cur?' selected':'')+'>'+esc(t.tester)+'</option>').join('');
  /*gh254*/
  table($('accounts'),['Player','Tester','Credits','Earned','Units unlocked','Upgrades','Last seen'],acc.slice(0,LISTS.accounts).map(accountRow));
  const unitRows=[];
  for(const m of loads.missions){for(const u of m.units){unitRows.push('<tr>'+'<td>'+esc(m.mission)+'</td>'+'<td>'+esc(u.unit)+'</td>'+'<td class="n">'+fmt(u.deployed)+'</td>'+'<td class="n">'+fmt(u.fromRoster)+'</td>'+'<td class="n">'+fmt(u.bought)+'</td>'+'<td class="n">'+fmt(m.runs,0)+' ('+fmt(m.loadoutRuns,0)+' with data)</td>'+'</tr>')}}
  table($('loadout-units'),['Mission','Unit','Deployed / run','From roster / run','Bought / run','Runs'],unitRows);
  table($('loadout-orders'),['Mission',...VERBS],loads.missions.map((m)=>'<tr>'+'<td>'+esc(m.mission)+'</td>'+VERBS.map((v)=>'<td class="n">'+fmt(m.orders[v])+'</td>').join('')+'</tr>'));
  /*/gh254*/
  /*gh1410*/
  if(hl){
    const cf=hl.crashFreeRate==null?'—':(100*hl.crashFreeRate).toFixed(1)+'%';
    $('health').innerHTML=[['Crash-free sessions',cf,hl.crashedSessions+' of '+hl.sessions+' sessions had an error'],['Median time to first frame',hl.boot.medianMs==null?'—':fmt(hl.boot.medianMs,0)+' ms',hl.boot.n+' boots'],['95th percentile start-up',hl.boot.p95Ms==null?'—':fmt(hl.boot.p95Ms,0)+' ms','']]
      .map(([l,v,note])=>'<div class="stat"><b>'+esc(v)+'</b>'+l+(note?' <span class="muted">('+esc(note)+')</span>':'')+'</div>').join('');
    table($('health-errors'),['Crash','Error','Message','Sessions','Reports'],hl.topErrors.slice(0,LISTS.errors).map((e)=>'<tr><td class="mono">'+esc(e.hash)+'</td><td>'+esc(e.name||'—')+'</td><td>'+esc(e.message||(e.name?'':'—'))+'</td><td class="n">'+fmt(e.sessions,0)+'</td><td class="n">'+fmt(e.count,0)+'</td></tr>'));
    table($('health-frames'),['GPU family','Samples','Sessions','p50 ms','p95 ms','p99 ms','Median units'],hl.frames.map((r)=>'<tr><td>'+esc(r.family)+'</td><td class="n">'+fmt(r.samples,0)+'</td><td class="n">'+fmt(r.sessions,0)+'</td><td class="n">'+fmt(r.p50)+'</td><td class="n">'+fmt(r.p95)+'</td><td class="n">'+fmt(r.p99)+'</td><td class="n">'+fmt(r.medianUnits,0)+'</td></tr>'));
  }
  /*/gh1410*/
  /*gh1414*/
  if(cr&&Array.isArray(cr.latest)&&Array.isArray(cr.groups)){
    table($('crash-groups'),['Kind','Version','GPU family','Reports','Launches'],cr.groups.slice(0,LISTS.groups).map((g)=>'<tr><td>'+esc(g.kind)+'</td><td>'+esc(g.version)+'</td><td>'+esc(g.gpu)+'</td><td class="n">'+fmt(g.n,0)+'</td><td class="n">'+fmt(g.launches,0)+'</td></tr>'));
    const what=(c)=>c.name?c.name+': '+c.message:(c.process?c.process+(c.service?' ('+c.service+')':'')+' ':'')+c.reason+(c.exit_code==null?'':', exit '+c.exit_code);
    table($('crash-latest'),['Received','Kind','What','Build','Machine','Screen','Up (s)','Stack'],cr.latest.map((c)=>'<tr><td>'+esc(new Date(c.received_at).toISOString().slice(0,16).replace('T',' '))+'</td><td>'+esc(c.kind)+'</td><td>'+esc(what(c))+'</td><td>'+esc(c.version+(c.commit?' '+c.commit.slice(0,9):'')+', Electron '+c.electron)+'</td><td>'+esc(c.platform+' '+c.arch+', '+c.gpu)+'</td><td>'+esc((c.screen??'—')+(c.mission?' '+c.mission:''))+'</td><td class="n">'+fmt(c.uptime_s,0)+'</td><td class="mono"><pre>'+esc(c.stack.join('\\n'))+'</pre></td></tr>'));
  }
  /*/gh1414*/
}
/* The Online panel. Its own fetch: a slow or missing accounts database leaves the rest of the page as it is. */
function onlineNote(o){
  if(!o)return 'This panel could not be read.';
  return [o.capped?'More than ${MATCH_READ_MAX.toLocaleString('en-US')} matches are stored and this panel reads that many, in no order of time: the counts are too low, and shares and medians are a sample.':'',
    o.cut?'The range holds more than ${MATCH_HAND_MAX} matches: only the newest ${MATCH_HAND_MAX} are counted.':'',
    o.desyncsCapped?'Only the newest ${DESYNC_READ_MAX} desyncs are read.':''].filter(Boolean).join(' ');
}
let onlineAsk=0;
async function loadOnline(){
  const ask=++onlineAsk,o=await getOr('online',null);
  if(ask!==onlineAsk)return;
  const note=onlineNote(o);
  $('online-note').textContent=note;$('online-note').hidden=note==='';
  const of=(n)=>o.matches>0?Math.round(100*n/o.matches)+'%':'—';
  $('online').innerHTML=!o?'':[['Matches',fmt(o.matches,0)],['Different members',fmt(o.members,0)],['Both signed in',of(o.memberPairs)],['Against a bot',of(o.withBot)],['Median minutes',fmt(o.medianMinutes)],['Result from one side only',of(o.unconfirmed)],['Desyncs',fmt(o.desyncs,0)]]
    .map(([l,v])=>'<div class="stat"><b>'+esc(v)+'</b>'+l+'</div>').join('');
  const rows=(id,head,xs,row)=>{if(o)table($(id),head,xs.map(row));else $(id).innerHTML=''};
  rows('online-days',['Day','Matches','Desyncs'],o&&o.days,(d)=>'<tr><td>'+esc(d.day)+'</td><td class="n">'+fmt(d.matches,0)+'</td><td class="n">'+fmt(d.desyncs,0)+'</td></tr>');
  rows('online-endings',['How it ended','Matches','In under 2 min','Median min'],o&&o.endings,(e)=>'<tr><td>'+esc(e.reason)+'</td><td class="n">'+fmt(e.n,0)+'</td><td class="n">'+fmt(e.early,0)+'</td><td class="n">'+fmt(e.medianMinutes)+'</td></tr>');
  rows('online-maps',['Map','Won by','Matches','Median min','Confirmed wins by side'],o&&o.maps,(m)=>'<tr><td>'+esc(m.map)+'</td><td>'+esc(m.mode)+'</td><td class="n">'+fmt(m.n,0)+'</td><td class="n">'+fmt(m.medianMinutes)+'</td><td>'+esc(m.wins.map((w)=>w.side+' '+w.n).join(', '))+'</td></tr>');
  rows('online-desyncs',['Latest desyncs','Room','Match minute'],o&&o.latest,(d)=>'<tr><td>'+esc(utc(d.at))+'</td><td class="mono">'+esc(d.code)+'</td><td class="n">'+fmt(d.minutes)+'</td></tr>');
}
async function showTimeline(name){
  const rows=await get('timeline',new URLSearchParams({tester:name}));
  $('tl-title').hidden=false;$('tl-title').textContent='Timeline: '+name;
  const cut=document.querySelector('[data-cut="timeline"]');cut.hidden=cut.textContent==='';
  const more=document.querySelector('[data-cut="more-timeline"]');more.textContent=rows.length>LISTS.timeline?MORE.timeline:'';more.hidden=more.textContent==='';
  table($('timeline'),['When','Event','Mission','Result','Minutes'],rows.slice(0,LISTS.timeline).map((r)=>'<tr><td>'+esc(new Date(r.t).toISOString().slice(0,16).replace('T',' '))+'</td><td>'+esc(r.type)+'</td><td>'+esc(r.mission??'')+'</td><td>'+esc(r.result??'')+'</td><td class="n">'+esc(r.tick==null?'':fmt(r.tick/1200))+'</td></tr>'));
}
const testerLink=${testerLink.toString()};
function paintShare(msg){$('share-msg').textContent=msg}
async function makeLink(name){
  const r=testerLink(location.origin,name);
  if(!r.ok){$('share-out').value='';paintShare(r.reason);return}
  $('share-out').value=r.url;
  try{
    if(!navigator.clipboard||!navigator.clipboard.writeText)throw new Error('no clipboard');
    await navigator.clipboard.writeText(r.url);
    paintShare('Copied')
  }catch{
    $('share-out').select();
    paintShare('Copy it by hand')
  }
}
function shareFor(name){$('share-name').value=name;makeLink(name)}
$('share-make').addEventListener('click',()=>makeLink($('share-name').value));
$('share-name').addEventListener('keydown',(e)=>{if(e.key==='Enter'){e.preventDefault();makeLink($('share-name').value)}});
$('testers').addEventListener('click',(e)=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.share!==undefined)shareFor(b.dataset.t);else showTimeline(b.dataset.t)});
function blank(path,body){fetch('/stats/api/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}).then((r)=>r.json().then((j)=>{$('blank-msg').textContent=r.ok?'Changed: '+j.changed:'Nothing changed ('+(j.error||r.status)+')'})).catch(()=>{$('blank-msg').textContent='Nothing changed (network)'})}
$('blank-member').addEventListener('click',()=>blank('members/blank',{publicId:$('blank-id').value.trim().toUpperCase()}));
$('blank-bot-go').addEventListener('click',()=>blank('bots/blank',{name:$('blank-bot').value}));
for(const id of ['range','who','tester'])$(id).addEventListener('change',load);
load();
$('range').addEventListener('change',loadOnline);
loadOnline();
/* GH-464: the "N new" feedback badge. Its own fetch, swallowed on failure, so a
   missing migration can never blank the dashboard. */
fetch('/stats/api/feedback/count').then((r)=>r.json()).then((j)=>{if(j.new>0)$('fb-new').textContent=(j.new>${NEW_COUNT_MAX}?'${NEW_COUNT_MAX}+':j.new)+' new'}).catch(()=>{});
</script></body></html>`;
