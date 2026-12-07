/**
 * V5 rules used by the XP shop.
 * Costs: Vampire: The Masquerade 5th ed. corebook, "Trait costs" table (EN p. 130 / PL s. 151).
 */
export const MODULE_ID = "vtm5e-compendium-browser";
export const ZASOBY = "maxicze-vtm5e-zasoby";
export const WIZARD = "vtm5e-character-wizard";

export const DEFAULT_COSTS = {
  attribute: 5,          // new level x 5
  skill: 3,              // new level x 3
  specialty: 3,          // flat
  clanDiscipline: 5,     // new level x 5
  otherDiscipline: 7,    // new level x 7
  caitiffDiscipline: 6,  // new level x 6
  ritual: 3,             // ritual level x 3 (also Oblivion Ceremonies)
  formula: 3,            // formula level x 3
  advantage: 3,          // 3 per dot
  bloodPotency: 10       // new level x 10
};

export const ATTRIBUTES = {
  physical: ["strength", "dexterity", "stamina"],
  social: ["charisma", "manipulation", "composure"],
  mental: ["intelligence", "wits", "resolve"]
};
export const SKILLS = {
  physical: ["athletics", "brawl", "craft", "drive", "firearms", "larceny", "melee", "stealth", "survival"],
  social: ["animalken", "etiquette", "insight", "intimidation", "leadership", "performance", "persuasion", "streetwise", "subterfuge"],
  mental: ["academics", "awareness", "finance", "investigation", "medicine", "occult", "politics", "science", "technology"]
};

/** Disciplines that have dots. Rituals / Ceremonies are bought separately and need Blood Sorcery / Oblivion. */
export const DISCIPLINES = ["animalism", "auspex", "celerity", "dominate", "fortitude", "obfuscate",
  "potence", "presence", "protean", "sorcery", "oblivion", "alchemy"];
/** Power groups that are not Disciplines with dots: key -> Discipline they need. */
export const EXTRA_POWERS = { rituals: "sorcery", ceremonies: "oblivion" };

export const CLAN_DISCIPLINES = {
  banuhaqim: ["sorcery", "celerity", "obfuscate"],
  brujah: ["celerity", "potence", "presence"],
  gangrel: ["animalism", "fortitude", "protean"],
  hecata: ["auspex", "fortitude", "oblivion"],
  lasombra: ["dominate", "oblivion", "potence"],
  malkavian: ["auspex", "dominate", "obfuscate"],
  ministry: ["obfuscate", "presence", "protean"],
  nosferatu: ["animalism", "obfuscate", "potence"],
  ravnos: ["animalism", "obfuscate", "presence"],
  salubri: ["auspex", "dominate", "fortitude"],
  toreador: ["auspex", "celerity", "presence"],
  tremere: ["auspex", "dominate", "sorcery"],
  tzimisce: ["animalism", "dominate", "protean"],
  ventrue: ["dominate", "fortitude", "presence"],
  caitiff: [],
  thinblood: ["alchemy"]
};

/** Clan item ids shared by the Polish and English compendiums of maxicze-vtm5e-zasoby. */
const CLAN_IDS = {
  XaH51H131W2MaRmq: "brujah", GRtfOStIqTsQAir0: "gangrel", HhEPHpYzkx4DXmAf: "malkavian",
  "60LjioYLgLu4FWtX": "nosferatu", NclWBsYyU2A3xYwp: "toreador", bItMYfp1uhB18apM: "tremere",
  FQ6MTVWqLpRFQq9U: "ventrue", jX7xP5LmQB47uRii: "caitiff", jOuYihytvLfirAMH: "thinblood"
};
/** Names (Polish and English) that identify a clan item by name. */
const CLAN_NAMES = {
  banuhaqim: ["banu haqim", "banuhaqim", "assamite"], brujah: ["brujah"], gangrel: ["gangrel"],
  hecata: ["hecata", "hekata", "giovanni"], lasombra: ["lasombra"], malkavian: ["malkavian"],
  ministry: ["ministry", "ministerium", "ministerstwo", "setite"], nosferatu: ["nosferatu"], ravnos: ["ravnos"],
  salubri: ["salubri"], toreador: ["toreador"], tremere: ["tremere"], tzimisce: ["tzimisce"], ventrue: ["ventrue"],
  caitiff: ["caitiff", "parias"], thinblood: ["thin-blood", "thinblood", "thin blood", "slaba krew", "slabej krwi", "cienkokrwist"]
};

/** Discipline names in both languages, for reading "Amalgam: Dominate 3" / "Amalgamat: Nadwrażliwość 3". */
const DISCIPLINE_NAMES = {
  animalism: ["animalism", "animalizm"], auspex: ["auspex", "nadwrazliwosc"], celerity: ["celerity", "przyspieszenie"],
  dominate: ["dominate", "dominacja"], fortitude: ["fortitude", "odpornosc"], obfuscate: ["obfuscate", "niewidocznosc"],
  potence: ["potence", "potencja"], presence: ["presence", "prezencja"], protean: ["protean", "transformacja"],
  sorcery: ["blood sorcery", "magia krwi", "sorcery"], oblivion: ["oblivion", "zapomnienie", "otchlan"],
  alchemy: ["thin-blood alchemy", "alchemia"]
};

export const norm = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l");

export function costs() {
  let saved = {};
  try { saved = game.settings.get(MODULE_ID, "costs") ?? {}; } catch { /* not registered yet */ }
  const out = { ...DEFAULT_COSTS };
  for (const [k, v] of Object.entries(saved)) if (k in out && Number.isFinite(Number(v)) && Number(v) >= 0) out[k] = Number(v);
  return out;
}

/** Clan key of a character, from its clan item (compendium id first, then the name). */
export function clanKey(actor) {
  const clan = actor?.items.find((i) => i.type === "clan");
  if (!clan) return null;
  const src = clan._stats?.compendiumSource ?? clan.flags?.core?.sourceId ?? "";
  return clanKeyOf(src.split(".").pop(), clan.name) ?? "unknown";
}

/** Clan key of a clan item from its compendium id, else its name; null when unknown. */
export function clanKeyOf(id, name) {
  if (CLAN_IDS[id]) return CLAN_IDS[id];
  const n = norm(name);
  for (const [key, names] of Object.entries(CLAN_NAMES)) if (names.some((x) => n.includes(x))) return key;
  return null;
}

/** In-clan Disciplines: the character's own override (flag), else the clan's list. */
export function clanDisciplines(actor) {
  const own = actor?.getFlag(MODULE_ID, "clanDisciplines");
  if (Array.isArray(own)) return own;
  return CLAN_DISCIPLINES[clanKey(actor)] ?? [];
}

/**
 * Thin-bloods may raise only Thin-Blood Alchemy and Disciplines they already have
 * (Discipline Affinity, or one gained in play). Null = no limit (not thin-blooded,
 * or the Storyteller set the character's Disciplines by hand).
 */
export function thinBloodDisciplines(actor) {
  if (clanKey(actor) !== "thinblood" || Array.isArray(actor?.getFlag(MODULE_ID, "clanDisciplines"))) return null;
  const allowed = new Set(["alchemy"]);
  for (const [k, v] of Object.entries(actor.system?.disciplines ?? {})) if (Number(v?.value) > 0) allowed.add(k);
  return allowed;
}

/** Highest Blood Potency per generation (corebook p. 214); thin-bloods (14th–16th) stay at 0 (p. 215). */
const BP_MAX = [[3, 10], [4, 10], [5, 9], [6, 8], [7, 7], [8, 6], [9, 5], [11, 4], [13, 3], [16, 0]];

/** The character's generation as a number, from the sheet header (free text such as "13" or "13th"); null if unknown. */
export function generationOf(actor) {
  for (const v of [actor?.system?.headers?.generation, actor?.system?.blood?.generation]) {
    const n = parseInt(String(v ?? "").match(/\d+/)?.[0], 10);
    if (n > 0) return n;
  }
  return null;
}

/** Blood Potency cap: { max, generation }. Unknown generation: thin-bloods 0, others 10. */
export function bloodPotencyMax(actor) {
  const generation = generationOf(actor);
  if (generation == null) return { max: clanKey(actor) === "thinblood" ? 0 : 10, generation: null };
  const row = BP_MAX.find(([g]) => generation <= g);
  return { max: row ? row[1] : 0, generation };
}

/** XP multiplier for raising a Discipline. */
export function disciplineMultiplier(actor, disc) {
  const c = costs();
  const key = clanKey(actor);
  if (Array.isArray(actor?.getFlag(MODULE_ID, "clanDisciplines"))) {
    return clanDisciplines(actor).includes(disc) ? c.clanDiscipline : c.otherDiscipline;
  }
  if (key === "caitiff") return c.caitiffDiscipline;
  return clanDisciplines(actor).includes(disc) ? c.clanDiscipline : c.otherDiscipline;
}

/** Discipline key from a name in either language ("Magia Krwi (Blood Sorcery)" -> "sorcery"). */
export function disciplineFromName(text) {
  const t = norm(text);
  let best = null;
  for (const [key, names] of Object.entries(DISCIPLINE_NAMES)) {
    for (const n of names) {
      const at = t.indexOf(n);
      if (at >= 0 && (!best || at < best.at)) best = { key, at };
    }
  }
  return best?.key ?? null;
}

/** "■ Amalgam: Dominate 3" -> { discipline: "dominate", level: 3 } */
export function parseAmalgam(html) {
  const text = String(html ?? "").replace(/<[^>]+>/g, " ");
  const m = text.match(/Amalgam(?:at)?\s*:\s*([^\d■]{2,60}?)\s*(\d)/i);
  if (!m) return null;
  const discipline = disciplineFromName(m[1]);
  return discipline ? { discipline, level: Number(m[2]) } : null;
}

/** XP still to spend: the same sum the wod5e sheet shows (legacy value + history). */
export function remainingXP(actor) {
  const sys = actor.system ?? {};
  let xp = parseInt(sys.exp?.value) || 0;
  for (const e of sys.experiences ?? []) xp += parseInt(e.value) || 0;
  return xp;
}
