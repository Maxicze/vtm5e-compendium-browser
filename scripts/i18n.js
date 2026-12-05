export const L = (key) => game.i18n.localize(`VTMCB.${key}`);
export const F = (key, data) => game.i18n.format(`VTMCB.${key}`, data);
export const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const GROUP = { attribute: "Attr", skill: "Skill", discipline: "Disc", clan: "Clan" };

/** Name of an Attribute, Skill, Discipline or clan in the client language. */
export function traitLabel(kind, key) {
  const path = `VTMCB.${GROUP[kind] ?? kind}.${key}`;
  return game.i18n.has(path) ? game.i18n.localize(path) : key;
}
