<div align="center">

# Frontline Audit

### Every bullet, every order, every word a President wrote: replayed exactly, and traced to its cause

**[Open the inspector →](https://unaveragetech.github.io/frontline-audit/)** · [Every feature](docs/FEATURES.md) · [White paper](docs/WHITEPAPER.md) · [Three investigations](docs/INVESTIGATIONS.md)

![The inspector mid-battle](docs/img/01-overview.png)

</div>

---

## A short talk on war, and on machines that decide under fire

> *"In war, the result is never final."* (Clausewitz)

There is an old idea that war is the realm of uncertainty. Three quarters of what action is based on lies in a fog, and
the commander's job is to decide anyway. Every decision is made with too little information and too little time, while
the cost of being wrong keeps rising. Clausewitz called the gap between the war on paper and the war in the mud
*friction*: the countless small things, each trivial, that together make the simple thing hard.

We are starting to hand decisions to language models. Some are small, like a squad choosing where to take cover. Some
are not, like a head of state choosing whether to escalate or to ask for terms. So it is worth asking what those models
do when the pressure builds. Do they hold a line of reasoning, or drift? Do they escalate as losses mount, or sue for
peace? Do they say one thing to the enemy and do another? When things go wrong, can anyone say **why**?

That last question is the one this project exists to answer.

### The war

[Frontline War](#where-the-wars-come-from) is a simulated war between two nations, Azure and Crimson.

- **The soldiers:** a few hundred on a living battlefield of terrain, weather, day and night, supply lines, buildings
  that can be shot down, trenches and towns full of civilians.
- **How they act:** each soldier has a temperament, learns habits from their own fights, keeps memories, and gets
  attached to a closest mate and grieves when they fall.
- **The rest of the war:** generals plan, staff officers re-plan every few seconds, artillery answers, trucks carry the
  wounded and the ammunition.
- **The top of each nation:** a **President played by a language model**.

Each President is briefed by their staff with the facts of the war, as far as their side can know them. They issue
directives (posture, priorities, mobilisation, rules of engagement) and write letters to the enemy President, which can
lead to talks, ceasefires and armistices. They also address their own nation from office.

Each President also has an **adviser**, a second model call that reviews every draft before it goes out. And in the
field, a third model advises squads on what to do next.

Every war is fought under one rule: **Presidents and advisers on both sides, or no war at all.**

### Pressure

Pressure in this war is not a metaphor. It is in the numbers each President is shown:

- the reinforcements left;
- the soldiers lost since the last letter;
- the towns lost;
- the approval of their own people;
- the enemy's broken promises;
- the war crimes their own soldiers have committed, and whether word got out.

As a war goes on, every one of those numbers gets worse for someone.

![Each decision, placed by how many of their own soldiers had fallen](docs/img/charts/pressure.svg)

This chart places each decision a President made according to how many of their own soldiers had fallen by then.
Circles are directives, sized by how many deaths they went on to cause. Squares are letters. Read from left to right, it
is a record of two machines making the same kinds of choices with less and less room for error.

![What each death goes back to](docs/img/charts/roots.svg)

### Why tracing matters

A war, simulated or real, produces an overwhelming amount of data. The usual way to make sense of it is to watch it
(video) or count it (statistics). Neither answers *why*.

Frontline Audit takes a third approach: **causality**. During replay, every event in the war is recorded together with
the event that caused it. So any death can be followed backwards, one step at a time:

```
Lucas Larsen goes down
  ← hit for 5.7 by Mei Dubois                 (the wound)
  ← Mei Dubois fires an LMG at Lucas Larsen   (the shot)
  ← Azure 6 Sqn takes up its order            (the squad, four seconds earlier)
  ← order to Azure 6 Sqn: hold at 227, 389    (the order)
  ← the President's directive                 (the input from the model)
  ← "pres_directive", asked of President Helena Marsh
  ← the staff poll that put the question to her
```

![A death traced back to the President](docs/img/02-causal-chain.png)

It can also be followed forwards: one directive from one President, and everything that came of it. The orders it
shaped, the shots those orders led to, the wounds and the deaths. In one recorded war a single directive led to 537
later events: 311 shots, 82 wounds and 8 deaths.

![One directive and its consequences](docs/img/05-directive-effects.png)

This is what accountability looks like for an automated decision-maker. The question stops being "the model decided
badly" and becomes "the model was shown *these* facts, wrote *this*, and its adviser approved it, which shaped *these*
orders, which killed *these* people." The prompt, the facts, the answer and the consequences are all on one screen.

![What the President was shown, and what they answered](docs/img/03-president-letter.png)

### What the audit found

Turning this kind of scrutiny on the wars found three things nobody had noticed by watching them.

**The silent war.** Some wars ran start to finish without a word from either President. A connection that gave up
after six early failures also switched off the language models for the whole nation, while Ollama was still loading
its models. A war with no one at the top looks perfectly normal on a battlefield viewer; it only shows up when you ask
*who caused this?* and the answer is always *nobody*. Now the connection backs off and keeps trying, and no war starts,
is recorded or is published without its Presidents. A quieter version of the same problem appeared next: sharing one
model, one President was always asked first and spoke three times as often as the other. Now they take turns.

**Ceasefire at hello.** The Presidents kept proposing a ceasefire in their very first letter. Was it the model, the
prompt, or the Presidents' invented pasts? A controlled experiment, using the real first-letter briefing replayed
exactly, answered: all three, and the model most of all.

![The ceasefire experiment](docs/img/charts/ceasefire-experiment.svg)

The sim's prompt had demanded ceasefire articles on *every* letter, threats included. Correcting that took qwen3-4b
from 4 opening ceasefires in 8 to 1 in 12. The decision itself still belongs to the model.

**One war, two endings.** A war recorded in Node replayed differently in the browser. `Math.sin` returns different
last bits in different JavaScript engines; the difference stayed invisible until it tipped one soldier's footstep, five
and a half minutes in. The sim now carries its own maths, built only from operations IEEE 754 guarantees, and the same
war ends the same way everywhere.

The full write-ups are in [three investigations](docs/INVESTIGATIONS.md).

### Exact, and small

A traced war would be expensive to keep if it had to be stored, but it does not. The simulation is **deterministic**:
the same start always produces the same war. Only the models come from outside. So a recording keeps just three things:

- the starting conditions;
- every answer the models gave, each with the tick it arrived on;
- a fingerprint of the exact sim code.

To show the war, the inspector simply **fights it again**, in your browser, with that same code. It checks that it ends
the same way: the same tick, the same casualties, the same winner. If anything differs, the badge in the corner turns
red.

A twelve-minute war with two Presidents, their advisers and a few hundred soldiers comes to a few tens of kilobytes,
against hundreds of megabytes of video that could not answer a single "why".

| | Video | Frontline Audit |
|---|---|---|
| Size of a 12-minute war | hundreds of MB | tens of KB |
| See any moment | ✓ | ✓, to the tick |
| Inspect a soldier's state at that moment | ✗ | ✓, every field, mind and memory |
| Ask what caused something | ✗ | ✓, back to the root |
| Ask what something caused | ✗ | ✓, the whole tree |
| See what a model was asked and what it said | ✗ | ✓, prompt, facts and answer |
| Prove it is what happened | ✗ | ✓, it replays exactly or says it did not |

## What is in the inspector

| | |
|---|---|
| ![](docs/img/10-map-zoom.png) | **The map.** The battle from above, smooth at any speed from 0.1× to 32×, steppable one tick (1/30 s) at a time. Tracers, blasts, front lines, suppression halos, and soldiers hunting their nemesis. Click anyone. |
| ![](docs/img/07-soldier.png) | **Every soldier.** Live state, talent and traced tallies (shots, hit rate, kills). At any tick, all of their fields, usually 120 to 130, including their mind: temperament, learned habits, memories, closest mate, grief. |
| ![](docs/img/06-presidents.png) | **Every exchange with the models.** Each request and answer, with the model, how long it took, and whether the sim accepted it. Open any one to see the exact prompt and the facts behind it. |
| ![](docs/img/09-feed-ai.png) | **The feed.** Every traced event: shots, wounds, deaths, blasts, plans, orders, captures, log lines, model inputs and the sim's own events. Filter by category, text, soldier or squad. It follows the playhead or shows the whole war, smoothly even at hundreds of thousands of rows. |
| ![](docs/img/08-full-state.png) | **The complete state.** Replay to any tick and open the entire simulation as a tree: every soldier, squad, truck and objective, plus the nation and the economy. |
| ![](docs/img/11-archive.png) | **The current war and the archive.** One war is on show; earlier wars stay one click away. Every view has a link you can share. |

The [feature guide](docs/FEATURES.md) covers all of it in detail.

## The numbers from the war on show

![Reinforcements spent](docs/img/charts/tickets.svg)
![Deaths per minute](docs/img/charts/deaths.svg)
![Thinking time under fire](docs/img/charts/latency.svg)
![Morale and approval](docs/img/charts/morale.svg)
![What put them down](docs/img/charts/weapons.svg)

<!-- STATS -->
### President Casper Lind vs President Emil Drax: 12 min 00 s, Crimson won

| | Azure | Crimson |
|---|---|---|
| President | President Casper Lind | President Emil Drax |
| Model | qwen3:4b-instruct-2507-q4_K_M | qwen3:4b-instruct-2507-q4_K_M |
| Answers from the model | 25 | 26 |
| Directives (rule-based fallbacks) | 14 (0) | 16 (0) |
| Letters | 6 | 6 |
| Addresses to the nation | 5 | 4 |
| Postures chosen | hold ×14 | hold ×16 |
| Letter intents | peace ×6 | threat ×6 |
| Reinforcements at the end | 1471 | 1540 |
| Enemies put down | 57 | 45 |

- **27,050 traced events** in 12 min 00 s, from a 49 KB recording, replayed exactly in Node and in the browser.
- **116 times a soldier went down.** Each was traced to its first cause: President directive 93 (80%), Soldier initiative 23 (20%).
- **The directive with the most consequences:** Crimson's at 1:54, a **hold** with ROE *free*. It led to **519 later events and 9 deaths**. The President's own reason, as written:
  > The first entry in my log: 'I will not let Velm be lost to memory. If I lose it, I lose the family.' Velm is my home. I must not let the enemy take it — not to the enemy, not to time. If I do not act, I become a ghost of what I was.

**How long the models took** (each President's letters also pass through the adviser and a revision):

| Model | Answers | Median | 90th percentile |
|---|---|---|---|
| hf.co/unsloth/Qwen3-0.6B-GGUF:Q4_K_M | 1036 | 0.4 s | 0.6 s |
| qwen3:4b-instruct-2507-q4_K_M | 51 | 9.6 s | 29.1 s |
<!-- /STATS -->

## What this is not

The war is invented: the nations, the people, the Presidents. The soldiers are a few hundred bytes of state each, and
the models are small open models running on one desktop graphics card. Nothing here says what real leaders or real
models would do in a real war. What it can show is a method: when automated decision-makers act under pressure, every
consequence can be traced back to the words that caused it, and the record can be proven to be what actually happened.

## Running it yourself

```bash
node server.mjs                   # http://127.0.0.1:8820, serving public/ just as Pages does
node tools/publish.mjs            # publish the newest war from ../frontline-war/data/recordings
node tools/verify.mjs --replay    # check the archive and replay every war to the end
```

There are no dependencies: it needs only Node 18+ and a current browser.

## Where the wars come from

The wars are fought in **Frontline War**, a separate project, and recorded there. That happens either in its 3D viewer
or headlessly with `node tools/record-war.mjs`, with Ollama running the Presidents and advisers. Each recording carries
the exact simulation source it ran on, and this repository publishes that source next to it under `public/data/sim/`,
so every war stays replayable.

## Repository map

```
public/              the site (deployed to GitHub Pages as is)
  index.html         layout and styles
  js/app.js          the inspector: map, timeline, feed, tabs, deep links
  js/engine.js       the replay engine (a worker): indexing, tracing, deep-state probes
  js/tree.js         the lazy tree for state dumps
  data/              the current war, the archive, and the sim versions they ran on
tools/               publish, verify, charts, screenshots
docs/                feature guide, white paper, images, per-war statistics
.github/workflows/   Pages deployment, gated on the archive check
```
