import { DM } from './dmath.js'; // deterministic on every JavaScript engine (see dmath.js)
// The neural networks of the war. Outputs start at zero, so an untrained brain behaves exactly like the hand-written
// tactics; training only ever adds to them. Soldiers consult three nets (position, pull back, special actions). Generals
// consult two more (where to send squads, overall doctrine), read the battlefield as a whole with a sixth, and run
// their supply trucks with the seventh. New nets are appended, so older brains can be extended.
export const SPOT_IN = 11, SPOT_H = 8, STANCE_IN = 6, STANCE_H = 4;
export const ACT_IN = 8, ACT_H = 4, ACT_OUT = 4, SECTOR_IN = 10, SECTOR_H = 5, DOC_IN = 8, DOC_H = 4, DOC_OUT = 4, SIT_IN = 10, SIT_H = 5, SIT_OUT = 4, LOG_IN = 8, LOG_H = 4, LOG_OUT = 2;
const single = (nIn, nH) => nIn * nH + nH + nH + 1, multi = (nIn, nH, nOut) => nIn * nH + nH + nH * nOut + nOut;
const SPOT_AT = 0, STANCE_AT = single(SPOT_IN, SPOT_H), ACT_AT = STANCE_AT + single(STANCE_IN, STANCE_H), SECTOR_AT = ACT_AT + multi(ACT_IN, ACT_H, ACT_OUT), DOC_AT = SECTOR_AT + single(SECTOR_IN, SECTOR_H);
const SIT_AT = DOC_AT + multi(DOC_IN, DOC_H, DOC_OUT), LOG_AT = SIT_AT + multi(SIT_IN, SIT_H, SIT_OUT);
// The colony. One net per side reads the state of the whole army and broadcasts a few drives that every soldier feels;
// each soldier's own instinct net reads personal state, the drives and the pheromone trails under their feet.
export const COL_IN = 12, COL_H = 6, COL_OUT = 6, INS_IN = 14, INS_H = 6, INS_OUT = 7;
const COL_AT = LOG_AT + multi(LOG_IN, LOG_H, LOG_OUT), INS_AT = COL_AT + multi(COL_IN, COL_H, COL_OUT);
export const PARAMS = INS_AT + multi(INS_IN, INS_H, INS_OUT);
export const LAYOUT = [['Position', SPOT_AT, SPOT_IN, SPOT_H, 1], ['Pull back', STANCE_AT, STANCE_IN, STANCE_H, 1], ['Actions', ACT_AT, ACT_IN, ACT_H, ACT_OUT], ['Sectors', SECTOR_AT, SECTOR_IN, SECTOR_H, 1], ['Doctrine', DOC_AT, DOC_IN, DOC_H, DOC_OUT], ['Battlefield sense', SIT_AT, SIT_IN, SIT_H, SIT_OUT], ['Logistics', LOG_AT, LOG_IN, LOG_H, LOG_OUT], ['Colony mind', COL_AT, COL_IN, COL_H, COL_OUT], ['Instinct', INS_AT, INS_IN, INS_H, INS_OUT]];
export const SIT_NAMES = ['Press forward', 'Spread fire', 'Seek cover', 'Regroup'];
export const SPOT_NAMES = ['Has a shot', 'Hidden', 'Beside cover', 'Wants safety', 'Pressing', 'Distance to move', 'Range to enemy', 'Own health', 'Crowding', 'Under fire', 'Long weapon'];
export const DOC_NAMES = ['Aggression', 'Flanking', 'Artillery', 'Reserve'];
export const ACT_NAMES = ['Smoke', 'Suppress', 'Go prone', 'Dig in'];
const hidden = (th, off, f, nIn, nH, out) => { let o = off; for (let h = 0; h < nH; h++) { let a = 0; for (let i = 0; i < nIn; i++) a += th[o++] * f[i]; a += th[o++]; out[h] = DM.tanh(a); } return o; };
const H = new Float64Array(16);
const one = (th, off, f, nIn, nH) => { let o = hidden(th, off, f, nIn, nH, H), s = 0; for (let h = 0; h < nH; h++) s += th[o++] * H[h]; return s + th[o]; };
const many = (th, off, f, nIn, nH, nOut) => { let o = hidden(th, off, f, nIn, nH, H); const out = []; for (let k = 0; k < nOut; k++) { let s = 0; for (let h = 0; h < nH; h++) s += th[o++] * H[h]; out.push(s + th[o++]); } return out; };
export const spotScore = (th, f) => 3 * DM.tanh(one(th, SPOT_AT, f, SPOT_IN, SPOT_H));
export const stanceScore = (th, f) => 2 * DM.tanh(one(th, STANCE_AT, f, STANCE_IN, STANCE_H));
export const actionScores = (th, f) => many(th, ACT_AT, f, ACT_IN, ACT_H, ACT_OUT).map((v) => 1.5 * DM.tanh(v));
export const sectorScore = (th, f) => 3 * DM.tanh(one(th, SECTOR_AT, f, SECTOR_IN, SECTOR_H));
export const doctrineScores = (th, f) => many(th, DOC_AT, f, DOC_IN, DOC_H, DOC_OUT).map((v) => DM.tanh(v));
// Reads the whole area around a soldier, not any one enemy, about once a second.
export const sitScores = (th, f) => many(th, SIT_AT, f, SIT_IN, SIT_H, SIT_OUT).map((v) => DM.tanh(v));
// The supply officer: how hard to push trucks toward the fighting, and how long to wait for a full load.
export const LOG_NAMES = ['Cargo aboard', 'Trucks waiting', 'Supply', 'Distance to front', 'Ammo need', 'Trucks lost', 'Contact pressure', 'Sector imbalance'];
export const LOG_OUT_NAMES = ['Push to the front', 'Wait for a full load'];
export const logiScores = (th, f) => many(th, LOG_AT, f, LOG_IN, LOG_H, LOG_OUT).map((v) => DM.tanh(v));
export const zeroBrain = () => new Array(PARAMS).fill(0);
// Hidden weights get a small random start so the nets can learn; the output layers stay at zero.
export const newBrain = (rng) => { const th = zeroBrain(); for (const [, at, nIn, nH] of LAYOUT) for (let i = 0; i < nIn * nH + nH; i++) th[at + i] = (rng.next() - 0.5) * 0.4; return th; };
// An older, shorter brain keeps what it learned; the new nets start blank.
export const extendBrain = (th, rng) => { const fresh = newBrain(rng); return fresh.map((v, i) => (i < th.length ? th[i] : v)); };
export const norm = (th) => Math.sqrt(th.reduce((a, v) => a + v * v, 0));
export const COL_NAMES = ['Morale', 'Fear', 'Recent losses', 'Supply', 'Materials', 'Defences', 'Ticket lead', 'Enemy pressure', 'Ground held', 'Trench health', 'Dead unburied', 'Time of battle'];
export const COL_OUT_NAMES = ['Aggression', 'Caution', 'Industry', 'Cohesion', 'Care', 'Innovation'];
export const INS_NAMES = ['Health', 'Ammo', 'Fear', 'In cover', 'Enemies near', 'Friends near', 'Is a builder', 'Danger trail', 'Rally trail', 'Supply trail', 'Colony aggression', 'Colony caution', 'Colony industry', 'Colony care'];
export const INS_OUT_NAMES = ['Fight', 'Shelter', 'Work', 'Aid', 'Flank', 'Withdraw', 'Scout'];
export const colonyScores = (th, f) => many(th, COL_AT, f, COL_IN, COL_H, COL_OUT).map((v) => DM.tanh(v));
export const instinctScores = (th, f) => many(th, INS_AT, f, INS_IN, INS_H, INS_OUT).map((v) => DM.tanh(v));
