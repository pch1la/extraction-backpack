/**
 * Extraction Slot Backpack v1.0.0
 * Совместимость: Foundry VTT v14.x + dnd5e 6.x
 */

const MODULE_ID = "extraction-backpack";
const SOCKET_NAME = `module.${MODULE_ID}`;
const WIDGET_ID = "ebp-floating-widget";
const POS_STORAGE_KEY = `${MODULE_ID}-widget-pos`;

const POUCH_CATALOG = [
  {
    id: "belt",
    name: "Поясной подсумок",
    icon: "fa-solid fa-box-archive",
    defaultPrice: 50,
    compartment: "main",
    slots: 2,
    tag: "+2 общих слота",
    desc: "Удобный кожаный подсумок на ремень. Добавляет 2 универсальных слота в основной отсек под любые предметы."
  },
  {
    id: "med",
    name: "Аптечный подсумок",
    icon: "fa-solid fa-kit-medical",
    defaultPrice: 100,
    compartment: "med",
    slots: 2,
    tag: "+2 мед-слота • стак зелий до 8",
    desc: "Выделенный санитарный отсек на 2 слота под зелья и расходники. Дополнительно увеличивает стак всех расходников в рюкзаке с 5 до 8 шт."
  },
  {
    id: "craft",
    name: "Ремесленный пенал",
    icon: "fa-solid fa-screwdriver-wrench",
    defaultPrice: 120,
    compartment: "craft",
    slots: 2,
    tag: "+2 слота лута • стак лута до 10",
    desc: "Органайзер с перегородками на 2 слота под мелкий лут и материалы. Увеличивает стак лута и реагентов в рюкзаке с 5 до 10 шт."
  },
  {
    id: "safe",
    name: "Защищённый контейнер «Сейф»",
    icon: "fa-solid fa-vault",
    defaultPrice: 200,
    compartment: "safe",
    slots: 2,
    tag: "+2 защищённых слота (не теряются)",
    desc: "Укреплённый герметичный кейс на 2 универсальных слота. Предметы внутри Сейфа сохраняются даже при провале вылазки."
  },
  {
    id: "raid",
    name: "Рейдовый баул",
    icon: "fa-solid fa-suitcase",
    defaultPrice: 250,
    compartment: "main",
    slots: 4,
    tag: "+4 общих слота",
    desc: "Вместительный экспедиционный баул с усиленным каркасом. Максимальная прибавка к основному отсеку (+4 универсальных слота)."
  }
];

const COMPARTMENT_META = {
  main:  { title: "Основной отсек",              icon: "fa-solid fa-boxes-stacked",    cls: "comp-main",  hint: "Любые предметы" },
  safe:  { title: "Защищённый контейнер «Сейф»", icon: "fa-solid fa-shield-halved",    cls: "comp-safe",  hint: "Содержимое сохраняется при провале вылазки" },
  med:   { title: "Аптечный подсумок",           icon: "fa-solid fa-kit-medical",      cls: "comp-med",   hint: "Только зелья и расходники (стак до 8)" },
  craft: { title: "Ремесленный пенал",           icon: "fa-solid fa-screwdriver-wrench", cls: "comp-craft", hint: "Только лут и материалы (стак до 10)" }
};

const DEFAULT_BACKPACK = {
  items: [],           // [{ id, compartment, slotIndex, name, img, type, uuid, qty, sizeMode, priceGp, weight, description }]
  ownedPouches: [],    // ["belt", "safe", ...]
  equippedPouches: []  // ["belt", "safe", ...]
};

let backpackApp = null;

// =============================================================================
// УТИЛИТЫ И НАСТРОЙКИ
// =============================================================================

function escapeHtml(val) {
  return foundry.utils.escapeHTML(String(val ?? ""));
}

function getDragData(event) {
  try {
    const fn = foundry.applications?.ux?.TextEditor?.implementation?.getDragEventData
      ?? TextEditor?.getDragEventData;
    return fn ? fn(event) : JSON.parse(event.dataTransfer?.getData("text/plain") || "{}");
  } catch {
    return {};
  }
}

async function confirmDialog(title, contentHtml) {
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

function getPouchPrices() {
  let overrides = {};
  try {
    overrides = JSON.parse(game.settings.get(MODULE_ID, "pouchPricesJson") || "{}");
  } catch {
    overrides = {};
  }
  const map = {};
  for (const p of POUCH_CATALOG) {
    const v = Number(overrides[p.id]);
    map[p.id] = Number.isFinite(v) && v >= 0 ? Math.round(v) : p.defaultPrice;
  }
  return map;
}

function getMaxEquippedPouches() {
  return Math.max(1, Math.min(5, Number(game.settings.get(MODULE_ID, "maxEquippedPouches")) || 3));
}

function isShopLocked() {
  return Boolean(game.settings.get(MODULE_ID, "raidModeLocked"));
}

function getPlayerCharacters() {
  if (!game.actors) return [];
  return game.actors
    .filter((a) => a.type === "character")
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
}

function getAccessibleActors() {
  const chars = getPlayerCharacters();
  if (game.user.isGM) return chars;
  return chars.filter((a) => a.isOwner);
}

function resolveDefaultActor() {
  if (!game.user) return null;
  if (game.user.isGM) {
    const controlled = canvas?.tokens?.controlled?.[0]?.actor;
    if (controlled?.type === "character") return controlled;
    return getPlayerCharacters()[0] ?? null;
  }
  if (game.user.character?.type === "character") return game.user.character;
  return getAccessibleActors()[0] ?? null;
}

function getActorStrMod(actor) {
  return Number(actor?.system?.abilities?.str?.mod ?? 0);
}

function getActorGold(actor) {
  return Math.max(0, Number(actor?.system?.currency?.gp ?? 0));
}

function getBackpackState(actor) {
  if (!actor) return foundry.utils.deepClone(DEFAULT_BACKPACK);
  const raw = actor.getFlag(MODULE_ID, "data");
  const merged = foundry.utils.mergeObject(foundry.utils.deepClone(DEFAULT_BACKPACK), raw ?? {}, { inplace: false });
  if (!Array.isArray(merged.items)) merged.items = [];
  if (!Array.isArray(merged.ownedPouches)) merged.ownedPouches = [];
  if (!Array.isArray(merged.equippedPouches)) merged.equippedPouches = [];
  return merged;
}

async function saveBackpackState(actor, state) {
  await actor.setFlag(MODULE_ID, "data", state);
  return state;
}

// =============================================================================
// РАСЧЁТ СЛОТОВ, СТАКОВ И ПРАВИЛ ОТСЕКОВ
// =============================================================================

function getCompartmentCapacities(actor, state) {
  const strMod = getActorStrMod(actor);
  const baseMain = Math.max(1, 10 + strMod);
  const eq = new Set(state.equippedPouches);

  let main = baseMain;
  let safe = 0;
  let med = 0;
  let craft = 0;

  for (const p of POUCH_CATALOG) {
    if (!eq.has(p.id)) continue;
    if (p.compartment === "main") main += p.slots;
    if (p.compartment === "safe") safe += p.slots;
    if (p.compartment === "med") med += p.slots;
    if (p.compartment === "craft") craft += p.slots;
  }

  return {
    baseMain,
    strMod,
    main,
    safe,
    med,
    craft,
    total: main + safe + med + craft
  };
}

function detectDefaultSizeMode(itemType) {
  return (itemType === "consumable" || itemType === "loot") ? "small" : "large";
}

function getMaxStack(entry, equippedPouches) {
  const mode = entry.sizeMode || detectDefaultSizeMode(entry.type);
  if (mode === "large") return 1;
  const eq = new Set(equippedPouches || []);
  if (entry.type === "consumable" && eq.has("med")) return 8;
  if (entry.type === "loot" && eq.has("craft")) return 10;
  return 5;
}

function isAllowedInCompartment(entry, compartment) {
  if (compartment === "main" || compartment === "safe") return true;
  if (compartment === "med") return entry.type === "consumable";
  if (compartment === "craft") return entry.type === "loot";
  return false;
}

function getCompartmentRejectReason(compartment) {
  if (compartment === "med") return "В Аптечный подсумок можно класть только зелья и расходники.";
  if (compartment === "craft") return "В Ремесленный пенал можно класть только мелкий лут и материалы.";
  return "Предмет не подходит для этого отсека.";
}

function extractItemPriceGp(item) {
  const p = item?.system?.price;
  if (!p) return 0;
  const val = Number(p.value ?? p) || 0;
  const mult = { pp: 10, gp: 1, ep: 0.5, sp: 0.1, cp: 0.01 };
  const denom = String(p.denomination ?? "gp").toLowerCase();
  return Math.round(val * (mult[denom] ?? 1) * 100) / 100;
}

function extractItemWeight(item) {
  const w = item?.system?.weight;
  if (typeof w === "number") return w;
  return Number(w?.value ?? 0) || 0;
}

function buildPayloadFromFoundryItem(item) {
  const type = item.type || "loot";
  const qty = Math.max(1, Math.round(Number(item.system?.quantity ?? 1) || 1));
  return {
    name: item.name || "Неизвестный предмет",
    img: item.img || "icons/svg/item-bag.svg",
    type,
    uuid: item.uuid || "",
    qty,
    sizeMode: detectDefaultSizeMode(type),
    priceGp: extractItemPriceGp(item),
    weight: extractItemWeight(item),
    description: item.system?.description?.value || ""
  };
}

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

/**
 * Атомарное добавление предмета в рюкзак.
 * Если не хватает слотов — ничего не меняется и возвращается { ok: false, reason }.
 */
function simulateAddItem(actor, state, payload, preferred = null) {
  const next = foundry.utils.deepClone(state);
  const caps = getCompartmentCapacities(actor, next);
  const maxStack = getMaxStack(payload, next.equippedPouches);
  let remaining = Math.max(1, Math.round(Number(payload.qty) || 1));

  // Проверка целевого отсека при явном сбросе в ячейку
  if (preferred?.compartment) {
    if (!isAllowedInCompartment(payload, preferred.compartment)) {
      return { ok: false, reason: getCompartmentRejectReason(preferred.compartment) };
    }
    if (caps[preferred.compartment] <= 0) {
      return { ok: false, reason: "Этот отсек недоступен." };
    }
  }

  const canStackWith = (existing) =>
    maxStack > 1 &&
    existing.name === payload.name &&
    existing.type === payload.type &&
    (existing.sizeMode || detectDefaultSizeMode(existing.type)) !== "large" &&
    existing.qty < maxStack;

  // 1. Если бросили в конкретный слот
  if (preferred && Number.isInteger(preferred.slotIndex)) {
    const { compartment, slotIndex } = preferred;
    const atSlot = next.items.find((i) => i.compartment === compartment && i.slotIndex === slotIndex);
    if (atSlot) {
      if (canStackWith(atSlot)) {
        const add = Math.min(remaining, maxStack - atSlot.qty);
        atSlot.qty += add;
        remaining -= add;
      }
    } else if (slotIndex >= 0 && slotIndex < caps[compartment]) {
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
        description: payload.description || ""
      });
      remaining -= add;
    }
  }

  // Порядок автозаполнения отсеков (спец-подсумки -> основной -> сейф)
  const order = [];
  if (preferred?.compartment) order.push(preferred.compartment);
  if (payload.type === "consumable" && !order.includes("med")) order.push("med");
  if (payload.type === "loot" && !order.includes("craft")) order.push("craft");
  for (const c of ["main", "safe"]) {
    if (!order.includes(c)) order.push(c);
  }

  // 2. Докладываем в существующие неполные стаки
  if (remaining > 0 && maxStack > 1) {
    for (const comp of order) {
      if (caps[comp] <= 0 || !isAllowedInCompartment(payload, comp)) continue;
      for (const existing of next.items) {
        if (existing.compartment !== comp) continue;
        if (!canStackWith(existing)) continue;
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
    for (const comp of order) {
      if (caps[comp] <= 0 || !isAllowedInCompartment(payload, comp)) continue;
      while (remaining > 0) {
        const freeIdx = findFreeSlotIndex(next.items, comp, caps[comp]);
        if (freeIdx === -1) break;
        const add = Math.min(remaining, maxStack);
        next.items.push({
          id: foundry.utils.randomID(),
          compartment: comp,
          slotIndex: freeIdx,
          name: payload.name,
          img: payload.img,
          type: payload.type,
          uuid: payload.uuid || "",
          qty: add,
          sizeMode: payload.sizeMode || detectDefaultSizeMode(payload.type),
          priceGp: Number(payload.priceGp) || 0,
          weight: Number(payload.weight) || 0,
          description: payload.description || ""
        });
        remaining -= add;
      }
      if (remaining <= 0) break;
    }
  }

  if (remaining > 0) {
    return {
      ok: false,
      reason: `Рюкзак переполнен! «${payload.name}» (${payload.qty} шт.) не помещается — придётся что-то выложить.`
    };
  }

  return { ok: true, state: next };
}

async function addItemToActorBackpack(actor, payload, preferred = null) {
  const state = getBackpackState(actor);
  const res = simulateAddItem(actor, state, payload, preferred);
  if (!res.ok) {
    ui.notifications.warn(res.reason);
    return false;
  }
  await saveBackpackState(actor, res.state);
  return true;
}

async function moveOrSwapInternalSlot(actor, sourceSlotId, targetComp, targetIndex) {
  const state = getBackpackState(actor);
  const caps = getCompartmentCapacities(actor, state);
  const src = state.items.find((i) => i.id === sourceSlotId);
  if (!src) return;
  if (targetIndex < 0 || targetIndex >= caps[targetComp]) return;

  if (src.compartment === targetComp && src.slotIndex === targetIndex) return;

  if (!isAllowedInCompartment(src, targetComp)) {
    ui.notifications.warn(getCompartmentRejectReason(targetComp));
    return;
  }

  const dst = state.items.find((i) => i.compartment === targetComp && i.slotIndex === targetIndex);
  if (!dst) {
    src.compartment = targetComp;
    src.slotIndex = targetIndex;
    await saveBackpackState(actor, state);
    return;
  }

  // Попытка объединить стаки
  const maxStack = getMaxStack(dst, state.equippedPouches);
  if (
    maxStack > 1 &&
    dst.name === src.name &&
    dst.type === src.type &&
    (dst.sizeMode || detectDefaultSizeMode(dst.type)) !== "large" &&
    (src.sizeMode || detectDefaultSizeMode(src.type)) !== "large" &&
    dst.qty < maxStack
  ) {
    const moveAmt = Math.min(src.qty, maxStack - dst.qty);
    dst.qty += moveAmt;
    src.qty -= moveAmt;
    if (src.qty <= 0) {
      state.items = state.items.filter((i) => i.id !== src.id);
    }
    await saveBackpackState(actor, state);
    return;
  }

  // Обмен местами
  if (!isAllowedInCompartment(dst, src.compartment)) {
    ui.notifications.warn("Нельзя поменять эти предметы местами из-за ограничений отсека.");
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

// =============================================================================
// ТОРГОВЛЯ ПОДСУМКАМИ (СПИСАНИЕ ЗОЛОТА С ЛИСТА ПЕРСОНАЖА)
// =============================================================================

async function buyPouch(actor, pouchId) {
  const pouch = POUCH_CATALOG.find((p) => p.id === pouchId);
  if (!pouch) return;

  if (isShopLocked() && !game.user.isGM) {
    ui.notifications.warn("Лавка торговца закрыта: отряд находится на вылазке!");
    return;
  }

  const state = getBackpackState(actor);
  if (state.ownedPouches.includes(pouchId)) {
    ui.notifications.info("Этот подсумок уже куплен.");
    return;
  }

  const prices = getPouchPrices();
  const price = prices[pouchId];
  const currentGp = getActorGold(actor);

  if (currentGp < price) {
    ui.notifications.warn(`Недостаточно золота на листе персонажа: нужно ${price} зм, а в кошельке ${currentGp} зм.`);
    return;
  }

  // Списываем золото с официального листа персонажа
  await actor.update({ "system.currency.gp": currentGp - price });

  state.ownedPouches.push(pouchId);
  const maxEq = getMaxEquippedPouches();
  let autoEquipped = false;
  if (state.equippedPouches.length < maxEq) {
    state.equippedPouches.push(pouchId);
    autoEquipped = true;
  }

  await saveBackpackState(actor, state);
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `
      <div style="border-left:3px solid #d4a24c; padding:6px 10px; background:#14171d; color:#ebe6dc; border-radius:4px; font-size:13px;">
        <div style="font-weight:700; color:#f0c46c;">Покупка подсумка — ${escapeHtml(actor.name)}</div>
        <div>Приобретён <strong>${escapeHtml(pouch.name)}</strong> (${pouch.tag}) за <strong>${price} зм</strong>.</div>
        <div style="opacity:.8; font-size:12px;">Остаток золота: ${currentGp - price} зм.${autoEquipped ? " Подсумок сразу пристёгнут к рюкзаку." : " Достигнут лимит надетых подсумков — надень его вручную."}</div>
      </div>`
  });
}

async function toggleEquipPouch(actor, pouchId) {
  const pouch = POUCH_CATALOG.find((p) => p.id === pouchId);
  if (!pouch) return;
  const state = getBackpackState(actor);
  if (!state.ownedPouches.includes(pouchId)) return;

  const isEq = state.equippedPouches.includes(pouchId);
  if (isEq) {
    // Проверяем, не останутся ли предметы в отключаемых слотах
    const testState = foundry.utils.deepClone(state);
    testState.equippedPouches = testState.equippedPouches.filter((id) => id !== pouchId);
    const newCaps = getCompartmentCapacities(actor, testState);

    const overflowItem = testState.items.find((it) => it.slotIndex >= newCaps[it.compartment]);
    if (overflowItem) {
      ui.notifications.warn(`Сначала освободи слоты отсека «${COMPARTMENT_META[overflowItem.compartment].title}», чтобы снять ${pouch.name}!`);
      return;
    }

    // Проверка на уменьшение лимита стака (если снимаем аптечный или ремесленный подсумок)
    const stackOverflow = testState.items.find((it) => it.qty > getMaxStack(it, testState.equippedPouches));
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
    state.equippedPouches.push(pouchId);
    await saveBackpackState(actor, state);
  }
}

async function sellPouch(actor, pouchId) {
  if (isShopLocked() && !game.user.isGM) {
    ui.notifications.warn("Лавка торговца закрыта во время вылазки!");
    return;
  }
  const pouch = POUCH_CATALOG.find((p) => p.id === pouchId);
  if (!pouch) return;
  const state = getBackpackState(actor);
  if (!state.ownedPouches.includes(pouchId)) return;
  if (state.equippedPouches.includes(pouchId)) {
    ui.notifications.warn("Сначала сними подсумок с рюкзака, прежде чем продать его.");
    return;
  }

  const prices = getPouchPrices();
  const refund = Math.floor((prices[pouchId] || 0) * 0.5);
  const ok = await confirmDialog(
    "Продать подсумок",
    `<p>Продать <strong>${escapeHtml(pouch.name)}</strong> торговцу за <strong>${refund} зм</strong> (50% от цены)?</p>`
  );
  if (!ok) return;

  const currentGp = getActorGold(actor);
  await actor.update({ "system.currency.gp": currentGp + refund });
  state.ownedPouches = state.ownedPouches.filter((id) => id !== pouchId);
  await saveBackpackState(actor, state);
  ui.notifications.info(`Подсумок продан за +${refund} зм.`);
}

// =============================================================================
// ПЕРЕДАЧА ПРЕДМЕТА СОЮЗНИКУ (ВКЛЮЧАЯ СОКЕТЫ ДЛЯ ИГРОКОВ)
// =============================================================================

async function executeTransferAsGM({ sourceActorId, targetActorId, slotId, qty, senderUserId }) {
  const srcActor = game.actors.get(sourceActorId);
  const dstActor = game.actors.get(targetActorId);
  if (!srcActor || !dstActor) return { ok: false, reason: "Персонаж не найден." };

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
    description: srcItem.description
  };

  const dstState = getBackpackState(dstActor);
  const sim = simulateAddItem(dstActor, dstState, payload);
  if (!sim.ok) {
    return { ok: false, reason: `У ${dstActor.name} не хватает места в рюкзаке!` };
  }

  // Списываем у отправителя и сохраняем у получателя
  srcItem.qty -= sendQty;
  if (srcItem.qty <= 0) {
    srcState.items = srcState.items.filter((i) => i.id !== srcItem.id);
  }
  await saveBackpackState(srcActor, srcState);
  await saveBackpackState(dstActor, sim.state);

  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: srcActor }),
    content: `
      <div style="border-left:3px solid #5dade2; padding:6px 10px; background:#14171d; color:#ebe6dc; border-radius:4px; font-size:13px;">
        <strong>${escapeHtml(srcActor.name)}</strong> передаёт в рюкзак <strong>${escapeHtml(dstActor.name)}</strong>:
        <br>• <strong>${escapeHtml(payload.name)}</strong> ×${sendQty}
      </div>`
  });

  return { ok: true, message: `Передано ${dstActor.name}: ${payload.name} ×${sendQty}` };
}

async function requestTransferItem(sourceActor, targetActorId, slotId, qty) {
  if (game.user.isGM) {
    const res = await executeTransferAsGM({
      sourceActorId: sourceActor.id,
      targetActorId,
      slotId,
      qty,
      senderUserId: game.user.id
    });
    if (res.ok) ui.notifications.info(res.message);
    else ui.notifications.warn(res.reason);
    return;
  }

  if (!game.users.activeGM) {
    ui.notifications.warn("Для передачи предмета в рюкзак союзника Мастер должен быть в сети.");
    return;
  }

  game.socket.emit(SOCKET_NAME, {
    action: "transferItem",
    sourceActorId: sourceActor.id,
    targetActorId,
    slotId,
    qty,
    senderUserId: game.user.id
  });
}

// =============================================================================
// ПЛАВАЮЩАЯ ИКОНКА-РЮКЗАК
// =============================================================================

function updateFloatingWidget() {
  if (!game.user) return;
  const accessible = getAccessibleActors();
  if (!game.user.isGM && !accessible.length) {
    document.getElementById(WIDGET_ID)?.remove();
    return;
  }

  let el = document.getElementById(WIDGET_ID);
  if (!el) {
    el = document.createElement("div");
    el.id = WIDGET_ID;
    el.className = "ebp-widget";
    el.innerHTML = `
      <div class="ebp-widget-svg" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
          <path d="M9 6V4a3 3 0 0 1 6 0v2"/>
          <rect x="4" y="6" width="16" height="15" rx="3.5"/>
          <path d="M8 13h8v4a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2v-4z"/>
          <path d="M4 11h16"/>
        </svg>
      </div>
      <div class="ebp-widget-counter">0/10</div>
    `;

    try {
      const saved = JSON.parse(localStorage.getItem(POS_STORAGE_KEY) || "null");
      if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
        el.style.left = `${saved.left}px`;
        el.style.top = `${saved.top}px`;
      } else {
        el.style.left = "110px";
        el.style.top = "146px";
      }
    } catch {
      el.style.left = "110px";
      el.style.top = "146px";
    }

    let dragging = false;
    let moved = false;
    let startX = 0, startY = 0, origLeft = 0, origTop = 0;

    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      const rect = el.getBoundingClientRect();
      origLeft = rect.left;
      origTop = rect.top;
      el.setPointerCapture(e.pointerId);
    });

    el.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.hypot(dx, dy) > 5) moved = true;
      if (!moved) return;
      const maxL = window.innerWidth - el.offsetWidth - 6;
      const maxT = window.innerHeight - el.offsetHeight - 6;
      el.style.left = `${Math.max(6, Math.min(maxL, origLeft + dx))}px`;
      el.style.top = `${Math.max(6, Math.min(maxT, origTop + dy))}px`;
    });

    el.addEventListener("pointerup", (e) => {
      if (!dragging) return;
      dragging = false;
      try { el.releasePointerCapture(e.pointerId); } catch {}
      if (moved) {
        const rect = el.getBoundingClientRect();
        localStorage.setItem(POS_STORAGE_KEY, JSON.stringify({ left: rect.left, top: rect.top }));
      } else {
        openBackpackApp();
      }
    });

    document.body.appendChild(el);
  }

  const actor = (backpackApp?._actorId && game.actors.get(backpackApp._actorId)) || resolveDefaultActor();
  const counterEl = el.querySelector(".ebp-widget-counter");

  if (actor) {
    const state = getBackpackState(actor);
    const caps = getCompartmentCapacities(actor, state);
    const used = state.items.length;
    if (counterEl) counterEl.textContent = `${used}/${caps.total}`;
    el.classList.toggle("is-full", used >= caps.total);
    el.title = `Экстракшн-рюкзак: ${actor.name}\nСлоты: ${used} / ${caps.total}\nЗолото: ${getActorGold(actor)} зм`;
  } else {
    if (counterEl) counterEl.textContent = "—";
    el.classList.remove("is-full");
    el.title = "Экстракшн-рюкзак";
  }
}

function openBackpackApp(actor = null) {
  if (!backpackApp) backpackApp = new ExtractionBackpackApp();
  const target = actor ?? resolveDefaultActor();
  if (target) backpackApp._actorId = target.id;
  backpackApp.render({ force: true });
}

// =============================================================================
// ГЛАВНЫЙ ИНТЕРФЕЙС РЮКЗАКА (ApplicationV2)
// =============================================================================

const { ApplicationV2 } = foundry.applications.api;

class ExtractionBackpackApp extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "extraction-backpack-app",
    classes: ["extraction-backpack-app"],
    window: {
      title: "Рюкзак вылазки",
      icon: "fa-solid fa-suitcase",
      resizable: true
    },
    position: {
      width: 560,
      height: "auto"
    }
  };

  constructor(options = {}) {
    super(options);
    this._actorId = null;
    this._activeTab = "bag"; // bag | shop | gm
    this._selectedSlotId = null;
  }

  _getActor() {
    if (this._actorId) {
      const a = game.actors.get(this._actorId);
      if (a && (game.user.isGM || a.isOwner)) return a;
    }
    const def = resolveDefaultActor();
    this._actorId = def?.id ?? null;
    return def;
  }

  async _prepareContext() {
    const actor = this._getActor();
    const accessible = getAccessibleActors();
    const state = getBackpackState(actor);
    const caps = actor ? getCompartmentCapacities(actor, state) : null;
    const gold = actor ? getActorGold(actor) : 0;
    const prices = getPouchPrices();
    const maxEq = getMaxEquippedPouches();
    const shopLocked = isShopLocked();

    const selectedItem = this._selectedSlotId
      ? state.items.find((i) => i.id === this._selectedSlotId) ?? null
      : null;

    if (!selectedItem) this._selectedSlotId = null;

    return {
      isGM: game.user.isGM,
      actor,
      accessible,
      allCharacters: getPlayerCharacters(),
      state,
      caps,
      gold,
      prices,
      maxEq,
      shopLocked,
      selectedItem
    };
  }

  _renderCompartmentGrid(compKey, capacity, state) {
    const meta = COMPARTMENT_META[compKey];
    const itemsInComp = state.items.filter((i) => i.compartment === compKey);
    const bySlot = new Map(itemsInComp.map((i) => [i.slotIndex, i]));
    // Если из-за дебаффа Силы слот оказался за пределами capacity, всё равно покажем его с пометкой перегруза
    const maxSlotIdx = itemsInComp.reduce((m, i) => Math.max(m, i.slotIndex), -1);
    const renderCount = Math.max(capacity, maxSlotIdx + 1);

    let socketsHtml = "";
    for (let idx = 0; idx < renderCount; idx++) {
      const item = bySlot.get(idx);
      const isOverflow = idx >= capacity;
      if (item) {
        const maxStack = getMaxStack(item, state.equippedPouches);
        const isSmall = (item.sizeMode || detectDefaultSizeMode(item.type)) !== "large";
        const isSelected = item.id === this._selectedSlotId;
        const sizeLabel = isSmall ? `${item.qty}/${maxStack}` : "1";
        socketsHtml += `
          <div class="ebp-slot is-filled ${isSelected ? "is-selected" : ""} ${isOverflow ? "is-overflow" : ""} type-${escapeHtml(item.type)}"
               draggable="true"
               data-compartment="${compKey}"
               data-slot-index="${idx}"
               data-slot-id="${item.id}"
               title="${escapeHtml(item.name)} (${item.qty} шт.)${item.priceGp ? ` • ~${item.priceGp} зм/шт.` : ""}">
            <img src="${item.img}" alt="${escapeHtml(item.name)}">
            <span class="ebp-slot-qty ${isSmall ? "is-stack" : "is-single"}">${sizeLabel}</span>
            ${compKey === "safe" ? `<span class="ebp-slot-lock" title="Защищено Сейфом"><i class="fa-solid fa-lock"></i></span>` : ""}
            <span class="ebp-slot-name">${escapeHtml(item.name)}</span>
          </div>`;
      } else {
        socketsHtml += `
          <div class="ebp-slot is-empty"
               data-compartment="${compKey}"
               data-slot-index="${idx}"
               title="Свободный слот (${meta.hint})">
            <span class="ebp-slot-plus">+</span>
          </div>`;
      }
    }

    return `
      <section class="ebp-compartment ${meta.cls}" data-drop-compartment="${compKey}">
        <div class="ebp-comp-head">
          <div class="ebp-comp-title">
            <i class="${meta.icon}"></i>
            <span>${meta.title}</span>
            <span class="ebp-comp-count">${itemsInComp.length} / ${capacity}</span>
          </div>
          <span class="ebp-comp-hint">${meta.hint}</span>
        </div>
        <div class="ebp-grid">
          ${socketsHtml}
        </div>
      </section>`;
  }

  async _renderHTML(ctx) {
    const root = document.createElement("div");
    root.className = "ebp-root";

    if (!ctx.actor) {
      root.innerHTML = `
        <div class="ebp-empty">
          <i class="fa-solid fa-suitcase"></i>
          <p><strong>Нет доступных персонажей</strong></p>
          <p class="ebp-muted">Создай персонажа игрока (тип «Персонаж») и назначь владельца, чтобы открыть рюкзак вылазки.</p>
        </div>`;
      return root;
    }

    const { actor, state, caps, gold, prices, maxEq, shopLocked, selectedItem, isGM } = ctx;
    const totalUsed = state.items.length;
    const fillPct = Math.min(100, Math.round((totalUsed / Math.max(1, caps.total)) * 100));
    const totalValue = Math.round(state.items.reduce((s, i) => s + (Number(i.priceGp) || 0) * i.qty, 0) * 100) / 100;

    // Селектор персонажа (для ГМ всегда, для игрока — если владеет несколькими)
    const showSelector = isGM || ctx.accessible.length > 1;
    const selectorHtml = showSelector
      ? `<select class="ebp-actor-select" data-action="switch-actor">
          ${ctx.accessible.map((a) => `<option value="${a.id}" ${a.id === actor.id ? "selected" : ""}>${escapeHtml(a.name)}</option>`).join("")}
         </select>`
      : `<div class="ebp-actor-title">${escapeHtml(actor.name)}</div>`;

    // Отсеки рюкзака
    const compartmentsHtml = [
      this._renderCompartmentGrid("main", caps.main, state),
      caps.safe > 0 ? this._renderCompartmentGrid("safe", caps.safe, state) : "",
      caps.med > 0 ? this._renderCompartmentGrid("med", caps.med, state) : "",
      caps.craft > 0 ? this._renderCompartmentGrid("craft", caps.craft, state) : ""
    ].join("");

    // Инспектор выбранного предмета
    let inspectorHtml = "";
    if (selectedItem) {
      const maxStack = getMaxStack(selectedItem, state.equippedPouches);
      const isSmall = (selectedItem.sizeMode || detectDefaultSizeMode(selectedItem.type)) !== "large";
      const otherChars = ctx.allCharacters.filter((c) => c.id !== actor.id);
      const plainDesc = (selectedItem.description || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      const shortDesc = plainDesc.length > 220 ? `${plainDesc.slice(0, 220)}…` : plainDesc;

      inspectorHtml = `
        <div class="ebp-inspector">
          <div class="ebp-insp-top">
            <img src="${selectedItem.img}" alt="${escapeHtml(selectedItem.name)}">
            <div class="ebp-insp-meta">
              <div class="ebp-insp-name">${escapeHtml(selectedItem.name)}</div>
              <div class="ebp-insp-tags">
                <span>Количество: <b>${selectedItem.qty} / ${maxStack}</b></span>
                <span>• ${isSmall ? "Мелкий (стак)" : "Крупный / Сюжетный (1 слот)"}</span>
                ${selectedItem.priceGp ? `<span>• ~${selectedItem.priceGp} зм/шт.</span>` : ""}
              </div>
              ${shortDesc ? `<div class="ebp-insp-desc">${escapeHtml(shortDesc)}</div>` : ""}
            </div>
            <button type="button" class="ebp-icon-close" data-action="close-inspector" title="Скрыть">
              <i class="fa-solid fa-xmark"></i>
            </button>
          </div>

          <div class="ebp-insp-actions">
            <button type="button" class="ebp-btn btn-use" data-action="item-use">
              <i class="fa-solid fa-hand-holding"></i> Достать / Использовать (-1)
            </button>
            <button type="button" class="ebp-btn btn-chat" data-action="item-chat">
              <i class="fa-solid fa-comment-dots"></i> В чат
            </button>
            ${selectedItem.uuid ? `
              <button type="button" class="ebp-btn btn-open" data-action="item-open-sheet">
                <i class="fa-solid fa-book-open"></i> Карточка
              </button>` : ""}
            <button type="button" class="ebp-btn btn-drop" data-action="item-remove">
              <i class="fa-solid fa-trash"></i> Выбросить
            </button>
          </div>

          ${otherChars.length ? `
            <div class="ebp-transfer-row">
              <select name="transferTarget">
                ${otherChars.map((c) => `<option value="${c.id}">Передать: ${escapeHtml(c.name)}</option>`).join("")}
              </select>
              <button type="button" class="ebp-btn btn-transfer" data-action="item-transfer-one">
                <i class="fa-solid fa-share"></i> 1 шт.
              </button>
              ${selectedItem.qty > 1 ? `
                <button type="button" class="ebp-btn btn-transfer" data-action="item-transfer-all">
                  Все (${selectedItem.qty})
                </button>` : ""}
            </div>` : ""}

          ${isGM ? `
            <div class="ebp-gm-item-bar">
              <span>ГМ:</span>
              <button type="button" class="ebp-mini-btn" data-action="gm-item-plus">+1 шт.</button>
              <button type="button" class="ebp-mini-btn" data-action="gm-item-toggle-size">
                Сделать ${isSmall ? "Крупным (1/слот)" : "Мелким (стак)"}
              </button>
            </div>` : ""}
        </div>`;
    }

    // Вкладка Торговца
    const shopCardsHtml = POUCH_CATALOG.map((p) => {
      const price = prices[p.id];
      const owned = state.ownedPouches.includes(p.id);
      const equipped = state.equippedPouches.includes(p.id);
      const canAfford = gold >= price;

      let actionBtn = "";
      if (!owned) {
        const disabled = (!canAfford || (shopLocked && !isGM)) ? "disabled" : "";
        actionBtn = `
          <button type="button" class="ebp-btn btn-buy" data-action="buy-pouch" data-pouch="${p.id}" ${disabled}>
            <i class="fa-solid fa-coins"></i> Купить (${price} зм)
          </button>`;
      } else if (equipped) {
        actionBtn = `
          <button type="button" class="ebp-btn btn-unequip" data-action="toggle-pouch" data-pouch="${p.id}">
            <i class="fa-solid fa-check"></i> Надет (Снять)
          </button>`;
      } else {
        actionBtn = `
          <div class="ebp-pouch-btn-pair">
            <button type="button" class="ebp-btn btn-equip" data-action="toggle-pouch" data-pouch="${p.id}">
              <i class="fa-solid fa-link"></i> Надеть
            </button>
            <button type="button" class="ebp-btn btn-sell" data-action="sell-pouch" data-pouch="${p.id}" ${(shopLocked && !isGM) ? "disabled" : ""} title="Продать за 50%">
              +${Math.floor(price * 0.5)} зм
            </button>
          </div>`;
      }

      return `
        <div class="ebp-pouch-card ${equipped ? "is-equipped" : ""} ${owned ? "is-owned" : ""}">
          <div class="ebp-pouch-icon"><i class="${p.icon}"></i></div>
          <div class="ebp-pouch-body">
            <div class="ebp-pouch-head">
              <span class="ebp-pouch-name">${p.name}</span>
              <span class="ebp-pouch-tag">${p.tag}</span>
            </div>
            <div class="ebp-pouch-desc">${p.desc}</div>
          </div>
          <div class="ebp-pouch-act">${actionBtn}</div>
        </div>`;
    }).join("");

    root.innerHTML = `
      <!-- Шапка рюкзака -->
      <div class="ebp-header">
        <img class="ebp-avatar" src="${actor.img}" alt="${escapeHtml(actor.name)}">
        <div class="ebp-head-info">
          <div class="ebp-head-top">
            ${selectorHtml}
            <div class="ebp-gold-pill" title="Золото с официального листа персонажа (gp)">
              <i class="fa-solid fa-coins"></i>
              <span>${gold} зм</span>
            </div>
          </div>
          <div class="ebp-cap-line">
            <span>База: 10 ${caps.strMod >= 0 ? `+ ${caps.strMod}` : `- ${Math.abs(caps.strMod)}`} (Сила) = <b>${caps.baseMain}</b></span>
            <span>• Подсумки: <b>${state.equippedPouches.length}/${maxEq}</b></span>
            <span>• Лут: <b>~${totalValue} зм</b></span>
          </div>
          <div class="ebp-cap-bar">
            <div class="ebp-cap-fill ${totalUsed >= caps.total ? "is-full" : ""}" style="width:${fillPct}%"></div>
            <span class="ebp-cap-text">Занято слотов: ${totalUsed} / ${caps.total}</span>
          </div>
        </div>
      </div>

      <!-- Вкладки -->
      <div class="ebp-tabs">
        <button type="button" class="ebp-tab ${this._activeTab === "bag" ? "active" : ""}" data-tab="bag">
          <i class="fa-solid fa-suitcase"></i> Рюкзак (${totalUsed}/${caps.total})
        </button>
        <button type="button" class="ebp-tab ${this._activeTab === "shop" ? "active" : ""}" data-tab="shop">
          <i class="fa-solid fa-store"></i> Подсумки ${shopLocked ? '<i class="fa-solid fa-lock" style="margin-left:4px; color:#e74c3c;"></i>' : ""}
        </button>
        ${isGM ? `
          <button type="button" class="ebp-tab ${this._activeTab === "gm" ? "active" : ""}" data-tab="gm">
            <i class="fa-solid fa-crown"></i> Мастер
          </button>` : ""}
      </div>

      <!-- Вкладка 1: РЮКЗАК -->
      <div class="ebp-panel ${this._activeTab === "bag" ? "" : "hidden"}" data-panel="bag">
        <div class="ebp-drop-hint">
          <i class="fa-solid fa-hand-pointer"></i> Перетащи любой предмет из Foundry в слот рюкзака. Перетаскивай слоты внутри, чтобы переложить лут или объединить стаки.
        </div>
        <div class="ebp-compartments">
          ${compartmentsHtml}
        </div>
        ${inspectorHtml}
      </div>

      <!-- Вкладка 2: ЛАВКА ПОДСУМКОВ -->
      <div class="ebp-panel ${this._activeTab === "shop" ? "" : "hidden"}" data-panel="shop">
        <div class="ebp-shop-banner ${shopLocked ? "is-locked" : ""}">
          <div>
            <strong>${shopLocked ? "Лавка закрыта — отряд на вылазке" : "Лавка торговца на базе"}</strong>
            <div>${shopLocked
              ? "Покупать и продавать подсумки можно только вернувшись на базу (Мастер откроет доступ)."
              : `Золото списывается прямо с листа персонажа. Одновременно можно надеть до <b>${maxEq}</b> подсумков.`}</div>
          </div>
          <div class="ebp-shop-gold"><i class="fa-solid fa-coins"></i> ${gold} зм</div>
        </div>
        <div class="ebp-pouch-list">
          ${shopCardsHtml}
        </div>
      </div>

      <!-- Вкладка 3: ПАНЕЛЬ МАСТЕРА -->
      ${isGM ? `
        <div class="ebp-panel ${this._activeTab === "gm" ? "" : "hidden"}" data-panel="gm">
          <div class="ebp-gm-section">
            <div class="ebp-gm-title">Управление вылазкой (${escapeHtml(actor.name)})</div>
            <div class="ebp-gm-row">
              <button type="button" class="ebp-btn ${shopLocked ? "btn-open-shop" : "btn-lock-shop"}" data-action="gm-toggle-raid">
                <i class="fa-solid ${shopLocked ? "fa-store" : "fa-person-hiking"}"></i>
                ${shopLocked ? "Вернулись на базу (Открыть лавку)" : "Начать вылазку (Закрыть лавку)"}
              </button>
            </div>
            <div class="ebp-gm-row two-col">
              <button type="button" class="ebp-btn btn-extract" data-action="gm-extract-report">
                <i class="fa-solid fa-flag-checkered"></i> Успешная эвакуация (Отчёт)
              </button>
              <button type="button" class="ebp-btn btn-fail" data-action="gm-raid-fail">
                <i class="fa-solid fa-skull"></i> Провал вылазки (Сейф спасёт)
              </button>
            </div>
          </div>

          <div class="ebp-gm-section">
            <div class="ebp-gm-title">Быстро положить кастомный лут в рюкзак</div>
            <div class="ebp-custom-grid">
              <input type="text" name="customName" placeholder="Название (напр.: Запечатанный реликварий)">
              <select name="customType">
                <option value="loot">Мелкий лут / Материал (стак)</option>
                <option value="consumable">Зелье / Расходник (стак)</option>
                <option value="equipment">Крупная вещь / Сюжетная (1 слот)</option>
              </select>
              <input type="number" name="customQty" min="1" max="50" value="1" placeholder="Кол-во">
              <input type="number" name="customPrice" min="0" step="1" value="25" placeholder="Цена (зм)">
            </div>
            <button type="button" class="ebp-btn btn-add-custom" data-action="gm-add-custom">
              <i class="fa-solid fa-plus"></i> Добавить в рюкзак ${escapeHtml(actor.name)}
            </button>
          </div>

          <div class="ebp-gm-section">
            <div class="ebp-gm-title">Баланс подсумков (на весь мир)</div>
            <div class="ebp-prices-grid">
              <label>Макс. надетых подсумков
                <input type="number" min="1" max="5" name="cfgMaxEq" value="${maxEq}">
              </label>
              ${POUCH_CATALOG.map((p) => `
                <label>${p.name} (зм)
                  <input type="number" min="0" step="5" name="price_${p.id}" value="${prices[p.id]}">
                </label>`).join("")}
            </div>
            <button type="button" class="ebp-btn btn-save-cfg" data-action="gm-save-config">
              <i class="fa-solid fa-floppy-disk"></i> Сохранить лимит и цены
            </button>
          </div>
        </div>` : ""}
    `;

    return root;
  }

  _replaceHTML(result, content) {
    content.replaceChildren(result);
  }

  _onRender() {
    const el = this.element;
    const actor = this._getActor();
    if (!actor) return;

    // Переключение персонажа
    el.querySelector("[data-action='switch-actor']")?.addEventListener("change", (e) => {
      this._actorId = e.currentTarget.value;
      this._selectedSlotId = null;
      updateFloatingWidget();
      this.render({ force: false });
    });

    // Переключение вкладок
    el.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this._activeTab = btn.dataset.tab;
        this.render({ force: false });
      });
    });

    // Клик по заполненному слоту -> открыть инспектор
    el.querySelectorAll(".ebp-slot.is-filled").forEach((slotEl) => {
      slotEl.addEventListener("click", () => {
        const sid = slotEl.dataset.slotId;
        this._selectedSlotId = (this._selectedSlotId === sid) ? null : sid;
        this.render({ force: false });
      });

      // Начало внутреннего перетаскивания
      slotEl.addEventListener("dragstart", (e) => {
        const payload = {
          type: "ExtractionBackpackSlot",
          actorId: actor.id,
          slotId: slotEl.dataset.slotId
        };
        e.dataTransfer.setData("text/plain", JSON.stringify(payload));
        e.dataTransfer.effectAllowed = "move";
        slotEl.classList.add("is-dragging");
      });

      slotEl.addEventListener("dragend", () => {
        slotEl.classList.remove("is-dragging");
      });
    });

    // Drag & Drop на каждый слот
    el.querySelectorAll(".ebp-slot").forEach((slotEl) => {
      slotEl.addEventListener("dragover", (e) => {
        e.preventDefault();
        slotEl.classList.add("is-dragover");
      });
      slotEl.addEventListener("dragleave", () => {
        slotEl.classList.remove("is-dragover");
      });
      slotEl.addEventListener("drop", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        slotEl.classList.remove("is-dragover");
        const comp = slotEl.dataset.compartment;
        const idx = Number(slotEl.dataset.slotIndex);
        await this._handleDrop(e, actor, { compartment: comp, slotIndex: idx });
      });
    });

    // Drag & Drop на всю панель рюкзака (автовыбор слота)
    const bagPanel = el.querySelector("[data-panel='bag']");
    if (bagPanel) {
      bagPanel.addEventListener("dragover", (e) => e.preventDefault());
      bagPanel.addEventListener("drop", async (e) => {
        e.preventDefault();
        await this._handleDrop(e, actor, null);
      });
    }

    // Действия инспектора предмета
    el.querySelector("[data-action='close-inspector']")?.addEventListener("click", () => {
      this._selectedSlotId = null;
      this.render({ force: false });
    });

    el.querySelector("[data-action='item-use']")?.addEventListener("click", async () => {
      const state = getBackpackState(actor);
      const item = state.items.find((i) => i.id === this._selectedSlotId);
      if (!item) return;
      item.qty -= 1;
      const left = item.qty;
      if (left <= 0) {
        state.items = state.items.filter((i) => i.id !== item.id);
        this._selectedSlotId = null;
      }
      await saveBackpackState(actor, state);
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `
          <div style="border-left:3px solid #2ecc71; padding:6px 10px; background:#14171d; color:#ebe6dc; border-radius:4px; font-size:13px;">
            <strong>${escapeHtml(actor.name)}</strong> достаёт из рюкзака: <strong>${escapeHtml(item.name)}</strong>.
            <div style="opacity:.75; font-size:12px;">${left > 0 ? `Осталось в слоте: ${left} шт.` : "Слот освободился."}</div>
          </div>`
      });
    });

    el.querySelector("[data-action='item-chat']")?.addEventListener("click", async () => {
      const state = getBackpackState(actor);
      const item = state.items.find((i) => i.id === this._selectedSlotId);
      if (!item) return;
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `
          <div style="border-left:3px solid #d4a24c; padding:6px 10px; background:#14171d; color:#ebe6dc; border-radius:4px; font-size:13px;">
            <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px;">
              <img src="${item.img}" width="28" height="28" style="border-radius:4px; border:1px solid #d4a24c;">
              <div><strong>${escapeHtml(item.name)}</strong> (×${item.qty})</div>
            </div>
            ${item.description ? `<div style="font-size:12px; opacity:.88;">${item.description}</div>` : ""}
          </div>`
      });
    });

    el.querySelector("[data-action='item-open-sheet']")?.addEventListener("click", async () => {
      const state = getBackpackState(actor);
      const item = state.items.find((i) => i.id === this._selectedSlotId);
      if (!item?.uuid) return;
      const doc = await fromUuid(item.uuid);
      if (doc?.sheet) doc.sheet.render(true);
      else ui.notifications.warn("Оригинальная карточка предмета не найдена.");
    });

    el.querySelector("[data-action='item-remove']")?.addEventListener("click", async () => {
      const state = getBackpackState(actor);
      const item = state.items.find((i) => i.id === this._selectedSlotId);
      if (!item) return;
      const ok = await confirmDialog(
        "Выбросить из рюкзака",
        `<p>Выбросить <strong>${escapeHtml(item.name)}</strong> (${item.qty} шт.) из рюкзака?</p>`
      );
      if (!ok) return;
      state.items = state.items.filter((i) => i.id !== item.id);
      this._selectedSlotId = null;
      await saveBackpackState(actor, state);
    });

    el.querySelector("[data-action='item-transfer-one']")?.addEventListener("click", async () => {
      const targetId = el.querySelector("[name='transferTarget']")?.value;
      if (!targetId || !this._selectedSlotId) return;
      await requestTransferItem(actor, targetId, this._selectedSlotId, 1);
    });

    el.querySelector("[data-action='item-transfer-all']")?.addEventListener("click", async () => {
      const targetId = el.querySelector("[name='transferTarget']")?.value;
      const state = getBackpackState(actor);
      const item = state.items.find((i) => i.id === this._selectedSlotId);
      if (!targetId || !item) return;
      await requestTransferItem(actor, targetId, item.id, item.qty);
    });

    // ГМ-кнопки в инспекторе
    el.querySelector("[data-action='gm-item-plus']")?.addEventListener("click", async () => {
      if (!game.user.isGM) return;
      const state = getBackpackState(actor);
      const item = state.items.find((i) => i.id === this._selectedSlotId);
      if (!item) return;
      const maxStack = getMaxStack(item, state.equippedPouches);
      if (item.qty >= maxStack) {
        ui.notifications.warn(`В этом слоте уже максимум (${maxStack} шт.).`);
        return;
      }
      item.qty += 1;
      await saveBackpackState(actor, state);
    });

    el.querySelector("[data-action='gm-item-toggle-size']")?.addEventListener("click", async () => {
      if (!game.user.isGM) return;
      const state = getBackpackState(actor);
      const item = state.items.find((i) => i.id === this._selectedSlotId);
      if (!item) return;
      const isSmall = (item.sizeMode || detectDefaultSizeMode(item.type)) !== "large";
      item.sizeMode = isSmall ? "large" : "small";
      if (item.sizeMode === "large" && item.qty > 1) item.qty = 1;
      await saveBackpackState(actor, state);
    });

    // Лавка подсумков
    el.querySelectorAll("[data-action='buy-pouch']").forEach((btn) => {
      btn.addEventListener("click", () => buyPouch(actor, btn.dataset.pouch));
    });
    el.querySelectorAll("[data-action='toggle-pouch']").forEach((btn) => {
      btn.addEventListener("click", () => toggleEquipPouch(actor, btn.dataset.pouch));
    });
    el.querySelectorAll("[data-action='sell-pouch']").forEach((btn) => {
      btn.addEventListener("click", () => sellPouch(actor, btn.dataset.pouch));
    });

    // Панель Мастера
    el.querySelector("[data-action='gm-toggle-raid']")?.addEventListener("click", async () => {
      if (!game.user.isGM) return;
      const next = !isShopLocked();
      await game.settings.set(MODULE_ID, "raidModeLocked", next);
      ui.notifications.info(next ? "Режим вылазки включён: лавка подсумков закрыта." : "Отряд на базе: лавка подсумков открыта.");
      this.render({ force: false });
    });

    el.querySelector("[data-action='gm-extract-report']")?.addEventListener("click", async () => {
      if (!game.user.isGM) return;
      const state = getBackpackState(actor);
      const totalVal = Math.round(state.items.reduce((s, i) => s + (Number(i.priceGp) || 0) * i.qty, 0) * 100) / 100;
      const listHtml = state.items.length
        ? state.items.map((i) => `<li>${escapeHtml(i.name)} ×${i.qty}${i.compartment === "safe" ? " <em>(Сейф)</em>" : ""}</li>`).join("")
        : "<li>Рюкзак пуст</li>";

      await ChatMessage.create({
        content: `
          <div style="border-left:3px solid #2ecc71; padding:8px 10px; background:#14171d; color:#ebe6dc; border-radius:4px; font-size:13px;">
            <div style="font-weight:700; color:#58d68d; margin-bottom:4px;">УСПЕШНАЯ ЭВАКУАЦИЯ — ${escapeHtml(actor.name)}</div>
            <div>Вынесено слотов: <strong>${state.items.length}</strong> • Оценка лута: <strong>~${totalVal} зм</strong></div>
            <ul style="margin:6px 0 0 16px; padding:0;">${listHtml}</ul>
          </div>`
      });
    });

    el.querySelector("[data-action='gm-raid-fail']")?.addEventListener("click", async () => {
      if (!game.user.isGM) return;
      const state = getBackpackState(actor);
      const lost = state.items.filter((i) => i.compartment !== "safe");
      const saved = state.items.filter((i) => i.compartment === "safe");

      const ok = await confirmDialog(
        "Провал вылазки",
        `<p>Очистить весь лут в рюкзаке <strong>${escapeHtml(actor.name)}</strong>?</p>
         <p>Будет потеряно слотов: <strong>${lost.length}</strong>.<br>
         Сохранится в «Сейфе»: <strong>${saved.length}</strong>.</p>`
      );
      if (!ok) return;

      state.items = saved;
      this._selectedSlotId = null;
      await saveBackpackState(actor, state);

      await ChatMessage.create({
        content: `
          <div style="border-left:3px solid #e74c3c; padding:8px 10px; background:#14171d; color:#ebe6dc; border-radius:4px; font-size:13px;">
            <div style="font-weight:700; color:#ff7675; margin-bottom:4px;">ПРОВАЛ ВЫЛАЗКИ — ${escapeHtml(actor.name)}</div>
            <div>Потеряно позиций: <strong>${lost.length}</strong></div>
            <div>Спасено в Защищённом контейнере «Сейф»: <strong>${saved.length}</strong>${saved.length ? ` (${saved.map((i) => `${escapeHtml(i.name)} ×${i.qty}`).join(", ")})` : ""}</div>
          </div>`
      });
    });

    el.querySelector("[data-action='gm-add-custom']")?.addEventListener("click", async () => {
      if (!game.user.isGM) return;
      const panel = el.querySelector("[data-panel='gm']");
      const name = panel.querySelector("[name='customName']")?.value?.trim();
      const type = panel.querySelector("[name='customType']")?.value || "loot";
      const qty = Math.max(1, Number(panel.querySelector("[name='customQty']")?.value) || 1);
      const priceGp = Math.max(0, Number(panel.querySelector("[name='customPrice']")?.value) || 0);

      if (!name) {
        ui.notifications.warn("Введи название предмета.");
        return;
      }

      const iconByType = {
        loot: "icons/svg/chest.svg",
        consumable: "icons/svg/regen.svg",
        equipment: "icons/svg/sword.svg"
      };

      const ok = await addItemToActorBackpack(actor, {
        name,
        img: iconByType[type] ?? "icons/svg/item-bag.svg",
        type,
        uuid: "",
        qty,
        sizeMode: detectDefaultSizeMode(type),
        priceGp,
        weight: 0,
        description: ""
      });

      if (ok) {
        panel.querySelector("[name='customName']").value = "";
        ui.notifications.info(`Добавлено в рюкзак ${actor.name}: ${name} ×${qty}`);
      }
    });

    el.querySelector("[data-action='gm-save-config']")?.addEventListener("click", async () => {
      if (!game.user.isGM) return;
      const panel = el.querySelector("[data-panel='gm']");
      const maxEqVal = Math.max(1, Math.min(5, Number(panel.querySelector("[name='cfgMaxEq']")?.value) || 3));
      const newPrices = {};
      for (const p of POUCH_CATALOG) {
        const val = Number(panel.querySelector(`[name='price_${p.id}']`)?.value);
        newPrices[p.id] = Number.isFinite(val) && val >= 0 ? Math.round(val) : p.defaultPrice;
      }
      await game.settings.set(MODULE_ID, "maxEquippedPouches", maxEqVal);
      await game.settings.set(MODULE_ID, "pouchPricesJson", JSON.stringify(newPrices));
      ui.notifications.info("Цены и лимит подсумков обновлены.");
      this.render({ force: false });
    });
  }

  async _handleDrop(event, actor, preferred) {
    const data = getDragData(event);
    if (!data || !data.type) return;

    // 1. Внутреннее перемещение слота
    if (data.type === "ExtractionBackpackSlot") {
      if (data.actorId !== actor.id || !preferred) return;
      await moveOrSwapInternalSlot(actor, data.slotId, preferred.compartment, preferred.slotIndex);
      return;
    }

    // 2. Внешний предмет из Foundry (лист, компендиум, боковая панель)
    if (data.type === "Item" && data.uuid) {
      const doc = await fromUuid(data.uuid);
      if (!doc) {
        ui.notifications.warn("Не удалось загрузить перетащенный предмет.");
        return;
      }
      const payload = buildPayloadFromFoundryItem(doc);
      const ok = await addItemToActorBackpack(actor, payload, preferred);
      if (ok) {
        ui.notifications.info(`В рюкзак добавлено: ${payload.name} ×${payload.qty}`);
      }
    }
  }
}

// =============================================================================
// РЕГИСТРАЦИЯ НАСТРОЕК, СОКЕТОВ И ХУКОВ
// =============================================================================

Hooks.once("init", () => {
  const onConfigChange = () => {
    updateFloatingWidget();
    if (backpackApp?.rendered) backpackApp.render({ force: false });
  };

  game.settings.register(MODULE_ID, "raidModeLocked", {
    name: "Режим вылазки (закрыть лавку подсумков)",
    hint: "Когда включено, игроки не могут покупать и продавать подсумки до возвращения на базу.",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    onChange: onConfigChange
  });

  game.settings.register(MODULE_ID, "maxEquippedPouches", {
    name: "Максимум одновременно надетых подсумков",
    hint: "Сколько подсумков (от 1 до 5) персонаж может пристегнуть к рюкзаку одновременно.",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 1, max: 5, step: 1 },
    default: 3,
    onChange: onConfigChange
  });

  game.settings.register(MODULE_ID, "pouchPricesJson", {
    scope: "world",
    config: false,
    type: String,
    default: "{}",
    onChange: onConfigChange
  });
});

Hooks.once("ready", () => {
  updateFloatingWidget();

  // Сокет-обработчик передачи предметов между игроками
  game.socket.on(SOCKET_NAME, async (msg) => {
    if (!msg) return;

    if (msg.action === "transferItem") {
      if (game.users.activeGM?.id !== game.user.id) return;
      const res = await executeTransferAsGM(msg);
      game.socket.emit(SOCKET_NAME, {
        action: "transferResult",
        targetUserId: msg.senderUserId,
        ok: res.ok,
        text: res.ok ? res.message : res.reason
      });
    }

    if (msg.action === "transferResult" && msg.targetUserId === game.user.id) {
      if (msg.ok) ui.notifications.info(msg.text);
      else ui.notifications.warn(msg.text);
    }
  });
});

Hooks.on("updateActor", (actor) => {
  if (actor.type !== "character") return;
  updateFloatingWidget();
  if (backpackApp?.rendered && backpackApp._actorId === actor.id) {
    backpackApp.render({ force: false });
  }
});

Hooks.on("controlToken", () => {
  if (!game.user?.isGM) return;
  const controlled = canvas?.tokens?.controlled?.[0]?.actor;
  if (controlled?.type === "character" && backpackApp?.rendered) {
    backpackApp._actorId = controlled.id;
    backpackApp._selectedSlotId = null;
    backpackApp.render({ force: false });
  }
  updateFloatingWidget();
});