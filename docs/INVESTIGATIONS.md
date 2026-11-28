# Three investigations

Building the auditor meant looking hard at wars that had already been fought. Three things turned up (the first
turned out to be four bugs deep). Each is written up
here with the evidence, the cause, and the fix.

---

## 1. The silent war: whole wars with no word from either President

**Symptom.** Some wars ran from start to finish without a single letter or directive from either President.

**Cause.** The President's connection to its model had a give-up rule:

```js
if (stats.failed > 5 && stats.done === 0) { dead = true; N.setLlm(false); }
```

If a President's first six calls all failed, the connection declared itself dead. It also switched off language models
for the **whole nation layer**, so both Presidents went quiet and no further letters or directives were even requested.

Six early failures are easy to hit when Ollama is still loading a model. On the machine these wars were recorded on,
loading several models at once took up to **150 seconds** per call, because they did not all fit in 8 GB of GPU memory
and kept evicting each other. The live viewer's auto-reconnect did not catch it either, because a dead connection
object still existed. The squads' field adviser had the same trap.

A related loss: the nation discarded any request older than 90 seconds, **even while a model was still answering
it**, so slow answers were thrown away.

**Fix.**

- **No more giving up.** After three failures in a row the connection backs off (5 s, 10 s, 20 s, and so on up to two
  minutes) and tries again, for the whole war. It never switches the nation's models off.
- **Same for the field adviser.**
- **Slow answers survive.** A request that a model is still answering is kept for up to 240 seconds.
- **No war starts without its Presidents.** The live viewer waits for Ollama, and starts it if it can. The recorder
  refuses to run without Presidents and advisers. The publisher refuses any war in which either President never answered.
- **Tested.** A regression test feeds a President a model that fails repeatedly and checks that the nation keeps asking
  and the President speaks once the model recovers.

**A second, quieter form of silence: one President hogging the floor.** Once the war above was re-recorded with
the fix, both Presidents spoke, but not equally:

| | Model answers | Letters | Addresses to the nation |
|---|---|---|---|
| Azure | 34 | 10 | 5 |
| Crimson | 12 | 4 | 0 |

The two Presidents share one model "gate", one question at a time, so they never fight over the GPU. Each time the
gate came free, Azure's connection was asked first, simply because it comes first in the loop, so Crimson's questions
waited behind Azure's. Now they **take turns**: a President who has just spoken waits whenever the other has a question
pending. A regression test runs two Presidents through one gate and requires both to answer at a fair ratio. With the
fix disabled the test fails (72 answers to 17); with it, it passes.

**Then: directives the model wrote but nobody heard.** With turns fixed, the next war showed both Presidents writing
letters evenly, 9 and 8, but **18 of their 22 directives were rule-based fallbacks**. The hub's statistics showed why:
each failure was a full 11-second model call, followed by an unparseable answer. The directive prompt capped the answer
at 380 tokens, and these Presidents write long, personal reasons. In the earlier war, one wrote 400 words about rain
in '98. The JSON was cut off mid-sentence.

Replaying the war's real directive briefings and asking qwen3-4b again:

| | Valid answers | Length of "why" |
|---|---|---|
| 380-token cap (as it was) | **5 / 12** | 105–155 words |
| 900-token cap, "why" ≤ 60 words | **12 / 12** | 48–69 words |

**And the address no one asked for.** Letters from Office, a President's address to the nation, have the lowest
priority. With both Presidents sharing one model, letters and directives always went first, and the address requests
expired after 90 seconds without being asked: **zero addresses** in that war. Waiting now raises a request's priority
(by +1 every 30 s), and an unasked request is kept for 150 s.

---

## 2. Ceasefire at hello: why the Presidents sued for peace in their first letter

**Symptom.** Ceasefires were proposed far too often, very often in a President's first letter to the other: before a
shot had cost anything. Not wrong, but not how wars go.

**Where it could come from.** There were three suspects:

- **The model:** qwen3-4b-instruct.
- **The sim's prompt:** both the instructions and the answer format it requires.
- **The President's "history":** their persona's war aim and the shared past with the other President, drawn at the
  start of every war. No memory carries from war to war.

**First evidence: the letters themselves.** In the recorded war:

- 15 of 21 letters that were *not* ceasefires still carried ceasefire articles;
- 13 of 21 talked about a ceasefire at all.

The answer format **required** a `rules` array, meaning ceasefire articles, in every letter, threats included. About
half the letter instructions were about how ceasefires work.

**The experiment** (`frontline-war/tools/ceasefire-probe.mjs`):

1. **The briefing:** take the real briefing each President saw when asked for their first letter, replayed exactly
   from the recording.
2. **The models:** ask three models.
3. **The prompts:** use three versions of the prompt, 8 samples per cell:
   - **A:** the prompt as the sim sent it.
   - **B:** `rules` optional, and the ceasefire paragraph applies only if the President chooses a ceasefire.
   - **C:** A, with the persona's war aim and shared history removed.
4. **The count:** how many first letters were a ceasefire or peace.

| Model | A: as sent | B: rules optional | C: no aim or history |
|---|---|---|---|
| qwen3-4b-instruct (the model used) | **4 / 8** | 2 / 8 | 1 / 8 |
| gemma4-e4b | 0 / 8 | 0 / 8 | 0 / 8 |
| llama-3.2-3b-uncensored | 1 / 8 (and 2 nonsensical "accept") | 2 / 8 | 3 / 8 |

**Verdict: all three, and the model most of all.**

- **The model:** qwen3-4b reaches for a ceasefire readily, while gemma4 never opened with one.
- **The sim's prompt:** forcing every letter to list ceasefire articles, and spending half the instructions on
  ceasefires, roughly doubled qwen's rate.
- **The persona and history:** several personas want "a peace both sides can live with", and half of the shared
  histories recall a past peace. Removing those halved the rate again.
- **llama-3.2-3b:** its "accept" answers, accepting a proposal nobody had made, show a weaker model losing the thread.

**Fix.** The sim's own contribution was corrected, and the models and personas were left alone:

- **`rules` is optional.** A letter lists ceasefire articles only when it proposes, asks for or accepts a ceasefire or
  peace.
- **Reworded guidance.** Early in a war, leaders usually state their aims, warn, demand and test each other. They ask to
  stop when their losses, their people or the other side's letters give them a reason, and they should say what it is.
- **`accept` only answers a proposal** the other President has actually made.
- **The briefing states the war's stage:** from "the opening: little has been decided and little has been paid yet"
  to "a war of exhaustion".

**Result.** Re-running the same experiment with qwen3-4b on the new prompt: **1 opening ceasefire in 12**, down from 4
in 8. The other eleven were 6 threats, 4 demands and 1 negotiation.

Ceasefires remain fully available, and the Presidents can still choose peace at any time. The persona's war aim and
shared history were kept, because they are what make each President a person.

---

## 3. One war, two endings: when the browser and Node disagreed

**Symptom.** A war recorded headlessly, in Node, replayed exactly in Node. The same war replayed in the browser and
**diverged**, with 8 to 11 mismatched requests.

**Investigation.**

1. **Ruling out the engine:** the replay engine itself, run under Node with browser stubs, was exact. Its prompt
   rebuilding, snapshots, tracing and event draining all checked out.
2. **Finding the tick:** comparing a per-tick fingerprint of every soldier between Node and the browser placed the
   divergence at **tick 9797**. A prone soldier's velocity differed: −0.949 in Node, −0.971 in the browser.
3. **Finding the source:** wrapping every `Math` function and hashing its results tick by tick showed that
   **`Math.sin`, `Math.cos` and `Math.atan2` returned different bits from tick 1**.

**Cause.** IEEE 754 guarantees identical results everywhere only for + − × ÷ and √. Trigonometric and exponential
functions are left to each JavaScript engine, and even different versions of V8 disagree in the last bit. The
difference is invisible until, about 5½ minutes into a war, it tips one soldier's decision the other way, and the two
wars part ways.

This broke the central promise: *a recording replays exactly, anywhere*. A war recorded in the live viewer could also
replay differently in Firefox or Safari.

**Fix.** The simulation now does all its transcendental maths in `sim/dmath.js`:

- **The functions:** `sin`, `cos`, `atan`, `atan2`, `asin`, `exp`, `log`, `log1p`, `tanh` and `hypot`.
- **How they work:** argument reduction and polynomials built only from correctly rounded operations, accurate to about
  1e-14.
- **The switch:** every call in the sim was replaced, 124 call sites across 10 files.
- **A second hazard removed:** a sort whose comparator drew random numbers, which would consume the random stream
  differently on each engine's sort algorithm.
- **A guard:** a test fails if any sim file uses engine maths, `**`, `Math.random`, or a random sort comparator again.

**Result.** The war on show was re-recorded on the fixed sim, and it replays exactly in both Node (`tools/verify.mjs
--replay`) and the browser.
