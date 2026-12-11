/**
 * Compendium browser / XP shop window.
 * Without a character it only browses. With one (picked in the header, or opened from the sheet's
 * Experience tab) every entry gets a price and a cart button, and the "Traits" tab sells dots.
 */
import { MODULE_ID, ZASOBY, WIZARD, ATTRIBUTES, SKILLS, DISCIPLINES, EXTRA_POWERS, norm, costs,
  clanKey, clanDisciplines, disciplineMultiplier, thinBloodDisciplines, CLAN_DISCIPLINES } from "./rules.js";
import { catalog, DISCIPLINE_ORDER, isSheet } from "./catalog.js";
import { getCart, setCart, evaluate, checkout, requirementWarning, INGRAINED_RANKS } from "./cart.js";
import { L, F, esc, traitLabel } from "./i18n.js";
import { ProductCard } from "./product.js";

const { ApplicationV2, DialogV2 } = foundry.applications.api;
/** Categories sold in the shop (filters "available" / "affordable" apply to them). */
const SHOP_CATEGORIES = new Set(["discipline", "advantage", "loresheet", "bloodline"]);
/** The Advantages category is shown as three tabs: Merits, Backgrounds and Flaws ("advantage:merit" …). */
const ADV_KINDS = ["merit", "background", "flaw"];
/** Order of the categories in the search results over everything ("all"). */
const ALL_ORDER = ["clan", "discipline", "predator", "bloodPotency", "advantage:merit", "advantage:background", "advantage:flaw", "loresheet", "bloodline"];
const navOf = (e) => (e.category === "advantage" ? `advantage:${e.kind}` : e.category);
const catRank = (e) => { const i = ALL_ORDER.indexOf(navOf(e)); return i < 0 ? 99 : i; };
const catLabel = (c) => { const { kind } = navKey(c); return kind ? L(`Kind.${kind}`) : L(`Cat.${c}`); };
const navKey = (c) => (c.startsWith("advantage:") ? { category: "advantage", kind: c.slice(10) } : { category: c, kind: null });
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
      goToPage: CompendiumBrowser.#onGoToPage,
      setView: CompendiumBrowser.#onSetView,
      toggleCart: CompendiumBrowser.#onToggleCart,
      dropFilter: CompendiumBrowser.#onDropFilter,
      toggleSheet: CompendiumBrowser.#onToggleSheet,
      toggleCatMenu: CompendiumBrowser.#onToggleCatMenu
    }
  };

  /** Open (or bring forward) the single browser window. */
  static open({ actor = null, category = null, discipline = null } = {}) {
    const app = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id) ?? new this();
    if (actor !== undefined) app.actor = actor;
    if (category) {
      const nk = navKey(category);
      app.state.category = nk.category;
      if (nk.category === "advantage") app.state.kinds = new Set([nk.kind ?? "merit"]);
    }
    else if (actor) app.state.category = "traits";
    if (discipline) app.state.disciplines = new Set([discipline]);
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
    // Every filter can be ticked and unticked on its own (several at once), like in an online store.
    cats: new Set(),
    disciplines: new Set(),
    groups: new Set(),
    sheetIds: new Set(),
    sort: "group",
    buyableOnly: false,
    affordableOnly: false,
    openSheets: new Set(),
    selected: null,
    view: localStorage.getItem("vtmcb.view") === "list" ? "list" : "grid",
    cartOpen: true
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
          <div class="vtmcb-catmenu-wrap">
            <button type="button" class="vtmcb-catmenu-btn" data-action="toggleCatMenu"><i class="fas fa-bars"></i>
              <span>${esc(L("UI.categories"))}</span><i class="fas fa-chevron-down caret"></i></button>
            <nav class="vtmcb-catmenu" hidden></nav>
          </div>
          <div class="vtmcb-searchbox">
            <input type="search" name="search" placeholder="${esc(L("UI.search"))}" autocomplete="off">
            <label class="vtmcb-check" data-tooltip="${esc(L("UI.inDescriptionsHint"))}"><input type="checkbox" name="inDescriptions"> ${esc(L("UI.inDescriptions"))}</label>
            <span class="go"><i class="fas fa-search"></i></span>
          </div>
          <div class="vtmcb-lang"></div>
          <div class="vtmcb-account"><i class="fas fa-user"></i><select name="actor"></select></div>
          <div class="vtmcb-xp"></div>
          <button type="button" class="vtmcb-cartbtn" data-action="toggleCart" data-tooltip="${esc(L("Cart.toggle"))}"></button>
        </header>
        <div class="vtmcb-banner"></div>
        <div class="vtmcb-body">
          <aside class="vtmcb-nav"></aside>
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
        timer = setTimeout(() => { this.#setSearch(el.value); this.#refreshNav(); this.#refreshList(); }, 150);
      }
    });
    // The category menu closes on a click elsewhere or Escape.
    root.addEventListener("pointerdown", (ev) => {
      if (!ev.target.closest(".vtmcb-catmenu-wrap")) this.#toggleCatMenu(false);
    });
    root.addEventListener("keydown", (ev) => { if (ev.key === "Escape") this.#toggleCatMenu(false); });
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
      // Entries by rule id (a required power is named by its rule id), own language first.
      this.byRule = new Map();
      for (const e of this.entries) for (const k of e.keys ?? []) if (k.startsWith("rule:") && !this.byRule.has(k.slice(5))) this.byRule.set(k.slice(5), e);
      this.lookup.byRule = (rule) => this.byRule.get(rule) ?? null;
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
    const cartBtn = r.querySelector(".vtmcb-cartbtn");
    r.classList.toggle("vtmcb-browse", !this.actor);
    r.classList.toggle("vtmcb-cart-hidden", !!this.actor && !this.state.cartOpen);
    if (!this.actor) {
      xp.innerHTML = "";
      banner.innerHTML = "";
      cartBtn.innerHTML = "";
      return;
    }
    const cart = getCart(this.actor);
    const res = evaluate(this.actor, cart, this.lookup);
    xp.innerHTML = `<i class="fas fa-wallet"></i>
      <div data-tooltip="${esc(L("XP.availableHint"))}"><small>${esc(L("XP.wallet"))}</small><b>${res.available} ${esc(L("XP.short"))}</b></div>`;
    cartBtn.classList.toggle("active", this.state.cartOpen);
    cartBtn.innerHTML = `<span class="icon"><i class="fas fa-cart-shopping"></i>${cart.length ? `<span class="n">${cart.length}</span>` : ""}</span>
      <div><small>${esc(L("Cart.title"))}</small><b class="${res.after < 0 ? "neg" : ""}">${res.total} ${esc(L("XP.short"))}</b></div>`;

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
    const cats = ["clan", "discipline", "predator", "bloodPotency", ...ADV_KINDS.map((k) => `advantage:${k}`), "sheets"];
    if (Object.keys(this.handbookData ?? catalog.books).length) cats.push("handbooks");
    return this.actor ? ["traits", ...cats] : cats;
  }

  #baseMatch(e) {
    const st = this.state;
    if (!st.showEN && e.fallback) return false;
    if (e.parentClan) return false; // Banes show on their clan's card
    const words = norm(st.search).split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    return words.every((w) => e.search.includes(w) || (st.inDescriptions && this.#descText(e).includes(w)));
  }

  /** Is the entry in the open category? "all" = search results over every shop / browser category. */
  #inCategory(e) {
    const st = this.state;
    if (st.category !== "all") return e.category === st.category;
    return st.cats.size ? st.cats.has(navOf(e)) : ALL_ORDER.includes(navOf(e));
  }

  /** The ticked categories as menu keys ("clan", "advantage:merit", …); empty = all of them. */
  #selectedCats() {
    const st = this.state;
    if (st.category === "all") return new Set(st.cats);
    if (st.category === "advantage") return new Set((st.kinds.size ? [...st.kinds] : ADV_KINDS).map((k) => `advantage:${k}`));
    return new Set([st.category]);
  }

  /**
   * Show the ticked categories. One category (or only Advantage kinds) keeps its own filters
   * (Discipline, level, group, Loresheet); several at once show the shared ones (source, availability).
   */
  #applyCats(set) {
    const st = this.state;
    const keys = ALL_ORDER.filter((k) => set.has(k));
    const before = st.category;
    if (keys.length && keys.every((k) => k.startsWith("advantage:"))) {
      st.category = "advantage";
      st.kinds = new Set(keys.map((k) => k.slice(10)));
      st.cats = new Set();
    } else if (keys.length === 1) {
      st.category = keys[0];
      st.kinds = new Set();
      st.cats = new Set();
    } else {
      st.category = "all";
      st.kinds = new Set();
      st.cats = new Set(keys);
    }
    if (isSheet({ category: st.category })) st.sheetTab = st.category;
    if (st.category !== before) st.levels = new Set();
    if (st.category !== "discipline") st.disciplines = new Set();
    if (st.category !== "advantage") st.groups = new Set();
    if (!isSheet({ category: st.category })) st.sheetIds = new Set();
  }

  /**
   * The search is general, like in an online store: starting a search shows results from every category,
   * clearing it goes back to what was open before (unless categories were ticked in the meantime).
   */
  #setSearch(value) {
    const st = this.state;
    const was = st.search.trim(), now = String(value ?? "").trim();
    st.search = value ?? "";
    if (now && !was) {
      st.prevView = { category: st.category, kinds: new Set(st.kinds), cats: new Set(st.cats) };
      this.#applyCats(new Set());
    } else if (!now && was && st.category === "all" && !st.cats.size) {
      const p = st.prevView;
      if (p) Object.assign(st, { category: p.category, kinds: p.kinds, cats: p.cats });
      else st.category = this.actor ? "traits" : "discipline";
    }
  }

  #toggleCatMenu(open) {
    const menu = this.#root?.querySelector(".vtmcb-catmenu");
    if (!menu) return;
    const show = open ?? menu.hidden;
    menu.hidden = !show;
    this.#root.querySelector(".vtmcb-catmenu-btn")?.classList.toggle("active", show);
  }

  static #onToggleCatMenu() {
    this.#toggleCatMenu();
  }

  #descText(e) {
    if (!this.#descCache.has(e.uuid)) this.#descCache.set(e.uuid, norm(e.description.replace(/<[^>]+>/g, " ")));
    return this.#descCache.get(e.uuid);
  }

  #refreshNav() {
    const st = this.state;
    const counts = {};
    for (const e of this.entries) {
      if (!this.#baseMatch(e)) continue;
      const k = e.category === "advantage" ? `advantage:${e.kind}` : e.category;
      counts[k] = (counts[k] ?? 0) + 1;
    }
    const icons = { traits: "fa-sliders", clan: "fa-users", discipline: "fa-hand-sparkles", predator: "fa-paw",
      bloodPotency: "fa-droplet", "advantage:merit": "fa-star", "advantage:background": "fa-house-chimney",
      "advantage:flaw": "fa-heart-crack", sheets: "fa-scroll", handbooks: "fa-book-open" };
    counts.handbooks = this.#books().length;
    counts.sheets = (counts.loresheet ?? 0) + (counts.bloodline ?? 0);
    const isActive = (c) => {
      if (c === "sheets") return false; // its two sub-entries show which one is open
      if (c === "all") return st.category === "all";
      const { category, kind } = navKey(c);
      return st.category === category && (!kind || (st.kinds.size === 1 && st.kinds.has(kind)));
    };
    const link = (c, icon, cls = "") => `
      <a data-action="category" data-category="${c}" class="${isActive(c) ? "active" : ""} ${cls}">
        <i class="fas ${icon}"></i><span>${esc(c === "all" ? L("Cat.all") : catLabel(c))}</span>${c === "traits" ? "" : `<span class="count">${counts[c] ?? 0}</span>`}</a>`;
    counts.all = Object.entries(counts).filter(([k]) => ALL_ORDER.includes(k)).reduce((s, [, n]) => s + n, 0);
    let menu = st.search.trim() ? link("all", "fa-magnifying-glass") : "";
    for (const c of this.#categories()) {
      menu += link(c, icons[c], c === "traits" ? "traits" : "");
      if (c === "sheets") menu += link("loresheet", "fa-scroll", "sub") + link("bloodline", "fa-dna", "sub");
    }
    this.#root.querySelector(".vtmcb-catmenu").innerHTML = menu;

    const noFilters = st.category === "traits" || st.category === "handbooks";
    this.#root.classList.toggle("vtmcb-nofilters", noFilters);
    this.#root.querySelector(".vtmcb-nav").innerHTML = noFilters ? "" : this.#filtersHTML();
  }

  #chips(name, values, labelFn, set, countFn = null) {
    return `<div class="vtmcb-chips">` + values.map((v) => {
      const n = countFn ? countFn(v) : null;
      return `<button type="button" data-action="chip" data-chip="${name}" data-value="${esc(v)}" class="${set.has(String(v)) ? "active" : ""} ${n === 0 ? "empty" : ""}">${esc(labelFn(v))}${n != null ? `<span class="n">${n}</span>` : ""}</button>`;
    }).join("") + `</div>`;
  }

  /** A list of check boxes, each ticked / unticked on its own; items are [value, label, count]. */
  #checks(name, items, set) {
    return `<ul class="vtmcb-checks">${items.map(([v, label, n]) => {
      const on = set.has(v);
      return `<li><a data-action="chip" data-chip="${name}" data-value="${esc(v)}" class="${on ? "active" : ""} ${n === 0 && !on ? "empty" : ""}">
        <i class="far ${on ? "fa-square-check" : "fa-square"}"></i> ${esc(label)}<span class="n">${n}</span></a></li>`;
    }).join("")}</ul>`;
  }

  #fgroup(title, body) {
    return `<section class="vtmcb-fgroup"><h4>${esc(title)}</h4>${body}</section>`;
  }

  #filtersHTML() {
    const st = this.state;
    const inCat = this.entries.filter((e) => this.#inCategory(e) && this.#baseMatch(e)
      && (st.category !== "advantage" || !st.kinds.size || st.kinds.has(e.kind)));
    let html = `<div class="vtmcb-filters"><h3><i class="fas fa-sliders"></i> ${esc(L("Filter.title"))}</h3>`;
    // Categories: each one ticked or unticked on its own (e.g. Merits and Flaws together); none ticked = all.
    {
      const n = {};
      for (const e of this.entries) if (ALL_ORDER.includes(navOf(e)) && this.#baseMatch(e)) n[navOf(e)] = (n[navOf(e)] ?? 0) + 1;
      const sel = st.category === "all" ? st.cats : this.#selectedCats();
      html += this.#fgroup(L("Filter.category"), this.#checks("cat", ALL_ORDER.map((c) => [c, catLabel(c), n[c] ?? 0]), sel));
    }
    if (this.actor && (SHOP_CATEGORIES.has(st.category) || st.category === "all")) {
      html += `<div class="vtmcb-switches">
        <label class="vtmcb-check vtmcb-switch"><input type="checkbox" name="buyableOnly" ${st.buyableOnly ? "checked" : ""}> ${esc(L("Filter.buyable"))}</label>
        <label class="vtmcb-check vtmcb-switch"><input type="checkbox" name="affordableOnly" ${st.affordableOnly ? "checked" : ""}> ${esc(L("Filter.affordable"))}</label>
      </div>`;
    }

    if (st.category === "discipline") {
      const present = new Set(inCat.map((e) => e.discipline));
      const discs = DISCIPLINE_ORDER.filter((d) => present.has(d)).concat([...present].filter((d) => d && !DISCIPLINE_ORDER.includes(d)));
      html += this.#fgroup(L("Filter.discipline"), this.#checks("disciplines",
        discs.map((d) => [d, traitLabel("discipline", d), inCat.filter((e) => e.discipline === d).length]), st.disciplines));
      const pool = st.disciplines.size ? inCat.filter((e) => st.disciplines.has(e.discipline)) : inCat;
      html += this.#fgroup(L("Filter.level"), this.#chips("levels", [0, 1, 2, 3, 4, 5], (v) => (v === 0 ? L("Filter.about") : String(v)), st.levels,
        (v) => pool.filter((e) => (e.level ?? 0) === v).length));
    }
    if (st.category === "advantage") {
      const groups = [...new Set(inCat.map((e) => this.#topGroup(e)).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, game.i18n.lang));
      html += this.#fgroup(L("Filter.group"), this.#checks("groups",
        groups.map((g) => [g, g, inCat.filter((e) => this.#topGroup(e) === g).length]), st.groups));
      html += this.#fgroup(L("Filter.dots"), this.#chips("levels", [1, 2, 3, 4, 5], (v) => dots(v), st.levels));
    }
    if (isSheet({ category: st.category })) {
      const sheets = [...new Map(inCat.map((e) => [e.loresheet.id, e.loresheet.title])).entries()]
        .sort((a, b) => a[1].localeCompare(b[1], game.i18n.lang));
      html += this.#fgroup(L(st.category === "bloodline" ? "Filter.bloodline" : "Filter.loresheet"), this.#checks("sheetIds",
        sheets.map(([id, t]) => [id, t, inCat.filter((e) => e.loresheet.id === id && !e.loresheet.whole).length]), st.sheetIds));
      html += this.#fgroup(L("Filter.level"), this.#chips("levels", [0, 1, 2, 3, 4, 5], (v) => (v === 0 ? L("Filter.wholeSheet") : dots(v)), st.levels));
    }

    const books = [...new Map(inCat.map((e) => [e.book ?? e.bookLabel, e.bookLabel || e.book])).entries()].filter(([k]) => k);
    if (books.length > 1) {
      html += this.#fgroup(L("Filter.book"), this.#checks("books",
        books.map(([k, label]) => [k, label, inCat.filter((e) => (e.book ?? e.bookLabel) === k).length]), st.books));
    }
    if (this.state.lang === "pl" && inCat.some((e) => e.fallback)) {
      html += `<label class="vtmcb-check vtmcb-switch" data-tooltip="${esc(L("Filter.showENHint"))}"><input type="checkbox" name="showEN" ${st.showEN ? "checked" : ""}> ${esc(L("Filter.showEN"))}</label>`;
    }
    html += `<button type="button" class="vtmcb-reset" data-action="resetFilters"><i class="fas fa-filter-circle-xmark"></i> ${esc(L("Filter.reset"))}</button>
    </div>`;
    return html;
  }

  /** Toolbar over the list: what is shown, active filters as removable chips, sorting and the grid / list switch. */
  #toolbarHTML(n) {
    const st = this.state;
    const active = [];
    if (st.search) active.push(["search", "", `„${st.search}”`]);
    const sel = [...this.#selectedCats()];
    const multi = st.category === "all" ? sel.length > 0 : sel.length > 1 && st.kinds.size > 0;
    if (multi) for (const c of sel) active.push(["cat", c, catLabel(c)]);
    for (const v of st.disciplines) active.push(["disciplines", v, traitLabel("discipline", v)]);
    for (const v of st.levels) active.push(["levels", v, st.category === "advantage" ? dots(+v) : v === "0" ? L("Filter.about") : `${L("Filter.level")} ${v}`]);
    if (st.category !== "advantage") for (const v of st.kinds) active.push(["kinds", v, L(`Kind.${v}`)]);
    for (const v of st.groups) active.push(["groups", v, v]);
    for (const v of st.sheetIds) active.push(["sheetIds", v, this.entries.find((e) => e.loresheet?.id === v)?.loresheet.title ?? v]);
    for (const v of st.books) active.push(["books", v, this.entries.find((e) => (e.book ?? e.bookLabel) === v)?.bookLabel || v]);
    if (st.buyableOnly && this.actor) active.push(["buyableOnly", "", L("Filter.buyable")]);
    if (st.affordableOnly && this.actor) active.push(["affordableOnly", "", L("Filter.affordable")]);
    const list = st.category !== "traits" && st.category !== "handbooks";
    return `<div class="vtmcb-toolbar">
      <h2>${esc(multi && sel.length <= 3 ? sel.map(catLabel).join(" + ")
        : st.category === "all" ? (sel.length ? L("Cat.several") : st.search.trim() ? L("Cat.all") : L("Cat.everything"))
        : st.category === "advantage" && st.kinds.size === 1 ? L(`Kind.${[...st.kinds][0]}`) : isSheet({ category: st.category }) ? L("Cat.sheets") : L(`Cat.${st.category}`))}${list ? ` <small>${esc(F("UI.results", { n }))}</small>` : ""}</h2>
      ${isSheet({ category: st.category }) ? this.#sheetTabsHTML() : ""}
      ${list ? `<div class="tools">
        <label>${esc(L("Filter.sort"))} <select name="sort">${["group", "name", "level", "book"].map((s) =>
          `<option value="${s}" ${st.sort === s ? "selected" : ""}>${esc(L(`Sort.${s}`))}</option>`).join("")}</select></label>
        <div class="vtmcb-viewswitch">${[["grid", "fa-grip"], ["list", "fa-list"]].map(([v, icon]) =>
          `<button type="button" data-action="setView" data-view="${v}" class="${st.view === v ? "active" : ""}" data-tooltip="${esc(L(`UI.view.${v}`))}"><i class="fas ${icon}"></i></button>`).join("")}</div>
      </div>` : ""}
      ${active.length ? `<div class="vtmcb-active">${active.map(([k, v, label]) =>
        `<a data-action="dropFilter" data-key="${k}" data-value="${esc(v)}">${esc(label)} <i class="fas fa-xmark"></i></a>`).join("")}
        <a class="clear" data-action="resetFilters">${esc(L("Filter.clearAll"))}</a></div>` : ""}
    </div>`;
  }

  /* ----- middle column ----- */

  /** Group for the "Group" filter: the whole path ("Zaplecze / Zasoby"), so the list can be narrowed to one group. */
  #topGroup(e) {
    if (e.group) return e.group;
    return e.folderPath.join(" / ");
  }

  #groupLabel(e) {
    if (this.state.category === "all" && this.state.sort === "group") {
      const inner = this.#innerGroupLabel(e);
      return [catLabel(navOf(e)), isSheet(e) ? "" : inner].filter(Boolean).join(" › ");
    }
    return this.#innerGroupLabel(e);
  }

  #innerGroupLabel(e) {
    switch (this.state.sort) {
      case "name": return "";
      case "book": return e.bookLabel || L("UI.noBook");
      case "level":
        if (e.category === "advantage" || isSheet(e)) return e.dots ? dots(e.dots) : L("UI.variable");
        return e.level != null ? F("UI.levelN", { level: e.level }) : "";
      default:
        if (e.category === "discipline") {
          const d = traitLabel("discipline", e.discipline);
          return e.kind === "intro" ? d : `${d} · ${F("UI.levelN", { level: e.level })}`;
        }
        if (e.category === "advantage") return e.group ?? (e.folderPath.join(" / ") || L(`Kind.${e.kind}`));
        if (isSheet(e)) return e.loresheet.title;
        // Alternative Banes (Players Guide) sit after the Clans, under their own header.
        if (e.kind === "baneVariant" || e.kind === "bane") return L("UI.baneVariants");
        return "";
    }
  }

  #visible() {
    const st = this.state;
    let list = this.entries.filter((e) => this.#inCategory(e) && this.#baseMatch(e));
    if (st.books.size) list = list.filter((e) => st.books.has(e.book ?? e.bookLabel));
    if (st.category === "discipline") {
      if (st.disciplines.size) list = list.filter((e) => st.disciplines.has(e.discipline));
      if (st.levels.size) list = list.filter((e) => st.levels.has(String(e.level ?? 0)));
    }
    if (st.category === "advantage") {
      if (st.kinds.size) list = list.filter((e) => st.kinds.has(e.kind));
      if (st.groups.size) list = list.filter((e) => st.groups.has(this.#topGroup(e)));
      if (st.levels.size) list = list.filter((e) => (e.noDots ? [] : e.dotChoices ?? (e.dots ? [e.dots] : [1, 2, 3, 4, 5])).some((d) => st.levels.has(String(d))));
    }
    if (isSheet({ category: st.category })) {
      if (st.sheetIds.size) list = list.filter((e) => st.sheetIds.has(e.loresheet.id));
      if (st.levels.size) list = list.filter((e) => st.levels.has(String(e.loresheet.level)));
    }
    if (this.actor && (st.buyableOnly || st.affordableOnly) && (SHOP_CATEGORIES.has(st.category) || st.category === "all")) {
      // "Available": the character may buy it at all; "affordable": also within the XP left after the cart.
      const left = st.affordableOnly ? evaluate(this.actor, getCart(this.actor), this.lookup).after : Infinity;
      list = list.filter((e) => { const o = this.offer(e); return o?.ok && o.cost <= left; });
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
        if (isSheet(a)) return a.loresheet.title.localeCompare(b.loresheet.title, game.i18n.lang) || a.loresheet.level - b.loresheet.level;
        if (a.category === "bloodPotency") return level(a) - level(b);
        return this.#groupLabel(a).localeCompare(this.#groupLabel(b), game.i18n.lang) || (a.dots ?? 0) - (b.dots ?? 0) || byName(a, b);
      }
    };
    const sorter = sorters[st.sort] ?? sorters.group;
    // Results over everything: by category first (Clans, Disciplines, … Bloodlines), when grouped.
    if (st.category === "all" && st.sort === "group") return list.sort((a, b) => catRank(a) - catRank(b) || sorter(a, b));
    return list.sort(sorter);
  }

  #refreshList() {
    const box = this.#root.querySelector(".vtmcb-list");
    if (this.state.category === "traits") return (box.innerHTML = this.#toolbarHTML(0) + this.#traitsHTML());
    if (this.state.category === "handbooks") return (box.innerHTML = this.#toolbarHTML(0) + this.#handbooksHTML());
    const scroll = box.scrollTop;
    const list = this.#visible();
    if (!list.length) {
      box.innerHTML = this.#toolbarHTML(0) + `<p class="vtmcb-empty"><i class="fas fa-magnifying-glass"></i><br>${esc(this.entries.length ? L("UI.nothing") : L("UI.noCompendium"))}</p>`;
      return;
    }
    const grid = this.state.view === "grid";
    let html = this.#toolbarHTML(list.length) + `<ul class="${grid ? "vtmcb-grid" : "vtmcb-rows"}">`;
    if (isSheet({ category: this.state.category }) && this.state.sort === "group") {
      box.innerHTML = html + this.#sheetsHTML(list, grid) + "</ul>";
      box.scrollTop = scroll;
      return;
    }
    let last = null;
    for (const e of list) {
      const g = this.#groupLabel(e);
      if (g && g !== last) html += `<li class="vtmcb-group">${esc(g)}</li>`;
      last = g;
      html += grid ? this.#tileHTML(e) : this.#rowHTML(e);
    }
    box.innerHTML = html + "</ul>";
    box.scrollTop = scroll;
  }

  /** Sub-tabs of "Loresheets": Lore Connections (for everyone) and Bloodlines (descendants of a clan). */
  #sheetTabsHTML() {
    const n = (c) => new Set(this.entries.filter((e) => e.category === c && this.#baseMatch(e) && e.loresheet).map((e) => e.loresheet.id)).size;
    return `<div class="vtmcb-subtabs">${[["loresheet", "fa-scroll"], ["bloodline", "fa-dna"]].map(([c, icon]) =>
      `<button type="button" data-action="category" data-category="${c}" class="${this.state.category === c ? "active" : ""}">
        <i class="fas ${icon}"></i> ${esc(L(`Cat.${c}`))} <span class="n">${n(c)}</span></button>`).join("")}</div>`;
  }

  /**
   * Loresheets / Bloodlines folded: one bar per sheet that opens to its levels.
   * While searching or filtering, a sheet opens by itself to show the levels that matched.
   */
  #sheetsHTML(list, grid) {
    const st = this.state;
    const filtering = !!(st.search || st.levels.size || st.buyableOnly || st.affordableOnly);
    const sheets = new Map();
    for (const e of list) {
      const id = e.loresheet.id;
      if (!sheets.has(id)) sheets.set(id, { id, levels: [] });
      if (!e.loresheet.whole) sheets.get(id).levels.push(e);
    }
    const all = this.entries.filter((e) => e.category === st.category && e.loresheet);
    let html = "";
    for (const sh of sheets.values()) {
      const mine = all.filter((e) => e.loresheet.id === sh.id);
      const head = mine.find((e) => e.loresheet.whole) ?? null;
      const first = mine.find((e) => !e.loresheet.whole) ?? head;
      const total = mine.filter((e) => !e.loresheet.whole).length;
      if ((st.buyableOnly || st.affordableOnly) && !sh.levels.length) continue;
      const open = st.openSheets.has(sh.id) || (filtering && sh.levels.length > 0);
      const clans = (head ?? first)?.clans;
      const owned = this.actor && mine.some((e) => this.owned(e));
      html += `<li class="vtmcb-sheet ${open ? "open" : ""} ${head && st.selected === head.uuid ? "selected" : ""}" data-action="toggleSheet" data-sheet="${esc(sh.id)}" ${head ? `data-uuid="${head.uuid}" draggable="true"` : ""}>
        <i class="fas fa-chevron-right chev"></i>
        <img src="${esc((head ?? first).img)}" alt="">
        <div class="vtmcb-name"><span>${esc(first.loresheet.title)}</span>
          <small>${esc([clans?.length ? clans.map((k) => traitLabel("clan", k)).join(", ") : "", (head ?? first).bookLabel].filter(Boolean).join(" · "))}</small></div>
        ${owned ? `<span class="rb owned"><i class="fas fa-check"></i> ${esc(L("UI.mine"))}</span>` : ""}
        ${(head ?? first).fallback ? `<span class="vtmcb-badge en">EN</span>` : ""}
        <span class="count" data-tooltip="${esc(L("Filter.levelsHint"))}">${esc(F("UI.levelsN", { n: filtering && !st.openSheets.has(sh.id) ? `${sh.levels.length}/${total}` : total }))}</span>
      </li>`;
      if (open) {
        const levels = st.openSheets.has(sh.id) && !filtering ? mine.filter((e) => !e.loresheet.whole) : sh.levels;
        // Under its bar a level needs no sheet name ("Bahari ••• Rytuał" -> "••• Rytuał"); levels go 1 to 5.
        const lv = (e) => Number(e.loresheet.level || e.level || e.dots) || 0;
        for (const e of [...levels].sort((x, y) => lv(x) - lv(y))) {
          const cut = e.name.replace(/^[^•●]*(?=[•●])/, "").trim();
          const short = cut && cut !== e.name ? { ...e, name: cut } : e;
          html += grid ? this.#tileHTML(short) : this.#rowHTML(short);
        }
      }
    }
    return html || `<li class="vtmcb-empty">${esc(L("UI.nothing"))}</li>`;
  }

  #subline(e) {
    const sub = [];
    if (e.kind === "baneVariant" || e.kind === "bane") return [L(e.kind === "bane" ? "Card.bane" : "UI.baneVariant"), ...(e.clans ?? []).map((k) => traitLabel("clan", k))].join(" · ");
    if (e.category === "discipline") {
      sub.push(traitLabel("discipline", e.discipline));
      sub.push(e.kind !== "intro" ? F("UI.levelN", { level: e.level }) : L("Filter.about"));
    } else if (e.category === "advantage") {
      sub.push(L(`Kind.${e.kind}`));
      if (e.discipline) sub.push(traitLabel("discipline", e.discipline));
      if (e.folderPath.length) sub.push(e.folderPath.at(-1));
    } else if (isSheet(e)) {
      sub.push(e.loresheet.whole ? L("Filter.wholeSheet") : e.loresheet.title);
    }
    return sub.join(" · ");
  }

  #dotText(e) {
    return e.noDots ? L("UI.noDots") : e.dots ? dots(e.dots) : e.dotChoices ? `${dots(e.dotChoices[0])}–${dots(e.dotChoices.at(-1))}` : e.category === "advantage" ? "●–●●●●●" : "";
  }

  /** A product tile: picture, name, what it is, price and a round cart button. */
  #tileHTML(e) {
    const dotText = this.#dotText(e);
    const book = e.bookLabel ? `<span class="book" data-tooltip="${esc(e.bookLabel)}${e.page ? `, ${esc(L("UI.page"))} ${e.page}` : ""}"><i class="fas fa-book"></i> ${esc(this.#shortBook(e))}${e.page ? ` ${e.page}` : ""}</span>` : "";
    const ribbons = [];
    if (this.actor && this.owned(e)) ribbons.push(`<span class="rb owned"><i class="fas fa-check"></i> ${esc(L("UI.mine"))}</span>`);
    if (e.fallback) ribbons.push(`<span class="rb en" data-tooltip="${esc(L("UI.fallbackHint"))}">EN</span>`);
    if (e.amalgam) ribbons.push(`<span class="rb amalgam" data-tooltip="${esc(F("UI.amalgam", { discipline: traitLabel("discipline", e.amalgam.discipline), level: e.amalgam.level }))}"><i class="fas fa-link"></i></span>`);

    let foot = "";
    if (this.actor) {
      const o = this.offer(e);
      if (o?.ok) foot = `<span class="price">${o.cost ? `${o.cost} <small>${esc(L("XP.short"))}</small>` : esc(L("Cost.freeShort"))}</span>
        <button type="button" class="vtmcb-add" data-action="add" data-uuid="${e.uuid}" data-tooltip="${esc(o.hint)}"><i class="fas fa-cart-plus"></i></button>`;
      else if (o) foot = `<span class="price off" data-tooltip="${esc(o.reason)}"><i class="fas fa-ban"></i> ${esc(L("UI.unavailable"))}</span>`;
      else foot = `<span class="price none">${esc(L("UI.readOnly"))}</span>`;
    }
    const level = e.category === "discipline" && e.kind !== "intro" && e.level ? `<span class="lvl">${e.level}</span>` : "";
    return `<li class="vtmcb-tile ${e.kind === "flaw" ? "flaw" : ""} ${this.state.selected === e.uuid ? "selected" : ""}" data-uuid="${e.uuid}" draggable="true" data-action="select">
      <div class="pic"><img src="${esc(e.img)}" alt="">${level}<div class="ribbons">${ribbons.join("")}</div></div>
      <div class="t-name" title="${esc(e.name)}">${esc(e.name)}</div>
      <div class="t-sub">${esc(this.#subline(e))}</div>
      <div class="t-tags">${dotText && e.category !== "discipline" ? `<span class="vtmcb-badge dots ${e.kind === "flaw" ? "flaw" : ""}">${dotText}</span>` : ""}${book}</div>
      ${foot ? `<div class="t-foot">${foot}</div>` : ""}
    </li>`;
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
    } else if (isSheet(e)) {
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
        // Ingrained Discipline Flaw: an extra power without a new dot, while ranks are left.
        else if (s.ingrained?.key === e.discipline && e.level <= have && e.level <= s.ingrained.left) line = { kind: "power", uuid: e.uuid, mode: "ingrained" };
        else if ((e.discipline === "alchemy" || e.kind === "formula") && e.level <= have) line = { kind: "power", uuid: e.uuid, mode: "formula" };
        else line = { kind: "discipline", key: e.discipline, power: e.uuid };
      } else if (EXTRA_POWERS[e.discipline]) {
        line = { kind: "power", uuid: e.uuid, mode: e.discipline === "ceremonies" ? "ceremony" : "ritual" };
      } else return null;
    } else if (e.category === "advantage") {
      if (e.ingrained) line = { kind: "advantage", uuid: e.uuid, dots: 0 };
      else if (e.kind === "flaw") return { ok: false, reason: L("Err.flaw") };
      else {
        const owned = this.actor.items.find((i) => i._stats?.compendiumSource === e.uuid);
        line = { kind: "advantage", uuid: e.uuid, dots: chosen ?? e.dots ?? e.dotChoices?.[0] ?? 1, ownedId: owned?.id ?? null };
      }
    } else if (isSheet(e)) {
      if (!e.loresheet || e.loresheet.whole) return null;
      line = { kind: "advantage", uuid: e.uuid, dots: e.loresheet.level || 1 };
    } else return null;

    const res = evaluate(this.actor, [...cart, line], this.lookup);
    const r = res.lines.at(-1);
    if (r.error) return { ok: false, reason: r.error };
    const hint = [r.label + (r.powerName ? `: ${r.powerName}` : ""), r.detail, r.warn].filter(Boolean).join(" — ");
    return { ok: true, cost: r.cost, hint, line, label: r.label, detail: r.detail, warn: r.warn, powerName: r.powerName, otherLoresheet: r.otherLoresheet ?? null };
  }

  /** @returns {Promise<boolean>} false when the player backed out of the warning. */
  async addLine(line) {
    const cart = getCart(this.actor);
    const check = evaluate(this.actor, [...cart, line], this.lookup).lines.at(-1);
    if (check?.otherLoresheet && !(await this.#confirmOtherLoresheet(check))) return false;
    cart.push({ id: foundry.utils.randomID(8), ...line });
    await setCart(this.actor, cart);
    this.bumpCart();
    return true;
  }

  /** A dot of a second Loresheet goes to the cart only after the player ticks "I understand". */
  async #confirmOtherLoresheet(r) {
    const entry = this.lookup(r.uuid);
    const content = `<div class="vtmcb-alert">
        <p><i class="fas fa-triangle-exclamation"></i> <b>${esc(L("Lore.note"))}</b> ${esc(L("Lore.rule"))}</p>
        <p>${esc(F("Lore.has", { name: this.actor.name, sheet: r.otherLoresheet }))}<br>
          ${esc(F("Lore.adding", { sheet: entry?.loresheet?.title ?? r.label }))}</p>
        <label class="vtmcb-check vtmcb-switch"><input type="checkbox" name="understood"> ${esc(L("Lore.understood"))}</label>
      </div>`;
    const ok = await DialogV2.wait({
      window: { title: L("Lore.title"), icon: "fas fa-triangle-exclamation" },
      classes: ["vtmcb-confirm"],
      content,
      rejectClose: false,
      render: (event, dialog) => {
        const el = dialog.element ?? dialog;
        const box = el.querySelector("[name=understood]");
        const yes = el.querySelector("[data-action=add]");
        if (!box || !yes) return;
        yes.disabled = true;
        box.addEventListener("change", () => { yes.disabled = !box.checked; });
      },
      buttons: [
        { action: "add", label: L("Lore.add"), icon: "fas fa-cart-plus", callback: (ev, button) => !!button.form.querySelector("[name=understood]")?.checked },
        { action: "cancel", label: L("ClanDlg.cancel"), icon: "fas fa-times", default: true, callback: () => false }
      ]
    });
    return ok === true;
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
    const thin = thinBloodDisciplines(actor);
    if (thin) html += `<p class="vtmcb-hint"><i class="fas fa-droplet-slash"></i> ${esc(L("Trait.thinHint"))}</p>`;
    for (const d of discs) {
      if (d === "alchemy" && key !== "thinblood" && !now.disciplines.alchemy) continue;
      if (thin && !thin.has(d)) continue;
      const mult = disciplineMultiplier(actor, d);
      const tag = ` <small class="${inClan.includes(d) ? "inclan" : ""}">×${mult}</small>`;
      html += row("discipline", d, traitLabel("discipline", d), now.disciplines[d], plan.disciplines[d], 5, tag);
    }
    html += `</ul><p class="vtmcb-hint">${esc(L("Trait.powerHint"))}</p>`;
    if (plan.ingrained) html += `<p class="vtmcb-hint"><i class="fas fa-link"></i> ${esc(F("Trait.ingrainedHint", { name: plan.ingrained.name, discipline: traitLabel("discipline", plan.ingrained.key), left: plan.ingrained.left, max: INGRAINED_RANKS }))}</p>`;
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
    let html = `<h3><span><i class="fas fa-cart-shopping"></i> ${esc(L("Cart.title"))}${cart.length ? ` <small>(${cart.length})</small>` : ""}</span>
      <a data-action="toggleCart" data-tooltip="${esc(L("Cart.toggle"))}"><i class="fas fa-angles-right"></i></a></h3>`;
    if (!cart.length) html += `<p class="vtmcb-empty vtmcb-cart-empty"><i class="fas fa-basket-shopping"></i><br>${esc(L("Cart.empty"))}</p>`;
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
        const img = this.lookup(l.uuid ?? l.power)?.img;
        const icon = { attribute: "fa-dumbbell", skill: "fa-graduation-cap", specialty: "fa-star", discipline: "fa-hand-sparkles", bloodPotency: "fa-droplet" }[l.kind] ?? "fa-box";
        return `<li class="${l.error ? "error" : ""}" data-line="${l.id}">
          <span class="thumb">${img ? `<img src="${esc(img)}" alt="">` : `<i class="fas ${icon}"></i>`}</span>
          <div class="row1"><span class="label">${esc(l.label)}</span>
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
      <h4>${esc(L("Cart.summary"))}</h4>
      <div class="sum">
        <div><span>${esc(L("XP.available"))}</span><b>${res.available} ${esc(L("XP.short"))}</b></div>
        <div><span>${esc(L("XP.cart"))}</span><b>−${res.total} ${esc(L("XP.short"))}</b></div>
        <div class="total ${res.after < 0 ? "neg" : ""}"><span>${esc(L("XP.after"))}</span><b>${res.after} ${esc(L("XP.short"))}</b></div>
      </div>
      ${blocked ? `<p class="err">${esc(L("Cart.notEnough"))}</p>` : ""}
      ${res.errors ? `<p class="err">${esc(F("Cart.hasErrors", { n: res.errors }))}</p>` : ""}
      <button type="button" class="primary" data-action="checkout" ${cart.length && !blocked && res.lines.some((l) => !l.error) ? "" : "disabled"}>
        <i class="fas fa-check"></i> ${esc(F("Cart.checkoutFor", { xp: res.total }))}</button>
      <button type="button" class="vtmcb-clear" data-action="clearCart" ${cart.length ? "" : "disabled"}><i class="fas fa-trash"></i> ${esc(L("Cart.clear"))}</button>
      </footer>`;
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
      case "affordableOnly": st.affordableOnly = el.checked; this.#refreshList(); break;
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
    let { category, kind } = navKey(target.dataset.category);
    // "Loresheets" holds two sub-tabs; the main tab reopens the one used last.
    if (category === "sheets") {
      if (isSheet({ category: st.category })) return;
      category = st.sheetTab ?? "loresheet";
    }
    if (isSheet({ category })) st.sheetTab = category;
    this.#toggleCatMenu(false);
    if (st.category === category && st.category !== "all" && (!kind || (st.kinds.size === 1 && st.kinds.has(kind)))) return;
    // The menu opens one category (or the Traits / Handbooks pages); "all" = every category of the search results.
    if (category === "traits" || category === "handbooks") {
      st.category = category;
      st.kinds = new Set(); st.cats = new Set();
    } else this.#applyCats(new Set(category === "all" ? [] : [kind ? `advantage:${kind}` : category]));
    st.books = new Set();
    this.#refreshNav();
    this.#refreshList();
  }

  static #onSelect(event, target) {
    if (event.target.closest("button, a, select, input")) return;
    this.state.selected = target.dataset.uuid;
    this.#root.querySelectorAll(".vtmcb-row.selected, .vtmcb-tile.selected").forEach((r) => r.classList.remove("selected"));
    target.classList.add("selected");
    ProductCard.show(this, target.dataset.uuid);
  }

  static #onChip(event, target) {
    const key = target.dataset.chip;
    const v = target.dataset.value;
    if (key === "cat") {
      const sel = this.state.category === "all" ? new Set(this.state.cats) : this.#selectedCats();
      if (sel.has(v)) sel.delete(v); else sel.add(v);
      this.#applyCats(sel);
    }
    else if (typeof this.state[key] === "string") this.state[key] = this.state[key] === v ? "" : v;
    else {
      const set = this.state[key];
      if (set.has(v)) set.delete(v); else set.add(v);
    }
    this.#refreshNav();
    this.#refreshList();
  }

  /** A Loresheet / Bloodline bar: open or close its levels and show the whole sheet in the shop card. */
  static #onToggleSheet(event, target) {
    const id = target.dataset.sheet;
    const open = this.state.openSheets;
    if (open.has(id)) open.delete(id); else open.add(id);
    if (target.dataset.uuid) {
      this.state.selected = target.dataset.uuid;
      ProductCard.show(this, target.dataset.uuid);
    }
    this.#refreshList();
  }

  static #onSetView(event, target) {
    this.state.view = target.dataset.view;
    localStorage.setItem("vtmcb.view", this.state.view);
    this.#refreshList();
  }

  static #onToggleCart() {
    if (!this.actor) return;
    this.state.cartOpen = !this.state.cartOpen;
    this.#refreshHeader();
  }

  /** The × on an active-filter chip above the list. */
  static #onDropFilter(event, target) {
    const { key, value } = target.dataset;
    const st = this.state;
    if (key === "search") {
      this.#setSearch("");
      this.#root.querySelector("[name=search]").value = "";
    }
    else if (key === "cat") {
      const sel = this.#selectedCats();
      sel.delete(value);
      this.#applyCats(sel);
    }
    else if (st[key] instanceof Set) st[key].delete(value);
    else if (typeof st[key] === "boolean") st[key] = false;
    else st[key] = "";
    this.#refreshNav();
    this.#refreshList();
  }

  /** Little bounce of the header cart button after something lands in the cart. */
  bumpCart() {
    const btn = this.#root?.querySelector(".vtmcb-cartbtn");
    if (!btn) return;
    btn.classList.remove("bump");
    void btn.offsetWidth;
    btn.classList.add("bump");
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
    // On the Advantages tabs the kind is the tab itself: keep it.
    this.#setSearch("");
    const kinds = this.state.category === "advantage" ? new Set(this.state.kinds) : new Set();
    Object.assign(this.state, { search: "", inDescriptions: false, books: new Set(), kinds, levels: new Set(),
      disciplines: new Set(), groups: new Set(), sheetIds: new Set(), sort: "group", buyableOnly: false, affordableOnly: false, showEN: true });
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
