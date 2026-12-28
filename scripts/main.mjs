/**
 * Extraction Slot Backpack v2.0.0 — Точка входа, настройки, сокеты и хуки Foundry v14
 */

import { MODULE_ID, SOCKET_NAME, DEFAULT_DELERIUM_KEYWORDS } from "./constants.mjs";
import {
  getPouchCatalog,
  getBackpackState,
  saveBackpackState,
  runWorldMigrationIfNeeded
} from "./storage.mjs";
import {
  executeTransferAsGM,
  requestTransferItem,
  addItemToActorBackpack,
  isDeleriumItem,
  getDeleriumSummary
} from "./logic.mjs";
import {
  getBackpackApp,
  updateFloatingWidget,
  openBackpackApp,
  clearPendingExternalDrag,
  consumePendingExternalDrag
} from "./backpack-app.mjs";

// =============================================================================
// ИНИЦИАЛИЗАЦИЯ НАСТРОЕК
// =============================================================================

Hooks.once("init", () => {
  const onConfigChange = () => {
    updateFloatingWidget();
    const app = getBackpackApp();
    if (app?.rendered) app.render({ force: false });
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
    hint: "Сколько подсумков персонаж может пристегнуть к рюкзаку одновременно.",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 1, max: 12, step: 1 },
    default: 3,
    onChange: onConfigChange
  });

  game.settings.register(MODULE_ID, "deleriumKeywords", {
    name: "Ключевые слова делириума",
    hint: "Слова (через запятую), по которым предметы определяются как делириум (кристаллы, осколки, кусочки и т.д.).",
    scope: "world",
    config: true,
    type: String,
    default: DEFAULT_DELERIUM_KEYWORDS,
    onChange: onConfigChange
  });

  // Каталог подсумков (редактируется через встроенный конструктор v2.0)
  game.settings.register(MODULE_ID, "pouchCatalogJson", {
    scope: "world",
    config: false,
    type: String,
    default: "",
    onChange: onConfigChange
  });

  // Legacy-настройка v1.0 для мягкой миграции цен
  game.settings.register(MODULE_ID, "pouchPricesJson", {
    scope: "world",
    config: false,
    type: String,
    default: "{}"
  });
});

// =============================================================================
// ЗАПУСК, МИГРАЦИЯ И СОКЕТЫ
// =============================================================================

Hooks.once("ready", async () => {
  await runWorldMigrationIfNeeded();
  updateFloatingWidget();

  // Публичное API модуля для макросов и интеграций
  const mod = game.modules.get(MODULE_ID);
  if (mod) {
    mod.api = {
      open: openBackpackApp,
      getCatalog: getPouchCatalog,
      getBackpackState,
      addItem: addItemToActorBackpack,
      isDeleriumItem,
      getDeleriumSummary
    };
  }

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

// =============================================================================
// СИНХРОНИЗАЦИЯ UI И DRAG & DROP НА КАНВАС / ЛИСТЫ
// =============================================================================

Hooks.on("updateActor", (actor) => {
  if (actor.type !== "character") return;
  updateFloatingWidget();
  const app = getBackpackApp();
  if (app?.rendered && app._actorId === actor.id) {
    app.render({ force: false });
  }
});

Hooks.on("controlToken", () => {
  if (!game.user?.isGM) return;
  const controlled = canvas?.tokens?.controlled?.[0]?.actor;
  const app = getBackpackApp();
  if (controlled?.type === "character" && app?.rendered) {
    app._actorId = controlled.id;
    app._selectedSlotId = null;
    app.render({ force: false });
  }
  updateFloatingWidget();
});

// Если включён режим «На лист: Перенос», удаляем предмет из рюкзака после подтверждённого создания на листе/в мире
Hooks.on("createItem", async (item, _options, userId) => {
  if (userId !== game.user?.id) return;
  const match = consumePendingExternalDrag(item?.name);
  if (!match) return;

  const srcActor = game.actors.get(match.actorId);
  if (!srcActor || (!game.user.isGM && !srcActor.isOwner)) return;

  const state = getBackpackState(srcActor);
  const exists = state.items.find((i) => i.id === match.slotId);
  if (!exists) return;

  state.items = state.items.filter((i) => i.id !== match.slotId);
  await saveBackpackState(srcActor, state);
  ui.notifications.info(`Предмет «${match.itemName}» перенесён из рюкзака.`);
});

// Поддержка сброса предмета из рюкзака прямо на токен союзника на карте
Hooks.on("dropCanvasData", (_canvas, data) => {
  if (!data?.ebpSource?.slotId || !data?.ebpSource?.actorId) return;
  if (!Number.isFinite(data.x) || !Number.isFinite(data.y)) return;

  const tokens = canvas?.tokens?.placeables ?? [];
  const hit = tokens.find((t) => {
    const actor = t.actor;
    if (!actor || actor.type !== "character" || actor.id === data.ebpSource.actorId) return false;
    const x1 = t.x;
    const y1 = t.y;
    const x2 = t.x + (t.w ?? 0);
    const y2 = t.y + (t.h ?? 0);
    return data.x >= x1 && data.x <= x2 && data.y >= y1 && data.y <= y2;
  });

  if (!hit) return;

  const srcActor = game.actors.get(data.ebpSource.actorId);
  if (!srcActor) return;
  if (!game.user.isGM && !srcActor.isOwner) return;

  clearPendingExternalDrag();
  requestTransferItem(srcActor, hit.actor.id, data.ebpSource.slotId, data.ebpSource.qty || 1);
  return false;
});
