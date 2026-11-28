# Frontline Audit: every feature, in detail

This guide covers everything the inspector does and how each part works underneath. If you want the argument for why it
exists, read the [README](../README.md). If you want the full technical account of the simulation and the method, read
the [white paper](WHITEPAPER.md). For what building it uncovered, read [three investigations](INVESTIGATIONS.md).

- [1. The idea in one paragraph](#1-the-idea-in-one-paragraph)
- [2. Opening a war](#2-opening-a-war)
- [3. The map](#3-the-map)
- [4. The timeline](#4-the-timeline)
- [5. Playback](#5-playback)
- [6. The feed](#6-the-feed)
- [7. Inspect: soldiers and squads](#7-inspect-soldiers-and-squads)
- [8. Causality: causes and effects](#8-causality-causes-and-effects)
- [9. Presidents: every exchange with the models](#9-presidents-every-exchange-with-the-models)
- [10. Snapshot and Full state](#10-snapshot-and-full-state)
- [11. Recording: provenance and verification](#11-recording-provenance-and-verification)
- [12. Deep links](#12-deep-links)
- [13. The current war and the archive](#13-the-current-war-and-the-archive)
- [14. The rule: Presidents and advisers on both sides](#14-the-rule-presidents-and-advisers-on-both-sides)
- [15. What is recorded, and what is reconstructed](#15-what-is-recorded-and-what-is-reconstructed)
- [16. The trace vocabulary](#16-the-trace-vocabulary)
- [17. Per-frame data points](#17-per-frame-data-points)
- [18. Edge cases the site handles](#18-edge-cases-the-site-handles)
- [19. Tools](#19-tools)
- [20. Limits](#20-limits)

---

## 1. The idea in one paragraph

[Frontline War](https://github.com/unaveragetech/frontline-audit#where-the-wars-come-from) is deterministic: the same
starting config always produces the same war, down to the last bullet. The only things that come from outside are the
language models, meaning the two Presidents, their advisers and the squads' field adviser, plus a few viewer toggles.

So a recording does not store what happened. It stores where the war started and every outside input, each with the
tick it arrived on. The inspector then runs the war again in your browser, using the exact sim source that produced it,
and checks along the way that the replay matches what was recorded. While replaying, the sim reports every event
together with the id of the event that caused it. The result is a war you can scrub like a video but question like a
database, in a file of about 12–40 KB.

## 2. Opening a war

![The war list and archive](img/11-archive.png)

- **Startup:** the site opens on the **current war**. *Wars…* lists the current war first, then the archive, each with:
  - its two Presidents and the models behind them;
  - how long it lasted and how it ended;
  - the file size and the date it was recorded.
- **Indexing:** as soon as a war is chosen, a background worker starts replaying it. The map, feed and timeline fill in
  as the replay progresses, so you can start exploring before it finishes. A 12-minute war indexes in well under a
  minute on a laptop.
- **The badge in the header** shows the replay's verdict:
  - **replaying:** still running;
  - **exact replay ✓:** every recorded input was fed back on its tick, every request the models were asked matched the
    recording, and the war ended on the same tick with the same tickets, kills and winner;
  - **replay diverged** or **replay ended differently:** something did not match. The Recording tab shows what.

## 3. The map

![The map, zoomed into a firefight](img/10-map-zoom.png)

A top-down view of the battlefield, drawn from the replay.

| Layer | What it shows |
|---|---|
| Terrain | Heights shaded and lit from one side; water in blue |
| Cover | Every piece of cover from the opening state; once destroyed it fades to an orange outline at the tick it fell |
| Towns | Each settlement's extent and name |
| Front lines | Each sector's contact line (dashed, lime), moving as the fight moves |
| Objectives | Yellow squares |
| Trucks | Pale while working, grey when wrecked |
| Soldiers | Blue for Azure, red for Crimson, interpolated between frames so motion is smooth at any speed; a health bar once hurt; an ✕ when down |
| Suppression | A yellow halo around soldiers who are pinned down |
| Hunters | A red ring around soldiers hunting the enemy who killed their closest mate |
| Tracers | Every shot from the last 0.4 s, from muzzle to target |
| Blasts | Expanding rings for the last 1.5 s, sized by blast radius |
| The causal chain | When an event is selected, a dashed path from its first cause to the event, with a label at each step |

**Controls:**

- Scroll to zoom around the cursor; drag to pan.
- Hover a soldier to see their name, role, squad, health, action and weapon.
- Click a soldier to select them.
- **Names** labels everyone once you are zoomed in. **Tracers** and **Chain on map** turn those layers on and off.

## 4. The timeline

The strip under the map covers the whole war at once.

- **Bars:** soldiers put down each second, blue and red stacked.
- **Lines:** reinforcements spent by each side. They rise when a President mobilises.
- **Gold ticks along the top:** each answer a President gave (tall) or the field adviser gave (short).
- **Grey ticks:** orders the generals gave.
- **Shaded spans:** ceasefires.
- **Lime line:** the playhead. **White line:** the selected event.

Click or drag anywhere on the timeline to seek.

## 5. Playback

| Control | Effect |
|---|---|
| ▶ / Space | Play or pause |
| Speed | 0.1× to 32× |
| ◀ tick / , | Back one tick (1/30 s) |
| tick ▶ / . | Forward one tick |
| ⏮ ⏭ | 10 s back or forward |
| ← → | 1 s back or forward |
| Esc | Clear the selection |

The simulation runs at 30 ticks a second. The replay keeps a frame every 3 ticks and interpolates between frames, but
everything traced (shots, wounds, orders, inputs) carries its exact tick.

## 6. The feed

![The feed narrowed to the language models](img/09-feed-ai.png)

Every traced event, in order, with its time, its tick, its kind and a description. Names in a row are links.

- **Follow playhead** shows only what has happened up to the playhead and keeps the latest row in view. Turn it off to
  browse the whole war. Events still in the future are dimmed.
- **Selected only** narrows the feed to events involving the selected soldier or squad.
- **The filter box** matches any text in the description.
- **Category chips:**

| Chip | Kinds |
|---|---|
| Deaths & blasts | `kill`, `blast`, `grenade`, `smoke`, `shell`, `mortar`, `bomb`, `smokeshell` |
| Shots & wounds | `shot`, `hurt` (off by default: there are a lot of them) |
| Orders | `plan`, `command`, `issue`, `ordered` |
| Log | `say`: every line the sim writes to its log |
| AI & Presidents | `input`, `request` |
| Sim events | Buildings, letters, collapses, burials, corpses and the rest of the sim's own event stream |
| Terrain & weather | Ground deformation, wetness, felled trees, resource nodes, fires (off by default) |

The list is virtualised, so a war with hundreds of thousands of events scrolls as smoothly as a short one. Clicking a
row selects that event, jumps to its tick, and opens it in the Causality tab.

## 7. Inspect: soldiers and squads

![A soldier, with every field and their mind](img/07-soldier.png)

**A soldier's card shows:**

- **Identity:** rank, role, squad, id.
- **At the playhead:**
  - position (or why they are off the field: riding a truck, or down and awaiting return);
  - what they are doing, their pose and their weapon;
  - ammunition, fear, suppression, combat stress and their squad's morale;
  - state flags: taking cover, moving to a spot, holding, carrying, on a work job, in a billet, has a close mate,
    hunting their nemesis.
- **From the per-second snapshot:** health, kills, ammo and magazines, revives, merit, times down, rank, wars served,
  career kills, feelers, weapon heat, recoil.
- **Talent:** aim, composure, decision, speed, and the wars they served in before this one.
- **So far, from the trace:** shots fired, hits landed and hit rate, enemies put down, times hit, times down.
- **Every field, mind and memories at this tick:** replays to the exact tick and shows all of the soldier's fields,
  usually 120 to 130. That includes their whole mind: temperament, learned habits, practice, memories, nemesis, buddy,
  grief and shell-shock.
- **Recent events:** the 40 most recent things they were involved in, as links.

**A squad's card shows** its snapshot (morale, role, order, contact, cohesion, epithet), its members with their health,
and the same full-state button.

## 8. Causality: causes and effects

![A death traced back to a President's directive](img/02-causal-chain.png)

This tab is the heart of the auditor. Select any event to see the following.

- **Caused by:** the chain of causes, nearest first, back to the root. For example:

  > **kill** ← **hurt** (17 damage) ← **shot** (LMG) ← squad **ordered** ← order **issued** ← **command** from the
  > general ← staff **plan** ← the President's **directive** (input) ← the **request** the President was answering ←
  > the **poll** that picked it up

  A root with nothing before it means the sim acted on its own initiative: a soldier's own decision, or a standing
  order from before any directive.

- **Led to:** everything that followed from the event. The header gives a count of every descendant by kind, such as
  "537 later events: shot 311, hurt 82, issue 42, kill 8…". Below it is an expandable tree, so you can follow one branch
  at a time all the way down.

  ![A President's directive and its consequences](img/05-directive-effects.png)

- **Attached data:** for a model's answer, the full payload that came back, the model, the latency, and whether the sim
  accepted or refused it. It also shows **the question it answered**: the exact prompt (system, user and the response
  schema), rebuilt with the same code that sent it, and the staff facts the model was shown.
- **Raw:** the event's own data as stored.

**How causes are assigned.** The sim keeps track of what it is handling at each moment and passes that along:

| Event | Its cause |
|---|---|
| Shot, grenade, smoke, shell, mortar, bomb | Whatever was being handled when it was fired, otherwise the squad's current order (or, for artillery, the general's last command) |
| Blast | The grenade or shell that exploded |
| Wound | The shot or blast that hit |
| Death | The wound that caused it |
| Morale breaks, grief, toll reactions inside a death | That death |
| Squad takes up an order | The order |
| Order issued | Whatever was being handled when it was issued, otherwise the staff plan or the President's directive in force |
| General's command | The staff plan, otherwise the directive in force |
| Staff plan (every 5 s per side) | The President's directive in force |
| Model answer | The request it answered |
| Anything done while applying an answer | That answer |

## 9. Presidents: every exchange with the models

![The President's letter and the prompt that produced it](img/03-president-letter.png)

- **Identities:** each President's name, nation and persona: biography, convictions, fears, what they will not do.
- **The exchanges:** every request the sim made and every answer that came back, in order, for the Presidents or (with
  the toggle) the squads' field adviser. For each:
  - its time and side, and the kind: a directive, a letter, or an address to the nation from office;
  - the model and how long it took;
  - whether the sim **applied** it or **refused** it (answers are validated like any other input);
  - for letters, the subject line.

Click any exchange to open it in Causality, with its prompt, the facts behind it and everything it caused.

![The prompt itself](img/04-president-prompt.png)

## 10. Snapshot and Full state

![The complete raw state of the simulation](img/08-full-state.png)

- **Snapshot:** the sim's own summary, taken every simulated second, at the playhead. It covers:
  - each side's tickets, kills, supply, ordnance, posture, doctrine and general;
  - every squad and every objective;
  - the nation layer: Presidents, approval, hostility, letters, towns and civilians;
  - the depth layer: economy, buildings and air.
- **Full state:** replays to the playhead and dumps everything as a lazy tree. That covers every field of every soldier,
  team, truck, objective, front-line lane and dug work, plus the whole nation and depth layers. References between
  objects show as links (→ soldier #42) instead of repeating them.
- **How the dump is served:** up to three replays are kept parked at different ticks, and a request resumes from the
  nearest one at or before the tick you asked for. Stepping forward is instant, and jumping back and forth between a
  few points stays quick.

## 11. Recording: provenance and verification

- **The recording:** when it was made, how many outside inputs it holds, and the recorded result beside the replayed
  result.
- **The verdict:** the replay's verdict, explained.
- **The full config:** the seed, theme, armies, mods and the campaign roster summary.
- **Metadata:** the Presidents and their models, the advisers, and each model's statistics.
- **The sim source:** the SHA-1 of every source file the war ran on.

## 12. Deep links

The address bar always describes what you are looking at:

```
?war=<id>&t=<tick>&ev=<event>&sol=<soldier>
```

Copy it, and whoever opens it sees the same war, at the same tick, with the same event and soldier selected. A link to
a war that is not in the archive opens the current war, with a notice saying so.

## 13. The current war and the archive

- **One war is on show at a time:** the newest valid recording. When a new war is published, the one it replaces moves
  to the **archive**.
- **The archive stays loadable from the site:** recordings are small, so it keeps them all.
- **Sim source is stored once per version:** each version is unpacked once into `data/sim/<version>/` and shared by
  every war that ran on it.

```
public/data/
  index.json              { published, current: {...}, archive: [{...}, ...] }
  wars/<id>.fwrec.gz      the recordings, gzipped, inflated in the browser
  sim/<version>/*.js      the exact sim source each war ran on
```

## 14. The rule: Presidents and advisers on both sides

Every war must have, on both sides:

- **a President** answering from a language model;
- **a presidential adviser:** a model that reviews each of the President's drafts before it goes out;
- **the squads' field adviser:** a language model advising squads in the field.

Both Presidents and the field adviser must actually answer during the war; a rule-based fallback does not count.

**Where it is enforced:**

- **The live viewer** will not start a war without them. It waits for Ollama, starting it if it can.
- **The headless recorder** (`tools/record-war.mjs`) refuses to record without them.
- **The publisher** (`tools/publish.mjs`) refuses to publish a recording that does not meet the rule, and says why.
- **CI** (`tools/verify.mjs`) blocks a deploy if any war in the archive breaks it.

## 15. What is recorded, and what is reconstructed

| Stored in the recording | Reconstructed by the replay |
|---|---|
| The starting config, including every veteran's mind from earlier wars | Every soldier's every position, action and state |
| Every poll: which requests a model picked up, and when | Every request's staff facts and exact prompt |
| Every answer in full: letters, directives, addresses, squad orders, model, latency | Every shot, wound, death, blast and order |
| Every failure, retry and viewer toggle that touched the sim | Snapshots, the event stream, the full state at any tick |
| SHA-1 of each sim file (the source is stored once per version) | The causal graph linking all of it |

## 16. The trace vocabulary

| Kind | Data |
|---|---|
| `shot` | shooter, target, weapon, x, y |
| `hurt` | victim, attacker, damage, health after |
| `kill` | victim, attacker, side |
| `revive` | the soldier revived, the medic |
| `blast` | x, y, power, radius, side, attacker |
| `grenade`, `smoke` | thrower, x, y |
| `shell`, `mortar`, `bomb`, `smokeshell` | side, x, y, crew |
| `wrecked` | piece id, kind, x, y |
| `capture` | objective, new owner, old owner, x, y |
| `plan` | side, general, posture, aggression, tickets |
| `command` | side, general, order text, x, y |
| `issue` | side, squad, x, y, role, order kind, priority |
| `ordered` | side, squad |
| `say` | text, colour, category, x, y |
| `input` | module, call, summary |
| `request` | module, key, kind, side |
| `ev:*` | the sim's own event stream, unchanged |

## 17. Per-frame data points

Every 3 ticks, for every soldier:

- position;
- health, pose, weapon and action;
- ammunition in the weapon, fear, suppression and combat stress;
- squad morale;
- state flags.

For every truck: position and state. For each side: tickets, kills and supply. For each objective: control and owner.
Also each front line's position and whether a ceasefire is in force. Every simulated second, the sim's full snapshot
is kept too.

## 18. Edge cases the site handles

| Situation | What happens |
|---|---|
| No wars published | The site says so and opens the empty war list |
| `?war=` names a war not in the archive | The current war opens, with a dismissible notice |
| A recording is missing or corrupt | The error is shown in the status line; the rest of the site works |
| A war's sim version is missing | A clear error naming the version |
| The server inflates the `.gz` itself | Detected from the bytes; used as is |
| A browser without `DecompressionStream` or module workers | A message naming the browsers that work |
| GitHub Pages serving under `/frontline-audit/` | Every path is relative |
| An unknown path on Pages | `404.html` sends you to the inspector, keeping `?war=…` |
| A phone or narrow window | The layout stacks: map, timeline, feed, then inspector |
| A replay that diverges | A red badge, and the Recording tab shows recorded and replayed results side by side |
| Huge feeds | A virtualised list: constant cost however long the war |
| Huge state dumps | A lazy tree: children are built only when opened, and long arrays in pages of 100 |
| A tree you have opened during playback | Left alone: periodic refreshes skip panes with open trees |
| Jekyll on Pages | Off (`.nojekyll`) |
| A bad archive pushed to `main` | CI's archive check fails the deploy; the site keeps the last good build |

## 19. Tools

| Command | What it does |
|---|---|
| `node server.mjs` | Serves `public/` locally, exactly as Pages does |
| `node tools/publish.mjs` | Publishes the newest valid war from Frontline War's recordings; the previous one goes to the archive |
| `node tools/publish.mjs --war <id>` | Publishes a particular war |
| `node tools/publish.mjs --check` | Lists which recordings meet the rule |
| `node tools/verify.mjs [--replay]` | Checks the archive; `--replay` replays every war in full |
| `node tools/charts.mjs [id]` | Replays a war in Node and draws the docs' charts and a stats file |
| `node tools/shoot.mjs` | Takes the docs' screenshots in headless Edge or Chrome |

In Frontline War:

| Command | What it does |
|---|---|
| `node tools/record-war.mjs --secs 720 --squads 8` | Records a war headlessly with Ollama Presidents and advisers |
| The viewer | Records every war it runs, saving once a minute and at the end |

## 20. Limits

- **Frames:** the map shows positions every 3 ticks and interpolates between them. Anything traced is tick-exact.
- **Cover built during the war:** the map draws the opening cover, fading each piece as it is destroyed. Cover built
  later (sandbags, blockhouses) appears in the feed and the full state, not on the map.
- **Going backwards in Full state:** when the target tick is behind every parked replay, the replay starts again from
  the beginning, which takes a moment in long wars.
- **Roots:** causes the sim does not see, such as a soldier's own split-second choice to fire, are roots. The trace
  never invents a cause.
- **Models:** the prompts are rebuilt with the same code, so they are exactly what was sent. The raw text the model
  returned is not stored, only the parsed and validated answer.
