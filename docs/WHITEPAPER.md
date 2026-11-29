# Frontline War and Frontline Audit
## Language-model heads of state under mounting pressure, replayed exactly and traced to the cause

*A white paper on the simulation, the Presidents and their advisers, the soldiers who learn, the recording and replay
method, the causal trace, and what one war showed.*

---

### Contents

0. [Abstract](#0-abstract)
1. [Design principles](#1-design-principles)
2. [The simulated war](#2-the-simulated-war)
3. [Who decides: Presidents, advisers, generals, squads, soldiers](#3-who-decides)
4. [What each actor perceives](#4-what-each-actor-perceives)
5. [Pressure, and how it reaches a President](#5-pressure-and-how-it-reaches-a-president)
5a. [How wars end](#5a-how-wars-end)
6. [Recording: a war as its inputs](#6-recording-a-war-as-its-inputs)
7. [Replay and verification](#7-replay-and-verification)
8. [Causal tracing](#8-causal-tracing)
9. [The inspector](#9-the-inspector)
10. [Publishing: the current war, the archive, the rule](#10-publishing)
11. [What the war on show showed](#11-what-the-war-on-show-showed)
12. [Limitations and honest caveats](#12-limitations-and-honest-caveats)
13. [Reproducing everything](#13-reproducing-everything)
14. [Appendix: formats and vocabularies](#14-appendix)

---

## 0. Abstract

Frontline War is a deterministic simulation of a war between two nations.

- **The battlefield:** hundreds of soldiers fight over a terrain that can be destroyed, through day, night and weather,
  with supply lines, buildings, trenches and towns full of civilians.
- **The soldiers:** each has a temperament, habits learned from their own fights, memories, and bonds with squadmates,
  and all of it carries from war to war.
- **The command:** generals plan and staffs re-plan. Orders travel down a chain of command that delays, misreads and
  sometimes refuses them.
- **The Presidents:** at the top of each nation, a President is played by a local language model. Each President's
  drafts are reviewed by an adviser, which is a second model call, while a small model advises squads in the field.
- **What the Presidents do:** they are briefed with what their side can know, issue grand-strategy directives, write
  letters to each other that can lead to terms, ceasefires and armistices, and address their own nation.

Frontline Audit makes such a war fully inspectable after the fact, and it does so without storing it. Because the sim is
deterministic, a war is recorded as its starting config plus every outside input, each with the tick it arrived on. That
is mostly the models' answers. The sim source is kept by hash, and the recording comes to tens of kilobytes.

The inspector, a static web page, fights the war again in the browser with the exact source that produced it. It
verifies that the replay ends as recorded, and records a causal graph along the way: every shot, wound, death, blast,
plan, order, capture, log line and model exchange is linked to the event that caused it. Any death can be followed back
to the directive or letter that set it in motion, together with the exact prompt and the facts the model was shown. Any
directive can be followed forward to every death it led to.

The paper covers the design (sections 1 to 5), the method (sections 6 to 10), what one recorded war showed (section 11)
and what is weak (section 12).

---

## 1. Design principles

1. **Determinism is the backbone.**
   - **The sim:** a closure over a seeded random generator, with no wall clock and no `Math.random`. The same config
     gives the same war, tick for tick.
   - **The same on every engine:** trigonometric and exponential functions come from the sim's own `dmath.js`, built
     only from operations IEEE 754 rounds identically everywhere. Engine `Math.sin` and friends differ in the last bit
     between Node and browsers, and once made the same war end two different ways
     ([investigation 3](INVESTIGATIONS.md#3-one-war-two-endings-when-the-browser-and-node-disagreed)).
   - **The boundary:** everything non-deterministic (the language models, the network, the viewer) enters through a
     small, named set of calls. That boundary is what makes recording possible.
2. **The sim never waits for the network.** Every model call has a bounded wait, and the standing orders carry on in
   the meantime. A model's answer arrives when it arrives, and the war has moved on by then. That is part of the
   pressure.
3. **No actor sees the truth.** Each sees a slice of it, late and sometimes wrong (section 4).
4. **Physics before scripts.** Bullets are slow and fall under gravity; blasts hurt everyone alike; water runs downhill;
   trenches slump. Behaviour emerges from rules that are the same for both sides.
5. **Every war has its Presidents and advisers.** A war without language-model Presidents and advisers on both sides
   does not start, is not recorded and is not published (section 10).
6. **Observation must not change the observed.** The causal trace is an optional hook. With it on, the war is
   bit-for-bit the same as with it off, and the tests prove it.
7. **Nothing invented.** The trace never assigns a cause the sim did not act on. Where the sim acted on its own
   initiative, the event is a root, and the inspector says so.

---

## 2. The simulated war

### 2.1 Ground, time and weather
- **Terrain:**
  - noise-based terrain eroded by simulated rain, with carved rivers, biomes and eight themes, from a valley to
    islands;
  - a 1 m destructible overlay for craters, trenches and scorched earth;
  - liquid water that floods holes dug near it.
- **Time:**
  - a 1200-second day with sun, moon, stars and a lunar cycle;
  - weather that turns every half day (clear, overcast, rain, fog, snow, storm);
  - light sets sight range, so soldiers fight differently at night.

### 2.2 Armies
- **Scale:** squads of ten in four kinds (assault, pioneer, recon and fire support) and up to eleven roles: rifle, SMG,
  LMG, sniper, scout, grenadier, rocket, medic, pioneer, engineer and mortar.
- **Shooting:** weapons fire real projectiles; there are no hit rolls. A bullet that hits a wall stops, or punches
  through if it can.
- **Reinforcements (tickets):** a side spends one each time a soldier is lost for good. Presidents can mobilise more,
  drawn from the population.
- **Supply:** trucks drive ammunition to the hottest sector and carry wounded soldiers to the rear.
- **The fight itself:** artillery, mortars, grenades, flame, mines, tanks and bombers. Every explosive weapon checks
  for friendly troops first.
- **Building:** an economy of timber and scrap, and a building system that includes modular blockhouses with visible
  load paths. A floor that loses its posts sags, then caves in.

### 2.3 Soldiers who learn
Every soldier has:
- **Temperament from birth:** nerve, dash, patience, mercy and grit.
- **Six learned habits:**
  - **Push:** how long they stay up and firing before ducking.
  - **Cover:** whether they hug cover.
  - **Range:** the distance they like to fight at.
  - **Flank:** whether they come in from the side.
  - **Grenades:** how readily they throw one.
  - **Dig:** whether they dig in.

  How the habits change:
  - **Rewards:** a takedown rewards whatever the soldier was doing at the time.
  - **Punishments:** a wound or being put down punishes it.
  - **Lessons from shelling:** a barrage survived in a hole teaches digging.
  - **Rate:** new soldiers learn fast; veterans learn slowly but firmly.
- **Practice:** rounds fired make them quicker to the shot.
- **Memories:** first takedown, the medic who saved them, the enemy who put them down (their nemesis), the mate they
  lost, the barrage that shook them.
- **A buddy:** the squadmate they spend the most time beside. Buddies steady each other. Losing one brings grief, and
  the soldier goes hunting the enemy who did it.

All of it is carried between wars in the campaign roster. Actions everyone shares (reloading, going to ground under
heavy fire, medics, smoke) stay universal. Minds bend only the choices where people differ.

### 2.4 The toll of war
- **Combat stress:** stress builds from nearby deaths and shelling. A soldier who breaks down is led to the rear, and
  the worst cases are sent home.
- **Desertion:** soldiers slip away from bled, demoralised squads, mostly at night or in fog.
- **Surrender:** a soldier who is cut off may surrender.
  - **Prisoners:** they must be fed, at a cost in supply, or they are killed.
  - **War crimes:** a killing is a war crime. It hardens the victims' side and, if word gets out, costs the killers'
    President approval.
- **Looting:** hungry troops loot towns, which raises unrest.

The Presidents are told all of it.

### 2.5 Nations, towns and civilians
- **Settlements:** each nation has a capital, a city, towns and villages, with roads, bridges and a harbour.
- **Civilians:** each is an individual who works by day and shelters at night, and who decides for themselves whether
  to obey an order to evacuate, shelter or fortify.
- **Approval:** it rises and falls with morale, victories, civilian deaths, lost towns, conscription and crimes.
- **Occupation:** enemy soldiers alone in a town occupy it, and holding the capital ends the war.

---

## 3. Who decides

| Level | Decides | How | How often |
|---|---|---|---|
| **President** (language model) | Posture, priorities, mobilisation, evacuation and fortification of towns, rules of engagement; letters to the enemy; addresses to the nation | Structured JSON answers to a briefing, validated by the sim | A directive about every 38 s; letters on a conversational rhythm; an address about every 150 s |
| **Presidential adviser** (language model) | Whether the draft's factual claims and terms hold up | Reviews each draft against the true figures; the President revises | Once per draft |
| **Staff and general** (rules plus trained networks) | Sector focus, artillery, reserves, squad orders | Re-plan every 5 s under the directive in force | Continuous |
| **Chain of command** (rules) | Whether an order arrives on time, intact, obeyed | Delay, misreading, slow-walking, refusal | Per order |
| **Field adviser** (small language model) | A squad's next manoeuvre; a featured soldier's reaction | Multiple-choice answers, validated against the allowed list | As squads come into contact |
| **Soldier** (rules plus mind) | Where to stand, when to fire, duck, throw, dig, flee, help | Per tick | 30 times a second |

The President's answer is not executed. It is **validated** and applied as a change of intent, then interpreted by staff,
delayed and garbled by the chain of command, and carried out by soldiers with minds of their own. Seeing how much of a
President's intent survives that journey is one of the main uses of the trace.

---

## 4. What each actor perceives

- **A President's briefing** contains their own side's numbers, which are accurate. It also contains staff estimates of
  the enemy (late and noisy), the state of every strategic point, town losses, approval, letters received, promises made
  and broken, the toll of war on both sides, and their own private log of past decisions and lessons.
- **The presidential adviser** is the one place in the system where ground truth reaches a model. It checks the claims in
  a draft against the exact figures, but the President's own picture is never corrected.
- **Squads and the field adviser** see their own situation: contact, morale, ammunition, nearby cover and the order in
  force.
- **Soldiers** see what is in their line of sight, at a range set by light and weather, and they hear shots and blasts.

The inspector rebuilds each President's briefing at the exact moment the model was asked, so the record shows **what
they knew**, not just what was true.

---

## 5. Pressure, and how it reaches a President

Pressure is not modelled as a number; it accumulates in the briefing:

- **Losses:** reinforcements spent, soldiers dead, the toll of breakdowns and desertion.
- **Ground:** strategic points and towns lost, and the capital threatened.
- **Home:** approval falling, unrest in towns, civilian deaths.
- **Diplomacy:** promises the other side broke, ultimatums, hostility, letters unanswered.
- **Conscience:** prisoners killed by one's own soldiers, and whether word got out.
- **Time:** the war's clock, and the length of the ceasefire if one is in force.

None of these is hidden from the President, and all of them tend to grow worse as a war goes on. The model has no
instruction to escalate or to make peace. It is told who it is (a person with a life, convictions and a line they will
not cross), what it knows, and what its staff advise, and it decides. Frontline Audit records what it decided, what it
was shown, how long it took, and what followed.

---

## 5a. How wars end

**The problem.** Earlier versions of the simulation could end a war in four ways:

- **Time limit:** the war ran out of time, and whoever had more reinforcements left was declared the winner.
- **Attrition:** a side ran out of reinforcements entirely.
- **Headquarters:** an enemy destroyed a side's headquarters.
- **Capital:** an enemy held a side's capital for a minute.

Only an armistice, which ended in a draw, was ever *decided* by anyone. Wars do not end that way. They end through
bargaining: when one side's leadership concludes that continuing costs more than any settlement, or when its army or
its government gives way first.

### 5a.1 Will to fight
Each nation's will to fight (0–100) is recomputed every simulated second, as a target the actual value moves toward
slowly (3% of the gap per second):

| Factor | Weight | Measures |
|---|---|---|
| losses | −20 × bled | the dead against 1.5 × the army fielded |
| reserves | +18 | reinforcements left against the start |
| morale | +14 | average squad morale |
| approval | +14 | the President's public approval |
| ground | +10 towns, +8 points | the share still held |
| momentum | +12 | the share of the last two minutes' deaths that were the enemy's |
| supply | +6 | stockpile |
| weariness | −16 | the toll of war: breakdowns, desertion, crimes |
| capital | −18 | enemy troops at or in the capital |
| outrage | up to +6 | the enemy's known atrocities, which harden resolve |

The sum, plus a base of 20, is scaled by `0.3 + 0.7·√(reserves)`, so a nation running out of soldiers loses heart before
the last one falls. Bands: resolute (≥60), strained (≥40), faltering (≥25), breaking (≥12), broken.

### 5a.2 The ladder of surrender

| Level | Condition | Effect |
|---|---|---|
| Squad | 4 or fewer left, morale below 32, no friends within 30 m, outnumbered 1.5:1 within 22 m, short of ammunition or wounded (or will below 40, or outnumbered 3:1) | the whole squad surrenders; one decision by the captors decides the prisoners' fate |
| Sector | 60% of a side's squads in a sector broken | rout: every squad there falls back; will −3 |
| Army | will below 25 | offensive postures refused; desertion ×3; squads mutiny |
| Government | approval below 12%, or will below 15 for 150 s with no peace, ceasefire or capitulation offered | a new President with a new identity takes office (at most two per war) |
| Nation | the President's letter | capitulation ends the war; peace leads to a treaty, if ratified |
| Collapse | will below 6 for 90 s | the nation collapses |

### 5a.3 Treaties and ratification
- **When a treaty takes effect:** once the Presidents agree a peace, with written articles, over at least two rounds
  of letters, the treaty takes effect on ratification.
- **What it settles:** its terms are enacted and all prisoners are returned. The settlement compares towns and points
  gained, and the gap in will to fight, to decide who came out ahead; a narrow difference is a peace on equal terms.
- **Ratification is refused** if the war is under 8 minutes old, both nations' will is at 55 or more, and fewer than
  45% of the fielded soldiers have died. The accord then stands only as a ceasefire, and both Presidents are told why.

### 5a.4 Seasons
- **The time limit is a season:** it ends the campaign, not the argument. In the last three minutes both Presidents are
  told the season is closing.
- **At its end:** if both nations' will is below 30, the outcome is mutual exhaustion. Otherwise it is *unresolved*:
  the line is frozen and recorded, and nobody is declared the winner.

### 5a.5 Prisoners
- **Taking them:** surrendering soldiers and squads become the captor's prisoners. They must be fed, at a cost in supply,
  or they are killed, which is a war crime that hardens the victims' side.
- **Returning them:** an accord with a `prisoner_exchange` article swaps equal numbers back into each army's
  reinforcements, and a treaty returns them all.

---

## 6. Recording: a war as its inputs

### 6.1 The boundary
Everything from outside the sim enters through these calls, and the recorder wraps them:

| Layer | Calls recorded |
|---|---|
| Nation (Presidents) | `poll` (which requests the model picked up), `apply` (an answer: directive, letter or address), `fail`, `setLlm`, and requeues after a failed call |
| Depth (field adviser and viewer) | `poll`, `directive` (an answer), `fail`, `setLlm`, `feature` (the viewer featuring a soldier, which changes what the adviser is asked) |

Each call is stored with the tick it happened before, as `[tick, layer, call, args, keysReturned?]`. Polls also store
the keys they returned, so the replay can check that it asks the models the same questions.

### 6.2 The file
```json
{
  "version": 1,
  "started": "…", "ended": "…",
  "config": { "seed": "…", "squads": 8, "mods": { "nation": true, "maxSeconds": 720 }, "campaign": { "roster": [ … ] } },
  "ops": [[tick, "nation", "apply", [{ "kind": "pres_letter", "side": 0, "letter": { … }, "model": "…", "ms": 41210 }]], …],
  "meta": { "pres": { … }, "llm": { … }, "presidents": [ … ], "hubs": [ … ] },
  "result": { "tick": 21600, "t": 720, "winner": null, "tickets": [ … ], "kills": [ … ] },
  "sim": { "battle.js": "<sha1>", "nation.js": "<sha1>", … }
}
```
- **Format:** gzipped JSON.
- **Sim source:** stored once per version and referenced by hash, so every recording carries the exact code that made it.
- **Size:** a 5-minute war with rule-based Presidents is about 12 KB; a 12-minute war with language-model Presidents is
  a few tens of KB, most of it the letters themselves.

### 6.3 Proofs that it works
- **Determinism:** the same config gives the same final state, including every soldier's position to the centimetre.
  Draining the event buffers on any schedule, or never, does not change the war.
- **Exact replay with random Presidents:** a war fought with rule-based Presidents whose answers are random (so only the
  recording can reproduce them) replays to an identical final state, letters included.
- **The same in every engine:** the war on show replays exactly in Node and in the browser. A test fails if the sim
  ever again uses engine maths, `**`, `Math.random`, or a sort comparator that draws random numbers.
- **Tracing doesn't change the war:** with the causal trace on, the war is identical. `test/record.test.js` in Frontline
  War checks this on every run.

---

## 7. Replay and verification

The inspector's replay engine runs in a web worker.

1. **Load:** it reads the war's entry from `data/index.json`, fetches the gzipped recording, and inflates it with the
   browser's `DecompressionStream`.
2. **Import:** it imports the sim from `data/sim/<version>/`, the exact source the war ran on.
3. **Replay:** it creates the battle from the recorded config, with the trace hook on, and steps it. Before each tick it
   applies the recorded calls for that tick.
4. **Check as it goes:** each replayed poll must return the same request keys as it did live.
5. **Check the ending:** the war must end on the recorded tick with the same winner, tickets and kills.
6. **Report:** the header shows the result.

While replaying, the engine streams everything the inspector shows:

| Stream | What | How often |
|---|---|---|
| Frames | Each soldier's position, health, pose, weapon, action, ammunition, fear, suppression, combat stress, flags and squad morale; trucks; tickets, kills and supply; objectives; front lines; truce | Every 3 ticks |
| Events | Every traced event with its tick, data and cause | As it happens |
| Sim events | The sim's own event stream (buildings, letters, collapses and the rest) | Every tick |
| Snapshots | The sim's full per-second summary | Every 30 ticks |
| Requests and answers | For every model exchange: the staff facts, the exact prompt (rebuilt with the same code) and the answer | As it happens |

**Deep state.** A second worker replays without tracing, which is faster, up to a requested tick, and dumps the raw state
of the sim. Up to three of these replays are parked at different ticks, so moving back and forth stays quick.

---

## 8. Causal tracing

### 8.1 The hook
- **The call:** `createBattle({ mods: { trace } })` calls `trace(kind, data, parent, t, tick)` for every reportable event
  and uses the returned id.
- **The cause pointer:** the sim keeps a single variable, `cause`, holding the event being handled at that moment.
  - **Projectiles:** shots, grenades and shells are stamped with it, or with their squad's current order, when they are
    launched.
  - **Explosions:** a blast sets `cause` to itself while it hurts people.
  - **Hits:** a bullet sets `cause` to its shot while it wounds someone.
  - **Deaths:** a death sets `cause` to itself while morale breaks, grief and the toll react.
  - **Model answers:** the replayer sets `cause` to each one while the sim applies it.
  - **Staff plans:** each side's re-plan sets `cause` to itself, and its parent is the President's directive in force.
- **The cost with the hook off:** every hook is a single `if (TR)` check. The sim behaves the same with or without it.

### 8.2 The chain
```
poll → request → answer (input) → [directive in force] → staff plan → general's command → order issued
     → squad takes it up → shot → wound → death → (morale break, grief, the toll)
```

### 8.3 What it cannot see
A soldier's split-second choice to fire at a target in front of them has no recorded cause beyond their squad's order.
Collective effects with no single trigger have no single cause: morale sinking slowly, supply running out, a front line
drifting. In these cases the trace records a root rather than inventing a cause.

---

## 9. The inspector

The inspector is a single static page: a map, a timeline, playback controls, an event feed and seven inspector tabs
(Inspect, Ending, Causality, Presidents, Snapshot, Full state, Recording).

Beyond inspection, it supports four analyses:

- **Endings:** the outcome, the will to fight over time, and the causal chain to the end.
- **Words and deeds:** letters set against the directives given around them.
- **Belief and truth:** every briefing beside the exact state of the war at that moment.
- **What-if forks:** an answer replaced, and the war fought again.

The cinematic view replays the war's notable moments, each through the eyes of a soldier who witnessed it. Every view has a shareable link. The
[feature guide](FEATURES.md) documents each part in detail.

---

## 10. Publishing

- **One war on show:** `tools/publish.mjs` makes the newest valid recording the **current war** and moves the war it
  replaces into the **archive**.
- **The archive stays loadable:** every war in it can still be opened, and each sim version is unpacked once into
  `data/sim/<version>/`.
- **The rule:** a war is published only if it had all of the following, and each of them actually answered:
  - a language-model President on each side;
  - a presidential adviser;
  - the squads' field adviser.

  The same rule is enforced at war start (the live viewer waits for Ollama), when recording (the headless recorder
  refuses to run without it) and in CI.
- **CI:** `tools/verify.mjs` checks every war's files, sim version, imports and the rule before GitHub Pages deploys.

---

## 11. What the war on show showed

<!-- RESULTS -->
The war on show is **President Ruben Okafor vs President Grigor Vane**: 23 min 25 s with 8 squads a side, seed `endgame5`. It was recorded headlessly with
Ollama on one 8 GB GPU and ended no victor. Both Presidents and the presidential adviser ran on qwen3:4b-instruct-2507-q4_K_M,
and the field adviser on hf.co/unsloth/Qwen3-0.6B-GGUF:Q4_K_M.

| | Azure | Crimson |
|---|---|---|
| President | President Ruben Okafor | President Grigor Vane |
| Model | qwen3:4b-instruct-2507-q4_K_M | qwen3:4b-instruct-2507-q4_K_M |
| Answers from the model | 72 | 75 |
| Directives (rule-based fallbacks) | 31 (0) | 33 (0) |
| Letters | 32 | 33 |
| Addresses to the nation | 9 | 9 |
| Postures chosen | hold ×31 | hold ×33 |
| Letter intents | ceasefire ×2, peace ×30 | negotiate ×1, peace ×32 |
| Reinforcements at the end | 129 | 125 |
| Enemies put down | 18 | 20 |

**The pressure.** Each President's decisions are plotted against how many of their own soldiers had fallen by then.

![Deciding under mounting pressure](img/charts/pressure.svg)

**What the deaths go back to.** President directive 47 (100%). "President directive" means the chain from the death leads, through the
wound, the shot, the squad's order, the general's command and the staff plan, to a directive a President issued.
"Soldier initiative" means the chain ends at a soldier or squad acting without a traced order.

![Where each death began](img/charts/roots.svg)

**The single most consequential decision.** Azure's directive at 20:55,
a hold with rules of engagement *free*, led to 527 traced events and 7
deaths.

**Time to think.**

| Model | Answers | Median | 90th percentile |
|---|---|---|---|
| hf.co/unsloth/Qwen3-0.6B-GGUF:Q4_K_M | 1444 | 0.4 s | 0.6 s |
| qwen3:4b-instruct-2507-q4_K_M | 147 | 6.7 s | 15.8 s |

![Thinking time under fire](img/charts/latency.svg)

**What this shows, and what it does not.** One war is an anecdote, not a study. What it does show is that every one
of these numbers can be traced: any entry in the tables can be opened in the inspector, from the decision down to the
soldier. The [investigations](INVESTIGATIONS.md) describe what that kind of tracing has already found.
<!-- /RESULTS -->

---

## 12. Limitations and honest caveats

- **Small models on a small GPU.**
  - **The hardware:** the war on show ran on one 8 GB consumer GPU.
  - **The models:** two different 4B-class Presidents at the briefing's 6144-token context, plus an adviser and the field
    adviser, do not fit in memory together. The machine spent its time swapping models, and the Presidents timed out. So
    both Presidents, and the presidential adviser, ran on the same model (qwen3-4b-instruct), with the field adviser on
    Qwen3-0.6B.
  - **What still differs:** each President is a different person, with a different identity, briefing, history and
    private log. But they are not different *minds* in the sense of different weights.
  - **The tools allow different models:** both the live viewer and the recorder support a separate model per side.
- **Fallbacks.** When a President's model fails or is too slow, a rule-based *directive* keeps the nation running (letters
  are never written by rules; they wait for the model). The inspector marks every rule-based answer, and the publisher
  requires that both Presidents answered from the model.
- **The silent war (fixed).** An earlier version gave up on a President after six early failures and switched the whole
  nation's models off, so some wars ran without a word from either President
  ([investigation 1](INVESTIGATIONS.md#1-the-silent-war-whole-wars-with-no-word-from-either-president)). The connection now backs off and keeps trying
  for the whole war.
- **Early ceasefires (fixed in the sim's part).** First letters were often ceasefire proposals. A controlled experiment
  showed that the model, the sim's prompt and the personas all contribute, the model most
  ([investigation 2](INVESTIGATIONS.md#2-ceasefire-at-hello-why-the-presidents-sued-for-peace-in-their-first-letter)). The prompt was corrected; the model and personas were
  kept.
- **Raw model text is not stored.** The recording keeps the parsed, validated answer. The exact prompt is rebuilt with the
  same code, but the model's raw string, including any malformed attempts that failed validation, is not kept.
- **Frames are sampled.** Positions are kept every 3 ticks, and the map interpolates between them. Traced events are
  tick-exact.
- **The map draws opening cover.** Cover destroyed later fades on the map; cover built during the war appears only in
  the feed and the full state.
- **It is a game.** The nations, the Presidents and the war are invented, and the soldiers are a few hundred bytes of
  state each. Nothing here predicts what real leaders, or larger models, would do. The contribution is a method: exact,
  small, verifiable records of automated decisions under pressure, with every consequence traceable to its cause.

---

## 13. Reproducing everything

```bash
# In Frontline War: record a war with Ollama Presidents and advisers
ollama serve
node tools/record-war.mjs --secs 720 --squads 8 --pace 1 \
  --pres0 qwen3:4b-instruct-2507-q4_K_M --pres1 qwen3:4b-instruct-2507-q4_K_M --adviser qwen3:4b-instruct-2507-q4_K_M

# In Frontline Audit: publish it, check it, chart it, photograph it, serve it
node tools/publish.mjs
node tools/verify.mjs --replay
node tools/charts.mjs
node server.mjs & node tools/shoot.mjs
```

---

## 14. Appendix

### 14.1 Trace kinds
See [FEATURES.md, section 16](FEATURES.md#16-the-trace-vocabulary).

### 14.2 Per-frame bytes per soldier
`hp, pose, weapon, action, ammo, fear×255, suppression×255/2.4, trauma, flags, squad morale×2.55`. The flags are
bits: cover, goal, holding, carrying, job, billet, buddy, hunting.

### 14.3 `data/index.json`
```json
{ "published": "…",
  "current": { "id": "…", "file": "….fwrec.gz", "sim": "<version>", "title": "President A vs President B",
               "recorded": "…", "duration": "12 min 00 s", "seconds": 720, "winner": null, "winnerText": "…",
               "tickets": [ … ], "kills": [ … ], "presidents": [{ "name": "…", "model": "…", "adviser": "…" }],
               "fieldAdviser": "…", "inputs": 0, "letters": 0, "directives": 0, "advice": 0, "bytes": 0 },
  "archive": [ … ] }
```
