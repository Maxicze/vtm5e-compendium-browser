/**
 * The XP shop cart. Kept on the character (flag "cart") so a plan survives closing the window.
 *
 * Every line raises something by one step; costs are worked out in order, so two Animalism lines
 * cost 2 x 7 and then 3 x 7 for an out-of-clan character with Animalism 1.
 *
 * Line kinds:
 *  attribute  { key }                      +1 dot
 *  skill      { key }                      +1 dot
 *  specialty  { skill, name }
 *  discipline { key, power?: uuid }        +1 dot, optionally with the power it unlocks
 *  power      { uuid, discipline, level, mode: "free" | "ritual" | "ceremony" | "formula" | "ingrained" }
 *             ingrained: an extra power through an Ingrained Discipline Flaw (3 ranks, rating unchanged)
 *  advantage  { uuid, dots, ownedId? }     Merit / Background / Loresheet level (Flaws are not bought,
 *                                          except an Ingrained Discipline Flaw, taken for 0 XP)
 *  bloodPotency {}                         +1 dot
 */
import { MODULE_ID, ZASOBY, ATTRIBUTES, SKILLS, DISCIPLINES, EXTRA_POWERS, costs, disciplineMultiplier, remainingXP, clanKey, clanDisciplines, thinBloodDisciplines, bloodPotencyMax, norm } from "./rules.js";
import { L, F, traitLabel } from "./i18n.js";

const ATTRIBUTE_KEYS = Object.values(ATTRIBUTES).flat();
const SKILL_KEYS = Object.values(SKILLS).flat();

export function getCart(actor) {
  return foundry.utils.deepClone(actor?.getFlag(MODULE_ID, "cart") ?? []);
}

export async function setCart(actor, lines) {
  await actor.setFlag(MODULE_ID, "cart", lines);
}

/** Ranks of extra powers an Ingrained Discipline Flaw opens (Tattered Façade p. 108). */
export const INGRAINED_RANKS = 3;

/**
 * Owned powers: by compendium uuid and by name, plus how many each Discipline has.
 * Powers bought through an Ingrained Discipline Flaw (flag "ingrained") do not take a Discipline dot's slot:
 * their levels are counted apart.
 */
function ownedPowers(actor) {
  const uuids = new Set();
  const names = new Set();
  const rules = new Set();
  const perDiscipline = {};
  const ingrainedUsed = {};
  for (const i of actor.items) {
    if (i.type !== "power") continue;
    if (i._stats?.compendiumSource) uuids.add(i._stats.compendiumSource);
    names.add(i.name);
    const rule = i.flags?.[ZASOBY]?.browser?.ruleId;
    if (rule) rules.add(rule);
    const d = i.system?.discipline;
    if (!DISCIPLINES.includes(d)) continue;
    if (i.getFlag?.(MODULE_ID, "ingrained") ?? i.flags?.[MODULE_ID]?.ingrained) ingrainedUsed[d] = (ingrainedUsed[d] ?? 0) + (Number(i.system?.level) || 1);
    else perDiscipline[d] = (perDiscipline[d] ?? 0) + 1;
  }
  return { uuids, names, rules, perDiscipline, ingrainedUsed };
}

/**
 * Prerequisite powers of an entry (tag requires: [{ trait: "power", name, ruleId? }]) the character
 * does not have yet, counting powers already in the cart. Matched by the power's ruleId, else by name:
 * the English name is enough, because Polish entries carry it in brackets ("Maska Tysiąca Twarzy (Mask of …)").
 */
export function missingPowers(entry, s) {
  const has = (p) => {
    if (p.ruleId && s.powerRules.has(p.ruleId)) return true;
    const want = [p.name, ...(p.names ?? [])].filter(Boolean).map(norm);
    return want.length > 0 && [...s.powerNames].some((n) => { const have = norm(n); return want.some((w) => have.includes(w)); });
  };
  // { anyOf: [...] }: the book gives a choice ("X or Y"); one of them is enough.
  return (entry.requires ?? []).filter((r) => r.trait === "power")
    .filter((r) => (Array.isArray(r.anyOf) ? r.anyOf.length && !r.anyOf.some(has) : (r.name || r.ruleId) && !has(r)));
}

/** Text of a prerequisite-power requirement; `nameOf` gives a power's name in the open language. */
export function powerReqText(r, nameOf = (p) => p.name ?? p.ruleId) {
  return Array.isArray(r.anyOf) ? r.anyOf.map(nameOf).join(` ${L("UI.or")} `) : nameOf(r);
}

/** Ingrained Discipline Flaws the character has: [{ key, name }]. */
function ingrainedFlaws(actor) {
  return actor.items.filter((i) => i.type === "feature" && i.flags?.[ZASOBY]?.ingrainedDiscipline)
    .map((i) => ({ key: i.flags[ZASOBY].ingrainedDiscipline, name: i.name }));
}

/** The character as it is now, as plain numbers the cart can raise. */
export function snapshot(actor) {
  const sys = actor.system ?? {};
  const s = { attributes: {}, skills: {}, disciplines: {}, specialties: {}, bloodPotency: Number(sys.blood?.potency) || 0 };
  for (const k of ATTRIBUTE_KEYS) s.attributes[k] = Number(sys.attributes?.[k]?.value) || 0;
  for (const k of SKILL_KEYS) {
    s.skills[k] = Number(sys.skills?.[k]?.value) || 0;
    s.specialties[k] = (sys.skills?.[k]?.bonuses ?? []).map((b) => b.source);
  }
  for (const k of DISCIPLINES) s.disciplines[k] = Number(sys.disciplines?.[k]?.value) || 0;
  const owned = ownedPowers(actor);
  s.powerUuids = owned.uuids;
  s.powerNames = owned.names;
  s.powerRules = owned.rules;
  s.powerCount = { ...owned.perDiscipline };
  // The one Ingrained Discipline Flaw a character may have: which Discipline, and ranks of extra powers left.
  const flaw = ingrainedFlaws(actor)[0];
  s.ingrained = flaw ? { key: flaw.key, name: flaw.name, left: Math.max(0, INGRAINED_RANKS - (owned.ingrainedUsed[flaw.key] ?? 0)) } : null;
  s.advantages = new Map(actor.items.filter((i) => i.type === "feature")
    .map((i) => [i._stats?.compendiumSource ?? `name:${i.name}`, i]));
  s.cartAdvantages = new Set();
  // The one Loresheet a character may have (V5: a single Loresheet, any of its levels).
  const sheetItem = actor.items.find((i) => { const f = i.flags?.[ZASOBY]; return f?.loresheet && !f.bloodline && f.browser?.category !== "bloodline"; });
  s.loresheet = sheetItem ? { id: sheetItem.flags[ZASOBY].loresheet.id, name: sheetItem.name } : null;
  return s;
}

/** Clan-only entries and "requires" tags: a warning text, or null. */
export function requirementWarning(actor, entry, s) {
  const msgs = [];
  if (entry.clans?.length) {
    const key = clanKey(actor);
    if (!entry.clans.includes(key)) msgs.push(F("Warn.clans", { clans: entry.clans.map((k) => traitLabel("clan", k)).join(", ") }));
  }
  for (const req of entry.requires ?? []) {
    const level = Number(req.level) || 1;
    let have = 0;
    if (req.trait === "attribute") have = s.attributes[req.key] ?? 0;
    else if (req.trait === "skill") have = s.skills[req.key] ?? 0;
    else if (req.trait === "discipline") have = s.disciplines[req.key] ?? 0;
    else if (req.trait === "bloodPotency") have = s.bloodPotency;
    else continue;
    if (have < level) msgs.push(F("Warn.requires", { trait: req.trait === "bloodPotency" ? L("Trait.bloodPotency") : traitLabel(req.trait, req.key), level }));
  }
  return msgs.join(" ") || null;
}

/**
 * Works out every line in order against a copy of the character.
 * @returns {{ lines: object[], total: number, available: number, after: number, state: object, errors: number }}
 *   each line gets: cost, label, error (string|null)
 */
export function evaluate(actor, cart, lookup) {
  const c = costs();
  const s = snapshot(actor);
  const out = [];
  let total = 0;
  const thinAllowed = thinBloodDisciplines(actor);

  // A required power under its name in the open language, when the catalogue has it.
  const lookupName = (p) => (p.ruleId && lookup.byRule?.(p.ruleId)?.name) || p.name || p.ruleId;
  const checkPower = (entry, needed) => {
    if (!entry) return L("Err.missingEntry");
    if (entry.purchasable === false) return L("Err.notPurchasable");
    if (s.powerUuids.has(entry.uuid) || s.powerNames.has(entry.rawName)) return L("Err.ownedPower");
    if (entry.amalgam && (s.disciplines[entry.amalgam.discipline] ?? 0) < entry.amalgam.level) {
      return F("Err.amalgam", { discipline: traitLabel("discipline", entry.amalgam.discipline), level: entry.amalgam.level });
    }
    if (needed != null && entry.level > needed) return F("Err.powerLevel", { level: entry.level });
    // A prerequisite power is a rule of the power itself (like an Amalgam): it must be owned or earlier in the cart.
    const missing = missingPowers(entry, s);
    if (missing.length) return F("Err.prereqPower", { name: missing.map((r) => powerReqText(r, (p) => lookupName(p))).join(", ") });
    return null;
  };
  const takePower = (entry) => {
    s.powerUuids.add(entry.uuid);
    s.powerNames.add(entry.rawName);
    s.powerNames.add(entry.name);
    for (const k of entry.keys ?? []) if (k.startsWith("rule:")) s.powerRules.add(k.slice(5));
  };

  for (const line of cart) {
    const r = { ...line, cost: 0, label: "", detail: "", error: null };
    switch (line.kind) {
      case "attribute":
      case "skill": {
        const pool = line.kind === "attribute" ? s.attributes : s.skills;
        const next = (pool[line.key] ?? 0) + 1;
        r.label = `${traitLabel(line.kind, line.key)} ${"●".repeat(next)}`;
        r.detail = F("Cost.newLevel", { level: next, mult: c[line.kind] });
        if (next > 5) r.error = L("Err.max5");
        else { pool[line.key] = next; r.cost = next * c[line.kind]; }
        break;
      }
      case "specialty": {
        r.label = `${traitLabel("skill", line.skill)} (${line.name || "…"})`;
        r.detail = L("Cost.specialty");
        if (!line.name?.trim()) r.error = L("Err.specialtyName");
        else if ((s.skills[line.skill] ?? 0) < 1) r.error = L("Err.specialtySkill");
        else if (s.specialties[line.skill]?.includes(line.name.trim())) r.error = L("Err.specialtyOwned");
        else { s.specialties[line.skill].push(line.name.trim()); r.cost = c.specialty; }
        break;
      }
      case "discipline": {
        const next = (s.disciplines[line.key] ?? 0) + 1;
        const mult = disciplineMultiplier(actor, line.key);
        r.label = `${traitLabel("discipline", line.key)} ${"●".repeat(next)}`;
        r.detail = F("Cost.newLevel", { level: next, mult });
        if (next > 5) { r.error = L("Err.max5"); break; }
        if (thinAllowed && !thinAllowed.has(line.key)) { r.error = L("Err.thinDiscipline"); break; }
        if (line.power) {
          const entry = lookup(line.power);
          r.powerName = entry?.name ?? "?";
          r.error = checkPower(entry, next);
          if (!r.error && entry.discipline !== line.key) r.error = L("Err.missingEntry");
          if (!r.error) takePower(entry);
        }
        if (!r.error) {
          s.disciplines[line.key] = next;
          s.powerCount[line.key] = (s.powerCount[line.key] ?? 0) + (line.power ? 1 : 0);
          r.cost = next * mult;
        }
        break;
      }
      case "power": {
        const entry = lookup(line.uuid);
        r.label = entry?.name ?? "?";
        if (!entry) { r.error = L("Err.missingEntry"); break; }
        if (line.mode === "free") {
          r.detail = L("Cost.free");
          const dots = s.disciplines[entry.discipline] ?? 0;
          if ((s.powerCount[entry.discipline] ?? 0) >= dots) r.error = L("Err.noFreeSlot");
          else r.error = checkPower(entry, dots);
          if (!r.error) { takePower(entry); s.powerCount[entry.discipline] = (s.powerCount[entry.discipline] ?? 0) + 1; }
        } else if (line.mode === "ingrained") {
          // Ingrained Discipline Flaw: priced as if that level were bought for the first time, the rating stays.
          const dots = s.disciplines[entry.discipline] ?? 0;
          const mult = disciplineMultiplier(actor, entry.discipline);
          r.detail = F("Cost.ingrained", { level: entry.level, mult });
          if (s.ingrained?.key !== entry.discipline) r.error = F("Err.noIngrained", { discipline: traitLabel("discipline", entry.discipline) });
          else if (entry.level > s.ingrained.left) r.error = F("Err.ingrainedRanks", { left: s.ingrained.left, max: INGRAINED_RANKS });
          else r.error = checkPower(entry, dots);
          if (!r.error) { takePower(entry); s.ingrained.left -= entry.level; r.cost = entry.level * mult; }
        } else {
          const need = line.mode === "formula" ? "alchemy" : EXTRA_POWERS[entry.discipline];
          const mult = line.mode === "formula" ? c.formula : c.ritual;
          r.detail = F("Cost.ritual", { level: entry.level, mult });
          if ((s.disciplines[need] ?? 0) < entry.level) {
            r.error = F("Err.needs", { discipline: traitLabel("discipline", need), level: entry.level });
          } else r.error = checkPower(entry, null);
          if (!r.error) { takePower(entry); r.cost = entry.xpCost ?? entry.level * mult; }
        }
        break;
      }
      case "advantage": {
        const entry = lookup(line.uuid);
        const dots = Math.max(1, Math.min(5, Number(line.dots) || 1));
        r.label = entry ? entry.name : "?";
        r.dots = dots;
        r.detail = F("Cost.advantage", { dots, mult: c.advantage });
        if (entry?.ingrained) {
          // Ingrained Discipline Flaw: taken for 0 XP with the Storyteller's consent (Tattered Façade p. 108).
          r.dots = 0;
          r.detail = L("Cost.ingrainedFlaw");
          const key = entry.ingrained;
          if (s.ingrained || ingrainedFlaws(actor).length) r.error = F("Err.ingrainedOne", { name: s.ingrained?.name ?? "" });
          else if ((s.disciplines[key] ?? 0) < 3) r.error = F("Err.ingrainedDots", { discipline: traitLabel("discipline", key) });
          else {
            s.ingrained = { key, name: entry.name, left: INGRAINED_RANKS };
            s.cartAdvantages.add(line.uuid);
            const clan = clanKey(actor);
            r.ingrainedWarn = [L("Warn.ingrainedConsent"),
              clan !== "caitiff" && !clanDisciplines(actor).includes(key) ? L("Warn.ingrainedClan") : null].filter(Boolean).join(" ");
          }
          break;
        }
        if (!entry) r.error = L("Err.missingEntry");
        else if (entry.kind === "flaw") r.error = L("Err.flaw");
        else if (entry.purchasable === false) r.error = L("Err.notPurchasable");
        else if (entry.noDots) r.error = L("Err.noDots");
        else if (s.cartAdvantages.has(line.uuid)) r.error = L("Err.inCart");
        else if (entry.category === "bloodline" && entry.clans?.length && !entry.clans.includes(clanKey(actor))) {
          r.error = F("Err.bloodlineClan", { clans: entry.clans.map((k) => traitLabel("clan", k)).join(", ") });
        }
        // Owned: only an advantage with variable dots can be raised (e.g. Resources ●● -> ●●●).
        else if (s.advantages.has(line.uuid) && (!line.ownedId || !entry.variableDots)) r.error = L("Err.ownedAdvantage");
        else if (entry.xpCost != null) { r.cost = entry.xpCost; r.detail = L("Cost.fixed"); }
        else r.cost = dots * c.advantage;
        // A second Loresheet is allowed only in special cases / with the Storyteller's approval: a warning, not an error.
        if (!r.error && entry.category === "loresheet" && entry.loresheet && s.loresheet && s.loresheet.id !== entry.loresheet.id) {
          r.otherLoresheet = s.loresheet.name;
        }
        if (!r.error) {
          s.cartAdvantages.add(line.uuid);
          if (entry.category === "loresheet" && entry.loresheet && !s.loresheet) s.loresheet = { id: entry.loresheet.id, name: entry.loresheet.title ?? entry.name };
        }
        break;
      }
      case "bloodPotency": {
        const next = s.bloodPotency + 1;
        r.label = `${L("Trait.bloodPotency")} ${next}`;
        r.detail = F("Cost.newLevel", { level: next, mult: c.bloodPotency });
        const cap = bloodPotencyMax(actor);
        if (next > 10) r.error = L("Err.max10");
        else if (next > cap.max) {
          r.error = cap.generation == null ? F("Err.bpThin", { max: cap.max })
            : F("Err.bpGeneration", { generation: cap.generation, max: cap.max });
        } else { s.bloodPotency = next; r.cost = next * c.bloodPotency; }
        break;
      }
      default:
        r.error = L("Err.missingEntry");
    }
    // Tagged requirements only warn: the Storyteller has the last word.
    const tagged = lookup(line.power ?? line.uuid);
    if (tagged && !r.error) r.warn = requirementWarning(actor, tagged, s);
    if (r.ingrainedWarn) r.warn = [r.ingrainedWarn, r.warn].filter(Boolean).join(" ");
    if (r.otherLoresheet) r.warn = [F("Warn.otherLoresheet", { name: r.otherLoresheet }), r.warn].filter(Boolean).join(" ");
    if (!r.error) total += r.cost;
    out.push(r);
  }
  const available = remainingXP(actor);
  return { lines: out, total, available, after: available - total, state: s, errors: out.filter((l) => l.error).length };
}

/** Builds and applies every valid line. Spends XP as one history entry per purchase. */
export async function checkout(actor, cart, lookup) {
  const result = evaluate(actor, cart, lookup);
  const valid = result.lines.filter((l) => !l.error);
  if (!valid.length) return null;

  const s = result.state;
  const update = {};
  for (const l of valid) {
    if (l.kind === "attribute") update[`system.attributes.${l.key}.value`] = s.attributes[l.key];
    if (l.kind === "skill") update[`system.skills.${l.key}.value`] = s.skills[l.key];
    if (l.kind === "discipline") {
      update[`system.disciplines.${l.key}.value`] = s.disciplines[l.key];
      update[`system.disciplines.${l.key}.visible`] = true;
    }
    if (l.kind === "bloodPotency") update["system.blood.potency"] = s.bloodPotency;
  }
  // Specialties are skill bonuses in wod5e (the same shape the character wizard writes).
  const specs = valid.filter((l) => l.kind === "specialty");
  for (const skill of new Set(specs.map((l) => l.skill))) {
    const current = foundry.utils.deepClone(actor.system.skills?.[skill]?.bonuses ?? []);
    for (const l of specs.filter((x) => x.skill === skill)) {
      current.push({ source: l.name.trim(), value: 1, paths: [`skills.${skill}`], displayWhenInactive: true });
    }
    update[`system.skills.${skill}.bonuses`] = current;
  }
  // Ritual / Ceremony needs the Discipline to be shown on the sheet too.
  for (const l of valid.filter((x) => x.kind === "power" && x.mode !== "free")) {
    const entry = lookup(l.uuid);
    if (entry?.discipline) update[`system.disciplines.${entry.discipline}.visible`] = true;
  }

  // XP history: same entries the system's "Spend Experience" button makes (negative value).
  const now = Date.now();
  const history = foundry.utils.deepClone(actor.system.experiences ?? []);
  for (const l of valid) {
    if (!l.cost) continue;
    const what = l.powerName ? `${l.label}: ${l.powerName}` : l.kind === "advantage" ? `${l.label} ${"●".repeat(l.dots)}` : l.label;
    history.push({ id: foundry.utils.randomID(8), name: F("History.entry", { what }), value: -Math.abs(l.cost), timestamp: now });
  }
  update["system.experiences"] = history;

  // Items: powers and advantages copied from the compendium.
  const items = [];
  const raise = [];
  const copy = async (uuid, changes = {}) => {
    const doc = await fromUuid(uuid);
    if (!doc) return null;
    const data = game.items.fromCompendium(doc, { clearFolder: true, keepId: false });
    return foundry.utils.mergeObject(data, changes, { inplace: false });
  };
  for (const l of valid) {
    if (l.kind === "discipline" && l.power) items.push(await copy(l.power));
    if (l.kind === "power") items.push(await copy(l.uuid, l.mode === "ingrained" ? { flags: { [MODULE_ID]: { ingrained: true } } } : {}));
    if (l.kind === "advantage") {
      const owned = l.ownedId ? actor.items.get(l.ownedId) : null;
      if (owned) raise.push({ _id: owned.id, "system.points": (Number(owned.system.points) || 0) + l.dots });
      else items.push(await copy(l.uuid, { system: { points: l.dots } }));
    }
  }

  await actor.update(update);
  const created = items.filter(Boolean);
  if (created.length) await actor.createEmbeddedDocuments("Item", created);
  if (raise.length) await actor.updateEmbeddedDocuments("Item", raise);

  // Keep only the lines that could not be bought, so the player can fix them.
  await setCart(actor, cart.filter((line, i) => result.lines[i].error));
  return { bought: valid.length, spent: result.total };
}
