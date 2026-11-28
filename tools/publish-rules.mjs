// The rule every published war must meet: a language-model President on each side, each with a presidential adviser,
// and the squads' field adviser, all of whom actually answered during the war.
const SIDE = ['Azure', 'Crimson'];
// Does this war meet the rule? Returns a list of what is missing (empty when it does).
export function problems(rec) {
  const out = [], m = rec.meta || {}, pres = m.pres || {}, llm = m.llm || {};
  if (m.mock) out.push('recorded with rule-based (mock) Presidents');
  if (pres.mode !== 'ollama' || !Array.isArray(pres.sides) || pres.sides.length !== 2 || pres.sides.some((s) => s.mode !== 'ollama' || !s.model)) out.push('needs a language-model President on both sides');
  if (!pres.advisor) out.push('needs a presidential adviser');
  if (llm.mode !== 'ollama' || !llm.model) out.push("needs the squads' field adviser (a language model)");
  const answered = [0, 1].map((side) => rec.ops.some((o) => o[1] === 'nation' && o[2] === 'apply' && o[3]?.[0]?.side === side && !o[3]?.[0]?.mock));
  answered.forEach((ok, side) => { if (!ok) out.push(`the ${SIDE[side]} President never answered`); });
  if (!rec.ops.some((o) => o[1] === 'depth' && o[2] === 'directive' && !o[3]?.[0]?.mock)) out.push('the field adviser never answered');
  if (!rec.sim || !rec.sim['battle.js'] || !rec.sim['record.js']) out.push('does not name its sim source');
  if (!rec.result || rec.result.t < 60) out.push('shorter than a minute');
  return out;
}
