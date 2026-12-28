/**
 * Extraction Slot Backpack v2.0.0 — Логика слотов, делириума, подсумков, торговли и переноса
 */

import {
  MODULE_ID,
  SOCKET_NAME,
  COMPARTMENT_ACCENTS,
  DELERIUM_FRAGMENT_WORDS,
  DELERIUM_DESC_HINTS
} from "./constants.mjs";
import {
  getPouchCatalog,
  getPouchById,
  getMaxEquippedPouches,
  isShopLocked,
  getDeleriumKeywordsList,
  getBackpackState,
  saveBackpackState
} from "./storage.mjs";

// =============================================================================
// УТИЛИТЫ И АКТЁРЫ
// =============================================================================

export function escapeHtml(val) {
  return foundry.utils.escapeHTML(String(val ?? ""));
}

export function getDragData(event) {
  try {
    const fn = foundry.applications?.ux?.TextEditor?.implementation?.getDragEventData
      ?? globalThis.TextEditor?.getDragEventData;
    return fn ? fn(event) : JSON.parse(event.dataTransfer?.getData("text/plain") || "{}");
  } catch {
    return {};
  }
}

export async function confirmDialog(title, contentHtml) {
  const DialogV2 = foundry.applications?.api?.DialogV2;
  if (DialogV2?.confirm) {
    return await DialogV2.confirm({
      window: { title },
      content: contentHtml,
      yes: { label: "Подтвердить", icon: "fa-solid fa-check" },
      no: { label: "Отмена", icon: "fa-solid fa-xmark" },
      rejectClose: false
    });
  }
  return window.confirm(`${title}\n\n${contentHtml.replace(/<[^>]+>/g, " ")}`);
}

export function openImageFilePicker(current, callback) {
  const PickerClass = foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
  if (!PickerClass) {
    ui.notifications.error("FilePicker недоступен в текущей среде Foundry.");
    return;
  }
  const picker = new PickerClass({
    type: "image",
    current: current || "",
    callback: (path) => {
      if (path) callback(path);
    }
  });
  picker.render({ force: true });
}

export function getPlayerCharacters() {
  if (!game.actors) return [];
  return game.actors
    .filter((a) => a.type === "character")
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
}

export function getAccessibleActors() {
  const chars = getPlayerCharacters();
  if (game.user.isGM) return chars;
  return chars.filter((a) => a.isOwner);
}

export function resolveDefaultActor() {
  if (!game.user) return null;
  if (game.user.isGM) {
    const controlled = canvas?.tokens?.controlled?.[0]?.actor;
    if (controlled?.type === "character") return controlled;
    return getPlayerCharacters()[0] ?? null;
  }
  if (game.user.character?.type === "character") return game.user.character;
  return getAccessibleActors()[0] ?? null;
}

export function getActorStrMod(actor) {
  return Number(actor?.system?.abilities?.str?.mod ?? 0);
}

export function getActorGold(actor) {
  return Math.max(0, Number(actor?.system?.currency?.gp ?? 0));
}

// =============================================================================
// ДЕТЕКЦИЯ ДЕЛИРИУМА (КРИСТАЛЛЫ, ОСКОЛКИ, КУСОЧКИ, ЖЕОДЫ, ПЫЛЬ)
// =============================================================================

export function isDeleriumItem(entry) {
  if (!entry) return false;
  if (entry.isDelerium === true) return true;
  if (entry.isDelerium === false) return false;

  const name = String(entry.name || "").toLowerCase();
  const desc = String(entry.description || "").replace(/<[^>]+>/g, " ").toLowerCase();
  const keywords = getDeleriumKeywordsList();

  // 1. Прямое совпадение ключевых слов делириума в названии
  for (const kw of keywords) {
    if (kw && name.includes(kw)) return true;
  }

  // 2. Кусочек / осколок / кристалл / жеода / пыль в названии + упоминание делириума/заражения в описании
  const looksLikeFragment = DELERIUM_FRAGMENT_WORDS.some((w) => name.includes(w));
  if (looksLikeFragment) {
    if (DELERIUM_DESC_HINTS.some((h) => desc.includes(h))) return true;
    // Если предмет типа loot и в описании нет текста, но в названии явно «осколок/кусочек/кристалл» + кастомные слова
    for (const kw of keywords) {
      if (kw && desc.includes(kw)) return true;
    }
  }

  return false;
}

export function getDeleriumSummary(state, catalog = null) {
  const list = catalog ?? getPouchCatalog();
  const shieldedComps = new Set(
    list
      .filter((p) => p.compartmentMode === "dedicated" && p.shieldDelerium)
      .map((p) => p.id)
  );

  let shieldedQty = 0;
  let unshieldedQty = 0;
  const unshieldedNames = [];

  for (const it of state.items) {
    if (!isDeleriumItem(it)) continue;
    const qty = Math.max(1, Number(it.qty) || 1);
    if (shieldedComps.has(it.compartment)) {
      shieldedQty += qty;
    } else {
      unshieldedQty += qty;
      unshieldedNames.push(`${it.name}${qty > 1 ? ` ×${qty}` : ""}`);
    }
  }

  // Максимальная вместимость экранированных слотов (надетых)
  let shieldCapacity = 0;
  const eq = new Set(state.equippedPouches);
  for (const p of list) {
    if (eq.has(p.id) && p.compartmentMode === "dedicated" && p.shieldDelerium) {
      shieldCapacity += p.slots;
    }
  }

  return {
    shieldedQty,
    unshieldedQty,
    shieldCapacity,
    hasDanger: unshieldedQty > 0,
    unshieldedNames
  };
}

// =============================================================================
// ОТСЕКИ, ВМЕСТИМОСТЬ, ФИЛЬТРЫ И СТАКИ
// =============================================================================

export function getAccentStyle(accentKey) {
  if (COMPARTMENT_ACCENTS[accentKey]) return COMPARTMENT_ACCENTS[accentKey];
  if (typeof accentKey === "string" && /^#[0-9a-f]{3,8}$/i.test(accentKey)) {
    return {
      label: accentKey,
      color: accentKey,
      tint: `${accentKey}22`,
      border: `${accentKey}80`
    };
  }
  return COMPARTMENT_ACCENTS.gold;
}

export function getCompartmentHint(pouch) {
  if (!pouch) return "Любые предметы";
  const parts = [];
  if (pouch.filterType === "consumable") parts.push("Только зелья и расходники");
  else if (pouch.filterType === "loot") parts.push("Только лут и материалы");
  else if (pouch.filterType === "delerium") parts.push("Кристаллы, осколки и кусочки делириума");
  else if (pouch.filterType === "keywords" && pouch.filterKeywords) parts.push(`Фильтр: ${pouch.filterKeywords}`);
  else parts.push("Любые предметы");

  if (pouch.shieldDelerium) parts.push("Экранировано от заражения");
  if (pouch.slotMaxStack > 0) parts.push(`до ${pouch.slotMaxStack} шт./слот`);
  else if (pouch.stackBonusConsumable > 5) parts.push(`стак зелий до ${pouch.stackBonusConsumable}`);
  else if (pouch.stackBonusLoot > 5) parts.push(`стак лута до ${pouch.stackBonusLoot}`);

  return parts.join(" • ");
}

/**
 * Возвращает список всех активных отсеков рюкзака (основной + надетые dedicated-подсумки
 * + любые отсеки, в которых по какой-то причине остались предметы).
 */
export function getBackpackCompartments(actor, state, catalog = null) {
  const list = catalog ?? getPouchCatalog();
  const strMod = getActorStrMod(actor);
  const baseMain = Math.max(1, 10 + strMod);
  const eq = new Set(state.equippedPouches);

  let mainCap = baseMain;
  const dedicated = [];

  for (const p of list) {
    if (!eq.has(p.id)) continue;
    if (p.compartmentMode === "main") {
      mainCap += p.slots;
    } else {
      dedicated.push({
        id: p.id,
        title: p.name,
        icon: p.icon,
        capacity: p.slots,
        hint: getCompartmentHint(p),
        accent: getAccentStyle(p.accent),
        pouch: p,
        shieldDelerium: Boolean(p.shieldDelerium)
      });
    }
  }

  // Если в рюкзаке есть предметы в отсеке, чей подсумок был удалён/снят — показываем этот отсек с capacity = 0 (overflow)
  const knownIds = new Set(["main", ...dedicated.map((c) => c.id)]);
  for (const it of state.items) {
    if (knownIds.has(it.compartment)) continue;
    knownIds.add(it.compartment);
    const p = getPouchById(it.compartment, list);
    dedicated.push({
      id: it.compartment,
      title: p?.name ?? `Снятый отсек (${it.compartment})`,
      icon: p?.icon ?? "fa-solid fa-box-open",
      capacity: 0,
      hint: "Переложи предметы в доступные слоты",
      accent: getAccentStyle("crimson"),
      pouch: p,
      shieldDelerium: false,
      isOrphan: true
    });
  }

  const compartments = [
    {
      id: "main",
      title: "Основной отсек",
      icon: "fa-solid fa-boxes-stacked",
      capacity: mainCap,
      hint: "Любые предметы",
      accent: getAccentStyle("gold"),
      pouch: null,
      shieldDelerium: false
    },
    ...dedicated
  ];

  const total = compartments.reduce((sum, c) => sum + c.capacity, 0);
  const byId = Object.fromEntries(compartments.map((c) => [c.id, c]));

  return {
    baseMain,
    strMod,
    mainCap,
    total,
    compartments,
    byId
  };
}

export function detectDefaultSizeMode(itemType) {
  return (itemType === "consumable" || itemType === "loot") ? "small" : "large";
}

export function getMaxStack(entry, equippedPouches, compartmentId = null, catalog = null) {
  const list = catalog ?? getPouchCatalog();

  // Если отсек задаёт жёсткий лимит стака на слот (например, Свинцовый подсумок = 1 шт./слот)
  if (compartmentId && compartmentId !== "main") {
    const compPouch = getPouchById(compartmentId, list);
    if (compPouch && compPouch.slotMaxStack > 0) {
      return compPouch.slotMaxStack;
    }
  }

  const mode = entry.sizeMode || detectDefaultSizeMode(entry.type);
  if (mode === "large") return 1;

  const eq = new Set(equippedPouches || []);
  let cap = 5;

  if (entry.type === "consumable") {
    for (const p of list) {
      if (eq.has(p.id) && p.stackBonusConsumable > cap) cap = p.stackBonusConsumable;
    }
  } else if (entry.type === "loot") {
    for (const p of list) {
      if (eq.has(p.id) && p.stackBonusLoot > cap) cap = p.stackBonusLoot;
    }
  }

  return cap;
}

export function isAllowedInCompartment(entry, compartmentId, catalog = null) {
  if (compartmentId === "main") return true;
  const pouch = getPouchById(compartmentId, catalog);
  if (!pouch || pouch.compartmentMode !== "dedicated") return false;

  switch (pouch.filterType) {
    case "any":
      return true;
    case "consumable":
      return entry.type === "consumable";
    case "loot":
      return entry.type === "loot";
    case "delerium":
      return isDeleriumItem(entry);
    case "keywords": {
      const kws = String(pouch.filterKeywords || "")
        .split(/[,;\n]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (!kws.length) return true;
      const name = String(entry.name || "").toLowerCase();
      return kws.some((k) => name.includes(k));
    }
    default:
      return true;
  }
}

export function getCompartmentRejectReason(compartmentId, catalog = null) {
  const pouch = getPouchById(compartmentId, catalog);
  if (!pouch) return "Этот отсек недоступен.";
  if (pouch.filterType === "consumable") return `В «${pouch.name}» можно класть только зелья и расходники.`;
  if (pouch.filterType === "loot") return `В «${pouch.name}» можно класть только мелкий лут и материалы.`;
  if (pouch.filterType === "delerium") return `В «${pouch.name}» можно класть только кристаллы, осколки и кусочки делириума.`;
  if (pouch.filterType === "keywords") return `Предмет не подходит под фильтр отсека «${pouch.name}» (${pouch.filterKeywords}).`;
  return `Предмет не подходит для отсека «${pouch.name}».`;
}

// =============================================================================
// КОНВЕРТАЦИЯ FOUNDRY ITEM <-> СЛОТ РЮКЗАКА
// =============================================================================

export function extractItemPriceGp(item) {
  const p = item?.system?.price;
  if (!p) return 0;
  const val = Number(p.value ?? p) || 0;
  const mult = { pp: 10, gp: 1, ep: 0.5, sp: 0.1, cp: 0.01 };
  const denom = String(p.denomination ?? "gp").toLowerCase();
  return Math.round(val * (mult[denom] ?? 1) * 100) / 100;
}

export function extractItemWeight(item) {
  const w = item?.system?.weight;
  if (typeof w === "number") return w;
  return Number(w?.value ?? 0) || 0;
}

export function buildPayloadFromFoundryItem(item) {
  const type = item.type || "loot";
  const qty = Math.max(1, Math.round(Number(item.system?.quantity ?? 1) || 1));
  const payload = {
    name: item.name || "Неизвестный предмет",
    img: item.img || "icons/svg/item-bag.svg",
    type,
    uuid: item.uuid || "",
    qty,
    sizeMode: detectDefaultSizeMode(type),
    priceGp: extractItemPriceGp(item),
    weight: extractItemWeight(item),
    description: item.system?.description?.value || "",
    isDelerium: null
  };
  return payload;
}

/**
 * Собирает валидный dnd5e Item-объект для внешнего Drag & Drop на любой лист / директорию Foundry.
 */
export function buildFoundryItemDataFromSlot(slotItem) {
  const validTypes = new Set(["weapon", "equipment", "consumable", "tool", "loot", "container"]);
  const type = validTypes.has(slotItem.type) ? slotItem.type : "loot";
  return {
    name: slotItem.name || "Предмет из рюкзака",
    type,
    img: slotItem.img || "icons/svg/item-bag.svg",
    system: {
      quantity: Math.max(1, Number(slotItem.qty) || 1),
      price: {
        value: Number(slotItem.priceGp) || 0,
        denomination: "gp"
      },
      weight: {
        value: Number(slotItem.weight) || 0,
        units: "lb"
      },
      description: {
        value: slotItem.description || ""
      }
    }
  };
}

// =============================================================================
// ОПЕРАЦИИ СО СЛОТАМИ (ДОБАВЛЕНИЕ, ПЕРЕМЕЩЕНИЕ, КОМПАКТИЗАЦИЯ)
// =============================================================================

function getOccupiedSet(items, compartment) {
  const set = new Set();
  for (const it of items) {
    if (it.compartment === compartment) set.add(it.slotIndex);
  }
  return set;
}

function findFreeSlotIndex(items, compartment, capacity) {
  const used = getOccupiedSet(items, compartment);
  for (let i = 0; i < capacity; i++) {
    if (!used.has(i)) return i;
  }
  return -1;
}

function buildAutoFillOrder(payload, info, preferred) {
  const order = [];
  const push = (id) => {
    if (id && !order.includes(id) && info.byId[id]?.capacity > 0) order.push(id);
  };

  if (preferred?.compartment) push(preferred.compartment);

  const isDel = isDeleriumItem(payload);
  // 1. Если это делириум — приоритетно экранированные отсеки!
  if (isDel) {
    for (const c of info.compartments) {
      if (c.shieldDelerium) push(c.id);
    }
  }

  // 2. Специализированные отсеки под тип предмета
  for (const c of info.compartments) {
    if (c.id === "main") continue;
    if (c.pouch?.filterType === "delerium" && isDel) push(c.id);
    if (c.pouch?.filterType === "consumable" && payload.type === "consumable") push(c.id);
    if (c.pouch?.filterType === "loot" && payload.type === "loot") push(c.id);
    if (c.pouch?.filterType === "keywords" && isAllowedInCompartment(payload, c.id)) push(c.id);
  }

  // 3. Основной отсек
  push("main");

  // 4. Остальные универсальные выделенные отсеки
  for (const c of info.compartments) {
    if (c.id !== "main" && c.pouch?.filterType === "any") push(c.id);
  }

  return order;
}

export function simulateAddItem(actor, state, payload, preferred = null) {
  const catalog = getPouchCatalog();
  const next = foundry.utils.deepClone(state);
  const info = getBackpackCompartments(actor, next, catalog);
  let remaining = Math.max(1, Math.round(Number(payload.qty) || 1));

  if (preferred?.compartment) {
    if (!isAllowedInCompartment(payload, preferred.compartment, catalog)) {
      return { ok: false, reason: getCompartmentRejectReason(preferred.compartment, catalog) };
    }
    if ((info.byId[preferred.compartment]?.capacity ?? 0) <= 0) {
      return { ok: false, reason: "Этот отсек недоступен." };
    }
  }

  const canStackWith = (existing, compId) => {
    const maxStack = getMaxStack(payload, next.equippedPouches, compId, catalog);
    return (
      maxStack > 1 &&
      existing.name === payload.name &&
      existing.type === payload.type &&
      (existing.sizeMode || detectDefaultSizeMode(existing.type)) !== "large" &&
      (payload.sizeMode || detectDefaultSizeMode(payload.type)) !== "large" &&
      existing.qty < maxStack
    );
  };

  // 1. Конкретный слот при явном сбросе
  if (preferred && Number.isInteger(preferred.slotIndex)) {
    const { compartment, slotIndex } = preferred;
    const cap = info.byId[compartment]?.capacity ?? 0;
    const maxStack = getMaxStack(payload, next.equippedPouches, compartment, catalog);
    const atSlot = next.items.find((i) => i.compartment === compartment && i.slotIndex === slotIndex);

    if (atSlot) {
      if (canStackWith(atSlot, compartment)) {
        const add = Math.min(remaining, maxStack - atSlot.qty);
        atSlot.qty += add;
        remaining -= add;
      }
    } else if (slotIndex >= 0 && slotIndex < cap) {
      const add = Math.min(remaining, maxStack);
      next.items.push({
        id: foundry.utils.randomID(),
        compartment,
        slotIndex,
        name: payload.name,
        img: payload.img,
        type: payload.type,
        uuid: payload.uuid || "",
        qty: add,
        sizeMode: payload.sizeMode || detectDefaultSizeMode(payload.type),
        priceGp: Number(payload.priceGp) || 0,
        weight: Number(payload.weight) || 0,
        description: payload.description || "",
        isDelerium: payload.isDelerium ?? null
      });
      remaining -= add;
    }
  }

  const order = buildAutoFillOrder(payload, info, preferred);

  // 2. Докладываем в существующие неполные стаки
  if (remaining > 0) {
    for (const compId of order) {
      if (!isAllowedInCompartment(payload, compId, catalog)) continue;
      const maxStack = getMaxStack(payload, next.equippedPouches, compId, catalog);
      if (maxStack <= 1) continue;
      for (const existing of next.items) {
        if (existing.compartment !== compId) continue;
        if (!canStackWith(existing, compId)) continue;
        const add = Math.min(remaining, maxStack - existing.qty);
        existing.qty += add;
        remaining -= add;
        if (remaining <= 0) break;
      }
      if (remaining <= 0) break;
    }
  }

  // 3. Раскладываем остаток в свободные слоты
  if (remaining > 0) {
    for (const compId of order) {
      if (!isAllowedInCompartment(payload, compId, catalog)) continue;
      const cap = info.byId[compId]?.capacity ?? 0;
      const maxStack = getMaxStack(payload, next.equippedPouches, compId, catalog);
      while (remaining > 0) {
        const freeIdx = findFreeSlotIndex(next.items, compId, cap);
        if (freeIdx === -1) break;
        const add = Math.min(remaining, maxStack);
        next.items.push({
          id: foundry.utils.randomID(),
          compartment: compId,
          slotIndex: freeIdx,
          name: payload.name,
          img: payload.img,
          type: payload.type,
          uuid: payload.uuid || "",
          qty: add,
          sizeMode: payload.sizeMode || detectDefaultSizeMode(payload.type),
          priceGp: Number(payload.priceGp) || 0,
          weight: Number(payload.weight) || 0,
          description: payload.description || "",
          isDelerium: payload.isDelerium ?? null
        });
        remaining -= add;
      }
      if (remaining <= 0) break;
    }
  }

  if (remaining > 0) {
    return {
      ok: false,
      reason: `Рюкзак переполнен! «${payload.name}» (${payload.qty} шт.) не помещается — освободи слоты.`
    };
  }

  return { ok: true, state: next };
}

export async function addItemToActorBackpack(actor, payload, preferred = null) {
  const state = getBackpackState(actor);
  const res = simulateAddItem(actor, state, payload, preferred);
  if (!res.ok) {
    ui.notifications.warn(res.reason);
    return false;
  }
  await saveBackpackState(actor, res.state);
  return true;
}

export async function moveOrSwapInternalSlot(actor, sourceSlotId, targetComp, targetIndex) {
  const catalog = getPouchCatalog();
  const state = getBackpackState(actor);
  const info = getBackpackCompartments(actor, state, catalog);
  const src = state.items.find((i) => i.id === sourceSlotId);
  if (!src) return;

  const targetCap = info.byId[targetComp]?.capacity ?? 0;
  if (targetIndex < 0 || targetIndex >= targetCap) return;
  if (src.compartment === targetComp && src.slotIndex === targetIndex) return;

  if (!isAllowedInCompartment(src, targetComp, catalog)) {
    ui.notifications.warn(getCompartmentRejectReason(targetComp, catalog));
    return;
  }

  const targetMaxStack = getMaxStack(src, state.equippedPouches, targetComp, catalog);
  const dst = state.items.find((i) => i.compartment === targetComp && i.slotIndex === targetIndex);

  if (!dst) {
    // Если перетаскиваем стак больше лимита целевого отсека (например 3 осколка в 1 слот Свинцового) — отделяем допустимую часть!
    if (src.qty > targetMaxStack) {
      src.qty -= targetMaxStack;
      state.items.push({
        ...foundry.utils.deepClone(src),
        id: foundry.utils.randomID(),
        compartment: targetComp,
        slotIndex: targetIndex,
        qty: targetMaxStack
      });
    } else {
      src.compartment = targetComp;
      src.slotIndex = targetIndex;
    }
    await saveBackpackState(actor, state);
    return;
  }

  // Объединение стаков
  const dstMaxStack = getMaxStack(dst, state.equippedPouches, targetComp, catalog);
  if (
    dstMaxStack > 1 &&
    dst.name === src.name &&
    dst.type === src.type &&
    (dst.sizeMode || detectDefaultSizeMode(dst.type)) !== "large" &&
    (src.sizeMode || detectDefaultSizeMode(src.type)) !== "large" &&
    dst.qty < dstMaxStack
  ) {
    const moveAmt = Math.min(src.qty, dstMaxStack - dst.qty);
    dst.qty += moveAmt;
    src.qty -= moveAmt;
    if (src.qty <= 0) {
      state.items = state.items.filter((i) => i.id !== src.id);
    }
    await saveBackpackState(actor, state);
    return;
  }

  // Обмен местами
  if (!isAllowedInCompartment(dst, src.compartment, catalog)) {
    ui.notifications.warn("Нельзя поменять эти предметы местами из-за ограничений отсека.");
    return;
  }

  const srcMaxStack = getMaxStack(dst, state.equippedPouches, src.compartment, catalog);
  if (src.qty > targetMaxStack || dst.qty > srcMaxStack) {
    ui.notifications.warn("Нельзя поменять местами: размер стака превышает лимит целевого отсека.");
    return;
  }

  const oldComp = src.compartment;
  const oldIdx = src.slotIndex;
  src.compartment = targetComp;
  src.slotIndex = targetIndex;
  dst.compartment = oldComp;
  dst.slotIndex = oldIdx;
  await saveBackpackState(actor, state);
}

/**
 * Компактизация рюкзака: объединяет одинаковые стаки внутри каждого отсека и сдвигает слоты без дыр.
 */
export async function compactActorBackpack(actor) {
  const catalog = getPouchCatalog();
  const state = getBackpackState(actor);
  const info = getBackpackCompartments(actor, state, catalog);
  const nextItems = [];

  for (const comp of info.compartments) {
    const inComp = state.items
      .filter((i) => i.compartment === comp.id)
      .sort((a, b) => a.slotIndex - b.slotIndex);

    const merged = [];
    for (const item of inComp) {
      const clone = foundry.utils.deepClone(item);
      const maxStack = getMaxStack(clone, state.equippedPouches, comp.id, catalog);
      if (maxStack > 1) {
        for (const existing of merged) {
          if (
            existing.name === clone.name &&
            existing.type === clone.type &&
            (existing.sizeMode || detectDefaultSizeMode(existing.type)) !== "large" &&
            (clone.sizeMode || detectDefaultSizeMode(clone.type)) !== "large" &&
            existing.qty < maxStack
          ) {
            const add = Math.min(clone.qty, maxStack - existing.qty);
            existing.qty += add;
            clone.qty -= add;
            if (clone.qty <= 0) break;
          }
        }
      }
      if (clone.qty > 0) merged.push(clone);
    }

    merged.forEach((it, idx) => {
      it.slotIndex = idx;
      nextItems.push(it);
    });
  }

  state.items = nextItems;
  await saveBackpackState(actor, state);
  ui.notifications.info(`Слоты в рюкзаке ${actor.name} упорядочены.`);
}

// =============================================================================
// ТОРГОВЛЯ И УПРАВЛЕНИЕ ПОДСУМКАМИ
// =============================================================================

export async function buyPouch(actor, pouchId) {
  const pouch = getPouchById(pouchId);
  if (!pouch) return;

  if (!pouch.inShop && !game.user.isGM) {
    ui.notifications.warn("Этот подсумок недоступен для покупки — его может выдать только Мастер.");
    return;
  }

  if (isShopLocked() && !game.user.isGM) {
    ui.notifications.warn("Лавка торговца закрыта: отряд находится на вылазке!");
    return;
  }

  const state = getBackpackState(actor);
  if (state.ownedPouches.includes(pouch.id)) {
    ui.notifications.info("Этот подсумок уже куплен.");
    return;
  }

  const price = pouch.price;
  const currentGp = getActorGold(actor);

  if (currentGp < price) {
    ui.notifications.warn(`Недостаточно золота на листе персонажа: нужно ${price} зм, а в кошельке ${currentGp} зм.`);
    return;
  }

  await actor.update({ "system.currency.gp": currentGp - price });

  state.ownedPouches.push(pouch.id);
  const maxEq = getMaxEquippedPouches();
  let autoEquipped = false;
  if (state.equippedPouches.length < maxEq) {
    state.equippedPouches.push(pouch.id);
    autoEquipped = true;
  }

  await saveBackpackState(actor, state);
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `
      <div style="border-left:3px solid #d4a24c; padding:6px 10px; background:#121621; color:#ece2cf; border-radius:4px; font-size:13px;">
        <div style="font-weight:700; color:#f2cf80;">Покупка подсумка — ${escapeHtml(actor.name)}</div>
        <div>Приобретён <strong>${escapeHtml(pouch.name)}</strong> (${escapeHtml(pouch.tag)}) за <strong>${price} зм</strong>.</div>
        <div style="opacity:.8; font-size:12px;">Остаток золота: ${currentGp - price} зм.${autoEquipped ? " Подсумок сразу пристёгнут к рюкзаку." : " Достигнут лимит надетых подсумков — надень его вручную."}</div>
      </div>`
  });
}

export async function grantPouchAsGM(actor, pouchId) {
  if (!game.user.isGM) return;
  const pouch = getPouchById(pouchId);
  if (!pouch) return;
  const state = getBackpackState(actor);

  if (state.ownedPouches.includes(pouch.id)) {
    ui.notifications.info(`У ${actor.name} уже есть «${pouch.name}».`);
    return;
  }

  state.ownedPouches.push(pouch.id);
  const maxEq = getMaxEquippedPouches();
  if (state.equippedPouches.length < maxEq) {
    state.equippedPouches.push(pouch.id);
  }
  await saveBackpackState(actor, state);
  ui.notifications.info(`Персонажу ${actor.name} выдан подсумок «${pouch.name}».`);
}

export async function revokePouchAsGM(actor, pouchId) {
  if (!game.user.isGM) return;
  const pouch = getPouchById(pouchId);
  const state = getBackpackState(actor);
  if (!state.ownedPouches.includes(pouchId)) return;

  if (state.equippedPouches.includes(pouchId)) {
    ui.notifications.warn("Сначала сними подсумок с рюкзака персонажа, чтобы забрать его.");
    return;
  }

  state.ownedPouches = state.ownedPouches.filter((id) => id !== pouchId);
  await saveBackpackState(actor, state);
  ui.notifications.info(`Подсумок «${pouch?.name ?? pouchId}» убран у ${actor.name}.`);
}

export async function toggleEquipPouch(actor, pouchId) {
  const catalog = getPouchCatalog();
  const pouch = getPouchById(pouchId, catalog);
  if (!pouch) return;
  const state = getBackpackState(actor);
  if (!state.ownedPouches.includes(pouch.id)) return;

  const isEq = state.equippedPouches.includes(pouch.id);
  if (isEq) {
    const testState = foundry.utils.deepClone(state);
    testState.equippedPouches = testState.equippedPouches.filter((id) => id !== pouch.id);
    const newInfo = getBackpackCompartments(actor, testState, catalog);

    const overflowItem = testState.items.find((it) => {
      const cap = newInfo.byId[it.compartment]?.capacity ?? 0;
      return it.slotIndex >= cap;
    });
    if (overflowItem) {
      const compTitle = newInfo.byId[overflowItem.compartment]?.title ?? overflowItem.compartment;
      ui.notifications.warn(`Сначала освободи слоты отсека «${compTitle}», чтобы снять «${pouch.name}»!`);
      return;
    }

    const stackOverflow = testState.items.find(
      (it) => it.qty > getMaxStack(it, testState.equippedPouches, it.compartment, catalog)
    );
    if (stackOverflow) {
      ui.notifications.warn(`В стаке «${stackOverflow.name}» (${stackOverflow.qty} шт.) больше предметов, чем разрешено без этого подсумка. Сначала уменьши стак.`);
      return;
    }

    await saveBackpackState(actor, testState);
  } else {
    const maxEq = getMaxEquippedPouches();
    if (state.equippedPouches.length >= maxEq) {
      ui.notifications.warn(`Можно надеть не более ${maxEq} подсумков одновременно. Сначала сними один из текущих.`);
      return;
    }
    state.equippedPouches.push(pouch.id);
    await saveBackpackState(actor, state);
  }
}

export async function sellPouch(actor, pouchId) {
  if (isShopLocked() && !game.user.isGM) {
    ui.notifications.warn("Лавка торговца закрыта во время вылазки!");
    return;
  }
  const pouch = getPouchById(pouchId);
  if (!pouch) return;
  const state = getBackpackState(actor);
  if (!state.ownedPouches.includes(pouch.id)) return;
  if (state.equippedPouches.includes(pouch.id)) {
    ui.notifications.warn("Сначала сними подсумок с рюкзака, прежде чем продать его.");
    return;
  }

  const refund = Math.floor((pouch.price || 0) * 0.5);
  const ok = await confirmDialog(
    "Продать подсумок",
    `<p>Продать <strong>${escapeHtml(pouch.name)}</strong> торговцу за <strong>${refund} зм</strong> (50% от цены)?</p>`
  );
  if (!ok) return;

  const currentGp = getActorGold(actor);
  await actor.update({ "system.currency.gp": currentGp + refund });
  state.ownedPouches = state.ownedPouches.filter((id) => id !== pouch.id);
  await saveBackpackState(actor, state);
  ui.notifications.info(`Подсумок продан за +${refund} зм.`);
}

// =============================================================================
// ПЕРЕДАЧА ПРЕДМЕТА СОЮЗНИКУ (ЧЕРЕЗ СОКЕТЫ ДЛЯ ИГРОКОВ)
// =============================================================================

export async function executeTransferAsGM({ sourceActorId, targetActorId, slotId, qty, senderUserId, preferred = null }) {
  const srcActor = game.actors.get(sourceActorId);
  const dstActor = game.actors.get(targetActorId);
  if (!srcActor || !dstActor) return { ok: false, reason: "Персонаж не найден." };
  if (srcActor.id === dstActor.id) return { ok: false, reason: "Нельзя передать предмет самому себе." };

  const sender = game.users.get(senderUserId);
  if (sender && !sender.isGM && !srcActor.testUserPermission(sender, "OWNER")) {
    return { ok: false, reason: "Нет прав на этот рюкзак." };
  }

  const srcState = getBackpackState(srcActor);
  const srcItem = srcState.items.find((i) => i.id === slotId);
  if (!srcItem) return { ok: false, reason: "Предмет уже перемещён или удалён." };

  const sendQty = Math.max(1, Math.min(srcItem.qty, Math.round(Number(qty) || 1)));
  const payload = {
    name: srcItem.name,
    img: srcItem.img,
    type: srcItem.type,
    uuid: srcItem.uuid,
    qty: sendQty,
    sizeMode: srcItem.sizeMode,
    priceGp: srcItem.priceGp,
    weight: srcItem.weight,
    description: srcItem.description,
    isDelerium: srcItem.isDelerium ?? null
  };

  const dstState = getBackpackState(dstActor);
  const sim = simulateAddItem(dstActor, dstState, payload, preferred);
  if (!sim.ok) {
    return { ok: false, reason: `У ${dstActor.name} не хватает места в рюкзаке!` };
  }

  srcItem.qty -= sendQty;
  if (srcItem.qty <= 0) {
    srcState.items = srcState.items.filter((i) => i.id !== srcItem.id);
  }
  await saveBackpackState(srcActor, srcState);
  await saveBackpackState(dstActor, sim.state);

  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: srcActor }),
    content: `
      <div style="border-left:3px solid #7ca2c9; padding:6px 10px; background:#121621; color:#ece2cf; border-radius:4px; font-size:13px;">
        <strong>${escapeHtml(srcActor.name)}</strong> передаёт в рюкзак <strong>${escapeHtml(dstActor.name)}</strong>:
        <br>• <strong>${escapeHtml(payload.name)}</strong> ×${sendQty}
      </div>`
  });

  return { ok: true, message: `Передано ${dstActor.name}: ${payload.name} ×${sendQty}` };
}

export async function requestTransferItem(sourceActor, targetActorId, slotId, qty, preferred = null) {
  if (game.user.isGM) {
    const res = await executeTransferAsGM({
      sourceActorId: sourceActor.id,
      targetActorId,
      slotId,
      qty,
      senderUserId: game.user.id,
      preferred
    });
    if (res.ok) ui.notifications.info(res.message);
    else ui.notifications.warn(res.reason);
    return res.ok;
  }

  if (!game.users.activeGM) {
    ui.notifications.warn("Для передачи предмета в рюкзак союзника Мастер должен быть в сети.");
    return false;
  }

  game.socket.emit(SOCKET_NAME, {
    action: "transferItem",
    sourceActorId: sourceActor.id,
    targetActorId,
    slotId,
    qty,
    senderUserId: game.user.id,
    preferred
  });
  return true;
}
