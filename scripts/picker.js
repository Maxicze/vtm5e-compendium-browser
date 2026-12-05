/**
 * Character creation picker: the shop's look, but everything in it is free and it shows one step of
 * character creation only: Flaws, Advantages, Thin-blood Merits and Flaws, Discipline dots or Discipline powers.
 *
 * Opened by W.o.D.5e Character Creation Wizard through api.pick(spec). It resolves with the picks
 * when the player confirms, or with null when the window is closed. Nothing is written to the character
 * here: the wizard does that when the player finishes the whole character.
 *
 * spec = {
 *   mode: "flaws" | "advantages" | "thinblood" | "disciplines" | "powers",
 *   actorName, clan, thinblood,
 *   budget,                      flaws / advantages: free dots to hand out
 *   picks,                       what was picked last time (same shape as the result)
 *   disciplines, spread, extra,  disciplines: allowed keys, { dots: how many Disciplines }, locked dots { key: n }
 *   slots, rituals, totals       powers: { key: dots } free powers per Discipline, free level-1 Rituals, all dots (Amalgams)
 * }
 * result: list modes [{ uuid, name, dots, kind, category, group, img, ruleId, variable, choices }],
 *         disciplines { key: dots }, powers [{ uuid, name, discipline, level, img }]
 */
import { MODULE_ID, norm } from "./rules.js";
import { catalog, DISCIPLINE_ORDER, isSheet } from "./catalog.js";
import { L, F, esc, traitLabel } from "./i18n.js";
import { ProductCard } from "./product.js";

const { ApplicationV2 } = foundry.applications.api;
const dots = (n) => "●".repeat(Math.max(0, n || 0));
const LIST_MODES = new Set(["flaws", "advantages", "thinblood"]);

const THIN = /slabej krwi|thin-?blood/;
/** Thin-blood Merits and Flaws: their own group in the compendium, no dots. */
export function isThinBloodEntry(e) {
  if (e.category !== "advantage") return false;
  return THIN.test(norm(e.group ?? "")) || THIN.test(norm((e.tags ?? []).join(" "))) || THIN.test(norm(e.folderPath.join(" ")));
}
/** Advantages no thin-blood may take at character creation (corebook p. 149): Bonding, Mawla, Retainers, Status. */
const THIN_BANNED = /(^|[\s/])(wiez|bonding|maula|mawla|sludzy|retainers|status)(\b|$)/;

/** Clickable dots like on the character sheet. */
function dotInput(action, data, value, max, { locked = 0, limit = max } = {}) {
  let s = "";
  for (let i = 1; i <= max; i++) {
    const cls = i <= locked ? "lock" : i <= locked + value ? "on" : i > limit ? "off dis" : "off";
    s += `<a class="${cls}" data-action="${action}" ${data} data-n="${i - locked}"></a>`;
  }
  return `<span class="vtmcb-dots click">${s}</span>`;
}

export class CreationPicker extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "vtmcb-picker",
    classes: ["vtmcb", "vtmcb-picker"],
    window: { icon: "fas fa-hat-wizard", resizable: true },
    position: { width: Math.min(1120, window.innerWidth - 520), height: Math.min(820, window.innerHeight - 40) },
    actions: {
      select: CreationPicker.#onSelect,
      add: CreationPicker.#onAdd,
      remove: CreationPicker.#onRemove,
      setDots: CreationPicker.#onSetDots,
      discDot: CreationPicker.#onDiscDot,
      chip: CreationPicker.#onChip,
      setLang: CreationPicker.#onLang,
      setView: CreationPicker.#onSetView,
      confirm: CreationPicker.#onConfirm,
      cancel: CreationPicker.#onCancel
    }
  };

  /** Open the picker for one step; an older picker still open is closed (its promise gets null). */
  static pick(spec) {
    foundry.applications.instances.get(this.DEFAULT_OPTIONS.id)?.close();
    const app = new this(spec);
    app.render({ force: true });
    return app.promise;
  }

  /** No character: ProductCard then leaves out the XP price; the picker shows its own (pickPrice). */
  actor = null;
  entries = [];
  byUuid = new Map();
  #root = null;
  #resolve = null;
  #done = false;

  constructor(spec) {
    super();
    this.spec = { budget: 0, spread: {}, extra: {}, slots: {}, totals: {}, rituals: 0, disciplines: [], ...spec };
    this.picks = foundry.utils.deepClone(spec.picks ?? (spec.mode === "disciplines" ? {} : []));
    const lang = game.settings.get(MODULE_ID, "language");
    this.view = {
      lang: lang === "pl" || lang === "en" ? lang : game.i18n.lang === "pl" ? "pl" : "en",
      search: "", group: "", discipline: "", kinds: new Set(), levels: new Set(), selected: null,
      view: localStorage.getItem("vtmcb.view") === "list" ? "list" : "grid"
    };
    this.promise = new Promise((resolve) => { this.#resolve = resolve; });
  }

  get mode() {
    return this.spec.mode;
  }

  get title() {
    return F("Pick.title", { name: this.spec.actorName ?? "", step: L(`Pick.mode.${this.mode}`) });
  }

  lookup = (uuid) => this.byUuid.get(uuid) ?? null;

  /* ---------------------------------------- rendering ---------------------------------------- */

  async _renderHTML() {
    if (!this.#root) {
      const root = document.createElement("div");
      root.className = "vtmcb-root";
      root.innerHTML = `
        <header class="vtmcb-top">
          <div class="vtmcb-pick-title"><i class="fas fa-hat-wizard"></i>
            <div><small>${esc(F("Pick.for", { name: this.spec.actorName ?? "" }))}</small><b>${esc(L(`Pick.mode.${this.mode}`))}</b></div></div>
          <div class="vtmcb-searchbox"><input type="search" name="search" placeholder="${esc(L("UI.search"))}" autocomplete="off"><span class="go"><i class="fas fa-search"></i></span></div>
          <div class="vtmcb-lang"></div>
          <div class="vtmcb-budget"></div>
        </header>
        <div class="vtmcb-banner"><div class="vtmcb-note vtmcb-pick-help"><i class="fas fa-circle-info"></i><span>${esc(this.#helpText())}</span></div></div>
        <div class="vtmcb-body">
          <aside class="vtmcb-nav"></aside>
          <section class="vtmcb-list"></section>
          <aside class="vtmcb-side"><div class="vtmcb-cart"></div></aside>
        </div>`;
      this.#root = root;
    }
    return this.#root;
  }

  _replaceHTML(result, content) {
    if (result.parentElement !== content) content.replaceChildren(result);
  }

  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    let timer = null;
    this.#root.addEventListener("input", (ev) => {
      if (ev.target.name !== "search") return;
      clearTimeout(timer);
      timer = setTimeout(() => { this.view.search = ev.target.value; this.#refreshList(); }, 150);
    });
    this.#root.addEventListener("change", (ev) => {
      if (ev.target.name === "group") { this.view.group = ev.target.value; this.#refreshList(); }
    });
  }

  async _onRender(context, options) {
    await super._onRender?.(context, options);
    await this.#load();
    this.#refreshAll();
  }

  _onClose(options) {
    if (ProductCard.instance?.browser === this) ProductCard.instance.close();
    if (!this.#done) this.#resolve?.(null);
    super._onClose?.(options);
  }

  async #load() {
    if (this.entries.length && this.entries.lang === this.view.lang) return;
    this.#root.querySelector(".vtmcb-list").innerHTML = `<p class="vtmcb-empty"><i class="fas fa-spinner fa-spin"></i> ${esc(L("UI.loading"))}</p>`;
    this.entries = [...await catalog.load(this.view.lang)];
    this.entries.lang = this.view.lang;
    this.byUuid = new Map(this.entries.map((e) => [e.uuid, e]));
  }

  #refreshAll() {
    if (!this.#root) return;
    this.#root.querySelector("[name=search]").value = this.view.search;
    this.#root.querySelector(".vtmcb-lang").innerHTML = ["pl", "en"].map((l) =>
      `<button type="button" data-action="setLang" data-lang="${l}" class="${this.view.lang === l ? "active" : ""}">${l.toUpperCase()}</button>`).join("");
    this.#root.classList.toggle("vtmcb-nofilters", this.mode === "disciplines");
    this.#root.querySelector(".vtmcb-searchbox").hidden = this.mode === "disciplines";
    this.#refreshNav();
    this.#refreshList();
    this.#refreshPicks();
  }

  /** After a pick changed: budget, tiles (prices), the list on the right and the open product card. */
  #refreshPicks() {
    this.#root.querySelector(".vtmcb-budget").innerHTML = this.#budgetHTML();
    this.#refreshSide();
    const card = ProductCard.instance;
    if (card?.rendered && card.browser === this) card.render();
  }

  #helpText() {
    const sp = this.spec;
    switch (this.mode) {
      case "flaws": return F("Pick.help.flaws", { n: sp.budget });
      case "advantages": return F("Pick.help.advantages", { n: sp.budget }) + (sp.thinblood ? ` ${L("Pick.help.thinBanned")}` : "");
      case "thinblood": return L("Pick.help.thinblood");
      case "disciplines": return L("Pick.help.disciplines");
      case "powers": return L("Pick.help.powers");
    }
    return "";
  }

  /* ----- what can be picked ----- */

  #pool() {
    const sp = this.spec;
    return this.entries.filter((e) => {
      switch (this.mode) {
        case "flaws": return e.category === "advantage" && e.kind === "flaw" && !e.noDots && !isThinBloodEntry(e);
        case "advantages":
          if (e.category === "advantage") return e.kind !== "flaw" && !e.noDots && !isThinBloodEntry(e);
          if (e.category === "loresheet") return e.loresheet && !e.loresheet.whole;
          if (e.category === "bloodline") return e.loresheet && !e.loresheet.whole && (!e.clans?.length || e.clans.includes(sp.clan));
          return false;
        case "thinblood": return isThinBloodEntry(e);
        case "powers": {
          if (e.category !== "discipline" || e.kind === "intro") return false;
          if (e.discipline === "rituals") return sp.rituals > 0 && e.level === 1;
          const max = sp.slots[e.discipline] ?? 0;
          return max > 0 && e.level >= 1 && e.level <= max;
        }
      }
      return false;
    });
  }

  #kindOf(e) {
    return isSheet(e) ? e.category : e.kind;
  }

  #visible() {
    const st = this.view;
    const words = norm(st.search).split(/\s+/).filter(Boolean);
    let list = this.#pool().filter((e) => words.every((w) => e.search.includes(w)));
    if (st.kinds.size) list = list.filter((e) => st.kinds.has(this.#kindOf(e)));
    if (st.group) list = list.filter((e) => this.#group(e) === st.group);
    if (st.discipline) list = list.filter((e) => e.discipline === st.discipline);
    if (st.levels.size) {
      list = list.filter((e) => this.mode === "powers" ? st.levels.has(String(e.level))
        : (e.dotChoices ?? (e.dots ? [e.dots] : [1, 2, 3, 4, 5])).some((d) => st.levels.has(String(d))));
    }
    const byName = (a, b) => a.name.localeCompare(b.name, game.i18n.lang);
    const disc = (d) => { const i = DISCIPLINE_ORDER.indexOf(d); return i < 0 ? 99 : i; };
    return list.sort((a, b) => this.mode === "powers"
      ? disc(a.discipline) - disc(b.discipline) || a.level - b.level || byName(a, b)
      : isSheet(a) - isSheet(b) || this.#group(a).localeCompare(this.#group(b), game.i18n.lang) || (a.dots ?? 0) - (b.dots ?? 0) || byName(a, b));
  }

  #group(e) {
    if (this.mode === "powers") return `${traitLabel("discipline", e.discipline)} · ${F("UI.levelN", { level: e.level })}`;
    if (isSheet(e)) return e.loresheet?.title ?? L(`Cat.${e.category}`);
    if (this.mode === "thinblood") return L(`Kind.${e.kind}`);
    return e.group ?? (e.folderPath.join(" / ") || L(`Kind.${e.kind}`));
  }

  /* ----- prices in free dots ----- */

  #spent() {
    return this.picks.reduce((n, p) => n + (Number(p.dots) || 0), 0);
  }

  #blocked(e) {
    if (this.mode === "advantages" && this.spec.thinblood && e.category === "advantage") {
      if (THIN_BANNED.test(norm(`${e.group ?? ""} ${e.folderPath.join(" / ")} ${e.rawName}`))) return L("Pick.thinBanned");
    }
    return null;
  }

  /** What picking this entry would do: { ok, cost (dots), line } or { ok: false, reason }; null = not offered. */
  offer(e, { dots: chosen } = {}) {
    const sp = this.spec;
    if (!e || this.mode === "disciplines") return null;
    const blocked = this.#blocked(e);
    if (blocked) return { ok: false, reason: blocked };
    const picked = this.picks.some((p) => p.uuid === e.uuid);

    if (this.mode === "powers") {
      if (picked) return { ok: false, reason: L("Pick.already") };
      const line = { uuid: e.uuid, name: e.name, discipline: e.discipline, level: e.level, img: e.img };
      if (e.discipline === "rituals") {
        if (this.picks.filter((p) => p.discipline === "rituals").length >= sp.rituals) return { ok: false, reason: L("Pick.slotsFull") };
        return { ok: true, cost: 0, line };
      }
      const max = sp.slots[e.discipline] ?? 0;
      const mine = this.picks.filter((p) => p.discipline === e.discipline);
      if (mine.length >= max) return { ok: false, reason: L("Pick.slotsFull") };
      // Each dot gives one power of at most that level: sorted levels must stay <= 1, 2, 3...
      const levels = [...mine.map((p) => p.level), e.level].sort((a, b) => a - b);
      if (levels.some((lvl, i) => lvl > i + 1)) return { ok: false, reason: L("Pick.levelOrder") };
      if (e.amalgam && (sp.totals[e.amalgam.discipline] ?? 0) < e.amalgam.level) {
        return { ok: false, reason: F("Err.amalgam", { discipline: traitLabel("discipline", e.amalgam.discipline), level: e.amalgam.level }) };
      }
      return { ok: true, cost: 0, line };
    }

    if (picked && !(e.kind === "background" && !isSheet(e))) return { ok: false, reason: L("Pick.already") };
    const ruleId = e.keys?.find((k) => k.startsWith("rule:"))?.slice(5) ?? null;
    const line = { uuid: e.uuid, name: e.name, kind: this.#kindOf(e), category: e.category, group: e.group ?? null,
      img: e.img, ruleId, variable: !!e.variableDots && !isSheet(e), choices: e.dotChoices ?? null, dots: 0 };
    if (this.mode === "thinblood") {
      if (this.picks.filter((p) => p.kind === e.kind).length >= 3) return { ok: false, reason: L("Pick.tbMax") };
      return { ok: true, cost: 0, line };
    }
    const d = Number(chosen ?? e.dots ?? e.dotChoices?.[0] ?? (isSheet(e) ? e.loresheet.level : 1)) || 1;
    const left = sp.budget - this.#spent();
    if (d > left) return { ok: false, reason: F("Pick.overBudget", { left: Math.max(0, left) }) };
    line.dots = d;
    return { ok: true, cost: d, line };
  }

  /** Price block in the product card. */
  pickPrice(e, chosen) {
    const o = this.offer(e, { dots: chosen ?? undefined });
    if (!o) return `<div class="vtmcb-price none"><i class="fas fa-book"></i> ${esc(L("Card.notForSale"))}</div>`;
    if (!o.ok) return `<div class="vtmcb-price off"><i class="fas fa-ban"></i> ${esc(o.reason)}</div>`;
    const choices = LIST_MODES.has(this.mode) && this.mode !== "thinblood" && e.category === "advantage" && e.variableDots ? (e.dotChoices ?? [1, 2, 3, 4, 5]) : null;
    return `<div class="vtmcb-price">
      <div class="top">
        <div class="how"><div>${esc(L("Pick.free"))}</div><small>${esc(this.#statusText())}</small></div>
        <div class="amount">${o.cost ? `<b class="vtmcb-dots-text">${dots(o.cost)}</b>` : `<b>${esc(L("Cost.freeShort"))}</b>`}</div>
      </div>
      <div class="buy">
        ${choices ? `<select name="cardDots">${choices.map((d) => `<option value="${d}" ${d === o.line.dots ? "selected" : ""}>${dots(d)}</option>`).join("")}</select>` : ""}
        <button type="button" class="primary" data-action="add"><i class="fas fa-plus"></i> ${esc(L("Pick.add"))}</button>
      </div></div>`;
  }

  pickAdd(e, chosen) {
    const o = this.offer(e, { dots: chosen ?? undefined });
    if (!o?.ok) return false;
    this.picks.push(o.line);
    this.#refreshList();
    this.#refreshPicks();
    return true;
  }

  /* ----- budget and status ----- */

  #status() {
    const sp = this.spec;
    switch (this.mode) {
      case "flaws":
      case "advantages": {
        const spent = this.#spent();
        return { done: spent === sp.budget, over: spent > sp.budget, spent };
      }
      case "thinblood": {
        const m = this.picks.filter((p) => p.kind === "merit").length;
        const f = this.picks.filter((p) => p.kind === "flaw").length;
        return { done: m >= 1 && m <= 3 && m === f, m, f };
      }
      case "disciplines": {
        const counts = {};
        for (const v of Object.values(this.picks)) if (v > 0) counts[v] = (counts[v] ?? 0) + 1;
        const keys = new Set([...Object.keys(sp.spread), ...Object.keys(counts)]);
        return { done: [...keys].every((k) => (counts[k] ?? 0) === (sp.spread[k] ?? 0)), counts };
      }
      case "powers": {
        const per = {};
        for (const p of this.picks) per[p.discipline] = (per[p.discipline] ?? 0) + 1;
        const done = Object.entries(sp.slots).every(([d, n]) => (per[d] ?? 0) === n) && (per.rituals ?? 0) === (sp.rituals ?? 0);
        return { done, per };
      }
    }
    return { done: true };
  }

  #statusText() {
    const s = this.#status();
    const sp = this.spec;
    if (this.mode === "flaws" || this.mode === "advantages") return F("Pick.left", { left: sp.budget - s.spent, n: sp.budget });
    if (this.mode === "thinblood") return F("Pick.tbStatus", { m: s.m, f: s.f });
    return "";
  }

  #budgetHTML() {
    const s = this.#status();
    const sp = this.spec;
    const cls = s.over ? "over" : s.done ? "ok" : "";
    const box = (label, value) => `<div class="vtmcb-budget-box ${cls}"><i class="fas ${s.done ? "fa-circle-check" : "fa-gift"}"></i>
      <div><small>${esc(label)}</small><b>${value}</b></div></div>`;
    switch (this.mode) {
      case "flaws":
      case "advantages":
        return box(L(this.mode === "flaws" ? "Pick.flawDots" : "Pick.freeDots"), `${s.spent} / ${sp.budget} <span class="vtmcb-dots-text">●</span>`);
      case "thinblood":
        return box(L("Pick.tbPairs"), esc(F("Pick.tbStatus", { m: s.m, f: s.f })));
      case "disciplines":
        return `<div class="vtmcb-chiprow">${Object.keys(sp.spread).sort((a, b) => b - a).map((d) => {
          const have = s.counts[d] ?? 0, need = sp.spread[d];
          return `<span class="vtmcb-need ${have === need ? "ok" : have > need ? "over" : ""}">${dots(+d)} ${have}/${need}</span>`;
        }).join("")}</div>`;
      case "powers":
        return `<div class="vtmcb-chiprow">${[...Object.entries(sp.slots), ...(sp.rituals ? [["rituals", sp.rituals]] : [])].map(([d, n]) => {
          const have = s.per[d] ?? 0;
          return `<span class="vtmcb-need ${have === n ? "ok" : have > n ? "over" : ""}">${esc(traitLabel("discipline", d))} ${have}/${n}</span>`;
        }).join("")}</div>`;
    }
    return "";
  }

  /* ----- left: filters ----- */

  #chips(name, values, label, set) {
    return `<div class="vtmcb-chips">${values.map((v) =>
      `<button type="button" data-action="chip" data-chip="${name}" data-value="${esc(v)}" class="${set.has(String(v)) ? "active" : ""}">${esc(label(v))}</button>`).join("")}</div>`;
  }

  #refreshNav() {
    const st = this.view;
    const nav = this.#root.querySelector(".vtmcb-nav");
    if (this.mode === "disciplines") return (nav.innerHTML = "");
    const pool = this.#pool();
    const fgroup = (title, body) => `<section class="vtmcb-fgroup"><h4>${esc(title)}</h4>${body}</section>`;
    let html = `<div class="vtmcb-filters"><h3><i class="fas fa-sliders"></i> ${esc(L("Filter.title"))}</h3>`;
    if (this.mode === "powers") {
      const discs = DISCIPLINE_ORDER.filter((d) => pool.some((e) => e.discipline === d));
      html += fgroup(L("Filter.discipline"), `<ul class="vtmcb-radio">
        <li><a data-action="chip" data-chip="discipline" data-value="" class="${!st.discipline ? "active" : ""}">${esc(L("Filter.all"))}<span class="n">${pool.length}</span></a></li>
        ${discs.map((d) => `<li><a data-action="chip" data-chip="discipline" data-value="${d}" class="${st.discipline === d ? "active" : ""}">${esc(traitLabel("discipline", d))}<span class="n">${pool.filter((e) => e.discipline === d).length}</span></a></li>`).join("")}</ul>`);
      html += fgroup(L("Filter.level"), this.#chips("levels", [1, 2, 3, 4, 5].filter((l) => pool.some((e) => e.level === l)), String, st.levels));
    } else {
      const kinds = [...new Set(pool.map((e) => this.#kindOf(e)))];
      if (kinds.length > 1) html += fgroup(L("Filter.kind"), this.#chips("kinds", kinds, (k) => (k === "loresheet" || k === "bloodline" ? L(`Cat.${k}`) : L(`Kind.${k}`)), st.kinds));
      if (this.mode !== "thinblood") {
        const groups = [...new Set(pool.filter((e) => !st.kinds.size || st.kinds.has(this.#kindOf(e))).map((e) => this.#group(e)))]
          .sort((a, b) => a.localeCompare(b, game.i18n.lang));
        html += fgroup(L("Filter.group"), `<select name="group"><option value="">${esc(L("Filter.all"))}</option>
          ${groups.map((g) => `<option value="${esc(g)}" ${st.group === g ? "selected" : ""}>${esc(g)}</option>`).join("")}</select>`);
        html += fgroup(L("Filter.dots"), this.#chips("levels", [1, 2, 3, 4, 5], dots, st.levels));
      }
    }
    nav.innerHTML = html + `</div>`;
  }

  /* ----- middle: products ----- */

  #refreshList() {
    const box = this.#root.querySelector(".vtmcb-list");
    const scroll = box.scrollTop;
    if (this.mode === "disciplines") {
      box.innerHTML = this.#disciplinesHTML();
      box.scrollTop = scroll;
      return;
    }
    const list = this.#visible();
    const grid = this.view.view === "grid";
    const toolbar = `<div class="vtmcb-toolbar"><h2>${esc(L(`Pick.mode.${this.mode}`))} <small>${esc(F("UI.results", { n: list.length }))}</small></h2>
      <div class="tools"><div class="vtmcb-viewswitch">${[["grid", "fa-grip"], ["list", "fa-list"]].map(([v, icon]) =>
        `<button type="button" data-action="setView" data-view="${v}" class="${this.view.view === v ? "active" : ""}"><i class="fas ${icon}"></i></button>`).join("")}</div></div></div>`;
    if (!list.length) {
      box.innerHTML = toolbar + `<p class="vtmcb-empty"><i class="fas fa-magnifying-glass"></i><br>${esc(this.entries.length ? L("UI.nothing") : L("UI.noCompendium"))}</p>`;
      return;
    }
    let html = toolbar + `<ul class="${grid ? "vtmcb-grid" : "vtmcb-rows"}">`;
    let last = null;
    for (const e of list) {
      const g = this.#group(e);
      if (g !== last) html += `<li class="vtmcb-group">${esc(g)}</li>`;
      last = g;
      html += this.#tileHTML(e, grid);
    }
    box.innerHTML = html + "</ul>";
    box.scrollTop = scroll;
  }

  #dotText(e) {
    if (this.mode === "powers" || this.mode === "thinblood") return "";
    return e.dots ? dots(e.dots) : e.dotChoices ? `${dots(e.dotChoices[0])}–${dots(e.dotChoices.at(-1))}` : "●–●●●●●";
  }

  #tileHTML(e, grid) {
    const o = this.offer(e);
    const picked = this.picks.some((p) => p.uuid === e.uuid);
    const dotText = this.#dotText(e);
    const sub = this.mode === "powers" ? `${traitLabel("discipline", e.discipline)} · ${F("UI.levelN", { level: e.level })}`
      : isSheet(e) ? e.loresheet.title : L(`Kind.${e.kind}`);
    const price = o?.ok
      ? `<span class="price">${o.cost ? `<span class="vtmcb-dots-text">${dots(o.cost)}</span>` : esc(L("Cost.freeShort"))}</span>
         <button type="button" class="vtmcb-add" data-action="add" data-uuid="${e.uuid}" data-tooltip="${esc(L("Pick.add"))}"><i class="fas fa-plus"></i></button>`
      : `<span class="price off" data-tooltip="${esc(o?.reason ?? "")}"><i class="fas fa-ban"></i> ${esc(o?.reason ?? L("UI.unavailable"))}</span>`;
    const mine = picked ? `<span class="rb owned"><i class="fas fa-check"></i> ${esc(L("Pick.picked"))}</span>` : "";
    const en = e.fallback ? `<span class="rb en" data-tooltip="${esc(L("UI.fallbackHint"))}">EN</span>` : "";
    if (!grid) {
      return `<li class="vtmcb-row ${picked ? "picked" : ""} ${this.view.selected === e.uuid ? "selected" : ""}" data-uuid="${e.uuid}" data-action="select">
        <img src="${esc(e.img)}" alt="">
        <div class="vtmcb-name"><span>${esc(e.name)}</span>${picked ? `<i class="fas fa-check vtmcb-owned"></i>` : ""}<small>${esc(sub)}</small></div>
        <div class="vtmcb-badges">${dotText ? `<span class="vtmcb-badge dots ${e.kind === "flaw" ? "flaw" : ""}">${dotText}</span>` : ""}${e.fallback ? `<span class="vtmcb-badge en">EN</span>` : ""}</div>
        ${o?.ok ? `<button type="button" class="vtmcb-buy" data-action="add" data-uuid="${e.uuid}"><i class="fas fa-plus"></i> ${o.cost ? dots(o.cost) : esc(L("Cost.freeShort"))}</button>`
          : `<span class="vtmcb-buy off" data-tooltip="${esc(o?.reason ?? "")}"><i class="fas fa-ban"></i></span>`}</li>`;
    }
    const level = this.mode === "powers" ? `<span class="lvl">${e.level}</span>` : "";
    return `<li class="vtmcb-tile ${e.kind === "flaw" ? "flaw" : ""} ${picked ? "picked" : ""} ${this.view.selected === e.uuid ? "selected" : ""}" data-uuid="${e.uuid}" data-action="select">
      <div class="pic"><img src="${esc(e.img)}" alt="">${level}<div class="ribbons">${mine}${en}</div></div>
      <div class="t-name" title="${esc(e.name)}">${esc(e.name)}</div>
      <div class="t-sub">${esc(sub)}</div>
      <div class="t-tags">${dotText ? `<span class="vtmcb-badge dots ${e.kind === "flaw" ? "flaw" : ""}">${dotText}</span>` : ""}</div>
      <div class="t-foot">${price}</div>
    </li>`;
  }

  /** Discipline dots: one card per Discipline the character may take, with dots to click. */
  #disciplinesHTML() {
    const sp = this.spec;
    const max = Math.max(1, ...Object.keys(sp.spread).map(Number));
    const intro = (d) => this.entries.find((e) => e.category === "discipline" && e.kind === "intro" && e.discipline === d);
    const cards = sp.disciplines.map((d) => {
      const e = intro(d);
      const value = Number(this.picks[d]) || 0;
      const extra = Number(sp.extra[d]) || 0;
      return `<li class="vtmcb-disc ${value ? "picked" : ""}">
        <div class="pic" ${e ? `data-action="select" data-uuid="${e.uuid}"` : ""}>${e ? `<img src="${esc(e.img)}" alt="">` : `<i class="fas fa-hand-sparkles"></i>`}</div>
        <div class="vtmcb-name"><span>${esc(traitLabel("discipline", d))}</span>
          <small>${extra ? esc(F("Pick.extraDots", { n: extra })) : ""}${e ? ` <a data-action="select" data-uuid="${e.uuid}"><i class="fas fa-book-open"></i> ${esc(L("Pick.about"))}</a>` : ""}</small></div>
        ${dotInput("discDot", `data-key="${d}"`, value, 5, { locked: extra, limit: extra + max })}
      </li>`;
    }).join("");
    return `<div class="vtmcb-toolbar"><h2>${esc(L("Pick.mode.disciplines"))}</h2></div>
      <p class="vtmcb-hint vtmcb-pad">${esc(L("Pick.discHint"))}</p>
      <ul class="vtmcb-disclist">${cards}</ul>`;
  }

  /* ----- right: what was picked ----- */

  #refreshSide() {
    const box = this.#root.querySelector(".vtmcb-cart");
    const s = this.#status();
    let lines = "";
    if (this.mode === "disciplines") {
      const keys = Object.keys(this.picks).filter((k) => this.picks[k] > 0);
      lines = keys.map((k) => `<li><span class="thumb"><i class="fas fa-hand-sparkles"></i></span>
        <div class="row1"><span class="label">${esc(traitLabel("discipline", k))}</span><span class="cost vtmcb-dots-text">${dots(this.picks[k])}</span></div></li>`).join("");
    } else {
      lines = this.picks.map((p, i) => {
        let row2 = "";
        if (this.mode === "powers") row2 = `${esc(traitLabel("discipline", p.discipline))} · ${esc(F("UI.levelN", { level: p.level }))}`;
        else if (this.mode === "thinblood") row2 = esc(L(`Kind.${p.kind}`));
        else if (p.variable) {
          const choices = p.choices ?? [1, 2, 3, 4, 5];
          row2 = dotInput("setDots", `data-index="${i}"`, p.dots, Math.max(...choices), { limit: Math.max(...choices) });
        } else row2 = `<span class="vtmcb-dots-text">${dots(p.dots)}</span>`;
        return `<li data-uuid="${p.uuid}">
          <span class="thumb">${p.img ? `<img src="${esc(p.img)}" alt="">` : `<i class="fas fa-box"></i>`}</span>
          <div class="row1"><span class="label">${esc(p.name)}</span>
            <a data-action="remove" data-index="${i}" data-tooltip="${esc(L("Cart.remove"))}"><i class="fas fa-xmark"></i></a></div>
          <div class="row2">${row2}</div></li>`;
      }).join("");
    }
    const empty = !lines;
    box.innerHTML = `<h3><span><i class="fas fa-hat-wizard"></i> ${esc(L("Pick.chosen"))}</span></h3>
      ${empty ? `<p class="vtmcb-empty vtmcb-cart-empty"><i class="fas fa-hand-pointer"></i><br>${esc(L("Pick.empty"))}</p>` : `<ol class="vtmcb-lines">${lines}</ol>`}
      <footer>
        <p class="${s.done ? "ok" : "err"}"><i class="fas ${s.done ? "fa-circle-check" : "fa-circle-exclamation"}"></i> ${esc(s.done ? L("Pick.complete") : L("Pick.incomplete"))}</p>
        ${this.#statusText() ? `<p class="vtmcb-hint">${esc(this.#statusText())}</p>` : ""}
        <button type="button" class="primary" data-action="confirm"><i class="fas fa-check"></i> ${esc(L("Pick.confirm"))}</button>
        <button type="button" class="vtmcb-clear" data-action="cancel"><i class="fas fa-times"></i> ${esc(L("Pick.cancel"))}</button>
      </footer>`;
  }

  /* ---------------------------------------- events ---------------------------------------- */

  static #onSelect(event, target) {
    if (event.target.closest("button, select, input") || (event.target.closest("a") && !event.target.closest("a")?.dataset.uuid)) return;
    const uuid = target.dataset.uuid ?? event.target.closest("[data-uuid]")?.dataset.uuid;
    if (!uuid) return;
    this.view.selected = uuid;
    this.#root.querySelectorAll(".vtmcb-row.selected, .vtmcb-tile.selected").forEach((r) => r.classList.remove("selected"));
    target.closest(".vtmcb-row, .vtmcb-tile")?.classList.add("selected");
    ProductCard.show(this, uuid);
  }

  static #onAdd(event, target) {
    this.pickAdd(this.lookup(target.dataset.uuid));
  }

  static #onRemove(event, target) {
    this.picks.splice(Number(target.dataset.index), 1);
    this.#refreshList();
    this.#refreshPicks();
  }

  /** Clicked dot n of a picked advantage with variable dots (clicking its last dot takes one away). */
  static #onSetDots(event, target) {
    const p = this.picks[Number(target.dataset.index)];
    if (!p) return;
    const n = Number(target.dataset.n);
    const choices = p.choices ?? [1, 2, 3, 4, 5];
    let next = n === p.dots ? n - 1 : n;
    if (!choices.includes(next)) next = choices.find((c) => c >= next) ?? choices[0];
    p.dots = next;
    this.#refreshList();
    this.#refreshPicks();
  }

  static #onDiscDot(event, target) {
    const key = target.dataset.key;
    const n = Number(target.dataset.n);
    if (n < 1) return;
    const cur = Number(this.picks[key]) || 0;
    const max = Math.max(1, ...Object.keys(this.spec.spread).map(Number));
    const next = Math.min(n === cur ? n - 1 : n, max);
    if (next > 0) this.picks[key] = next; else delete this.picks[key];
    this.#refreshList();
    this.#refreshPicks();
  }

  static #onChip(event, target) {
    const { chip, value } = target.dataset;
    const st = this.view;
    if (typeof st[chip] === "string") st[chip] = st[chip] === value ? "" : value;
    else if (st[chip].has(value)) st[chip].delete(value);
    else st[chip].add(value);
    this.#refreshNav();
    this.#refreshList();
  }

  static async #onLang(event, target) {
    if (this.view.lang === target.dataset.lang) return;
    this.view.lang = target.dataset.lang;
    this.view.group = "";
    await this.#load();
    this.#refreshAll();
  }

  static #onSetView(event, target) {
    this.view.view = target.dataset.view;
    localStorage.setItem("vtmcb.view", this.view.view);
    this.#refreshList();
  }

  static #onConfirm() {
    this.#done = true;
    this.#resolve?.(foundry.utils.deepClone(this.picks));
    this.close();
  }

  static #onCancel() {
    this.close();
  }
}
