/**
 * Compendium browser / XP shop window.
 * Without a character it only browses. With one (picked in the header, or opened from the sheet's
 * Experience tab) every entry gets a price and a cart button, and the "Traits" tab sells dots.
 */
import { MODULE_ID, ZASOBY, WIZARD, ATTRIBUTES, SKILLS, DISCIPLINES, EXTRA_POWERS, norm, costs,
  clanKey, clanDisciplines, disciplineMultiplier, CLAN_DISCIPLINES } from "./rules.js";
import { catalog, DISCIPLINE_ORDER } from "./catalog.js";
import { getCart, setCart, evaluate, checkout, requirementWarning } from "./cart.js";
import { L, F, esc, traitLabel } from "./i18n.js";
import { ProductCard } from "./product.js";

const { ApplicationV2, DialogV2 } = foundry.applications.api;
const dots = (n) => "●".repeat(Math.max(0, n || 0));
const ring = (have, planned, max = 5) => {
  let s = "";
  for (let i = 1; i <= max; i++) s += `<span class="${i <= have ? "on" : i <= planned ? "plan" : "off"}"></span>`;
  return `<span class="vtmcb-dots">${s}</span>`;
};

export class CompendiumBrowser extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "vtmcb-browser",
    classes: ["vtmcb"],
    window: { icon: "fas fa-book-skull", resizable: true },
    position: { width: Math.min(1180, window.innerWidth - 540), height: Math.min(860, window.innerHeight - 40) },
    actions: {
      category: CompendiumBrowser.#onCategory,
      select: CompendiumBrowser.#onSelect,
      chip: CompendiumBrowser.#onChip,
      setLang: CompendiumBrowser.#onLang,
      add: CompendiumBrowser.#onAdd,
      addTrait: CompendiumBrowser.#onAddTrait,
      addSpecialty: CompendiumBrowser.#onAddSpecialty,
      removeLine: CompendiumBrowser.#onRemoveLine,
      moveLine: CompendiumBrowser.#onMoveLine,
      clearCart: CompendiumBrowser.#onClearCart,
      checkout: CompendiumBrowser.#onCheckout,
      openSheet: CompendiumBrowser.#onOpenSheet,
      openWizard: CompendiumBrowser.#onOpenWizard,
      editClan: CompendiumBrowser.#onEditClan,
      resetFilters: CompendiumBrowser.#onResetFilters,
      openBook: CompendiumBrowser.#onOpenBook,
      goToPage: CompendiumBrowser.#onGoToPage
    }
  };

  /** Open (or bring forward) the single browser window. */
  static open({ actor = null, category = null, discipline = null } = {}) {
    const app = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id) ?? new this();
    if (actor !== undefined) app.actor = actor;
    if (category) app.state.category = category;
    else if (actor) app.state.category = "traits";
    if (discipline) app.state.discipline = discipline;
    if (app.rendered) {
      app.#refreshAll();
      app.bringToFront?.();
      if (app.minimized) app.maximize();
    } else app.render({ force: true });
    return app;
  }

  actor = null;
  entries = [];
  byUuid = new Map();
  state = {
    lang: CompendiumBrowser.defaultLang(),
    category: "discipline",
    search: "",
    inDescriptions: false,
    showEN: true,
    books: new Set(),
    kinds: new Set(),
    levels: new Set(),
    discipline: "",
    group: "",
    loresheet: "",
    sort: "group",
    buyableOnly: false,
    selected: null
  };
  #root = null;
  #descCache = new Map();

  static defaultLang() {
    const pref = game.settings.get(MODULE_ID, "language");
    if (pref === "pl" || pref === "en") return pref;
    return game.i18n.lang === "pl" ? "pl" : "en";
  }

  get title() {
    return this.actor ? F("Title.shop", { name: this.actor.name }) : L("Title.browser");
  }

  /* ---------------------------------------- rendering ---------------------------------------- */

  async _renderHTML() {
    if (!this.#root) {
      const root = document.createElement("div");
      root.className = "vtmcb-root";
      root.innerHTML = `
        <header class="vtmcb-top">
          <div class="vtmcb-searchbox"><i class="fas fa-search"></i>
            <input type="search" name="search" placeholder="${esc(L("UI.search"))}" autocomplete="off"></div>
          <label class="vtmcb-check" data-tooltip="${esc(L("UI.inDescriptionsHint"))}"><input type="checkbox" name="inDescriptions"> ${esc(L("UI.inDescriptions"))}</label>
          <div class="vtmcb-lang"></div>
          <select name="actor"></select>
          <div class="vtmcb-xp"></div>
        </header>
        <div class="vtmcb-banner"></div>
        <div class="vtmcb-body">
          <nav class="vtmcb-nav"></nav>
          <section class="vtmcb-list"></section>
          <aside class="vtmcb-side">
            <div class="vtmcb-cart"></div>
          </aside>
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
    const root = this.#root;
    let timer = null;
    root.addEventListener("input", (ev) => {
      const el = ev.target;
      if (el.name === "search") {
        clearTimeout(timer);
        timer = setTimeout(() => { this.state.search = el.value; this.#refreshNav(); this.#refreshList(); }, 150);
      }
    });
    root.addEventListener("change", (ev) => this.#onChange(ev));
    root.addEventListener("dragstart", (ev) => {
      const row = ev.target.closest?.("[data-uuid][draggable]");
      if (!row) return;
      ev.dataTransfer.setData("text/plain", JSON.stringify({ type: "Item", uuid: row.dataset.uuid }));
    });
    root.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && ev.target.name === "bookPage") {
        ev.preventDefault();
        CompendiumBrowser.#onGoToPage.call(this, ev, ev.target);
        return;
      }
      if (ev.key === "Enter" && ev.target.name === "specialtyName") {
        ev.preventDefault();
        CompendiumBrowser.#onAddSpecialty.call(this, ev, ev.target);
      }
    });
    this.#hooks = [
      ["updateActor", Hooks.on("updateActor", (a) => a === this.actor && this.#refreshShop())],
      ["createItem", Hooks.on("createItem", (i) => i.parent === this.actor && this.#refreshShop())],
      ["deleteItem", Hooks.on("deleteItem", (i) => i.parent === this.actor && this.#refreshShop())],
      ["updateItem", Hooks.on("updateItem", (i) => i.parent === this.actor && this.#refreshShop())]
    ];
  }
  #hooks = [];

  async _onRender(context, options) {
    await super._onRender?.(context, options);
    await this.#loadEntries();
    this.#refreshAll();
  }

  _onClose(options) {
    for (const [name, id] of this.#hooks) Hooks.off(name, id);
    this.#hooks = [];
    ProductCard.instance?.close();
    super._onClose?.(options);
  }

  async #loadEntries() {
    const list = this.#root.querySelector(".vtmcb-list");
    if (!this.entries.length || this.entries.lang !== this.state.lang) {
      list.innerHTML = `<p class="vtmcb-empty"><i class="fas fa-spinner fa-spin"></i> ${esc(L("UI.loading"))}</p>`;
      const entries = await catalog.load(this.state.lang);
      this.handbookData = await catalog.handbooks();
      this.entries = [...entries];
      this.entries.lang = this.state.lang;
      this.byUuid = new Map(this.entries.map((e) => [e.uuid, e]));
    }
  }

  lookup = (uuid) => this.byUuid.get(uuid) ?? null;

  #refreshAll() {
    if (!this.#root) return;
    this.#syncCategory();
    this.#refreshHeader();
    this.#refreshNav();
    this.#refreshList();
    this.#refreshDetail();
    this.#refreshCart();
    const header = this.element?.querySelector(".window-header .window-title");
    if (header) header.textContent = this.title;
  }

  /** After the character changes (XP, items, cart flag). */
  #refreshShop() {
    this.#refreshHeader();
    this.#refreshList();
    this.#refreshDetail();
    this.#refreshCart();
  }

  #syncCategory() {
    if (!this.actor && this.state.category === "traits") this.state.category = "discipline";
  }

  #refreshHeader() {
    const r = this.#root;
    r.querySelector("[name=search]").value = this.state.search;
    r.querySelector("[name=inDescriptions]").checked = this.state.inDescriptions;
    r.querySelector(".vtmcb-lang").innerHTML = ["pl", "en"].map((l) =>
      `<button type="button" data-action="setLang" data-lang="${l}" class="${this.state.lang === l ? "active" : ""}"
        data-tooltip="${esc(L(`UI.lang.${l}`))}">${l.toUpperCase()}</button>`).join("");

    const actors = game.actors.filter((a) => a.type === "vampire" && a.isOwner).sort((a, b) => a.name.localeCompare(b.name));
    r.querySelector("[name=actor]").innerHTML = `<option value="">${esc(L("UI.noActor"))}</option>`
      + actors.map((a) => `<option value="${a.id}" ${a === this.actor ? "selected" : ""}>${esc(F("UI.shopFor", { name: a.name }))}</option>`).join("");

    const xp = r.querySelector(".vtmcb-xp");
    const banner = r.querySelector(".vtmcb-banner");
    if (!this.actor) {
      xp.innerHTML = "";
      banner.innerHTML = "";
      return;
    }
    const res = evaluate(this.actor, getCart(this.actor), this.lookup);
    xp.innerHTML = `
      <span data-tooltip="${esc(L("XP.availableHint"))}">${esc(L("XP.available"))} <b>${res.available}</b></span>
      <span>${esc(L("XP.cart"))} <b>${res.total}</b></span>
      <span class="${res.after < 0 ? "neg" : ""}">${esc(L("XP.after"))} <b>${res.after}</b></span>`;

    const notes = [];
    const key = clanKey(this.actor);
    const wizard = game.modules.get(WIZARD);
    if (!key) {
      notes.push(`<span>${esc(L("Banner.noClan"))}</span>`
        + (wizard?.active && wizard.api?.open ? ` <button type="button" data-action="openWizard"><i class="fas fa-hat-wizard"></i> ${esc(L("Banner.wizard"))}</button>` : ""));
    } else if (key === "unknown" && !Array.isArray(this.actor.getFlag(MODULE_ID, "clanDisciplines"))) {
      notes.push(`<span>${esc(L("Banner.unknownClan"))}</span> <button type="button" data-action="editClan">${esc(L("Banner.setClanDisc"))}</button>`);
    }
    banner.innerHTML = notes.map((n) => `<div class="vtmcb-note">${n}</div>`).join("");
  }

  /* ----- left column: categories and filters ----- */

  #categories() {
    const cats = ["clan", "discipline", "predator", "bloodPotency", "advantage", "loresheet"];
    if (Object.keys(this.handbookData ?? catalog.books).length) cats.push("handbooks");
    return this.actor ? ["traits", ...cats] : cats;
  }

  #baseMatch(e) {
    const st = this.state;
    if (!st.showEN && e.fallback) return false;
    const words = norm(st.search).split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    return words.every((w) => e.search.includes(w) || (st.inDescriptions && this.#descText(e).includes(w)));
  }

  #descText(e) {
    if (!this.#descCache.has(e.uuid)) this.#descCache.set(e.uuid, norm(e.description.replace(/<[^>]+>/g, " ")));
    return this.#descCache.get(e.uuid);
  }

  #refreshNav() {
    const st = this.state;
    const counts = {};
    for (const e of this.entries) if (this.#baseMatch(e)) counts[e.category] = (counts[e.category] ?? 0) + 1;
    const icons = { traits: "fa-sliders", clan: "fa-users", discipline: "fa-hand-sparkles", predator: "fa-paw",
      bloodPotency: "fa-droplet", advantage: "fa-scale-balanced", loresheet: "fa-scroll", handbooks: "fa-book-open" };
    counts.handbooks = this.#books().length;
    let html = `<ul class="vtmcb-cats">` + this.#categories().map((c) => `
      <li><a data-action="category" data-category="${c}" class="${st.category === c ? "active" : ""}">
        <i class="fas ${icons[c]}"></i> ${esc(L(`Cat.${c}`))}${c === "traits" ? "" : `<span class="count">${counts[c] ?? 0}</span>`}</a></li>`).join("") + `</ul>`;

    if (st.category !== "traits" && st.category !== "handbooks") html += this.#filtersHTML();
    this.#root.querySelector(".vtmcb-nav").innerHTML = html;
  }

  #chips(name, values, labelFn, set) {
    return `<div class="vtmcb-chips">` + values.map((v) =>
      `<button type="button" data-action="chip" data-chip="${name}" data-value="${esc(v)}" class="${set.has(String(v)) ? "active" : ""}">${esc(labelFn(v))}</button>`).join("") + `</div>`;
  }

  #filtersHTML() {
    const st = this.state;
    const inCat = this.entries.filter((e) => e.category === st.category);
    let html = `<div class="vtmcb-filters">`;

    if (st.category === "discipline") {
      const present = new Set(inCat.map((e) => e.discipline));
      const discs = DISCIPLINE_ORDER.filter((d) => present.has(d)).concat([...present].filter((d) => d && !DISCIPLINE_ORDER.includes(d)));
      html += `<label>${esc(L("Filter.discipline"))}</label>
        <select name="discipline"><option value="">${esc(L("Filter.all"))}</option>
        ${discs.map((d) => `<option value="${d}" ${st.discipline === d ? "selected" : ""}>${esc(traitLabel("discipline", d))}</option>`).join("")}</select>
        <label>${esc(L("Filter.level"))}</label>
        ${this.#chips("levels", [0, 1, 2, 3, 4, 5], (v) => (v === 0 ? L("Filter.about") : String(v)), st.levels)}`;
      if (this.actor) html += `<label class="vtmcb-check"><input type="checkbox" name="buyableOnly" ${st.buyableOnly ? "checked" : ""}> ${esc(L("Filter.buyable"))}</label>`;
    }
    if (st.category === "advantage") {
      html += `<label>${esc(L("Filter.kind"))}</label>
        ${this.#chips("kinds", ["merit", "background", "flaw"], (v) => L(`Kind.${v}`), st.kinds)}`;
      const groups = [...new Set(inCat.filter((e) => !st.kinds.size || st.kinds.has(e.kind)).map((e) => this.#topGroup(e)).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, game.i18n.lang));
      html += `<label>${esc(L("Filter.group"))}</label>
        <select name="group"><option value="">${esc(L("Filter.all"))}</option>
        ${groups.map((g) => `<option value="${esc(g)}" ${st.group === g ? "selected" : ""}>${esc(g)}</option>`).join("")}</select>
        <label>${esc(L("Filter.dots"))}</label>
        ${this.#chips("levels", [1, 2, 3, 4, 5], (v) => dots(v), st.levels)}`;
      if (this.actor) html += `<label class="vtmcb-check"><input type="checkbox" name="buyableOnly" ${st.buyableOnly ? "checked" : ""}> ${esc(L("Filter.buyable"))}</label>`;
    }
    if (st.category === "loresheet") {
      const sheets = [...new Map(inCat.map((e) => [e.loresheet.id, e.loresheet.title])).entries()]
        .sort((a, b) => a[1].localeCompare(b[1], game.i18n.lang));
      html += `<label>${esc(L("Filter.loresheet"))}</label>
        <select name="loresheet"><option value="">${esc(L("Filter.all"))}</option>
        ${sheets.map(([id, t]) => `<option value="${esc(id)}" ${st.loresheet === id ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>
        <label>${esc(L("Filter.level"))}</label>
        ${this.#chips("levels", [0, 1, 2, 3, 4, 5], (v) => (v === 0 ? L("Filter.wholeSheet") : dots(v)), st.levels)}`;
    }

    const books = [...new Map(inCat.map((e) => [e.book ?? e.bookLabel, e.bookLabel || e.book])).entries()].filter(([k]) => k);
    if (books.length > 1) {
      html += `<label>${esc(L("Filter.book"))}</label>
        <div class="vtmcb-chips vtmcb-books">${books.map(([k, label]) =>
          `<button type="button" data-action="chip" data-chip="books" data-value="${esc(k)}" class="${st.books.has(k) ? "active" : ""}">${esc(label)}</button>`).join("")}</div>`;
    }
    if (this.state.lang === "pl" && inCat.some((e) => e.fallback)) {
      html += `<label class="vtmcb-check" data-tooltip="${esc(L("Filter.showENHint"))}"><input type="checkbox" name="showEN" ${st.showEN ? "checked" : ""}> ${esc(L("Filter.showEN"))}</label>`;
    }
    html += `<label>${esc(L("Filter.sort"))}</label>
      <select name="sort">${["group", "name", "level", "book"].map((s) =>
        `<option value="${s}" ${st.sort === s ? "selected" : ""}>${esc(L(`Sort.${s}`))}</option>`).join("")}</select>
      <button type="button" class="vtmcb-reset" data-action="resetFilters"><i class="fas fa-filter-circle-xmark"></i> ${esc(L("Filter.reset"))}</button>
    </div>`;
    return html;
  }

  /* ----- middle column ----- */

  /** Group for the "Group" filter: the whole path ("Zaplecze / Zasoby"), so the list can be narrowed to one group. */
  #topGroup(e) {
    if (e.group) return e.group;
    return e.folderPath.join(" / ");
  }

  #groupLabel(e) {
    switch (this.state.sort) {
      case "name": return "";
      case "book": return e.bookLabel || L("UI.noBook");
      case "level":
        if (e.category === "advantage" || e.category === "loresheet") return e.dots ? dots(e.dots) : L("UI.variable");
        return e.level != null ? F("UI.levelN", { level: e.level }) : "";
      default:
        if (e.category === "discipline") {
          const d = traitLabel("discipline", e.discipline);
          return e.kind === "intro" ? d : `${d} · ${F("UI.levelN", { level: e.level })}`;
        }
        if (e.category === "advantage") return e.group ?? (e.folderPath.join(" / ") || L(`Kind.${e.kind}`));
        if (e.category === "loresheet") return e.loresheet.title;
        return "";
    }
  }

  #visible() {
    const st = this.state;
    let list = this.entries.filter((e) => e.category === st.category && this.#baseMatch(e));
    if (st.books.size) list = list.filter((e) => st.books.has(e.book ?? e.bookLabel));
    if (st.category === "discipline") {
      if (st.discipline) list = list.filter((e) => e.discipline === st.discipline);
      if (st.levels.size) list = list.filter((e) => st.levels.has(String(e.level ?? 0)));
    }
    if (st.category === "advantage") {
      if (st.kinds.size) list = list.filter((e) => st.kinds.has(e.kind));
      if (st.group) list = list.filter((e) => this.#topGroup(e) === st.group);
      if (st.levels.size) list = list.filter((e) => (e.noDots ? [] : e.dotChoices ?? (e.dots ? [e.dots] : [1, 2, 3, 4, 5])).some((d) => st.levels.has(String(d))));
    }
    if (st.category === "loresheet") {
      if (st.loresheet) list = list.filter((e) => e.loresheet.id === st.loresheet);
      if (st.levels.size) list = list.filter((e) => st.levels.has(String(e.loresheet.level)));
    }
    if (this.actor && st.buyableOnly && (st.category === "discipline" || st.category === "advantage")) {
      list = list.filter((e) => this.offer(e)?.ok);
    }

    const discOrder = (d) => { const i = DISCIPLINE_ORDER.indexOf(d); return i < 0 ? 99 : i; };
    const byName = (a, b) => a.name.localeCompare(b.name, game.i18n.lang);
    const level = (e) => e.level ?? e.dots ?? 0;
    const sorters = {
      name: byName,
      level: (a, b) => level(a) - level(b) || byName(a, b),
      book: (a, b) => (a.bookLabel || "").localeCompare(b.bookLabel || "") || (a.page ?? 0) - (b.page ?? 0) || byName(a, b),
      group: (a, b) => {
        if (a.category === "discipline") return discOrder(a.discipline) - discOrder(b.discipline) || level(a) - level(b) || byName(a, b);
        if (a.category === "loresheet") return a.loresheet.title.localeCompare(b.loresheet.title, game.i18n.lang) || a.loresheet.level - b.loresheet.level;
        if (a.category === "bloodPotency") return level(a) - level(b);
        return this.#groupLabel(a).localeCompare(this.#groupLabel(b), game.i18n.lang) || (a.dots ?? 0) - (b.dots ?? 0) || byName(a, b);
      }
    };
    return list.sort(sorters[st.sort] ?? sorters.group);
  }

  #refreshList() {
    const box = this.#root.querySelector(".vtmcb-list");
    if (this.state.category === "traits") return (box.innerHTML = this.#traitsHTML());
    if (this.state.category === "handbooks") return (box.innerHTML = this.#handbooksHTML());
    const list = this.#visible();
    if (!list.length) {
      box.innerHTML = `<p class="vtmcb-empty">${esc(this.entries.length ? L("UI.nothing") : L("UI.noCompendium"))}</p>`;
      return;
    }
    let html = `<div class="vtmcb-count">${esc(F("UI.shown", { n: list.length }))}</div><ul class="vtmcb-rows">`;
    let last = null;
    for (const e of list) {
      const g = this.#groupLabel(e);
      if (g && g !== last) html += `<li class="vtmcb-group">${esc(g)}</li>`;
      last = g;
      html += this.#rowHTML(e);
    }
    box.innerHTML = html + "</ul>";
    box.querySelector(".selected")?.scrollIntoView({ block: "nearest" });
  }

  #rowHTML(e) {
    const sub = [];
    if (e.category === "discipline") {
      sub.push(traitLabel("discipline", e.discipline));
      if (e.kind !== "intro") sub.push(F("UI.levelN", { level: e.level }));
      else sub.push(L("Filter.about"));
      if (e.amalgam) sub.push(F("UI.amalgam", { discipline: traitLabel("discipline", e.amalgam.discipline), level: e.amalgam.level }));
    } else if (e.category === "advantage") {
      sub.push(L(`Kind.${e.kind}`));
      if (e.folderPath.length) sub.push(e.folderPath.at(-1));
    } else if (e.category === "loresheet") {
      sub.push(e.loresheet.whole ? L("Filter.wholeSheet") : e.loresheet.title);
    }
    const badges = [];
    const dotText = e.noDots ? L("UI.noDots") : e.dots ? dots(e.dots) : e.dotChoices ? `${dots(e.dotChoices[0])}–${dots(e.dotChoices.at(-1))}` : e.category === "advantage" ? "●–●●●●●" : "";
    if (dotText && e.category !== "discipline") badges.push(`<span class="vtmcb-badge dots ${e.kind === "flaw" ? "flaw" : ""}">${dotText}</span>`);
    if (e.bookLabel) badges.push(`<span class="vtmcb-badge book" data-tooltip="${esc(e.bookLabel)}${e.page ? `, ${esc(L("UI.page"))} ${e.page}` : ""}">${esc(this.#shortBook(e))}${e.page ? ` ${e.page}` : ""}</span>`);
    if (e.fallback) badges.push(`<span class="vtmcb-badge en" data-tooltip="${esc(L("UI.fallbackHint"))}">EN</span>`);

    let buy = "";
    if (this.actor) {
      const o = this.offer(e);
      if (o) {
        buy = o.ok
          ? `<button type="button" class="vtmcb-buy" data-action="add" data-uuid="${e.uuid}" data-tooltip="${esc(o.hint)}">
              <i class="fas fa-cart-plus"></i> ${o.cost ? `${o.cost} ${esc(L("XP.short"))}` : esc(L("Cost.freeShort"))}</button>`
          : `<span class="vtmcb-buy off" data-tooltip="${esc(o.reason)}"><i class="fas fa-ban"></i></span>`;
      }
    }
    const owned = this.actor && this.owned(e) ? `<i class="fas fa-check vtmcb-owned" data-tooltip="${esc(L("UI.owned"))}"></i>` : "";
    return `<li class="vtmcb-row ${this.state.selected === e.uuid ? "selected" : ""}" data-uuid="${e.uuid}" draggable="true" data-action="select">
      <img src="${esc(e.img)}" alt="">
      <div class="vtmcb-name"><span>${esc(e.name)}</span>${owned}<small>${esc(sub.join(" · "))}</small></div>
      <div class="vtmcb-badges">${badges.join("")}</div>${buy}</li>`;
  }

  #shortBook(e) {
    const b = e.book ? catalog.books[e.book] : null;
    const s = b?.short ?? e.bookLabel ?? "";
    return s.length > 14 ? s.split(/[\s:–-]+/).filter(Boolean).map((w) => w[0]).join("").toUpperCase() : s;
  }

  owned(e) {
    return this.actor.items.some((i) => i._stats?.compendiumSource === e.uuid || (i.type === e.type && i.name === e.rawName));
  }

  /* ----- XP shop ----- */

  /** What adding this entry to the cart would do: { ok, cost, hint, line } or { ok: false, reason }; null = not for sale. */
  offer(e, { dots: chosen } = {}) {
    if (!this.actor || e.purchasable === false) return null;
    const cart = getCart(this.actor);
    let line = null;
    if (e.category === "discipline") {
      if (e.kind === "intro") return null;
      if (e.kind === "ritual") line = { kind: "power", uuid: e.uuid, mode: "ritual" };
      else if (e.kind === "ceremony") line = { kind: "power", uuid: e.uuid, mode: "ceremony" };
      else if (DISCIPLINES.includes(e.discipline)) {
        const s = evaluate(this.actor, cart, this.lookup).state;
        const have = s.disciplines[e.discipline] ?? 0;
        if ((s.powerCount[e.discipline] ?? 0) < have && e.level <= have) line = { kind: "power", uuid: e.uuid, mode: "free" };
        else if ((e.discipline === "alchemy" || e.kind === "formula") && e.level <= have) line = { kind: "power", uuid: e.uuid, mode: "formula" };
        else line = { kind: "discipline", key: e.discipline, power: e.uuid };
      } else if (EXTRA_POWERS[e.discipline]) {
        line = { kind: "power", uuid: e.uuid, mode: e.discipline === "ceremonies" ? "ceremony" : "ritual" };
      } else return null;
    } else if (e.category === "advantage") {
      if (e.kind === "flaw") return { ok: false, reason: L("Err.flaw") };
      const owned = this.actor.items.find((i) => i._stats?.compendiumSource === e.uuid);
      line = { kind: "advantage", uuid: e.uuid, dots: chosen ?? e.dots ?? e.dotChoices?.[0] ?? 1, ownedId: owned?.id ?? null };
    } else if (e.category === "loresheet") {
      if (e.loresheet.whole) return null;
      line = { kind: "advantage", uuid: e.uuid, dots: e.loresheet.level || 1 };
    } else return null;

    const res = evaluate(this.actor, [...cart, line], this.lookup);
    const r = res.lines.at(-1);
    if (r.error) return { ok: false, reason: r.error };
    const hint = [r.label + (r.powerName ? `: ${r.powerName}` : ""), r.detail, r.warn].filter(Boolean).join(" — ");
    return { ok: true, cost: r.cost, hint, line, label: r.label, detail: r.detail, warn: r.warn, powerName: r.powerName };
  }

  async addLine(line) {
    const cart = getCart(this.actor);
    cart.push({ id: foundry.utils.randomID(8), ...line });
    await setCart(this.actor, cart);
  }

  #traitsHTML() {
    const actor = this.actor;
    const cart = getCart(actor);
    const res = evaluate(actor, cart, this.lookup);
    const now = evaluate(actor, [], this.lookup).state;
    const plan = res.state;
    const c = costs();
    const price = (kind, key) => {
      const r = evaluate(actor, [...cart, { kind, key }], this.lookup).lines.at(-1);
      return r.error
        ? `<span class="vtmcb-buy off" data-tooltip="${esc(r.error)}"><i class="fas fa-ban"></i></span>`
        : `<button type="button" class="vtmcb-buy" data-action="addTrait" data-kind="${kind}" data-key="${key ?? ""}" data-tooltip="${esc(r.label + " — " + r.detail)}"><i class="fas fa-plus"></i> ${r.cost} ${esc(L("XP.short"))}</button>`;
    };
    const row = (kind, key, label, have, planned, max = 5, extra = "") => `
      <li class="vtmcb-trait"><span class="label">${esc(label)}${extra}</span>${ring(have, planned, max)}${price(kind, key)}</li>`;

    let html = `<div class="vtmcb-traits">`;
    html += `<section><h3>${esc(L("Trait.attributes"))} <small>${esc(F("Cost.perLevel", { mult: c.attribute }))}</small></h3>`;
    for (const [grp, keys] of Object.entries(ATTRIBUTES)) {
      html += `<h4>${esc(L(`Trait.${grp}`))}</h4><ul>` + keys.map((k) => row("attribute", k, traitLabel("attribute", k), now.attributes[k], plan.attributes[k])).join("") + `</ul>`;
    }
    html += `</section><section><h3>${esc(L("Trait.skills"))} <small>${esc(F("Cost.perLevel", { mult: c.skill }))}</small></h3>`;
    for (const [grp, keys] of Object.entries(SKILLS)) {
      html += `<h4>${esc(L(`Trait.${grp}`))}</h4><ul>` + keys.map((k) => {
        const specs = now.specialties[k]?.length ? ` <small class="specs">(${esc(now.specialties[k].join(", "))})</small>` : "";
        return row("skill", k, traitLabel("skill", k), now.skills[k], plan.skills[k], 5, specs);
      }).join("") + `</ul>`;
    }
    html += `<h4>${esc(L("Trait.specialty"))} <small>${esc(F("Cost.flat", { cost: c.specialty }))}</small></h4>
      <div class="vtmcb-specialty">
        <select name="specialtySkill">${Object.values(SKILLS).flat().filter((k) => plan.skills[k] > 0)
          .map((k) => `<option value="${k}">${esc(traitLabel("skill", k))}</option>`).join("")}</select>
        <input type="text" name="specialtyName" placeholder="${esc(L("Trait.specialtyName"))}">
        <button type="button" data-action="addSpecialty"><i class="fas fa-plus"></i></button>
      </div></section>`;

    const key = clanKey(actor);
    const inClan = clanDisciplines(actor);
    const clanText = key && key !== "unknown" ? traitLabel("clan", key) : L("Trait.clanUnknown");
    html += `<section><h3>${esc(L("Trait.disciplines"))}
        <small>${esc(F("Trait.clanLine", { clan: clanText }))} <a data-action="editClan" data-tooltip="${esc(L("Trait.editClanHint"))}"><i class="fas fa-pen"></i></a></small></h3>
      <p class="vtmcb-hint">${esc(F("Cost.disciplines", { clan: c.clanDiscipline, other: c.otherDiscipline, caitiff: c.caitiffDiscipline }))}</p><ul>`;
    const discs = [...DISCIPLINES].sort((a, b) => (now.disciplines[b] > 0) - (now.disciplines[a] > 0) || inClan.includes(b) - inClan.includes(a));
    for (const d of discs) {
      if (d === "alchemy" && key !== "thinblood" && !now.disciplines.alchemy) continue;
      const mult = disciplineMultiplier(actor, d);
      const tag = ` <small class="${inClan.includes(d) ? "inclan" : ""}">×${mult}</small>`;
      html += row("discipline", d, traitLabel("discipline", d), now.disciplines[d], plan.disciplines[d], 5, tag);
    }
    html += `</ul><p class="vtmcb-hint">${esc(L("Trait.powerHint"))}</p>`;
    html += `<h3>${esc(L("Trait.bloodPotency"))} <small>${esc(F("Cost.perLevel", { mult: c.bloodPotency }))}</small></h3><ul>`
      + row("bloodPotency", "", L("Trait.bloodPotency"), now.bloodPotency, plan.bloodPotency, 10) + `</ul></section>`;
    return html + `</div>`;
  }

  /* ----- right column ----- */

  /** The shop card window follows the browser: same character, fresh prices after every change. */
  #refreshDetail() {
    const card = ProductCard.instance;
    if (card?.rendered && card.browser === this) card.render();
  }


  #refreshCart() {
    const box = this.#root.querySelector(".vtmcb-cart");
    this.#root.classList.toggle("vtmcb-browse", !this.actor);
    if (!this.actor) {
      box.innerHTML = `<div class="vtmcb-cart-off"><i class="fas fa-cart-shopping"></i> ${esc(L("Cart.pickActor"))}</div>`;
      box.classList.add("off");
      return;
    }
    box.classList.remove("off");
    const cart = getCart(this.actor);
    const res = evaluate(this.actor, cart, this.lookup);
    let html = `<h3><i class="fas fa-cart-shopping"></i> ${esc(L("Cart.title"))} <span>${res.total} ${esc(L("XP.short"))}</span></h3>`;
    if (!cart.length) html += `<p class="vtmcb-empty">${esc(L("Cart.empty"))}</p>`;
    else {
      html += `<ol class="vtmcb-lines">` + res.lines.map((l, i) => {
        let extra = "";
        if (l.kind === "discipline") {
          const before = evaluate(this.actor, cart.slice(0, i), this.lookup).state;
          const level = Math.min(5, (before.disciplines[l.key] ?? 0) + 1);
          const options = this.entries.filter((e) => e.category === "discipline" && e.kind !== "intro" && e.discipline === l.key && e.level <= level
            && (e.uuid === l.power || !(before.powerUuids.has(e.uuid) || before.powerNames.has(e.rawName))))
            .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name, game.i18n.lang));
          // Powers whose Amalgam the character lacks stay listed, marked, so the player knows they exist.
          const lacks = (e) => e.amalgam && (before.disciplines[e.amalgam.discipline] ?? 0) < e.amalgam.level;
          extra = `<select name="linePower" data-line="${l.id}"><option value="">${esc(L("Cart.choosePower"))}</option>
            ${options.map((e) => `<option value="${e.uuid}" ${e.uuid === l.power ? "selected" : ""}>${e.level}. ${esc(e.name)}${lacks(e)
              ? ` ⚠ ${esc(F("UI.amalgam", { discipline: traitLabel("discipline", e.amalgam.discipline), level: e.amalgam.level }))}` : ""}</option>`).join("")}</select>`;
        }
        if (l.kind === "advantage") {
          const e = this.lookup(l.uuid);
          if (e?.variableDots) {
            extra = `<select name="lineDots" data-line="${l.id}">${(e.dotChoices ?? [1, 2, 3, 4, 5]).map((d) =>
              `<option value="${d}" ${d === l.dots ? "selected" : ""}>${dots(d)}</option>`).join("")}</select>`;
          } else extra = `<span class="vtmcb-dots-text">${dots(l.dots)}</span>`;
          if (l.ownedId) extra += ` <small>${esc(L("Cart.raiseOwned"))}</small>`;
        }
        return `<li class="${l.error ? "error" : ""}" data-line="${l.id}">
          <div class="row1"><span class="label">${esc(l.label)}${l.kind === "discipline" && !l.power ? "" : ""}</span>
            <span class="cost">${l.error ? "—" : l.cost ? `${l.cost}` : esc(L("Cost.freeShort"))}</span>
            <a data-action="moveLine" data-line="${l.id}" data-dir="-1" data-tooltip="${esc(L("Cart.up"))}"><i class="fas fa-chevron-up"></i></a>
            <a data-action="removeLine" data-line="${l.id}" data-tooltip="${esc(L("Cart.remove"))}"><i class="fas fa-xmark"></i></a></div>
          <div class="row2">${esc(l.detail)} ${extra}</div>
          ${l.error ? `<div class="err"><i class="fas fa-circle-exclamation"></i> ${esc(l.error)}</div>` : ""}
          ${l.warn ? `<div class="warn"><i class="fas fa-triangle-exclamation"></i> ${esc(l.warn)}</div>` : ""}
        </li>`;
      }).join("") + `</ol>`;
    }
    const blocked = res.after < 0 && !game.settings.get(MODULE_ID, "allowDebt");
    html += `<footer>
      <div class="sum"><span>${esc(L("XP.available"))} <b>${res.available}</b></span><span>${esc(L("XP.cart"))} <b>${res.total}</b></span>
        <span class="${res.after < 0 ? "neg" : ""}">${esc(L("XP.after"))} <b>${res.after}</b></span></div>
      ${blocked ? `<p class="err">${esc(L("Cart.notEnough"))}</p>` : ""}
      ${res.errors ? `<p class="err">${esc(F("Cart.hasErrors", { n: res.errors }))}</p>` : ""}
      <div class="buttons">
        <button type="button" data-action="clearCart" ${cart.length ? "" : "disabled"}><i class="fas fa-trash"></i> ${esc(L("Cart.clear"))}</button>
        <button type="button" class="primary" data-action="checkout" ${cart.length && !blocked && res.lines.some((l) => !l.error) ? "" : "disabled"}>
          <i class="fas fa-check"></i> ${esc(L("Cart.checkout"))}</button>
      </div></footer>`;
    box.innerHTML = html;
  }

  /* ---------------------------------------- events ---------------------------------------- */

  async #onChange(ev) {
    const el = ev.target;
    const st = this.state;
    switch (el.name) {
      case "inDescriptions": st.inDescriptions = el.checked; this.#refreshNav(); this.#refreshList(); break;
      case "showEN": st.showEN = el.checked; this.#refreshNav(); this.#refreshList(); break;
      case "buyableOnly": st.buyableOnly = el.checked; this.#refreshList(); break;
      case "discipline": st.discipline = el.value; this.#refreshList(); break;
      case "group": st.group = el.value; this.#refreshList(); break;
      case "loresheet": st.loresheet = el.value; this.#refreshList(); break;
      case "sort": st.sort = el.value; this.#refreshList(); break;
      case "actor": {
        this.actor = game.actors.get(el.value) ?? null;
        if (this.actor && st.category !== "traits") st.category = st.category || "traits";
        this.#refreshAll();
        break;
      }
      case "linePower":
      case "lineDots": {
        const cart = getCart(this.actor);
        const line = cart.find((l) => l.id === el.dataset.line);
        if (!line) return;
        if (el.name === "linePower") line.power = el.value || null;
        else line.dots = Number(el.value) || 1;
        await setCart(this.actor, cart);
        break;
      }
    }
  }

  static #onCategory(event, target) {
    const st = this.state;
    if (st.category === target.dataset.category) return;
    st.category = target.dataset.category;
    st.levels = new Set(); st.kinds = new Set(); st.group = ""; st.books = new Set();
    this.#refreshNav();
    this.#refreshList();
  }

  static #onSelect(event, target) {
    if (event.target.closest("button, a, select, input")) return;
    this.state.selected = target.dataset.uuid;
    this.#root.querySelectorAll(".vtmcb-row.selected").forEach((r) => r.classList.remove("selected"));
    target.classList.add("selected");
    ProductCard.show(this, target.dataset.uuid);
  }

  static #onChip(event, target) {
    const set = this.state[target.dataset.chip];
    const v = target.dataset.value;
    if (set.has(v)) set.delete(v); else set.add(v);
    this.#refreshNav();
    this.#refreshList();
  }

  static async #onLang(event, target) {
    if (this.state.lang === target.dataset.lang) return;
    this.state.lang = target.dataset.lang;
    this.state.selected = null;
    this.state.books = new Set();
    await this.#loadEntries();
    this.#refreshAll();
  }

  static async #onAdd(event, target) {
    const e = this.lookup(target.dataset.uuid);
    const o = e && this.offer(e);
    if (!o?.ok) return;
    await this.addLine(o.line);
  }

  static async #onAddTrait(event, target) {
    const { kind, key } = target.dataset;
    await this.addLine(kind === "bloodPotency" ? { kind } : { kind, key });
  }

  static async #onAddSpecialty(event, target) {
    const box = this.#root.querySelector(".vtmcb-specialty");
    const skill = box?.querySelector("[name=specialtySkill]")?.value;
    const name = box?.querySelector("[name=specialtyName]")?.value?.trim();
    if (!skill) return;
    if (!name) return ui.notifications.warn(L("Err.specialtyName"));
    await this.addLine({ kind: "specialty", skill, name });
  }

  static async #onRemoveLine(event, target) {
    await setCart(this.actor, getCart(this.actor).filter((l) => l.id !== target.dataset.line));
  }

  static async #onMoveLine(event, target) {
    const cart = getCart(this.actor);
    const i = cart.findIndex((l) => l.id === target.dataset.line);
    if (i <= 0) return;
    [cart[i - 1], cart[i]] = [cart[i], cart[i - 1]];
    await setCart(this.actor, cart);
  }

  static async #onClearCart() {
    const ok = await DialogV2.confirm({ window: { title: L("Cart.clear") }, content: `<p>${esc(L("Cart.clearConfirm"))}</p>` });
    if (ok) await setCart(this.actor, []);
  }

  static async #onCheckout() {
    const actor = this.actor;
    const cart = getCart(actor);
    const res = evaluate(actor, cart, this.lookup);
    const valid = res.lines.filter((l) => !l.error);
    if (!valid.length) return;
    const rows = valid.map((l) => `<li>${esc(l.label)}${l.powerName ? `: ${esc(l.powerName)}` : ""}${l.kind === "advantage" ? ` ${dots(l.dots)}` : ""} <b>${l.cost} ${esc(L("XP.short"))}</b></li>`).join("");
    const skipped = res.errors ? `<p class="vtmcb-warn">${esc(F("Cart.skipped", { n: res.errors }))}</p>` : "";
    const ok = await DialogV2.confirm({
      window: { title: F("Cart.confirmTitle", { name: actor.name }) },
      classes: ["vtmcb-confirm"],
      content: `<p>${esc(L("Cart.confirmText"))}</p><ul>${rows}</ul>${skipped}
        <p>${esc(L("XP.cart"))} <b>${res.total}</b> · ${esc(L("XP.after"))} <b>${res.after}</b></p>`,
      yes: { label: L("Cart.checkout"), icon: "fas fa-check" }
    });
    if (!ok) return;
    try {
      const done = await checkout(actor, cart, this.lookup);
      if (done) ui.notifications.info(F("Cart.done", { n: done.bought, xp: done.spent, name: actor.name }));
    } catch (err) {
      console.error(`${MODULE_ID} |`, err);
      ui.notifications.error(F("Cart.failed", { error: err.message }));
    }
  }

  static async #onOpenSheet(event, target) {
    const doc = await fromUuid(target.dataset.uuid);
    doc?.sheet?.render(true);
  }

  static #onOpenWizard() {
    game.modules.get(WIZARD)?.api?.open?.(this.actor);
  }

  /** Handbooks from maxicze-vtm5e-zasoby: the view language first (shared books in both), then the others. */
  #books() {
    const lang = this.state.lang;
    const words = norm(this.state.search).split(/\s+/).filter(Boolean);
    return Object.entries(this.handbookData ?? catalog.books)
      .filter(([, b]) => words.every((w) => norm(`${b.title} ${b.short}`).includes(w)))
      .sort(([, a], [, b]) => ((a.lang !== lang && !a.shared) - (b.lang !== lang && !b.shared)) || a.title.localeCompare(b.title));
  }

  #handbooksHTML() {
    const books = this.#books();
    if (!books.length) return `<p class="vtmcb-empty">${esc(L("UI.nothing"))}</p>`;
    return `<p class="vtmcb-hint vtmcb-books-hint">${esc(L("Books.hint"))}</p><ul class="vtmcb-rows vtmcb-booklist">` + books.map(([id, b]) => `
      <li class="vtmcb-row vtmcb-book" data-book="${esc(id)}">
        <span class="vtmcb-badge ${b.lang === "en" ? "en" : ""}">${esc((b.lang ?? "").toUpperCase())}</span>
        <div class="vtmcb-name"><a data-action="openBook" data-tooltip="${esc(L("Books.resume"))}">${esc(b.title)}</a><small>${esc(b.short ?? "")}</small></div>
        <input type="number" min="1" step="1" name="bookPage" placeholder="${esc(L("Books.page"))}">
        <button type="button" class="vtmcb-buy" data-action="goToPage" data-tooltip="${esc(L("Books.goTo"))}"><i class="fas fa-arrow-right"></i></button>
      </li>`).join("") + "</ul>";
  }

  /** A book with a PDF opens in the Zasoby viewer; a book known only from its journal opens the journal. */
  static async #openBook(id, pdfPage) {
    const b = this.handbookData?.[id];
    const api = game.modules.get(ZASOBY)?.api;
    if (catalog.books[id] && api?.open) return api.open(id, pdfPage);
    const uuid = b?.journals?.[this.state.lang] ?? Object.values(b?.journals ?? {})[0];
    if (uuid) (await fromUuid(uuid))?.sheet?.render(true);
  }

  static #onOpenBook(event, target) {
    CompendiumBrowser.#openBook.call(this, target.closest("[data-book]").dataset.book, null);
  }

  /** Page number as printed in the book; the offset turns it into the PDF page. */
  static #onGoToPage(event, target) {
    const row = target.closest("[data-book]");
    const id = row.dataset.book;
    const n = parseInt(row.querySelector("[name=bookPage]").value, 10);
    if (!Number.isFinite(n) || n < 1) return CompendiumBrowser.#openBook.call(this, id, null);
    CompendiumBrowser.#openBook.call(this, id, n + (catalog.books[id]?.offset ?? 0));
  }

  static #onResetFilters() {
    Object.assign(this.state, { search: "", inDescriptions: false, books: new Set(), kinds: new Set(), levels: new Set(),
      discipline: "", group: "", loresheet: "", sort: "group", buyableOnly: false, showEN: true });
    this.#refreshAll();
  }

  /** Which Disciplines are in-clan for this character (for clans the shop does not know, or house rules). */
  static async #onEditClan() {
    const actor = this.actor;
    if (!actor) return;
    const current = clanDisciplines(actor);
    const own = Array.isArray(actor.getFlag(MODULE_ID, "clanDisciplines"));
    const key = clanKey(actor);
    const content = `<p>${esc(L("ClanDlg.hint"))}</p>
      <div class="vtmcb-clan-grid">${DISCIPLINES.map((d) => `<label><input type="checkbox" name="d" value="${d}" ${current.includes(d) ? "checked" : ""}> ${esc(traitLabel("discipline", d))}</label>`).join("")}</div>
      ${key && CLAN_DISCIPLINES[key] ? `<p class="vtmcb-hint">${esc(F("ClanDlg.default", { clan: traitLabel("clan", key) }))}</p>` : ""}`;
    const result = await DialogV2.wait({
      window: { title: F("ClanDlg.title", { name: actor.name }) },
      classes: ["vtmcb-confirm"],
      content,
      buttons: [
        { action: "save", label: L("ClanDlg.save"), icon: "fas fa-check", default: true,
          callback: (ev, button) => [...button.form.querySelectorAll("[name=d]:checked")].map((i) => i.value) },
        ...(own ? [{ action: "reset", label: L("ClanDlg.reset"), icon: "fas fa-rotate-left", callback: () => "reset" }] : []),
        { action: "cancel", label: L("ClanDlg.cancel"), icon: "fas fa-times" }
      ]
    });
    if (Array.isArray(result)) await actor.setFlag(MODULE_ID, "clanDisciplines", result);
    else if (result === "reset") await actor.unsetFlag(MODULE_ID, "clanDisciplines");
  }
}
