import { MODULE_ID, DEFAULT_COSTS, costs } from "./rules.js";
import { catalog } from "./catalog.js";
import { CompendiumBrowser } from "./browser.js";
import { CreationPicker } from "./picker.js";
import { L, esc } from "./i18n.js";

const { ApplicationV2 } = foundry.applications.api;

/** Storyteller's XP cost table (defaults: V5 corebook). */
class CostsConfig extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "vtmcb-costs",
    tag: "form",
    classes: ["vtmcb-costs"],
    window: { icon: "fas fa-coins", title: "VTMCB.Settings.costs.Title" },
    position: { width: 460, height: "auto" },
    form: { handler: CostsConfig.#onSubmit, closeOnSubmit: true },
    actions: { reset: CostsConfig.#onReset }
  };

  async _renderHTML() {
    const c = costs();
    const div = document.createElement("div");
    div.innerHTML = `<p class="hint">${esc(L("Settings.costs.Text"))}</p>`
      + Object.keys(DEFAULT_COSTS).map((k) => `
        <div class="form-group"><label>${esc(L(`CostName.${k}`))}</label>
          <input type="number" min="0" step="1" name="${k}" value="${c[k]}" placeholder="${DEFAULT_COSTS[k]}"></div>`).join("")
      + `<footer class="form-footer">
          <button type="button" data-action="reset"><i class="fas fa-rotate-left"></i> ${esc(L("Settings.costs.Reset"))}</button>
          <button type="submit"><i class="fas fa-save"></i> ${esc(L("Settings.costs.Save"))}</button></footer>`;
    return div;
  }

  _replaceHTML(result, content) {
    content.replaceChildren(result);
  }

  static async #onSubmit(event, form, formData) {
    const out = {};
    for (const [k, v] of Object.entries(formData.object)) if (k in DEFAULT_COSTS && v !== null && v !== "") out[k] = Number(v);
    await game.settings.set(MODULE_ID, "costs", out);
  }

  static async #onReset() {
    await game.settings.set(MODULE_ID, "costs", {});
    this.render();
  }
}

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "language", {
    name: "VTMCB.Settings.language.Name",
    hint: "VTMCB.Settings.language.Hint",
    scope: "client",
    config: true,
    type: String,
    choices: { auto: "VTMCB.Settings.language.auto", pl: "Polski", en: "English" },
    default: "auto"
  });
  game.settings.register(MODULE_ID, "allowDebt", {
    name: "VTMCB.Settings.allowDebt.Name",
    hint: "VTMCB.Settings.allowDebt.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false
  });
  game.settings.register(MODULE_ID, "costs", { scope: "world", config: false, type: Object, default: {} });
  game.settings.registerMenu(MODULE_ID, "costsMenu", {
    name: "VTMCB.Settings.costs.Name",
    label: "VTMCB.Settings.costs.Label",
    hint: "VTMCB.Settings.costs.Hint",
    icon: "fas fa-coins",
    type: CostsConfig,
    restricted: true
  });

  // Macro / other modules: game.modules.get("vtm5e-compendium-browser").api.open({ actor, category, discipline })
  game.modules.get(MODULE_ID).api = {
    open: (options = {}) => CompendiumBrowser.open(options),
    shop: (actor) => CompendiumBrowser.open({ actor }),
    // Character creation (W.o.D.5e Character Creation Wizard): pick one step's free choices in the shop's window.
    pick: (spec) => CreationPicker.pick(spec),
    reload: () => catalog.invalidate()
  };
});

// "Browse compendiums" button in the Items sidebar tab.
Hooks.on("renderItemDirectory", (app, html) => {
  if (game.system.id !== "wod5e") return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root || root.querySelector(".vtmcb-open")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "vtmcb-open";
  btn.innerHTML = `<i class="fas fa-book-skull"></i> ${esc(L("UI.openBrowser"))}`;
  btn.addEventListener("click", (ev) => { ev.preventDefault(); CompendiumBrowser.open({ actor: null }); });
  const actions = root.querySelector(".header-actions");
  if (actions) actions.append(btn);
  else (root.querySelector(".directory-header") ?? root).prepend(btn);
});

// "XP shop" next to the system's "Spend Experience" in the Experience tab of a vampire sheet.
Hooks.on("renderActorSheetV2", (app, element) => {
  if (game.system.id !== "wod5e") return;
  const actor = app.document ?? app.actor;
  if (!actor || actor.type !== "vampire" || !actor.isOwner) return;
  const root = element instanceof HTMLElement ? element : element?.[0];
  const spend = root?.querySelector(".tab[data-tab='experience'] .spend-experience");
  if (!spend || spend.parentElement.querySelector(".vtmcb-shop-link")) return;
  const link = document.createElement("a");
  link.className = "vtmcb-shop-link";
  link.innerHTML = `<i class="fas fa-cart-shopping"></i> ${esc(L("UI.openShop"))}`;
  link.dataset.tooltip = L("UI.openShopHint");
  link.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    CompendiumBrowser.open({ actor });
  });
  spend.after(link);
});

// Edited compendium entries: read the packs again next time the browser loads.
for (const hook of ["createItem", "updateItem", "deleteItem"]) {
  Hooks.on(hook, (item) => { if (item.pack) catalog.invalidate(); });
}
