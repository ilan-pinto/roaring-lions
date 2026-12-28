#!/usr/bin/env python3
"""Every sound the game plays, measured, as one table and one listening page.

    python3 tools/sound_review.py

Reads data/audio.json and the files under assets/audio/, measures each with
ffmpeg, and writes:

  docs/audio/sound-table.md             the table
  docs/audio/sound-review/index.html    the listening page, pointing at assets/audio/
  dist/sound-review/sound-review.html   the same page with the sounds inside it
                                        (git-ignored), to open anywhere offline

Counts and licences come from the manifest and the files, never from an issue.
A manifest entry this script has no description for is an error, so a new
sound cannot be left out of the review. It changes nothing in the game.
"""
import base64
import html
import json
import math
import os
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AUDIO = os.path.join(ROOT, "assets", "audio")
TABLE = os.path.join(ROOT, "docs", "audio", "sound-table.md")
PAGE = os.path.join(ROOT, "docs", "audio", "sound-review", "index.html")
STANDALONE = os.path.join(ROOT, "dist", "sound-review", "sound-review.html")

# Events per minute of battle: 24 Dec 2026, eight campaign missions in the headless harness, 2,003 s of
# battle, every player unit sent at the enemy every 30 s. A ranking, not a forecast: the camera's reach
# (26 tiles) and the mixer's limit of 6 sounds a tick both cut what is heard.
PER_MINUTE = {
    "near_miss": 302, "small_arms": 181, "hmg": 154, "autocannon": 45, "destroyed": 5.5, "tank_gun": 2.9,
    "atgm_launch": 2.2, "impact_bounce": 2.0, "mortar_thump": 1.6, "impact_pen": 0.1, "aps_intercept": 0.03,
}
OFTEN_PER_MINUTE = 2.5

# id -> (group, name, when it plays, heard often without being counted above, seconds between shots in a row)
SETS = {
    "small_arms": ("Weapons", "Rifles", "a rifle or light machine gun fires", False, 0.14),
    "hmg": ("Weapons", "Heavy machine gun", "a heavy machine gun fires", False, 0.11),
    "autocannon": ("Weapons", "Autocannon", "an autocannon fires", False, 0.25),
    "tank_gun": ("Weapons", "Tank gun", "a tank fires its main gun", False, 0.9),
    "atgm_launch": ("Weapons", "Missile or RPG launch", "an anti-tank missile or RPG is fired", False, 0.8),
    "mortar_thump": ("Weapons", "Mortar or rocket launch", "a mortar or rocket is fired", False, 0.6),
    "near_miss": ("Weapons", "Near miss", "a round misses and lands close by", False, 0.12),
    "impact_pen": ("Weapons", "Hit that goes through", "a round goes through armour", False, 0.4),
    "impact_bounce": ("Weapons", "Hit that bounces", "a round bounces off armour", False, 0.4),
    "aps_intercept": ("Weapons", "Active protection", "a vehicle shoots down an incoming missile", False, 0.6),
    "incoming_whistle": ("Weapons", "Incoming whistle", "a called mortar barrage is about to land", False, None),
    "destroyed": ("Explosions", "Unit destroyed", "any unit is destroyed, or a mine or bomb goes off", False, 0.9),
    "barrage_impact": ("Explosions", "Mortar barrage lands", "a round of a called barrage lands", False, 0.6),
    "strike_impact": ("Explosions", "Air strike bomb", "the bomb of a called air strike lands", False, None),
    "jet_flyby": ("Engines and aircraft", "Jet pass", "the jet of an air strike flies over", False, None),
    "ui_confirm": ("Interface", "Button click", "a menu button is pressed", True, None),
    "ui_deny": ("Interface", "Order refused", "an order cannot be done", True, None),
    "alert_minor": ("Interface", "Small alert", "a small alert appears", True, None),
    "alert_important": ("Interface", "Important alert", "an important alert appears, such as a squad lost", True, None),
    "alert_major": ("Interface", "Major alert", "a major alert appears", False, None),
    "objective_new": ("Interface", "New objective", "an objective opens", False, None),
    "objective_complete": ("Interface", "Objective complete", "an objective is done", False, None),
    "objective_failed": ("Interface", "Objective failed", "an objective is lost", False, None),
    "mission_start": ("Interface", "Mission start", "a mission begins", False, None),
    "victory": ("Interface", "Victory", "a mission is won", False, None),
    "defeat": ("Interface", "Defeat", "a mission is lost", False, None),
    "ui_purchase": ("Interface", "Garage: buy", "something is bought in the garage", False, None),
    "ui_upgrade": ("Interface", "Garage: upgrade", "an upgrade is bought", False, None),
    "ui_kit_fitted": ("Interface", "Garage: kit fitted", "a kit is fitted to a vehicle", False, None),
}
ENGINES = {
    "tracked_idle": "Standing tank engine",
    "tracked_move": "Driving tank engine",
    "track_clank": "Tank tracks",
    "wheeled_idle": "Standing wheeled engine",
    "wheeled_move": "Driving wheeled engine",
    "rotor": "Helicopter",
}
BEDS = {"open": "Open ground", "town": "Town", "ridge": "Mountain ridge"}
GROUPS = ["Weapons", "Explosions", "Engines and aircraft", "Interface", "Ambience", "Music", "Voices"]

# Game events with no sound, read from packages/render/src/audio.ts (its event switch) against the sim's
# event list on 24 Dec 2026.
SILENT_EVENTS = [
    ("A building or wall is hit, or falls down", "structureHit, structureDestroyed"),
    ("A demolition charge goes off", "chargeDetonated"),
    ("A tunnel collapses", "tunnelCollapsed"),
    ("Smoke is laid", "smokeLaid"),
    ("The Remetz laser fires", "beam"),
    ("A man goes down wounded", "woundedDown (the medic call answers it, as a voice)"),
    ("Drones and drone swarms fly", "no engine family"),
]


def fail(msg):
    sys.exit(f"sound_review: {msg}")


def db(x):
    return 20 * math.log10(x)


def measure(rel):
    p = os.path.join(AUDIO, rel)
    if not os.path.isfile(p):
        fail(f"{rel} is in data/audio.json and not on disk")
    dur = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", p],
                         capture_output=True, text=True).stdout.strip()
    # A clip under 0.4 s is shorter than one loudness window, so a second of silence is added behind it.
    log = subprocess.run(["ffmpeg", "-nostats", "-hide_banner", "-loglevel", "verbose", "-i", p, "-af",
                          "apad=pad_dur=1,ebur128=peak=true:framelog=verbose", "-f", "null", "-"],
                         capture_output=True, text=True).stderr
    mom = [float(x) for x in re.findall(r"M:\s*(-?[\d.]+)", log)]
    integ = re.findall(r"I:\s*(-?[\d.]+) LUFS", log)
    peak = re.findall(r"Peak:\s*(-?[\d.]+) dBFS", log)
    if not (dur and mom and integ and peak):
        fail(f"ffmpeg could not measure {rel}")
    return {"s": float(dur), "burst": max(mom), "mean": float(integ[-1]), "peak": float(peak[-1])}


def origin(e):
    src = e["source"]
    # A person's recording first: the medic call's source text says "not AI-generated".
    if "recorded by the project lead" in src or "freesound.org" in src:
        return "real recording"
    if "AI-generated" in src or "ElevenLabs" in src:
        return "AI-generated"
    if src.startswith("generated by"):
        return "synthesised"
    fail(f"{e['file']}: cannot tell how it was made from its source text")


def licence(e):
    name = {"LicenseRef-owned": "the lead's own"}.get(e["license"], e["license"].replace("-1.0", "").replace("-4.0", " 4.0"))
    src = e["source"]
    if re.search(r"licen[cs]e (not (yet )?confirmed|unconfirmed)", src, re.I):
        name += ", unconfirmed"
    elif "ElevenLabs" in src:
        name += ", paid ElevenLabs plan"
    return name


def build_rows(man):
    master = man["master_gain"]
    rows = []

    def row(rid, group, name, when, entries, gain, loop=False, per_min=None, often=False, gap=None, state="", note=""):
        rows.append({"id": rid, "group": group, "name": name, "when": when, "entries": entries, "gain": gain * master,
                     "loop": loop, "per_min": per_min, "often": often or (per_min or 0) >= OFTEN_PER_MINUTE,
                     "gap": gap, "jitter": 0, "state": state, "note": note})
        return rows[-1]

    missing = set(man["sets"]) ^ set(SETS)
    if missing:
        fail(f"SETS and data/audio.json disagree on: {sorted(missing)}")
    for sid, (group, name, when, often, gap) in SETS.items():
        s = man["sets"][sid]
        row(sid, group, name, when, s["variants"], s["gain"], per_min=PER_MINUTE.get(sid), often=often, gap=gap)["jitter"] = s.get("pitch_jitter", 0)
    loops = man["engines"]["loops"]
    if set(loops) != set(ENGINES):
        fail("ENGINES and data/audio.json disagree")
    for lid, name in ENGINES.items():
        lp = loops[lid]
        for v in ("a", "b"):
            on = lp["pick"] == v
            row(f"engine {lid} {v}", "Engines and aircraft", f"{name} ({v.upper()})",
                "this kind of vehicle is near the camera", [lp[v]], lp["gain"], loop=True, often=on and lid != "rotor",
                state="" if on else "spare", note="plays in the game today" if on else "spare version, not played")
    row("support rotor", "Engines and aircraft", "Barrage helicopter", "the helicopter over a called mortar barrage",
        [man["support_air"]["rotor"]], man["support_air"]["rotor"]["gain"], loop=True)
    beds = man["ambience"]["beds"]
    if set(beds) != set(BEDS):
        fail("BEDS and data/audio.json disagree")
    for bid, name in BEDS.items():
        row(f"ambience {bid}", "Ambience", name, "never: switched off since 9 October", [beds[bid]], beds[bid]["gain"],
            loop=True, state="off", note="switched off")
    mus = man["music"]
    row("music theme", "Music", "Main theme", "the menus", mus["tracks"], mus["gain"] * 10 ** (mus["tracks"][0]["trim_db"] / 20), loop=True, often=True)
    row("music calm", "Music", "Calm mission music", "a mission while nothing is happening", [mus["beds"]["calm"]], mus["battle_gain"], loop=True, often=True)
    row("music battle", "Music", "Battle music", "a mission once the shooting starts", [mus["beds"]["battle"]], mus["battle_gain"], loop=True, often=True)
    for key, line in man["voices"]["lines"].items():
        for i, v in enumerate(line["variants"], 1):
            what = key.split(".", 1)[1].replace("common.", "").replace("announce_", "announcer: ").replace("_", " ").replace(".", " ")
            words = v["translit"] if not v["translit"].startswith("(") else "words not written down yet"
            what = "understood" if what == "ack" else what
            n = f" {i}" if len(line["variants"]) > 1 else ""
            row(f"voice {key} {i}", "Voices", f"{what[0].upper()}{what[1:]}{n}", words, [v], man["voices"]["gain"],
                often=key.startswith("he.infantry"))
    return rows


def fill(rows):
    files = sorted({e["file"] for r in rows for e in r["entries"]})
    on_disk = {os.path.relpath(os.path.join(d, f), AUDIO) for d, _, fs in os.walk(AUDIO) for f in fs if f.endswith((".ogg", ".mp3"))}
    if set(files) != on_disk:
        fail(f"page and disk disagree: {sorted(set(files) ^ on_disk)}")
    with ThreadPoolExecutor(4) as ex:
        got = dict(zip(files, ex.map(measure, files)))
    for r in rows:
        ms = [got[e["file"]] for e in r["entries"]]
        kinds = {origin(e) for e in r["entries"]}
        if len(kinds) != 1:
            fail(f"{r['id']} mixes {kinds}")
        r["origin"] = kinds.pop()
        r["licence"] = ", ".join(sorted({licence(e) for e in r["entries"]}))
        r["length"] = [min(m["s"] for m in ms), max(m["s"] for m in ms)]
        # One-shots by their loudest 0.4 s, loops and music by their average.
        r["heard"] = sum(m["mean" if r["loop"] else "burst"] for m in ms) / len(ms) + db(r["gain"])
        r["peak"] = max(m["peak"] for m in ms)
    return len(files)


def secs(r):
    a, b = r["length"]
    f = (lambda x: f"{x:.0f}") if b >= 10 else (lambda x: f"{x:.1f}")
    return f"{f(a)} s" if f(a) == f(b) else f"{f(a)} to {f(b)} s"


def often_text(r):
    if r["per_min"] is not None:
        return f"{r['per_min']:g} a minute"
    return "often" if r["often"] and not r["state"] else ""


def voice_gaps(man):
    lines = man["voices"]["lines"]
    ev = {k: v for k, v in man["voices"]["announcements"]["events"].items()}
    unit = [k for k in lines if ".announce_" not in k]
    empty = [k for k in unit if not lines[k]["variants"]]
    return {
        "unit": len(unit), "empty": empty, "he": [k for k in empty if k.startswith("he.")], "ar": [k for k in empty if k.startswith("ar.")],
        "he_all": sum(k.startswith("he.") for k in unit), "ar_all": sum(k.startswith("ar.") for k in unit),
        "ann": len(ev), "ann_empty": [k for k, v in ev.items() if not v["audio"] or not lines[v["audio"]]["variants"]],
    }


def write_table(rows, n_files, man):
    g = voice_gaps(man)
    live = [r for r in rows if not r["state"]]
    takes = {}
    for r in rows:
        takes[r["origin"]] = takes.get(r["origin"], 0) + len(r["entries"])
    bad = [r for r in live if r["often"] and r["origin"] == "synthesised"]
    out = [
        "# Every sound in the game", "",
        "Written by `python3 tools/sound_review.py` from `data/audio.json` and the files. Do not edit by hand.", "",
        f"**{n_files} sounds on disk** (each also ships as `.m4a`, except the theme): "
        + ", ".join(f"{takes[k]} {k}" for k in ("synthesised", "AI-generated", "real recording")).replace("real recording", "real recordings") + ".", "",
        f"**Heard often and still synthesised ({len(bad)}, marked ⚠):** " + ", ".join(r["name"] for r in bad) + ".", "",
        "- **Takes** is how many versions the game picks from; one take means it repeats exactly.",
        "- **Heard** is the loudness in the game at the centre of the camera at default sliders, in LUFS (closer to 0 is louder).",
        "- **How often** counts events in eight missions played by a script, before the camera's reach and the limit of 6 sounds a tick. Use it as a ranking.",
        "", "| Sound | Made how | Licence | Takes | Length | Heard | How often |", "|---|---|---|---|---|---|---|",
    ]
    for grp in GROUPS:
        out.append(f"| **{grp}** | | | | | | |")
        for r in (x for x in rows if x["group"] == grp):
            mark = "⚠ " if r in bad else ""
            note = f" ({r['note']})" if r["state"] else ""
            out.append(f"| {mark}{r['name']}{note} | {r['origin']} | {r['licence']} | {len(r['entries'])} | {secs(r)} | {r['heard']:.0f} | {often_text(r)} |")
    hot = [r for r in rows if r["peak"] > -1.0 and r["group"] not in ("Music",)]
    out += ["", "## No sound at all", "", "| What happens | Event |", "|---|---|"]
    out += [f"| {a} | `{b}` |" if "(" not in b and " " not in b.replace(", ", "") else f"| {a} | {b} |" for a, b in SILENT_EVENTS]
    out += [
        "", "## Voice lines with no recording", "",
        f"- **Unit lines: {len(g['empty'])} of {g['unit']} are missing.** Hebrew {len(g['he'])} of {g['he_all']}, Arabic {len(g['ar'])} of {g['ar_all']}. A missing line is silent.",
        f"  - Hebrew: {', '.join(k[3:] for k in g['he'])}.",
        f"  - Arabic: {', '.join(k[3:] for k in g['ar'])}.",
        f"- **Announcer lines: {len(g['ann_empty'])} of {g['ann']} are caption only:** {', '.join(k.replace('_', ' ') for k in g['ann_empty'])}. There is no victory line.",
        "- **English unit lines: none exist** (GH-2074). Briefings and mission radio lines are text only (GH-1404).", "",
        "## Notes on the numbers", "",
        f"- Peak above -1 dB, so they may distort once compressed: {', '.join(r['name'] for r in hot) or 'none'}.",
        "- Until a file has loaded, the game plays a short beep or burst of noise in its place. Radio lines also get a click and static made in code.",
        "",
    ]
    os.makedirs(os.path.dirname(TABLE), exist_ok=True)
    with open(TABLE, "w") as f:
        f.write("\n".join(out))
    return bad, g, takes


STYLE = """
:root{color-scheme:light dark;--bg:light-dark(#f6f5f1,#17191a);--card:light-dark(#fff,#212425);--ink:light-dark(#1e2223,#e9e8e3);
--dim:light-dark(#5d6466,#a3a9a8);--line:light-dark(#dbd9d1,#363b3c);--act:light-dark(#1f5f7a,#7fc4e0);--on:light-dark(#fff,#10202a);--warn:light-dark(#8a4b00,#f0b15c)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
main{max-width:860px;margin:0 auto;padding:32px 16px 210px}h1{font-size:26px;margin:0 0 8px}h2{font-size:19px;margin:36px 0 10px}
p{margin:0 0 10px;max-width:65ch}.dim{color:var(--dim);font-size:14px}label.lvl{display:inline-flex;gap:8px;align-items:center;margin-top:6px}
.row{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:12px 14px;margin:0 0 8px;display:grid;gap:8px 16px;grid-template-columns:1fr auto;align-items:center}
.row b{font-size:16px}.tag{color:var(--warn);font-size:13px;font-weight:600;margin-left:8px}
.btns{display:flex;flex-wrap:wrap;gap:6px}button{font:inherit;font-size:14px;min-height:36px;padding:4px 12px;border:1px solid var(--act);border-radius:6px;background:transparent;color:var(--act);cursor:pointer}
button.playing,button.main{background:var(--act);color:var(--on)}:focus-visible{outline:3px solid var(--act);outline-offset:2px}
fieldset{border:0;margin:0;padding:0;display:flex;gap:4px}fieldset label{position:relative;cursor:pointer}
fieldset input{position:absolute;inset:0;opacity:0;margin:0;cursor:pointer}fieldset span{display:block;padding:6px 12px;border:1px solid var(--line);border-radius:6px;font-size:14px}
fieldset input:checked+span{background:var(--act);border-color:var(--act);color:var(--on)}fieldset input:focus-visible+span{outline:3px solid var(--act);outline-offset:2px}
.bar{position:fixed;inset:auto 0 0;background:var(--card);border-top:1px solid var(--line);padding:10px 16px}
.bar div{max-width:828px;margin:0 auto;display:flex;gap:10px;align-items:center;flex-wrap:wrap}.bar textarea{width:100%;height:64px;font:13px/1.4 ui-monospace,monospace;background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:6px;padding:6px}
@media(max-width:640px){.row{grid-template-columns:1fr}}
"""

SCRIPT = """
let saved={};try{saved=JSON.parse(localStorage.getItem(KEY)||'{}')}catch{}
const live=new Set();let timers=[],lit=null;
const url=f=>window.CLIPS?window.CLIPS[f]:(document.createElement('audio').canPlayType('audio/ogg; codecs=vorbis')||!ALT[f]?BASE+f:BASE+ALT[f]);
function stop(){timers.forEach(clearTimeout);timers=[];live.forEach(a=>a.pause());live.clear();if(lit)lit.classList.remove('playing');lit=null}
function sound(r,f,shift){const a=new Audio(url(f));a.preservesPitch=false;a.loop=r.loop;
 a.volume=document.getElementById('lvl').checked?Math.min(1,r.gain/LOUDEST):1;if(shift)a.playbackRate=1+(Math.random()*2-1)*r.jitter;
 live.add(a);a.onended=()=>{live.delete(a);if(!live.size&&!timers.length&&lit){lit.classList.remove('playing');lit=null}};
 a.play().catch(e=>{if(e.name!=='AbortError')document.getElementById('msg').textContent='Could not play '+f});return a}
document.addEventListener('click',e=>{const b=e.target.closest('button[data-row]');if(!b)return;const again=b===lit;stop();if(again)return;
 lit=b;b.classList.add('playing');const r=ROWS[b.dataset.row];
 if(b.dataset.take!=='row')return void sound(r,r.files[+b.dataset.take]);
 const n=10;for(let i=0;i<n;i++)timers.push(setTimeout(()=>{if(i===n-1)timers=[];sound(r,r.files[Math.floor(Math.random()*r.files.length)],true)},i*r.gap*1000))});
document.getElementById('stop').onclick=stop;
function answers(){const by=Object.fromEntries(OPTS.map(o=>[o,[]])),asked=ROWS.filter(r=>r.ask);let n=0;for(const r of asked){const v=saved[r.id];if(by[v]){by[v].push(r.id);n++}}
 document.getElementById('out').value=Object.entries(by).filter(([,v])=>v.length).map(([k,v])=>k.toUpperCase()+': '+v.join(', ')).join('\\n');
 document.getElementById('msg').textContent=n+' of '+asked.length+' answered'}
document.addEventListener('change',e=>{if(e.target.type!=='radio')return;saved[ROWS[+e.target.name.slice(1)].id]=e.target.value;try{localStorage.setItem(KEY,JSON.stringify(saved))}catch{}answers()});
ROWS.forEach((r,i)=>{const el=document.querySelector(`input[name=r${i}][value="${saved[r.id]}"]`);if(el)el.checked=true});answers();
document.getElementById('copy').onclick=async()=>{const t=document.getElementById('out');t.select();let ok=false;try{await navigator.clipboard.writeText(t.value);ok=true}catch{ok=document.execCommand('copy')}
 document.getElementById('msg').textContent=ok?'Copied. Paste it into the chat.':'Press Cmd+C to copy the selected text.'};
"""


def write_page(rows, bad, path, embed):
    out = []
    for r in rows:
        grp = r["group"]
        if grp in ("Voices", "Ambience"):
            when = r["when"]
        elif grp == "Music" or r["id"] == "support rotor":
            when = f"Plays for {r['when']}"
        else:
            when = f"Plays when {r['when']}"
        bits = [when, r["origin"], secs(r)] + ([r["note"]] if r["note"] and grp != "Ambience" else [])
        out.append({**r, "files": [os.path.join(AUDIO, e["file"]) for e in r["entries"]], "ask": True,
                    "detail": ". ".join(b[0].upper() + b[1:] for b in bits) + ".", "tag": "heard often, synthesised" if r in bad else ""})
    intro = ("<p>Every sound file in the game. Play one, then mark it: <b>Keep</b>, <b>Replace</b> or <b>Off</b>. Skip any you like. "
             "Your answers are kept on this computer. When you are done, press Copy and paste the text into the chat.</p>"
             '<p class="dim">Nothing plays until you click. &ldquo;10 in a row&rdquo; is close to how a fight sounds: a random take each time, with the small '
             "pitch change the game makes. The game&rsquo;s distance and radio effects are not on this page.</p>")
    write_html(path, "Listen and choose", intro, GROUPS, out, ["keep", "replace", "off"], "lions-sound-review", embed,
               {"Ambience": "These three are switched off in the game, by your ruling of 9 October."})


def write_html(path, title, intro, groups, rows, options, key, embed, notes=None):
    """One page: rows of play buttons with an answer each. A row has id, group, name, detail, tag, files (absolute
    paths), gain, loop, gap (seconds between shots in a row, or None), jitter, ask (does it take an answer) and
    optionally only_row (no single-take buttons)."""
    esc = html.escape
    here = os.path.dirname(path)
    rel = lambda f: os.path.relpath(f, here)  # noqa: E731
    data = [{"id": r["id"], "files": [rel(f) for f in r["files"]], "gain": round(r["gain"], 4), "loop": r["loop"],
             "gap": r["gap"], "jitter": r["jitter"], "ask": r["ask"]} for r in rows]
    alt = {rel(f): rel(f[:-4] + ".m4a") for r in rows for f in r["files"] if os.path.isfile(f[:-4] + ".m4a")}
    body = []
    for grp in groups:
        body.append(f"<h2>{esc(grp)}</h2>")
        if notes and grp in notes:
            body.append(f'<p class="dim">{esc(notes[grp])}</p>')
        for i, r in enumerate(rows):
            if r["group"] != grp:
                continue
            n = len(r["files"])
            say = esc(f"{grp}, {r['name']}")
            btns = "" if r.get("only_row") else "".join(
                f'<button data-row="{i}" data-take="{k}" aria-label="Play {say}{f", take {k + 1}" if n > 1 else ""}">{f"Take {k + 1}" if n > 1 else "Play"}</button>' for k in range(n))
            if r["gap"]:
                btns += f'<button data-row="{i}" data-take="row" aria-label="Play {say}, ten in a row">10 in a row</button>'
            opts = "".join(f'<label><input type="radio" name="r{i}" value="{v}"><span>{v.capitalize()}</span></label>' for v in options) if r["ask"] else ""
            tag = f'<span class="tag">{esc(r["tag"])}</span>' if r["tag"] else ""
            body.append(f'<section class="row"><div><b>{esc(r["name"])}</b>{tag}<div class="dim">{esc(r["detail"])}</div></div>'
                        + (f'<fieldset aria-label="Your answer for {say}">{opts}</fieldset>' if opts else "<div></div>") + f'<div class="btns">{btns}</div></section>')
    clips = ""
    if embed:
        def uri(f):
            with open(f, "rb") as fh:
                return f"data:audio/{'mpeg' if f.endswith('.mp3') else 'ogg'};base64,{base64.b64encode(fh.read()).decode()}"
        # Blob URLs, made once: a data: URI re-parses its whole clip on every play.
        clips = ("const RAW=" + json.dumps({rel(f): uri(f) for r in rows for f in r["files"]}) + ";window.CLIPS={};for(const[f,u]of Object.entries(RAW)){"
                 "const[h,b]=u.split(',');window.CLIPS[f]=URL.createObjectURL(new Blob([Uint8Array.from(atob(b),c=>c.charCodeAt(0))],{type:h.slice(5).split(';')[0]}))}")
    doc = f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Roaring Lions: {esc(title.lower())}</title><style>{STYLE}</style></head>
<body><main><h1>{esc(title)}</h1>
{intro}
<label class="lvl"><input type="checkbox" id="lvl" checked> Play each sound as loud as it is in the game, next to the others</label>
{''.join(body)}</main>
<div class="bar"><div><button id="stop">Stop</button><button id="copy" class="main">Copy my answers</button><span id="msg" class="dim" role="status"></span><textarea id="out" readonly aria-label="Your answers"></textarea></div></div>
<script>const KEY={json.dumps(key)},OPTS={json.dumps(options)},BASE="",ALT={json.dumps(alt)},LOUDEST={max(r['gain'] for r in rows):.4f},ROWS={json.dumps(data)};{clips}
{SCRIPT}</script></body></html>
"""
    os.makedirs(here, exist_ok=True)
    with open(path, "w") as f:
        f.write(doc)


def main():
    with open(os.path.join(ROOT, "data", "audio.json")) as f:
        man = json.load(f)
    rows = build_rows(man)
    n_files = fill(rows)
    bad, gaps, takes = write_table(rows, n_files, man)
    write_page(rows, bad, PAGE, embed=False)
    write_page(rows, bad, STANDALONE, embed=True)
    print(f"{n_files} sounds, {len(rows)} rows, {takes}")
    print(f"heard often and synthesised: {[r['id'] for r in bad]}")
    print(f"unit lines missing {len(gaps['empty'])}/{gaps['unit']}, announcer {len(gaps['ann_empty'])}/{gaps['ann']}")


if __name__ == "__main__":
    main()
