/**
 * Extraction Slot Backpack v2.0.0 — Хранилище, каталог подсумков и миграция v1 -> v2
 */

import {
  MODULE_ID,
  DEFAULT_POUCH_CATALOG,
  DEFAULT_BACKPACK,
  BACKPACK_THEMES,
  COMPARTMENT_ACCENTS,
  DEFAULT_DELERIUM_KEYWORDS
} from "./constants.mjs";

export function isImageIconPath(icon) {
  const s = String(icon || "").trim();
  if (!s) return false;
  return /\.(png|jpe?g|webp|gif|svg|avif)(\?.*)?$/i.test(s) || s.includes("/");
}

export function renderPouchIconHtml(icon, alt = "", cls = "") {
  const s = String(icon || "").trim();
  if (isImageIconPath(s)) {
    const safeSrc = foundry.utils.escapeHTML(s);
    const safeAlt = foundry.utils.escapeHTML(alt);
    return `<img class="ebp-pouch-img ${cls}" src="${safeSrc}" alt="${safeAlt}">`;
  }
  const faClass = s || "fa-solid fa-box-archive";
  return `<i class="${foundry.utils.escapeHTML(faClass)} ${cls}"></i>`;
}

export function buildAutoTag(pouch) {
  const parts = [];
  const slots = Math.max(1, Number(pouch.slots) || 1);
  if (pouch.compartmentMode === "main") {
    parts.push(`+${slots} общ. слот${slots === 1 ? "" : (slots < 5 ? "а" : "ов")}`);
  } else {
    if (pouch.shieldDelerium) {
      parts.push(`+${slots} свинц. • без заражения`);
    } else if (pouch.filterType === "consumable") {
      parts.push(`+${slots} мед-слот${slots === 1 ? "" : (slots < 5 ? "а" : "ов")}`);
    } else if (pouch.filterType === "loot") {
      parts.push(`+${slots} слот${slots === 1 ? "" : (slots < 5 ? "а" : "ов")} лута`);
    } else if (pouch.filterType === "delerium") {
      parts.push(`+${slots} делириум-слот${slots === 1 ? "" : (slots < 5 ? "а" : "ов")}`);
    } else {
      parts.push(`+${slots} отд. слот${slots === 1 ? "" : (slots < 5 ? "а" : "ов")}`);
    }
  }
  if (Number(pouch.stackBonusConsumable) > 5) {
    parts.push(`зелья до ${Number(pouch.stackBonusConsumable)}`);
  }
  if (Number(pouch.stackBonusLoot) > 5) {
    parts.push(`лут до ${Number(pouch.stackBonusLoot)}`);
  }
  return parts.join(" • ");
}

export function normalizePouch(raw, fallbackIdx = 0) {
  const id = String(raw?.id || `pouch_${foundry.utils.randomID(6)}`).trim().replace(/[^a-zA-Z0-9_-]/g, "_");
  const mode = raw?.compartmentMode === "main" ? "main" : "dedicated";
  const filterType = ["any", "consumable", "loot", "delerium", "keywords"].includes(raw?.filterType)
    ? raw.filterType
    : "any";
  const accent = (raw?.accent && (COMPARTMENT_ACCENTS[raw.accent] || /^#[0-9a-f]{3,8}$/i.test(raw.accent)))
    ? raw.accent
    : "gold";

  const pouch = {
    id: id === "safe" ? "lead" : (id === "main" ? `pouch_${fallbackIdx}` : id),
    name: String(raw?.name || "Новый подсумок").trim() || "Новый подсумок",
    icon: String(raw?.icon || "fa-solid fa-box-archive").trim(),
    price: Math.max(0, Math.round(Number(raw?.price ?? raw?.defaultPrice ?? 50) || 0)),
    inShop: raw?.inShop !== false,
    compartmentMode: mode,
    slots: Math.max(1, Math.min(12, Math.round(Number(raw?.slots) || 2))),
    filterType,
    filterKeywords: String(raw?.filterKeywords || "").trim(),
    shieldDelerium: Boolean(raw?.shieldDelerium),
    slotMaxStack: Math.max(0, Math.min(50, Math.round(Number(raw?.slotMaxStack) || 0))),
    stackBonusConsumable: Math.max(0, Math.min(50, Math.round(Number(raw?.stackBonusConsumable) || 0))),
    stackBonusLoot: Math.max(0, Math.min(50, Math.round(Number(raw?.stackBonusLoot) || 0))),
    accent,
    tag: String(raw?.tag || "").trim(),
    desc: String(raw?.desc || "").trim()
  };

  if (!pouch.tag) pouch.tag = buildAutoTag(pouch);
  return pouch;
}

export function getPouchCatalog() {
  let parsed = null;
  try {
    const raw = game.settings.get(MODULE_ID, "pouchCatalogJson");
    if (raw) parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }

  if (Array.isArray(parsed) && parsed.length > 0) {
    const seen = new Set();
    const list = [];
    for (let i = 0; i < parsed.length; i++) {
      const p = normalizePouch(parsed[i], i);
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      list.push(p);
    }
    if (list.length > 0) return list;
  }

  // Fallback к стандартному каталогу (с учётом legacy pouchPricesJson до миграции)
  let legacyPrices = {};
  try {
    legacyPrices = JSON.parse(game.settings.get(MODULE_ID, "pouchPricesJson") || "{}");
  } catch {
    legacyPrices = {};
  }

  return DEFAULT_POUCH_CATALOG.map((p) => {
    const clone = foundry.utils.deepClone(p);
    const legacyKey = p.id === "lead" ? (legacyPrices.lead ?? legacyPrices.safe) : legacyPrices[p.id];
    const num = Number(legacyKey);
    if (Number.isFinite(num) && num >= 0) clone.price = Math.round(num);
    return clone;
  });
}

export function getPouchById(pouchId, catalog = null) {
  const list = catalog ?? getPouchCatalog();
  const normalizedId = pouchId === "safe" ? "lead" : pouchId;
  return list.find((p) => p.id === normalizedId) ?? null;
}

export async function savePouchCatalog(catalog) {
  const seen = new Set();
  const clean = [];
  for (let i = 0; i < catalog.length; i++) {
    const p = normalizePouch(catalog[i], i);
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    clean.push(p);
  }
  await game.settings.set(MODULE_ID, "pouchCatalogJson", JSON.stringify(clean));
  return clean;
}

export async function upsertPouchInCatalog(pouchData, originalId = null) {
  const catalog = getPouchCatalog();
  const normalized = normalizePouch(pouchData);
  const idx = catalog.findIndex((p) => p.id === (originalId || normalized.id));
  if (idx >= 0) {
    normalized.id = catalog[idx].id; // сохраняем ID при редактировании, чтобы не сломать ссылки у актёров
    catalog[idx] = normalized;
  } else {
    // Гарантируем уникальность ID
    let candidate = normalized.id;
    let suffix = 2;
    while (catalog.some((p) => p.id === candidate)) {
      candidate = `${normalized.id}_${suffix++}`;
    }
    normalized.id = candidate;
    catalog.push(normalized);
  }
  await savePouchCatalog(catalog);
  return normalized;
}

export async function deletePouchFromCatalog(pouchId) {
  const catalog = getPouchCatalog();
  const next = catalog.filter((p) => p.id !== pouchId);
  await savePouchCatalog(next);
  return next;
}

export async function resetPouchCatalogToDefault() {
  const defaults = foundry.utils.deepClone(DEFAULT_POUCH_CATALOG);
  await savePouchCatalog(defaults);
  return defaults;
}

export function getMaxEquippedPouches() {
  const total = Math.max(5, getPouchCatalog().length);
  return Math.max(1, Math.min(total, Number(game.settings.get(MODULE_ID, "maxEquippedPouches")) || 3));
}

export function isShopLocked() {
  return Boolean(game.settings.get(MODULE_ID, "raidModeLocked"));
}

export function getDeleriumKeywordsList() {
  const raw = String(game.settings.get(MODULE_ID, "deleriumKeywords") || DEFAULT_DELERIUM_KEYWORDS);
  return raw
    .split(/[,;\n]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function getValidThemeId(themeId) {
  return BACKPACK_THEMES.some((t) => t.id === themeId) ? themeId : BACKPACK_THEMES[0].id;
}

/**
 * Читает состояние рюкзака актёра и мягко нормализует старые v1-данные ("safe" -> "lead").
 */
export function getBackpackState(actor) {
  if (!actor) return foundry.utils.deepClone(DEFAULT_BACKPACK);
  const raw = actor.getFlag(MODULE_ID, "data");
  const merged = foundry.utils.mergeObject(
    foundry.utils.deepClone(DEFAULT_BACKPACK),
    raw ?? {},
    { inplace: false }
  );

  if (!Array.isArray(merged.items)) merged.items = [];
  if (!Array.isArray(merged.ownedPouches)) merged.ownedPouches = [];
  if (!Array.isArray(merged.equippedPouches)) merged.equippedPouches = [];

  // Прозрачная нормализация legacy safe -> lead
  const mapId = (id) => (id === "safe" ? "lead" : id);
  merged.ownedPouches = [...new Set(merged.ownedPouches.map(mapId))];
  merged.equippedPouches = [...new Set(merged.equippedPouches.map(mapId))];
  merged.items = merged.items.map((it) => ({
    ...it,
    compartment: mapId(it.compartment || "main")
  }));
  merged.theme = getValidThemeId(merged.theme);
  merged.schemaVersion = 2;

  return merged;
}

export async function saveBackpackState(actor, state) {
  const toSave = foundry.utils.deepClone(state);
  toSave.schemaVersion = 2;
  toSave.theme = getValidThemeId(toSave.theme);
  await actor.setFlag(MODULE_ID, "data", toSave);
  return toSave;
}

/**
 * Одноразовая миграция мира v1 -> v2 (выполняется только активным GM в ready).
 */
export async function runWorldMigrationIfNeeded() {
  if (!game.user?.isGM) return;

  // 1. Инициализируем каталог подсумков из legacy цен, если ещё пустой
  const rawCatalog = game.settings.get(MODULE_ID, "pouchCatalogJson");
  if (!rawCatalog) {
    const initial = getPouchCatalog();
    await savePouchCatalog(initial);
  }

  // 2. Мигрируем флаги персонажей, где встречался "safe" или отсутствовала schemaVersion === 2
  const chars = game.actors?.filter((a) => a.type === "character") ?? [];
  for (const actor of chars) {
    const raw = actor.getFlag(MODULE_ID, "data");
    if (!raw) continue;
    const needsMigration =
      raw.schemaVersion !== 2 ||
      (Array.isArray(raw.ownedPouches) && raw.ownedPouches.includes("safe")) ||
      (Array.isArray(raw.equippedPouches) && raw.equippedPouches.includes("safe")) ||
      (Array.isArray(raw.items) && raw.items.some((i) => i.compartment === "safe"));

    if (needsMigration) {
      const migrated = getBackpackState(actor);
      await saveBackpackState(actor, migrated);
    }
  }
}
