/**
 * Reads the Item compendiums into one flat list of entries the browser can filter.
 *
 * With maxicze-vtm5e-zasoby (packs "pl-*" and "en-*", mirror images of each other):
 *  - English view: the "en-*" packs.
 *  - Polish view: the "pl-*" packs plus every English entry that has no Polish counterpart
 *    (e.g. Gehenna War content), marked as a fallback.
 *  Counterparts share an item id, or are linked by flags: mirror, loresheet {id, level}, loresheetPage, disciplineIntro.
 * Without it: every wod5e Item compendium, as they are.
 */
import { ZASOBY, DISCIPLINES, EXTRA_POWERS, parseAmalgam, norm, clanKeyOf } from "./rules.js";

/** Clan Bane and Alternative Banes: listed on their clan's card, not as entries of their own. */
export const BANE_KINDS = new Set(["bane", "baneVariant"]);

const INDEX_FIELDS = ["folder", "system.description", "system.discipline", "system.level", "system.featuretype",
  "system.points", "system.source", `flags.${ZASOBY}`];
const ITEM_TYPES = new Set(["clan", "power", "feature", "predatorType", "resonance"]);

/** Category of an entry, as shown in the browser's left column. */
export const CATEGORIES = ["clan", "discipline", "predator", "bloodPotency", "advantage", "loresheet", "bloodline"];

/** Loresheets and Bloodlines work the same way: a whole page plus levels bought like a Background. */
export const isSheet = (e) => e.category === "loresheet" || e.category === "bloodline";

function packLang(pack) {
  return pack.metadata.flags?.lang ?? pack.metadata.name.slice(0, 2);
}

/** Keys that link a Polish entry and its English original. */
function matchKeys(e) {
  const f = e.flags?.[ZASOBY] ?? {};
  const keys = [`id:${e._id}`];
  if (f.mirror) keys.push(`id:${f.mirror}`);
  if (f.loresheet) keys.push(`ls:${f.loresheet.id}:${f.loresheet.level}`);
  if (f.loresheetPage) keys.push(`lsp:${f.loresheetPage}`);
  if (f.disciplineIntro) keys.push(`intro:${f.disciplineIntro}`);
  return keys;
}

const DOT = /[•●]/g;

/** "Wada: (••) Izolowany (Shunned)" -> { name: "Izolowany (Shunned)", dots: 2, flaw: true } */
function cleanName(raw) {
  let name = String(raw ?? "").trim();
  let flaw = false;
  const fm = name.match(/^(wada|flaw)\s*:\s*/i);
  if (fm) { flaw = true; name = name.slice(fm[0].length); }
  let dots = null;
  let choices = null;
  // "•• lub ••• Grzechy Ojca" / "•• or ••• Sins of the Fathers": a choice of dots.
  const om = name.match(/^\(?\s*([•●]+)\s+(?:lub|or|albo|-|–)\s+([•●]+)\s*\)?\s*/i);
  const dm = name.match(/^\(?\s*([•●]+)\s*\)?\s*/);
  if (om) {
    const a = om[1].length, b = om[2].length;
    choices = Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => Math.min(a, b) + i);
    name = name.slice(om[0].length);
  } else if (dm) { dots = dm[1].length; name = name.slice(dm[0].length); }
  return { name: name.trim(), dots, flaw, choices };
}

class Catalog {
  /** @type {Map<string, {entries: object[], built: number}>} by view language */
  #cache = new Map();
  #loading = new Map();

  get bilingual() {
    return !!game.modules.get(ZASOBY)?.active;
  }

  /** Handbooks known to maxicze-vtm5e-zasoby: { id: { title, short, lang, offset } } */
  get books() {
    return game.modules.get(ZASOBY)?.api?.books?.() ?? {};
  }

  invalidate() {
    this.#cache.clear();
    this.#handbooks = null;
  }

  #handbooks = null;

  /**
   * Handbooks: books.json of maxicze-vtm5e-zasoby merged with the handbook journals it ships
   * (JournalEntry packs flagged vtmBrowser: "handbooks", each journal tagged browser.category "handbook").
   * @returns {Promise<Object<string, {title, short, lang, shared, offset, file, journals: Object<string,string>}>>}
   *   journals: lang -> journal uuid
   */
  handbooks() {
    this.#handbooks ??= (async () => {
      const out = {};
      for (const [id, b] of Object.entries(this.books)) out[id] = { ...b, journals: {} };
      const packs = game.packs.filter((p) => p.documentName === "JournalEntry" && p.metadata.flags?.vtmBrowser === "handbooks");
      for (const pack of packs) {
        try {
          const index = await pack.getIndex({ fields: [`flags.${ZASOBY}`] });
          for (const j of index) {
            const t = j.flags?.[ZASOBY]?.browser;
            if (!t || t.category !== "handbook" || t.hidden) continue;
            const id = t.book ?? j.flags?.[ZASOBY]?.book ?? j._id;
            const lang = pack.metadata.flags?.lang ?? pack.metadata.name.slice(0, 2);
            const b = (out[id] ??= { title: t.title ?? j.name, short: t.short ?? j.name, lang, journals: {} });
            b.title ??= t.title ?? j.name;
            b.short ??= t.short;
            b.journals[lang] = j.uuid ?? `Compendium.${pack.collection}.JournalEntry.${j._id}`;
          }
        } catch (err) {
          console.warn(`vtm5e-compendium-browser | could not read ${pack.collection}`, err);
        }
      }
      return out;
    })();
    return this.#handbooks;
  }

  /** All entries for a view language ("pl" | "en"). Loaded once, then cached. */
  load(lang) {
    if (this.#cache.has(lang)) return Promise.resolve(this.#cache.get(lang));
    if (!this.#loading.has(lang)) {
      this.#loading.set(lang, this.#build(lang).then((entries) => {
        this.#cache.set(lang, entries);
        this.#loading.delete(lang);
        return entries;
      }));
    }
    return this.#loading.get(lang);
  }

  /**
   * Every wod5e Item compendium is read, so packs added later (new handbooks, new modules) show up
   * without changing this module. A pack's language comes from its flag "lang" (or a "pl-"/"en-" name);
   * packs without a language are shown in both views. A pack can opt out with flags.vtmBrowser = false.
   */
  async #build(lang) {
    const packs = game.packs.filter((p) => p.documentName === "Item"
      && (!p.metadata.system || p.metadata.system === "wod5e")
      && p.metadata.flags?.vtmBrowser !== false
      && (game.user.isGM || p.visible !== false));
    const langOf = (p) => {
      const l = p.metadata.flags?.lang ?? p.metadata.name.match(/^(pl|en)-/)?.[1];
      return l === "pl" || l === "en" ? l : null;
    };

    const read = async (pack) => {
      try {
        const index = await pack.getIndex({ fields: INDEX_FIELDS });
        const folders = new Map(pack.folders.map((f) => [f.id, f]));
        return index.filter((e) => ITEM_TYPES.has(e.type)).map((e) => this.#entry(e, pack, folders));
      } catch (err) {
        console.warn(`vtm5e-compendium-browser | could not read ${pack.collection}`, err);
        return [];
      }
    };

    // Own language and language-less packs first; in the Polish view, English entries without a Polish
    // counterpart are added after them (marked "EN").
    const mine = packs.filter((p) => langOf(p) === lang || !langOf(p));
    const other = lang === "pl" ? packs.filter((p) => langOf(p) === "en") : [];
    const entries = (await Promise.all(mine.map(read))).flat();
    if (other.length) {
      const have = new Set(entries.flatMap((e) => e.keys));
      const extra = (await Promise.all(other.map(read))).flat().filter((e) => !e.keys.some((k) => have.has(k)));
      for (const e of extra) e.fallback = true;
      entries.push(...extra);
    }
    this.#linkLoresheets(entries);
    this.#linkBanes(entries);
    return entries.filter((e) => e.category && !e.hidden);
  }

  /** Each clan gets its Bane and Alternative Banes (by clan key, else by sharing the clan's folder). */
  #linkBanes(entries) {
    const byKey = new Map(), byFolder = new Map();
    for (const c of entries) {
      if (c.category !== "clan" || BANE_KINDS.has(c.kind)) continue;
      c.banes = [];
      c.clanKey = c.clans?.[0] ?? clanKeyOf(c._id, c.name);
      if (c.clanKey && !byKey.has(c.clanKey)) byKey.set(c.clanKey, c);
      if (c.folderPath[0]) byFolder.set(`${c.pack}|${c.folderPath[0]}`, c);
    }
    for (const b of entries) {
      if (b.category !== "clan" || !BANE_KINDS.has(b.kind)) continue;
      const c = byKey.get(b.clans?.[0]) ?? byFolder.get(`${b.pack}|${b.folderPath[0]}`);
      if (!c) continue;
      b.parentClan = c.uuid;
      c.banes.push(b);
      c.search += " " + norm(b.name);
    }
    for (const c of entries) if (c.banes?.length > 1) c.banes.sort((a, b) => (a.kind === "bane" ? 0 : 1) - (b.kind === "bane" ? 0 : 1) || a.name.localeCompare(b.name));
  }

  #folderPath(folders, id) {
    const names = [];
    let f = folders.get(id);
    while (f) {
      names.unshift(f.name);
      f = f.folder ? folders.get(f.folder.id ?? f.folder) : null;
    }
    return names;
  }

  #entry(raw, pack, folders) {
    const f = raw.flags?.[ZASOBY] ?? {};
    const sys = raw.system ?? {};
    const { name, dots, flaw, choices } = cleanName(raw.name);
    const book = f.source?.book ?? null;
    const e = {
      uuid: raw.uuid ?? `Compendium.${pack.collection}.Item.${raw._id}`,
      _id: raw._id,
      flags: raw.flags,
      keys: [],
      rawName: raw.name,
      name,
      search: norm(raw.name),
      img: raw.img,
      type: raw.type,
      pack: pack.collection,
      packLabel: pack.metadata.label,
      lang: packLang(pack),
      fallback: false,
      book,
      bookLabel: (book && this.books[book]?.short) || sys.source?.book || "",
      page: f.source?.page ?? (Number(sys.source?.page) || null),
      pdf: f.source?.pdf ?? null,
      gehenna: !!f.gehennaWar || book === "gw",
      folderPath: this.#folderPath(folders, raw.folder?._id ?? raw.folder),
      description: sys.description ?? "",
      category: null,
      kind: null,          // advantage: merit | background | flaw ; discipline: power | intro | ritual | ceremony
      discipline: null,
      level: null,
      dots: null,
      variableDots: false,
      loresheet: null,     // { id, level, whole }
      amalgam: null,
      dotChoices: null,    // allowed dot values for a variable advantage
      requires: [],
      clans: null,
      group: null,
      tags: [],
      purchasable: true,
      xpCost: null,
      hidden: false
    };
    e.keys = matchKeys(raw);
    e.search += " " + norm(e.folderPath.join(" "));

    if (raw.type === "clan") {
      e.category = "clan";
    } else if (f.baneVariant || f.clanBane) {
      // Clan Bane / Alternative Clan Bane (Players Guide): shown on the clan's card, never sold for XP.
      e.category = "clan";
      e.kind = f.clanBane ? "bane" : "baneVariant";
      e.purchasable = false;
      const key = (f.clanBane ?? f.baneVariant)?.clan;
      if (key) e.clans = [key];
    } else if (raw.type === "predatorType") {
      e.category = "predator";
    } else if (raw.type === "resonance") {
      e.category = "bloodPotency";
      e.level = Number(raw.name.match(/\d+/)?.[0] ?? 0);
    } else if (raw.type === "power") {
      e.category = "discipline";
      e.discipline = sys.discipline || null;
      e.level = Number(sys.level) || 0;
      e.kind = sys.discipline === "rituals" ? "ritual" : sys.discipline === "ceremonies" ? "ceremony" : "power";
      e.amalgam = parseAmalgam(sys.description);
    } else if (raw.type === "feature") {
      if (f.disciplineIntro) {
        e.category = "discipline";
        e.kind = "intro";
        e.discipline = f.disciplineIntro;
        e.level = 0;
      } else if (f.loresheet || f.loresheetPage || /karty-fabuly|loresheets|linie-krwi|bloodlines/.test(pack.metadata.name)) {
        e.category = f.bloodline || /linie-krwi|bloodlines/.test(pack.metadata.name) ? "bloodline" : "loresheet";
        e.loresheet = f.loresheet ? { id: f.loresheet.id, level: f.loresheet.level, whole: false }
          : { id: f.loresheetPage ?? raw.folder, level: 0, whole: true };
        e.level = e.loresheet.level;
        e.dots = e.loresheet.level || null;
      } else if (/dyscypliny|disciplines/.test(pack.metadata.name)) {
        e.category = null; // other Discipline notes
      } else {
        e.category = "advantage";
        e.kind = (flaw || sys.featuretype === "flaw") ? "flaw" : sys.featuretype === "merit" ? "merit" : "background";
        e.dots = dots ?? (choices ? null : Number(sys.points) || null);
        e.dotChoices = choices;
        e.variableDots = !e.dots;
      }
    }
    e.flawByName = flaw;
    this.#applyTags(e, f.browser);
    if (e.category === "advantage" && e.kind === "merit"
      && /^(zaplecze|backgrounds?)\b/i.test(e.group ?? e.folderPath[0] ?? "")) e.kind = "background";
    // An intro for a sub-tradition (e.g. "Aapilu Awakening" among the Rituals) shows under the list it sits in.
    if (e.kind === "intro" && e.discipline && !DISCIPLINE_ORDER.includes(e.discipline)) {
      const where = norm(e.folderPath.join(" "));
      e.subIntro = e.discipline;
      e.discipline = /rytua|ritual/.test(where) ? "rituals" : /ceremon/.test(where) ? "ceremonies" : /alchem|formu/.test(where) ? "alchemy" : e.discipline;
    }
    // Ingrained Discipline Flaws (Tattered Façade): no dots, tied to one Discipline.
    if (f.ingrainedDiscipline) {
      e.noDots = true;
      e.variableDots = false;
      e.dots = null;
      e.dotChoices = null;
      e.discipline = f.ingrainedDiscipline;
      e.ingrained = f.ingrainedDiscipline;
      e.search += " " + norm(f.ingrainedDiscipline);
    }
    // Tagged as a Loresheet / Bloodline without the loresheet flags: the level comes from the tags.
    if (isSheet(e) && !e.loresheet) {
      const level = Number(e.level ?? e.dots) || 0;
      e.loresheet = { id: f.loresheetPage ?? e.folderPath.join("/") ?? raw.folder, level, whole: !level };
      e.dots ??= level || null;
    }
    return e;
  }

  /** Hidden tags written by the compendium builder (see KOMPENDIA-TAGI.md) override the guesses above. */
  #applyTags(e, b) {
    if (!b || typeof b !== "object") return;
    if (b.ruleId) e.keys.push(`rule:${b.ruleId}`);
    if (b.category) e.category = b.category === "none" ? null : b.category;
    // "Wada:" / "Flaw:" in the name always means a Flaw, even when the tag names its group (e.g. Background flaws).
    if (b.kind) e.kind = e.flawByName && e.category === "advantage" ? "flaw" : b.kind;
    if (b.discipline) e.discipline = b.discipline;
    if (Number.isFinite(Number(b.level)) && b.level !== null) e.level = Number(b.level);
    if (b.dots != null) {
      if (Array.isArray(b.dots)) { e.dotChoices = b.dots.map(Number).filter((n) => n > 0); e.dots = e.dotChoices.length === 1 ? e.dotChoices[0] : null; }
      else if (typeof b.dots === "object") {
        const min = Number(b.dots.min) || 1, max = Number(b.dots.max) || 5;
        e.dotChoices = Array.from({ length: max - min + 1 }, (_, i) => min + i);
        e.dots = null;
      } else { e.dots = Number(b.dots) || null; e.dotChoices = null; }
      // dots: 0 = the book gives it no dots (thin-blood Merits/Flaws): not bought with XP.
      e.noDots = Number(b.dots) === 0 && !Array.isArray(b.dots) && typeof b.dots !== "object";
      e.variableDots = !e.dots && !e.noDots;
    }
    if (b.amalgam?.discipline) e.amalgam = { discipline: b.amalgam.discipline, level: Number(b.amalgam.level) || 1 };
    if (Array.isArray(b.requires)) e.requires = b.requires;
    if (Array.isArray(b.clans)) e.clans = b.clans;
    if (b.group) e.group = String(b.group);
    if (Array.isArray(b.tags)) { e.tags = b.tags; e.search += " " + norm(b.tags.join(" ")); }
    if (b.purchasable === false) e.purchasable = false;
    if (Number.isFinite(Number(b.xpCost)) && b.xpCost !== null) e.xpCost = Number(b.xpCost);
    if (b.original) e.search += " " + norm(b.original);
    if (b.hidden) e.hidden = true;
  }

  /** Loresheet level entries get the name of their whole Loresheet (for grouping and the filter). */
  #linkLoresheets(entries) {
    const sheets = entries.filter((e) => isSheet(e) && e.loresheet);
    const titles = new Map();
    for (const e of sheets) {
      if (e.loresheet.whole) {
        titles.set(e.loresheet.id, e.name.replace(/\s*[–-]\s*(cał[aey]|whole)\s.*$/i, "").trim());
      }
    }
    for (const e of sheets) {
      e.loresheet.title = titles.get(e.loresheet.id)
        ?? e.name.split(/\s+[•●]/)[0].trim();
    }
  }
}

export const catalog = new Catalog();

/** Discipline keys in display order (with Rituals / Ceremonies after the real Disciplines). */
export const DISCIPLINE_ORDER = [...DISCIPLINES, ...Object.keys(EXTRA_POWERS)];
