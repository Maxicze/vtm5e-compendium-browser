/**
 * Shop card: one window that shows the entry clicked in the browser, like a product page:
 * what it is, the price for the chosen character, what it needs, the handbook page and "Add to cart".
 * Clicking another entry reuses the same window.
 */
import { ZASOBY } from "./rules.js";
import { getCart, evaluate, requirementWarning, powerReqText } from "./cart.js";
import { L, F, esc, traitLabel } from "./i18n.js";

const { ApplicationV2 } = foundry.applications.api;
const dots = (n) => "●".repeat(Math.max(0, n || 0));

export class ProductCard extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "vtmcb-product",
    classes: ["vtmcb", "vtmcb-product"],
    window: { icon: "fas fa-tag", resizable: true },
    position: { width: 480, height: Math.min(780, window.innerHeight - 80) },
    actions: {
      add: ProductCard.#onAdd,
      openSheet: ProductCard.#onOpenSheet
    }
  };

  /** @type {import("./browser.js").CompendiumBrowser} */
  browser = null;
  uuid = null;
  /** Dots picked for an advantage with variable dots. */
  dots = null;
  #token = null;

  static get instance() {
    return foundry.applications.instances.get(this.DEFAULT_OPTIONS.id) ?? null;
  }

  /** Show an entry; opens the card next to the browser the first time. */
  static show(browser, uuid) {
    const card = this.instance ?? new this();
    card.browser = browser;
    if (card.uuid !== uuid) card.dots = null;
    card.uuid = uuid;
    if (card.rendered) {
      card.render();
      card.bringToFront?.();
      if (card.minimized) card.maximize();
      return card;
    }
    // Beside the browser; if there is room for both but not where the browser stands, slide the browser left.
    const width = card.options.position.width;
    const bw = browser.position?.width ?? 0;
    if ((browser.position?.left ?? 0) + bw + 8 + width > window.innerWidth && bw + width + 16 <= window.innerWidth) {
      browser.setPosition({ left: Math.max(0, window.innerWidth - bw - width - 16) });
    }
    const b = browser.position ?? {};
    const right = (b.left ?? 0) + (b.width ?? 0) + 8;
    const left = right + width <= window.innerWidth ? right : Math.max(0, window.innerWidth - width - 10);
    card.render({ force: true, position: { left, top: b.top ?? 60 } });
    return card;
  }

  get entry() {
    return this.browser?.lookup(this.uuid) ?? null;
  }

  get title() {
    return this.entry?.name ?? L("Card.title");
  }

  async _renderHTML() {
    const e = this.entry;
    const div = document.createElement("div");
    div.className = "vtmcb-card";
    if (!e) {
      div.innerHTML = `<p class="vtmcb-empty">${esc(L("UI.pick"))}</p>`;
      return div;
    }
    const actor = this.browser.actor;

    // What it is
    const meta = [];
    if (e.category === "discipline") {
      meta.push(traitLabel("discipline", e.discipline));
      meta.push(e.kind === "intro" ? L("Filter.about") : F("UI.levelN", { level: e.level }));
    } else if (e.category === "advantage") {
      meta.push(L(`Kind.${e.kind}`));
      if (e.group) meta.push(e.group);
    } else if (e.category === "loresheet" || e.category === "bloodline") {
      meta.push(L(`Cat.${e.category}`), e.loresheet?.title ?? "");
    } else if (e.kind === "baneVariant" || e.kind === "bane") {
      meta.push(L("Cat.clan"), L(e.kind === "bane" ? "Card.bane" : "UI.baneVariant"), ...(e.clans ?? []).map((k) => traitLabel("clan", k)));
    } else meta.push(L(`Cat.${e.category}`));
    const dotsText = e.noDots ? L("UI.noDots") : e.dots ? dots(e.dots)
      : e.dotChoices ? `${dots(e.dotChoices[0])} – ${dots(e.dotChoices.at(-1))}` : e.variableDots ? "● – ●●●●●" : "";

    // Needs
    const needs = [];
    if (e.category === "discipline" && e.kind !== "intro" && e.level) {
      const base = e.kind === "ritual" ? "sorcery" : e.kind === "ceremony" ? "oblivion" : e.discipline;
      needs.push(`${traitLabel("discipline", base)} ${dots(e.level)}`);
    }
    if (e.amalgam) needs.push(F("UI.amalgam", { discipline: traitLabel("discipline", e.amalgam.discipline), level: e.amalgam.level }));
    if (e.clans?.length) needs.push(F("Warn.clans", { clans: e.clans.map((k) => traitLabel("clan", k)).join(", ") }));
    for (const r of e.requires ?? []) {
      if (r.trait === "power") {
        // Shown under its name in the open language when the compendium has it.
        const nameOf = (p) => (p.ruleId && this.browser.entries.find((x) => x.keys?.includes(`rule:${p.ruleId}`))?.name) || p.name || p.ruleId;
        needs.push(F("UI.prereqPower", { name: powerReqText(r, nameOf) }));
      } else needs.push(`${r.trait === "bloodPotency" ? L("Trait.bloodPotency") : traitLabel(r.trait, r.key)} ${r.level}`);
    }

    // Price for the chosen character
    let price;
    if (this.browser.pickPrice) {
      // Character creation picker (picker.js): free dots instead of XP.
      price = this.browser.pickPrice(e, this.dots);
    } else if (!actor) {
      price = `<div class="vtmcb-price none"><i class="fas fa-user-slash"></i> ${esc(L("Card.noActor"))}</div>`;
    } else {
      const o = this.browser.offer(e, { dots: this.dots ?? undefined });
      const owned = this.browser.owned(e);
      const inCart = getCart(actor).some((l) => l.uuid === e.uuid || l.power === e.uuid);
      const flags = [owned ? `<span class="vtmcb-flag owned"><i class="fas fa-check"></i> ${esc(L("UI.owned"))}</span>` : "",
        inCart ? `<span class="vtmcb-flag cart"><i class="fas fa-cart-shopping"></i> ${esc(L("Card.inCart"))}</span>` : ""].join("");
      if (o?.ok) {
        const res = evaluate(actor, getCart(actor), this.browser.lookup);
        const choices = e.category === "advantage" && e.variableDots ? (e.dotChoices ?? [1, 2, 3, 4, 5]) : null;
        const after = res.after - o.cost;
        price = `<div class="vtmcb-price">
          <div class="top">
            <div class="how">
              <div>${esc(o.label)}${o.powerName ? `: ${esc(o.powerName)}` : ""}</div>
              <small>${esc(o.detail)}</small>
            </div>
            <div class="amount">${o.cost ? `<b>${o.cost}</b> ${esc(L("XP.short"))}` : `<b>${esc(L("Cost.freeShort"))}</b>`}</div>
          </div>
          <div class="buy">
            ${choices ? `<select name="cardDots" data-tooltip="${esc(L("Card.dots"))}">${choices.map((d) => `<option value="${d}" ${d === o.line.dots ? "selected" : ""}>${dots(d)}</option>`).join("")}</select>` : ""}
            <button type="button" class="primary" data-action="add"><i class="fas fa-cart-plus"></i> ${esc(L("UI.addToCart"))}</button>
          </div>
          <ul class="perks">
            <li class="${after < 0 ? "neg" : "ok"}"><i class="fas ${after < 0 ? "fa-circle-exclamation" : "fa-wallet"}"></i> ${esc(F("Card.after", { xp: after, name: actor.name }))}</li>
            ${o.warn ? `<li class="warn"><i class="fas fa-triangle-exclamation"></i> ${esc(o.warn)}</li>` : ""}
          </ul>
          ${flags ? `<div class="flags">${flags}</div>` : ""}
        </div>`;
      } else if (o) {
        price = `<div class="vtmcb-price off"><i class="fas fa-ban"></i> ${esc(o.reason)}${flags ? `<div class="flags">${flags}</div>` : ""}</div>`;
      } else {
        price = `<div class="vtmcb-price none"><i class="fas fa-book"></i> ${esc(L("Card.notForSale"))}${flags ? `<div class="flags">${flags}</div>` : ""}</div>`;
      }
      const warn = requirementWarning(actor, e, evaluate(actor, getCart(actor), this.browser.lookup).state);
      if (warn && !o?.ok) price += `<p class="vtmcb-warn"><i class="fas fa-triangle-exclamation"></i> ${esc(warn)}</p>`;
    }

    // Specification table, like a shop's product details
    const canOpen = e.book && e.pdf && game.modules.get(ZASOBY)?.active;
    const spec = [[L("Card.category"), L(`Cat.${e.category}`)]];
    if (e.category === "discipline") {
      spec.push([L("Filter.discipline"), traitLabel("discipline", e.discipline)]);
      if (e.kind !== "intro" && e.level) spec.push([L("Filter.level"), `${e.level} ${dots(e.level)}`]);
    }
    if (e.category === "advantage") {
      spec.push([L("Filter.kind"), L(`Kind.${e.kind}`)]);
      if (e.discipline) spec.push([L("Filter.discipline"), traitLabel("discipline", e.discipline)]);
      if (e.group) spec.push([L("Filter.group"), e.group]);
    }
    if ((e.category === "loresheet" || e.category === "bloodline") && e.loresheet) spec.push([L(e.category === "bloodline" ? "Filter.bloodline" : "Filter.loresheet"), e.loresheet.title]);
    if (dotsText && e.category !== "discipline") spec.push([L("Filter.dots"), dotsText]);
    if (needs.length) spec.push([L("Card.needs"), needs.join(" · "), "needs"]);
    if (e.tags?.length) spec.push([L("Card.tags"), e.tags.join(", ")]);
    const specHTML = `<table class="vtmcb-spec">${spec.map(([k, v, cls]) => `<tr class="${cls ?? ""}"><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")}
      ${e.bookLabel ? `<tr><th>${esc(L("Filter.book"))}</th><td>${esc(e.bookLabel)}${e.page ? `, ${esc(L("UI.page"))} ${e.page}` : ""}
        ${canOpen ? `<a class="vtm-otworz-zrodlo" data-vtm-book="${esc(e.book)}" data-vtm-pdf="${e.pdf}"><i class="fas fa-book-open"></i> ${esc(L("UI.openSource"))}</a>` : ""}</td></tr>` : ""}
    </table>`;

    div.innerHTML = `
      <header class="vtmcb-card-head" draggable="true" data-uuid="${e.uuid}" data-tooltip="${esc(L("UI.dragHint"))}">
        <div class="pic"><img src="${esc(e.img)}" alt=""></div>
        <div>
          <div class="crumbs">${esc(meta.join(" › "))}</div>
          <h2>${esc(e.name)}</h2>
          <div class="tags">
            ${dotsText ? `<span class="vtmcb-badge dots ${e.kind === "flaw" ? "flaw" : ""}">${esc(dotsText)}</span>` : ""}
            ${e.fallback ? `<span class="vtmcb-badge en" data-tooltip="${esc(L("UI.fallbackHint"))}">EN</span>` : ""}
            ${e.bookLabel ? `<span class="vtmcb-badge">${esc(e.bookLabel)}${e.page ? ` ${esc(L("UI.page"))} ${e.page}` : ""}</span>` : ""}
          </div>
        </div>
      </header>
      ${price}
      <h3 class="vtmcb-sect">${esc(L("Card.spec"))}</h3>
      ${specHTML}
      <h3 class="vtmcb-sect">${esc(L("Card.desc"))}</h3>
      <div class="vtmcb-desc"><i class="fas fa-spinner fa-spin"></i></div>
      ${(e.banes ?? []).map((b, i) => `
        <h3 class="vtmcb-sect vtmcb-bane-head" draggable="true" data-uuid="${b.uuid}" data-tooltip="${esc(L("UI.dragHint"))}">
          <i class="fas ${b.kind === "bane" ? "fa-skull" : "fa-masks-theater"}"></i>
          ${esc(L(b.kind === "bane" ? "Card.bane" : "UI.baneVariant"))}${b.kind === "bane" ? "" : `: <span>${esc(b.name.replace(/^[^:]*:\s*/, ""))}</span>`}
          ${b.fallback ? `<span class="vtmcb-badge en" data-tooltip="${esc(L("UI.fallbackHint"))}">EN</span>` : ""}
          ${b.bookLabel ? `<span class="vtmcb-badge">${esc(b.bookLabel)}${b.page ? ` ${esc(L("UI.page"))} ${b.page}` : ""}</span>` : ""}
        </h3>
        <div class="vtmcb-desc" data-bane="${i}"><i class="fas fa-spinner fa-spin"></i></div>`).join("")}
      <footer>
        <button type="button" data-action="openSheet"><i class="fas fa-up-right-from-square"></i> ${esc(L("UI.openSheet"))}</button>
      </footer>`;

    const token = (this.#token = Symbol());
    const TextEditor = foundry.applications.ux.TextEditor.implementation;
    TextEditor.enrichHTML(e.description || `<p><em>${esc(L("UI.noDescription"))}</em></p>`, { secrets: game.user.isGM })
      .then((html) => { if (token === this.#token) div.querySelector(".vtmcb-desc").innerHTML = html; });
    (e.banes ?? []).forEach((b, i) => TextEditor.enrichHTML(b.description || `<p><em>${esc(L("UI.noDescription"))}</em></p>`, { secrets: game.user.isGM })
      .then((html) => { if (token === this.#token) div.querySelector(`[data-bane="${i}"]`).innerHTML = html; }));
    return div;
  }

  _replaceHTML(result, content) {
    content.replaceChildren(result);
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    this.element.querySelector("[name=cardDots]")?.addEventListener("change", (ev) => {
      this.dots = Number(ev.target.value) || null;
      this.render();
    });
    const head = this.element.querySelector(".vtmcb-card-head");
    head?.addEventListener("dragstart", (ev) => ev.dataTransfer.setData("text/plain", JSON.stringify({ type: "Item", uuid: this.uuid })));
    for (const h of this.element.querySelectorAll(".vtmcb-bane-head")) {
      h.addEventListener("dragstart", (ev) => ev.dataTransfer.setData("text/plain", JSON.stringify({ type: "Item", uuid: h.dataset.uuid })));
    }
    const title = this.element.querySelector(".window-header .window-title");
    if (title) title.textContent = this.title;
  }

  static async #onAdd() {
    const e = this.entry;
    if (this.browser.pickAdd) {
      if (this.browser.pickAdd(e, this.dots)) ui.notifications.info(F("Pick.added", { name: e.name }));
      return;
    }
    const o = e && this.browser.offer(e, { dots: this.dots ?? undefined });
    if (!o?.ok) return;
    if (!(await this.browser.addLine(o.line))) return;
    ui.notifications.info(F("Card.added", { name: e.name, cost: o.cost }));
  }

  static async #onOpenSheet() {
    (await fromUuid(this.uuid))?.sheet?.render(true);
  }
}
