/**
 * Extraction Slot Backpack v2.0.0 — Главный интерфейс рюкзака (ApplicationV2) и плавающий виджет
 */

import {
  MODULE_ID,
  WIDGET_ID,
  POS_STORAGE_KEY,
  BACKPACK_THEMES,
  DELERIUM_PRESETS,
  DEFAULT_DELERIUM_KEYWORDS
} from "./constants.mjs";
import {
  renderPouchIconHtml,
  getPouchCatalog,
  getPouchById,
  savePouchCatalog,
  upsertPouchInCatalog,
  deletePouchFromCatalog,
  resetPouchCatalogToDefault,
  getMaxEquippedPouches,
  isShopLocked,
  getBackpackState,
  saveBackpackState
} from "./storage.mjs";
import {
  escapeHtml,
  getDragData,
  confirmDialog,
  openImageFilePicker,
  getPlayerCharacters,
  getAccessibleActors,
  resolveDefaultActor,
  getActorGold,
  isDeleriumItem,
  getDeleriumSummary,
  getBackpackCompartments,
  detectDefaultSizeMode,
  getMaxStack,
  buildPayloadFromFoundryItem,
  buildFoundryItemDataFromSlot,
  addItemToActorBackpack,
  moveOrSwapInternalSlot,
  compactActorBackpack,
  buyPouch,
  grantPouchAsGM,
  revokePouchAsGM,
  toggleEquipPouch,
  sellPouch,
  requestTransferItem
} from "./logic.mjs";
import { PouchEditorApp } from "./pouch-editor.mjs";

const { ApplicationV2, DialogV2 } = foundry.applications.api;

let backpackApp = null;
let pendingExternalDrag = null;

export function getBackpackApp() {
  return backpackApp;
}

export function clearPendingExternalDrag() {
  pendingExternalDrag = null;
}

export function consumePendingExternalDrag(itemName) {
  if (!pendingExternalDrag) return null;
  const age = Date.now() - pendingExternalDrag.ts;
  if (age > 3000) {
    pendingExternalDrag = null;
    return null;
  }
  if (itemName && pendingExternalDrag.itemName !== itemName) return null;
  const match = pendingExternalDrag;
  pendingExternalDrag = null;
  return match;
}

// =============================================================================
// ПЛАВАЮЩАЯ ИКОНКА-РЮКЗАК
// =============================================================================

export function updateFloatingWidget() {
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
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">
          <path d="M9 6V4.5a3 3 0 0 1 6 0V6"/>
          <rect x="4" y="6" width="16" height="15" rx="3.5"/>
          <path d="M4 11.5h16"/>
          <path d="M8.5 11.5v2.5"/>
          <path d="M15.5 11.5v2.5"/>
          <rect x="7.5" y="14.5" width="9" height="4" rx="1.2"/>
        </svg>
      </div>
      <div class="ebp-widget-delerium" title="Незащищённый делириум в рюкзаке"></div>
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
  const delEl = el.querySelector(".ebp-widget-delerium");

  if (actor) {
    const catalog = getPouchCatalog();
    const state = getBackpackState(actor);
    const info = getBackpackCompartments(actor, state, catalog);
    const delerium = getDeleriumSummary(state, catalog);
    const used = state.items.length;

    if (counterEl) counterEl.textContent = `${used}/${info.total}`;
    el.classList.toggle("is-full", used >= info.total);
    el.classList.toggle("has-delerium-danger", delerium.hasDanger);
    el.dataset.theme = state.theme;

    if (delEl) {
      delEl.textContent = delerium.hasDanger ? String(delerium.unshieldedQty) : "";
    }

    const lines = [
      `Рюкзак вылазки: ${actor.name}`,
      `Слоты: ${used} / ${info.total}`,
      `Золото: ${getActorGold(actor)} зм`
    ];
    if (delerium.hasDanger) {
      lines.push(`⚠ Неэкранированный делириум: ${delerium.unshieldedQty} шт.`);
    } else if (delerium.shieldedQty > 0) {
      lines.push(`🛡 Экранированный делириум: ${delerium.shieldedQty} / ${delerium.shieldCapacity}`);
    }
    el.title = lines.join("\n");
  } else {
    if (counterEl) counterEl.textContent = "—";
    el.classList.remove("is-full", "has-delerium-danger");
    el.title = "Рюкзак вылазки";
  }
}

export function openBackpackApp(actor = null) {
  if (!backpackApp) backpackApp = new ExtractionBackpackApp();
  const target = actor ?? resolveDefaultActor();
  if (target) backpackApp._actorId = target.id;
  backpackApp.render({ force: true });
}

// =============================================================================
// ГЛАВНЫЙ ИНТЕРФЕЙС РЮКЗАКА (ApplicationV2)
// =============================================================================

export class ExtractionBackpackApp extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "extraction-backpack-app",
    classes: ["extraction-backpack-app"],
    window: {
      title: "Рюкзак вылазки",
      icon: "fa-solid fa-suitcase",
      resizable: true
    },
    position: {
      width: 780,
      height: 670
    }
  };

  constructor(options = {}) {
    super(options);
    this._actorId = null;
    this._activeTab = "bag"; // bag | shop | gm
    this._selectedSlotId = null;
    this._dragOutMode = localStorage.getItem(`${MODULE_ID}-drag-mode`) === "move" ? "move" : "copy";
    this._customIconDraft = "icons/svg/chest.svg";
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
    const catalog = getPouchCatalog();
    const state = getBackpackState(actor);
    const info = actor ? getBackpackCompartments(actor, state, catalog) : null;
    const delerium = actor ? getDeleriumSummary(state, catalog) : null;
    const gold = actor ? getActorGold(actor) : 0;
    const maxEq = getMaxEquippedPouches();
    const shopLocked = isShopLocked();
    const deleriumKeywords = String(game.settings.get(MODULE_ID, "deleriumKeywords") || DEFAULT_DELERIUM_KEYWORDS);

    const selectedItem = this._selectedSlotId
      ? state.items.find((i) => i.id === this._selectedSlotId) ?? null
      : null;

    if (!selectedItem) this._selectedSlotId = null;

    return {
      isGM: game.user.isGM,
      actor,
      accessible,
      allCharacters: getPlayerCharacters(),
      catalog,
      state,
      info,
      delerium,
      gold,
      maxEq,
      shopLocked,
      deleriumKeywords,
      selectedItem
    };
  }

  _renderCompartmentGrid(comp, state, catalog) {
    const itemsInComp = state.items.filter((i) => i.compartment === comp.id);
    const bySlot = new Map(itemsInComp.map((i) => [i.slotIndex, i]));
    const maxSlotIdx = itemsInComp.reduce((m, i) => Math.max(m, i.slotIndex), -1);
    const renderCount = Math.max(comp.capacity, maxSlotIdx + 1);

    let socketsHtml = "";
    for (let idx = 0; idx < renderCount; idx++) {
      const item = bySlot.get(idx);
      const isOverflow = idx >= comp.capacity;
      if (item) {
        const maxStack = getMaxStack(item, state.equippedPouches, comp.id, catalog);
        const isSmall = maxStack > 1;
        const isSelected = item.id === this._selectedSlotId;
        const itemIsDelerium = isDeleriumItem(item);
        const isShieldedDelerium = itemIsDelerium && comp.shieldDelerium;
        const isDangerDelerium = itemIsDelerium && !comp.shieldDelerium;
        const sizeLabel = isSmall ? `${item.qty}/${maxStack}` : (item.qty > 1 ? `×${item.qty}` : "1");

        const statusBadge = isShieldedDelerium
          ? `<span class="ebp-slot-badge is-shielded" title="Экранировано свинцом: без риска заражения"><i class="fa-solid fa-shield-halved"></i></span>`
          : isDangerDelerium
            ? `<span class="ebp-slot-badge is-danger" title="Незащищённый делириум — риск заражения!"><i class="fa-solid fa-radiation"></i></span>`
            : "";

        const tooltipParts = [`${item.name} (${item.qty} шт.)`];
        if (item.priceGp) tooltipParts.push(`~${item.priceGp} зм/шт.`);
        if (isShieldedDelerium) tooltipParts.push("Экранировано от заражения");
        if (isDangerDelerium) tooltipParts.push("⚠ НЕ ЭКРАНИРОВАНО — риск заражения!");

        socketsHtml += `
          <div class="ebp-slot is-filled ${isSelected ? "is-selected" : ""} ${isOverflow ? "is-overflow" : ""} ${isShieldedDelerium ? "is-delerium-safe" : ""} ${isDangerDelerium ? "is-delerium-danger" : ""} type-${escapeHtml(item.type)}"
               draggable="true"
               data-compartment="${escapeHtml(comp.id)}"
               data-slot-index="${idx}"
               data-slot-id="${item.id}"
               title="${escapeHtml(tooltipParts.join(" • "))}">
            <img src="${escapeHtml(item.img || "icons/svg/item-bag.svg")}" alt="${escapeHtml(item.name)}">
            <span class="ebp-slot-qty ${isSmall ? "is-stack" : "is-single"}">${sizeLabel}</span>
            ${statusBadge}
            <span class="ebp-slot-name">${escapeHtml(item.name)}</span>
          </div>`;
      } else {
        socketsHtml += `
          <div class="ebp-slot is-empty"
               data-compartment="${escapeHtml(comp.id)}"
               data-slot-index="${idx}"
               title="Свободный слот (${escapeHtml(comp.hint)})">
            <span class="ebp-slot-plus">+</span>
          </div>`;
      }
    }

    const accent = comp.accent;
    const compIcon = comp.pouch
      ? renderPouchIconHtml(comp.icon, comp.title, "ebp-comp-pouch-icon")
      : `<i class="${escapeHtml(comp.icon)}"></i>`;

    return `
      <section class="ebp-compartment ${comp.id === "main" ? "is-main" : "is-dedicated"} ${comp.shieldDelerium ? "is-shielded-comp" : ""} ${comp.isOrphan ? "is-orphan" : ""}"
               data-drop-compartment="${escapeHtml(comp.id)}"
               style="--comp-color:${accent.color}; --comp-tint:${accent.tint}; --comp-border:${accent.border};">
        <div class="ebp-comp-head">
          <div class="ebp-comp-title">
            <span class="ebp-comp-icon">${compIcon}</span>
            <span class="ebp-comp-name">${escapeHtml(comp.title)}</span>
            <span class="ebp-comp-count">${itemsInComp.length}/${comp.capacity}</span>
            ${comp.shieldDelerium ? `<span class="ebp-shield-pill"><i class="fa-solid fa-shield-halved"></i> Без заражения</span>` : ""}
          </div>
          <span class="ebp-comp-hint">${escapeHtml(comp.hint)}</span>
        </div>
        <div class="ebp-grid">
          ${socketsHtml}
        </div>
      </section>`;
  }

  _renderInspector(ctx) {
    const { actor, state, info, delerium, selectedItem, catalog, isGM } = ctx;

    if (!selectedItem) {
      const totalValue = Math.round(state.items.reduce((s, i) => s + (Number(i.priceGp) || 0) * i.qty, 0) * 100) / 100;
      return `
        <aside class="ebp-inspector is-idle">
          <div class="ebp-insp-idle-head">
            <i class="fa-solid fa-compass-drafting"></i>
            <span>Инспектор рюкзака</span>
          </div>
          <p class="ebp-insp-idle-text">
            Выбери любой предмет в слотах слева, чтобы посмотреть описание, использовать, отправить в чат или передать союзнику.
          </p>
          <div class="ebp-insp-summary-list">
            <div class="ebp-insp-stat">
              <span>Слоты базы (Сила)</span>
              <b>${info.baseMain}</b>
            </div>
            <div class="ebp-insp-stat">
              <span>Всего вместимость</span>
              <b>${state.items.length} / ${info.total}</b>
            </div>
            <div class="ebp-insp-stat">
              <span>Оценка лута</span>
              <b>~${totalValue} зм</b>
            </div>
            <div class="ebp-insp-stat ${delerium.hasDanger ? "is-danger" : ""}">
              <span>Делириум</span>
              <b>${delerium.hasDanger
                ? `⚠ ${delerium.unshieldedQty} вне экрана`
                : (delerium.shieldCapacity > 0
                    ? `🛡 ${delerium.shieldedQty} / ${delerium.shieldCapacity}`
                    : "Нет")}</b>
            </div>
          </div>
          <div class="ebp-insp-drag-tip">
            <i class="fa-solid fa-arrows-up-down-left-right"></i>
            <span><strong>Drag &amp; Drop:</strong> перетаскивай предметы с листа, компендиума или обратно из рюкзака на любой лист персонажа, токен на карте или в чужой рюкзак.</span>
          </div>
        </aside>`;
    }

    const comp = info.byId[selectedItem.compartment];
    const maxStack = getMaxStack(selectedItem, state.equippedPouches, selectedItem.compartment, catalog);
    const isSmall = maxStack > 1;
    const itemIsDelerium = isDeleriumItem(selectedItem);
    const isShielded = itemIsDelerium && Boolean(comp?.shieldDelerium);
    const otherChars = ctx.allCharacters.filter((c) => c.id !== actor.id);
    const plainDesc = (selectedItem.description || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const shortDesc = plainDesc.length > 260 ? `${plainDesc.slice(0, 260)}…` : plainDesc;

    return `
      <aside class="ebp-inspector is-active">
        <div class="ebp-insp-top">
          <img src="${escapeHtml(selectedItem.img || "icons/svg/item-bag.svg")}" alt="${escapeHtml(selectedItem.name)}">
          <div class="ebp-insp-meta">
            <div class="ebp-insp-name">${escapeHtml(selectedItem.name)}</div>
            <div class="ebp-insp-sub">${escapeHtml(comp?.title ?? "Основной отсек")}</div>
          </div>
          <button type="button" class="ebp-icon-close" data-action="close-inspector" title="Скрыть">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <div class="ebp-insp-chips">
          <span class="ebp-chip">Кол-во: <b>${selectedItem.qty}/${maxStack}</b></span>
          <span class="ebp-chip">${isSmall ? "Стак" : "1/слот"}</span>
          ${selectedItem.priceGp ? `<span class="ebp-chip is-gold">~${selectedItem.priceGp} зм</span>` : ""}
          ${itemIsDelerium ? (isShielded
            ? `<span class="ebp-chip is-shielded"><i class="fa-solid fa-shield-halved"></i> Экранирован</span>`
            : `<span class="ebp-chip is-danger"><i class="fa-solid fa-radiation"></i> Риск заражения</span>`
          ) : ""}
        </div>

        ${shortDesc ? `<div class="ebp-insp-desc">${escapeHtml(shortDesc)}</div>` : ""}

        <div class="ebp-insp-actions">
          <button type="button" class="ebp-btn btn-use" data-action="item-use">
            <i class="fa-solid fa-hand-holding"></i> Достать / Использовать (-1)
          </button>
          <div class="ebp-insp-action-row">
            <button type="button" class="ebp-btn btn-chat" data-action="item-chat">
              <i class="fa-solid fa-comment-dots"></i> В чат
            </button>
            ${selectedItem.uuid ? `
              <button type="button" class="ebp-btn btn-open" data-action="item-open-sheet">
                <i class="fa-solid fa-book-open"></i> Карточка
              </button>` : ""}
            <button type="button" class="ebp-btn btn-drop" data-action="item-remove" title="Выбросить из рюкзака">
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        </div>

        ${otherChars.length ? `
          <div class="ebp-insp-block">
            <div class="ebp-insp-block-label">Передать союзнику</div>
            <div class="ebp-transfer-row">
              <select name="transferTarget">
                ${otherChars.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("")}
              </select>
              <button type="button" class="ebp-btn btn-transfer" data-action="item-transfer-one">1 шт.</button>
              ${selectedItem.qty > 1 ? `
                <button type="button" class="ebp-btn btn-transfer" data-action="item-transfer-all">Все (${selectedItem.qty})</button>` : ""}
            </div>
          </div>` : ""}

        ${isGM ? `
          <div class="ebp-gm-item-bar">
            <span class="ebp-gm-bar-label">ГМ:</span>
            <button type="button" class="ebp-mini-btn" data-action="gm-item-plus">+1</button>
            <button type="button" class="ebp-mini-btn" data-action="gm-item-minus">-1</button>
            <button type="button" class="ebp-mini-btn" data-action="gm-item-toggle-size" title="Переключить режим стака">
              ${(selectedItem.sizeMode || detectDefaultSizeMode(selectedItem.type)) !== "large" ? "Крупный" : "Стак"}
            </button>
            <button type="button" class="ebp-mini-btn ${itemIsDelerium ? "is-octarine" : ""}" data-action="gm-item-toggle-delerium" title="Отметить или снять статус делириума">
              <i class="fa-solid fa-radiation"></i> ${itemIsDelerium ? "Не делириум" : "Делириум"}
            </button>
          </div>` : ""}
      </aside>`;
  }

  async _renderHTML(ctx) {
    const root = document.createElement("div");
    const themeId = ctx.state?.theme || "expedition";
    root.className = `ebp-shell theme-${themeId}`;

    if (!ctx.actor) {
      root.innerHTML = `
        <div class="ebp-empty">
          <i class="fa-solid fa-suitcase"></i>
          <p><strong>Нет доступных персонажей</strong></p>
          <p class="ebp-muted">Создай персонажа игрока (тип «Персонаж») и назначь владельца, чтобы открыть рюкзак вылазки.</p>
        </div>`;
      return root;
    }

    const { actor, state, info, delerium, gold, catalog, maxEq, shopLocked, deleriumKeywords, isGM } = ctx;
    const totalUsed = state.items.length;
    const fillPct = Math.min(100, Math.round((totalUsed / Math.max(1, info.total)) * 100));
    const totalValue = Math.round(state.items.reduce((s, i) => s + (Number(i.priceGp) || 0) * i.qty, 0) * 100) / 100;

    // Селектор персонажа
    const showSelector = isGM || ctx.accessible.length > 1;
    const selectorHtml = showSelector
      ? `<select class="ebp-actor-select" data-action="switch-actor">
          ${ctx.accessible.map((a) => `<option value="${a.id}" ${a.id === actor.id ? "selected" : ""}>${escapeHtml(a.name)}</option>`).join("")}
         </select>`
      : `<div class="ebp-actor-title">${escapeHtml(actor.name)}</div>`;

    // Переключатель косметических стилей рюкзака
    const themeDotsHtml = BACKPACK_THEMES.map((t) => `
      <button type="button"
              class="ebp-theme-swatch ${t.id === themeId ? "is-active" : ""}"
              data-action="pick-theme"
              data-theme="${t.id}"
              title="Стиль рюкзака: ${escapeHtml(t.name)} — ${escapeHtml(t.subtitle)} (чистая косметика)"
              style="--sw-bg:${t.swatch}; --sw-accent:${t.swatchAccent};">
      </button>
    `).join("");

    // Полоса пристёгнутых подсумков
    const equippedPouchObjects = state.equippedPouches
      .map((id) => getPouchById(id, catalog))
      .filter(Boolean);

    const strapSlotsHtml = [];
    for (let i = 0; i < maxEq; i++) {
      const p = equippedPouchObjects[i];
      if (p) {
        strapSlotsHtml.push(`
          <button type="button" class="ebp-attached-pouch ${p.shieldDelerium ? "is-shielded" : ""}"
                  data-action="goto-shop"
                  title="${escapeHtml(p.name)} — ${escapeHtml(p.tag)} (нажми для настройки)">
            <span class="ebp-attached-icon">${renderPouchIconHtml(p.icon, p.name)}</span>
            <span class="ebp-attached-name">${escapeHtml(p.name)}</span>
            <span class="ebp-attached-slots">+${p.slots}</span>
          </button>`);
      } else {
        strapSlotsHtml.push(`
          <button type="button" class="ebp-attached-pouch is-empty-loop"
                  data-action="goto-shop"
                  title="Свободная петля для подсумка — нажми, чтобы открыть лавку и экипировку">
            <i class="fa-solid fa-plus"></i>
            <span>Петля</span>
          </button>`);
      }
    }

    // Баннер делириума в шапке
    const deleriumStatusHtml = delerium.hasDanger
      ? `<div class="ebp-delerium-pill is-danger" title="Вне свинцового экрана: ${escapeHtml(delerium.unshieldedNames.join(", "))}">
           <i class="fa-solid fa-radiation"></i>
           <span>Без экрана: ${delerium.unshieldedQty}</span>
         </div>`
      : delerium.shieldCapacity > 0
        ? `<div class="ebp-delerium-pill is-shielded" title="Свинцовая защита от заражения делириумом">
             <i class="fa-solid fa-shield-halved"></i>
             <span>Экран: ${delerium.shieldedQty}/${delerium.shieldCapacity}</span>
           </div>`
        : "";

    // Отсеки рюкзака
    const compartmentsHtml = info.compartments
      .map((c) => this._renderCompartmentGrid(c, state, catalog))
      .join("");

    // Карточки подсумков во вкладке Лавки
    const visibleShopPouches = catalog.filter((p) => p.inShop || isGM || state.ownedPouches.includes(p.id));
    const shopCardsHtml = visibleShopPouches.map((p) => {
      const owned = state.ownedPouches.includes(p.id);
      const equipped = state.equippedPouches.includes(p.id);
      const canAfford = gold >= p.price;

      let actionBtn = "";
      if (!owned) {
        const buyDisabled = (!canAfford || (!p.inShop && !isGM) || (shopLocked && !isGM)) ? "disabled" : "";
        actionBtn = `
          <div class="ebp-pouch-btn-stack">
            ${p.inShop ? `
              <button type="button" class="ebp-btn btn-buy" data-action="buy-pouch" data-pouch="${p.id}" ${buyDisabled}>
                <i class="fa-solid fa-coins"></i> ${p.price} зм
              </button>` : `<span class="ebp-gm-only-note">Только выдача ГМ</span>`}
            ${isGM ? `
              <button type="button" class="ebp-mini-btn" data-action="gm-grant-pouch" data-pouch="${p.id}" title="Выдать персонажу бесплатно">
                <i class="fa-solid fa-gift"></i> Выдать
              </button>` : ""}
          </div>`;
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
            ${p.inShop ? `
              <button type="button" class="ebp-btn btn-sell" data-action="sell-pouch" data-pouch="${p.id}" ${(shopLocked && !isGM) ? "disabled" : ""} title="Продать за 50%">
                +${Math.floor(p.price * 0.5)} зм
              </button>` : ""}
            ${isGM ? `
              <button type="button" class="ebp-mini-btn" data-action="gm-revoke-pouch" data-pouch="${p.id}" title="Забрать у персонажа">
                <i class="fa-solid fa-minus"></i>
              </button>` : ""}
          </div>`;
      }

      return `
        <div class="ebp-pouch-card ${equipped ? "is-equipped" : ""} ${owned ? "is-owned" : ""} ${p.shieldDelerium ? "is-shielded" : ""}">
          <div class="ebp-pouch-icon">${renderPouchIconHtml(p.icon, p.name)}</div>
          <div class="ebp-pouch-body">
            <div class="ebp-pouch-head">
              <span class="ebp-pouch-name">${escapeHtml(p.name)}</span>
              <span class="ebp-pouch-tag">${escapeHtml(p.tag)}</span>
              ${!p.inShop ? `<span class="ebp-pouch-tag is-secret">ГМ</span>` : ""}
              ${p.shieldDelerium ? `<span class="ebp-pouch-tag is-shield"><i class="fa-solid fa-shield-halved"></i> Свинец</span>` : ""}
            </div>
            <div class="ebp-pouch-desc">${escapeHtml(p.desc)}</div>
          </div>
          <div class="ebp-pouch-act">
            ${actionBtn}
            ${isGM ? `
              <button type="button" class="ebp-card-edit-btn" data-action="gm-edit-pouch" data-pouch="${p.id}" title="Редактировать подсумок">
                <i class="fa-solid fa-pen"></i>
              </button>` : ""}
          </div>
        </div>`;
    }).join("");

    // Список подсумков в конструкторе ГМ
    const gmCatalogRowsHtml = catalog.map((p) => {
      const ownedByActor = state.ownedPouches.includes(p.id);
      const modeLabel = p.compartmentMode === "main"
        ? `Основной +${p.slots}`
        : `Отсек +${p.slots}${p.shieldDelerium ? " • Свинец" : ""}`;
      return `
        <div class="ebp-gm-pouch-row">
          <div class="ebp-gm-pouch-thumb">${renderPouchIconHtml(p.icon, p.name)}</div>
          <div class="ebp-gm-pouch-info">
            <div class="ebp-gm-pouch-title">
              <strong>${escapeHtml(p.name)}</strong>
              <span class="ebp-gm-pouch-meta">${escapeHtml(modeLabel)} • ${p.inShop ? `${p.price} зм` : "Скрыт из лавки"}</span>
            </div>
          </div>
          <div class="ebp-gm-pouch-btns">
            ${!ownedByActor ? `
              <button type="button" class="ebp-mini-btn" data-action="gm-grant-pouch" data-pouch="${p.id}" title="Выдать ${escapeHtml(actor.name)}">
                <i class="fa-solid fa-gift"></i>
              </button>` : ""}
            <button type="button" class="ebp-mini-btn" data-action="gm-edit-pouch" data-pouch="${p.id}" title="Редактировать">
              <i class="fa-solid fa-pen"></i>
            </button>
            <button type="button" class="ebp-mini-btn" data-action="gm-duplicate-pouch" data-pouch="${p.id}" title="Дублировать">
              <i class="fa-solid fa-copy"></i>
            </button>
            <button type="button" class="ebp-mini-btn is-danger" data-action="gm-delete-pouch" data-pouch="${p.id}" title="Удалить подсумок">
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        </div>`;
    }).join("");

    root.innerHTML = `
      <!-- Верхний клапан рюкзака с ремнями и пряжками -->
      <header class="ebp-flap">
        <div class="ebp-strap is-left" aria-hidden="true"><span class="ebp-buckle"></span></div>
        <div class="ebp-strap is-right" aria-hidden="true"><span class="ebp-buckle"></span></div>

        <div class="ebp-flap-main">
          <div class="ebp-avatar-frame">
            <img class="ebp-avatar" src="${escapeHtml(actor.img)}" alt="${escapeHtml(actor.name)}">
          </div>

          <div class="ebp-head-info">
            <div class="ebp-head-top">
              <div class="ebp-actor-wrap">
                ${selectorHtml}
                <div class="ebp-theme-picker" title="Внешний стиль рюкзака (чистая косметика)">
                  ${themeDotsHtml}
                </div>
              </div>
              <div class="ebp-head-pills">
                ${deleriumStatusHtml}
                <div class="ebp-gold-pill" title="Золото с официального листа персонажа (gp)">
                  <i class="fa-solid fa-coins"></i>
                  <span>${gold} зм</span>
                </div>
              </div>
            </div>

            <div class="ebp-cap-line">
              <span>База: 10 ${info.strMod >= 0 ? `+ ${info.strMod}` : `- ${Math.abs(info.strMod)}`} (Сила) = <b>${info.baseMain}</b></span>
              <span>Подсумки: <b>${state.equippedPouches.length}/${maxEq}</b></span>
              <span>Оценка лута: <b>~${totalValue} зм</b></span>
            </div>

            <div class="ebp-cap-bar">
              <div class="ebp-cap-fill ${totalUsed >= info.total ? "is-full" : ""}" style="width:${fillPct}%"></div>
              <span class="ebp-cap-text">Занято слотов: ${totalUsed} / ${info.total}</span>
            </div>
          </div>
        </div>

        <!-- Полоса пристёгнутых подсумков и быстрых утилит -->
        <div class="ebp-pouches-bar">
          <div class="ebp-attached-list">
            ${strapSlotsHtml.join("")}
          </div>
          <div class="ebp-bar-tools">
            <button type="button" class="ebp-tool-pill ${this._dragOutMode === "move" ? "is-move" : ""}"
                    data-action="toggle-drag-mode"
                    title="При перетаскивании предмета из рюкзака на лист персонажа: «Копия» оставляет предмет в рюкзаке, «Перенос» сразу убирает его из рюкзака.">
              <i class="fa-solid ${this._dragOutMode === "move" ? "fa-right-from-bracket" : "fa-clone"}"></i>
              <span>На лист: ${this._dragOutMode === "move" ? "Перенос" : "Копия"}</span>
            </button>
            <button type="button" class="ebp-tool-pill" data-action="compact-bag" title="Объединить одинаковые стаки и убрать пустые промежутки">
              <i class="fa-solid fa-layer-group"></i>
              <span>Упорядочить</span>
            </button>
          </div>
        </div>
      </header>

      <!-- Вкладки -->
      <nav class="ebp-tabs">
        <button type="button" class="ebp-tab ${this._activeTab === "bag" ? "active" : ""}" data-tab="bag">
          <i class="fa-solid fa-suitcase"></i> Рюкзак <span class="ebp-tab-count">${totalUsed}/${info.total}</span>
        </button>
        <button type="button" class="ebp-tab ${this._activeTab === "shop" ? "active" : ""}" data-tab="shop">
          <i class="fa-solid fa-store"></i> Подсумки и лавка ${shopLocked ? '<i class="fa-solid fa-lock ebp-tab-lock"></i>' : ""}
        </button>
        ${isGM ? `
          <button type="button" class="ebp-tab ${this._activeTab === "gm" ? "active" : ""}" data-tab="gm">
            <i class="fa-solid fa-crown"></i> Мастер
          </button>` : ""}
      </nav>

      <!-- Тело рюкзака (с фоновой текстурой выбранного стиля) -->
      <div class="ebp-body">
        <!-- Вкладка 1: РЮКЗАК -->
        <div class="ebp-panel ebp-bag-layout ${this._activeTab === "bag" ? "" : "hidden"}" data-panel="bag">
          <div class="ebp-bag-main">
            <div class="ebp-compartments">
              ${compartmentsHtml}
            </div>
          </div>
          <div class="ebp-bag-inspector-col">
            ${this._renderInspector(ctx)}
          </div>
        </div>

        <!-- Вкладка 2: ПОДСУМКИ И ЛАВКА -->
        <div class="ebp-panel ebp-shop-panel ${this._activeTab === "shop" ? "" : "hidden"}" data-panel="shop">
          <div class="ebp-shop-banner ${shopLocked ? "is-locked" : ""}">
            <div>
              <strong>${shopLocked ? "Лавка закрыта — отряд на вылазке" : "Лавка и снаряжение подсумков"}</strong>
              <div>${shopLocked
                ? "Покупать и продавать подсумки можно только вернувшись на базу (Мастер откроет доступ)."
                : `Золото списывается с листа персонажа. Одновременно можно пристегнуть до <b>${maxEq}</b> подсумков.`}</div>
            </div>
            <div class="ebp-shop-banner-right">
              ${isGM ? `
                <button type="button" class="ebp-btn btn-gold" data-action="gm-create-pouch">
                  <i class="fa-solid fa-plus"></i> Новый подсумок
                </button>` : ""}
              <div class="ebp-shop-gold"><i class="fa-solid fa-coins"></i> ${gold} зм</div>
            </div>
          </div>
          <div class="ebp-pouch-list">
            ${shopCardsHtml}
          </div>
        </div>

        <!-- Вкладка 3: ПАНЕЛЬ МАСТЕРА -->
        ${isGM ? `
          <div class="ebp-panel ebp-gm-panel ${this._activeTab === "gm" ? "" : "hidden"}" data-panel="gm">
            <div class="ebp-gm-cols">
              <div class="ebp-gm-col">
                <div class="ebp-gm-section">
                  <div class="ebp-gm-title">Вылазка и рюкзак (${escapeHtml(actor.name)})</div>
                  <div class="ebp-gm-row">
                    <button type="button" class="ebp-btn ${shopLocked ? "btn-open-shop" : "btn-lock-shop"}" data-action="gm-toggle-raid">
                      <i class="fa-solid ${shopLocked ? "fa-store" : "fa-person-hiking"}"></i>
                      ${shopLocked ? "Вернулись на базу (Открыть лавку)" : "Начать вылазку (Закрыть лавку)"}
                    </button>
                  </div>
                  <div class="ebp-gm-row two-col">
                    <button type="button" class="ebp-btn btn-extract" data-action="gm-extract-report">
                      <i class="fa-solid fa-scroll"></i> Отчёт в чат
                    </button>
                    <button type="button" class="ebp-btn btn-fail" data-action="gm-clear-bag">
                      <i class="fa-solid fa-broom"></i> Очистить рюкзак
                    </button>
                  </div>
                </div>

                <div class="ebp-gm-section">
                  <div class="ebp-gm-title">Быстро добавить лут в рюкзак</div>
                  <div class="ebp-delerium-presets">
                    ${DELERIUM_PRESETS.map((pr) => `
                      <button type="button" class="ebp-mini-btn is-octarine" data-action="gm-add-preset" data-preset="${pr.id}">
                        <i class="fa-solid fa-gem"></i> + ${escapeHtml(pr.label)}
                      </button>
                    `).join("")}
                  </div>

                  <div class="ebp-custom-grid">
                    <input type="text" name="customName" placeholder="Название предмета">
                    <select name="customType">
                      <option value="loot">Мелкий лут / Материал (стак)</option>
                      <option value="consumable">Зелье / Расходник (стак)</option>
                      <option value="equipment">Крупная / Сюжетная (1 слот)</option>
                    </select>
                    <input type="number" name="customQty" min="1" max="50" value="1" placeholder="Кол-во">
                    <input type="number" name="customPrice" min="0" step="1" value="25" placeholder="Цена (зм)">
                  </div>

                  <div class="ebp-custom-icon-row">
                    <img class="ebp-custom-icon-preview" data-role="custom-icon-preview" src="${escapeHtml(this._customIconDraft)}" alt="">
                    <input type="text" name="customIcon" value="${escapeHtml(this._customIconDraft)}" placeholder="Путь к иконке">
                    <button type="button" class="ebp-mini-btn" data-action="gm-pick-custom-icon" title="Выбрать иконку через FilePicker">
                      <i class="fa-solid fa-folder-open"></i>
                    </button>
                  </div>

                  <label class="ebp-inline-check">
                    <input type="checkbox" name="customDelerium">
                    <span>Считать предмет делириумом (требует свинцового экрана)</span>
                  </label>

                  <button type="button" class="ebp-btn btn-add-custom" data-action="gm-add-custom">
                    <i class="fa-solid fa-plus"></i> Добавить в рюкзак ${escapeHtml(actor.name)}
                  </button>
                </div>

                <div class="ebp-gm-section">
                  <div class="ebp-gm-title">Настройки мира</div>
                  <div class="ebp-world-cfg-grid">
                    <label>Макс. надетых подсумков
                      <input type="number" min="1" max="12" name="cfgMaxEq" value="${maxEq}">
                    </label>
                    <label>Ключевые слова делириума (через запятую)
                      <input type="text" name="cfgDeleriumKw" value="${escapeHtml(deleriumKeywords)}">
                    </label>
                  </div>
                  <button type="button" class="ebp-btn btn-save-cfg" data-action="gm-save-world-cfg">
                    <i class="fa-solid fa-floppy-disk"></i> Сохранить настройки мира
                  </button>
                </div>
              </div>

              <div class="ebp-gm-col">
                <div class="ebp-gm-section ebp-gm-catalog-box">
                  <div class="ebp-gm-title-row">
                    <span class="ebp-gm-title">Конструктор подсумков (${catalog.length})</span>
                    <button type="button" class="ebp-btn btn-gold btn-sm" data-action="gm-create-pouch">
                      <i class="fa-solid fa-plus"></i> Создать
                    </button>
                  </div>

                  <div class="ebp-gm-catalog-list">
                    ${gmCatalogRowsHtml}
                  </div>

                  <div class="ebp-gm-catalog-footer">
                    <button type="button" class="ebp-mini-btn" data-action="gm-export-catalog" title="Скопировать/посмотреть JSON каталога">
                      <i class="fa-solid fa-file-export"></i> Экспорт JSON
                    </button>
                    <button type="button" class="ebp-mini-btn" data-action="gm-import-catalog" title="Загрузить каталог из JSON">
                      <i class="fa-solid fa-file-import"></i> Импорт JSON
                    </button>
                    <button type="button" class="ebp-mini-btn is-danger" data-action="gm-reset-catalog" title="Вернуть 5 базовых подсумков">
                      <i class="fa-solid fa-rotate-left"></i> Сброс
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>` : ""}
      </div>
    `;

    return root;
  }

  _replaceHTML(result, content) {
    const scrollSelectors = [".ebp-bag-main", ".ebp-bag-inspector-col", ".ebp-pouch-list", ".ebp-gm-panel", ".ebp-gm-catalog-list"];
    const savedScroll = new Map();
    for (const sel of scrollSelectors) {
      const prev = content.querySelector(sel);
      if (prev && prev.scrollTop > 0) savedScroll.set(sel, prev.scrollTop);
    }

    content.replaceChildren(result);

    for (const [sel, top] of savedScroll.entries()) {
      const next = content.querySelector(sel);
      if (next) next.scrollTop = top;
    }
  }

  _openPouchEditor(pouch = null) {
    const existing = foundry.applications?.instances?.get("ebp-pouch-editor");
    if (existing) existing.close();
    const editor = new PouchEditorApp({
      pouch,
      onSaved: () => {
        updateFloatingWidget();
        this.render({ force: false });
      }
    });
    editor.render({ force: true });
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

    // Выбор косметического стиля рюкзака
    el.querySelectorAll("[data-action='pick-theme']").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const nextTheme = btn.dataset.theme;
        const state = getBackpackState(actor);
        if (state.theme === nextTheme) return;
        state.theme = nextTheme;
        await saveBackpackState(actor, state);
      });
    });

    // Переключение вкладок
    el.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this._activeTab = btn.dataset.tab;
        this.render({ force: false });
      });
    });

    el.querySelectorAll("[data-action='goto-shop']").forEach((btn) => {
      btn.addEventListener("click", () => {
        this._activeTab = "shop";
        this.render({ force: false });
      });
    });

    // Режим перетаскивания на лист (Копия / Перенос)
    el.querySelector("[data-action='toggle-drag-mode']")?.addEventListener("click", () => {
      this._dragOutMode = this._dragOutMode === "move" ? "copy" : "move";
      localStorage.setItem(`${MODULE_ID}-drag-mode`, this._dragOutMode);
      this.render({ force: false });
    });

    // Упорядочить / компактизировать слоты
    el.querySelector("[data-action='compact-bag']")?.addEventListener("click", () => {
      compactActorBackpack(actor);
    });

    // Клик и DragStart по заполненным слотам (универсальный Drag & Drop куда угодно!)
    el.querySelectorAll(".ebp-slot.is-filled").forEach((slotEl) => {
      slotEl.addEventListener("click", () => {
        const sid = slotEl.dataset.slotId;
        this._selectedSlotId = (this._selectedSlotId === sid) ? null : sid;
        this.render({ force: false });
      });

      slotEl.addEventListener("dragstart", (e) => {
        const state = getBackpackState(actor);
        const item = state.items.find((i) => i.id === slotEl.dataset.slotId);
        if (!item) return;

        // Формируем стандартный Foundry Item payload, чтобы его принял любой лист, директория, токен и наш рюкзак
        const dropPayload = {
          type: "Item",
          ebpSource: {
            actorId: actor.id,
            slotId: item.id,
            qty: item.qty,
            name: item.name
          }
        };

        let attachedObject = false;
        if (item.uuid && typeof globalThis.fromUuidSync === "function") {
          try {
            const doc = globalThis.fromUuidSync(item.uuid);
            if (doc && typeof doc.toObject === "function" && doc.documentName === "Item") {
              const obj = doc.toObject();
              delete obj._id;
              obj.system = obj.system || {};
              obj.system.quantity = item.qty;
              dropPayload.data = obj;
              attachedObject = true;
            }
          } catch {
            // fallback ниже
          }
        }

        if (!attachedObject) {
          if (item.uuid) dropPayload.uuid = item.uuid;
          else dropPayload.data = buildFoundryItemDataFromSlot(item);
        }

        if (this._dragOutMode === "move") {
          pendingExternalDrag = {
            actorId: actor.id,
            slotId: item.id,
            itemName: item.name,
            qty: item.qty,
            ts: Date.now()
          };
        } else {
          pendingExternalDrag = null;
        }

        e.dataTransfer.setData("text/plain", JSON.stringify(dropPayload));
        e.dataTransfer.effectAllowed = "copyMove";
        slotEl.classList.add("is-dragging");
      });

      slotEl.addEventListener("dragend", () => {
        slotEl.classList.remove("is-dragging");
      });
    });

    // Drop на конкретный слот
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

    // Drop на отсек
    el.querySelectorAll("[data-drop-compartment]").forEach((compEl) => {
      compEl.addEventListener("dragover", (e) => e.preventDefault());
      compEl.addEventListener("drop", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        await this._handleDrop(e, actor, { compartment: compEl.dataset.dropCompartment });
      });
    });

    // Drop на всю панель рюкзака
    const bagPanel = el.querySelector("[data-panel='bag']");
    if (bagPanel) {
      bagPanel.addEventListener("dragover", (e) => e.preventDefault());
      bagPanel.addEventListener("drop", async (e) => {
        e.preventDefault();
        await this._handleDrop(e, actor, null);
      });
    }

    // === Действия инспектора ===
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
          <div style="border-left:3px solid #52c987; padding:6px 10px; background:#121621; color:#ece2cf; border-radius:4px; font-size:13px;">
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
          <div style="border-left:3px solid #d4a24c; padding:6px 10px; background:#121621; color:#ece2cf; border-radius:4px; font-size:13px;">
            <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px;">
              <img src="${escapeHtml(item.img)}" width="28" height="28" style="border-radius:4px; border:1px solid #d4a24c;">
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
      const maxStack = getMaxStack(item, state.equippedPouches, item.compartment);
      if (item.qty >= maxStack) {
        ui.notifications.warn(`В этом слоте уже максимум (${maxStack} шт.).`);
        return;
      }
      item.qty += 1;
      await saveBackpackState(actor, state);
    });

    el.querySelector("[data-action='gm-item-minus']")?.addEventListener("click", async () => {
      if (!game.user.isGM) return;
      const state = getBackpackState(actor);
      const item = state.items.find((i) => i.id === this._selectedSlotId);
      if (!item) return;
      item.qty -= 1;
      if (item.qty <= 0) {
        state.items = state.items.filter((i) => i.id !== item.id);
        this._selectedSlotId = null;
      }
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

    el.querySelector("[data-action='gm-item-toggle-delerium']")?.addEventListener("click", async () => {
      if (!game.user.isGM) return;
      const state = getBackpackState(actor);
      const item = state.items.find((i) => i.id === this._selectedSlotId);
      if (!item) return;
      const currently = isDeleriumItem(item);
      item.isDelerium = !currently;
      await saveBackpackState(actor, state);
    });

    // === Лавка подсумков ===
    el.querySelectorAll("[data-action='buy-pouch']").forEach((btn) => {
      btn.addEventListener("click", () => buyPouch(actor, btn.dataset.pouch));
    });
    el.querySelectorAll("[data-action='toggle-pouch']").forEach((btn) => {
      btn.addEventListener("click", () => toggleEquipPouch(actor, btn.dataset.pouch));
    });
    el.querySelectorAll("[data-action='sell-pouch']").forEach((btn) => {
      btn.addEventListener("click", () => sellPouch(actor, btn.dataset.pouch));
    });
    el.querySelectorAll("[data-action='gm-grant-pouch']").forEach((btn) => {
      btn.addEventListener("click", () => grantPouchAsGM(actor, btn.dataset.pouch));
    });
    el.querySelectorAll("[data-action='gm-revoke-pouch']").forEach((btn) => {
      btn.addEventListener("click", () => revokePouchAsGM(actor, btn.dataset.pouch));
    });

    // === Панель Мастера и Конструктор подсумков ===
    el.querySelectorAll("[data-action='gm-create-pouch']").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!game.user.isGM) return;
        this._openPouchEditor(null);
      });
    });

    el.querySelectorAll("[data-action='gm-edit-pouch']").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!game.user.isGM) return;
        const p = getPouchById(btn.dataset.pouch);
        if (p) this._openPouchEditor(p);
      });
    });

    el.querySelectorAll("[data-action='gm-duplicate-pouch']").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!game.user.isGM) return;
        const src = getPouchById(btn.dataset.pouch);
        if (!src) return;
        const copy = foundry.utils.deepClone(src);
        copy.id = `pouch_${foundry.utils.randomID(6).toLowerCase()}`;
        copy.name = `${src.name} (копия)`;
        await upsertPouchInCatalog(copy, null);
        ui.notifications.info(`Создана копия: «${copy.name}».`);
        this.render({ force: false });
      });
    });

    el.querySelectorAll("[data-action='gm-delete-pouch']").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!game.user.isGM) return;
        const p = getPouchById(btn.dataset.pouch);
        if (!p) return;

        // Проверяем, у кого есть этот подсумок
        const chars = getPlayerCharacters();
        const holders = chars.filter((c) => {
          const st = getBackpackState(c);
          return st.ownedPouches.includes(p.id) || st.equippedPouches.includes(p.id);
        });

        const warnHtml = holders.length
          ? `<p style="color:#f0a854;">Этот подсумок сейчас есть у: <strong>${holders.map((c) => escapeHtml(c.name)).join(", ")}</strong>. Он будет снят с них, а предметы из его отсека останутся доступны в перегруженном отсеке для переноса.</p>`
          : "";

        const ok = await confirmDialog(
          "Удалить подсумок",
          `<p>Удалить подсумок <strong>${escapeHtml(p.name)}</strong> из каталога мира?</p>${warnHtml}`
        );
        if (!ok) return;

        for (const c of holders) {
          const st = getBackpackState(c);
          st.ownedPouches = st.ownedPouches.filter((id) => id !== p.id);
          st.equippedPouches = st.equippedPouches.filter((id) => id !== p.id);
          await saveBackpackState(c, st);
        }

        await deletePouchFromCatalog(p.id);
        ui.notifications.info(`Подсумок «${p.name}» удалён из каталога.`);
        updateFloatingWidget();
        this.render({ force: false });
      });
    });

    el.querySelector("[data-action='gm-reset-catalog']")?.addEventListener("click", async () => {
      if (!game.user.isGM) return;
      const ok = await confirmDialog(
        "Сбросить каталог подсумков",
        "<p>Вернуть 5 стандартных подсумков (Поясной, Аптечный, Ремесленный, Свинцовый, Рейдовый)? Пользовательские подсумки будут удалены из каталога.</p>"
      );
      if (!ok) return;
      await resetPouchCatalogToDefault();
      ui.notifications.info("Каталог подсумков сброшен к стандартным 5.");
      updateFloatingWidget();
      this.render({ force: false });
    });

    el.querySelector("[data-action='gm-export-catalog']")?.addEventListener("click", async () => {
      if (!game.user.isGM) return;
      const json = JSON.stringify(getPouchCatalog(), null, 2);
      try {
        await navigator.clipboard.writeText(json);
        ui.notifications.info("JSON каталога подсумков скопирован в буфер обмена.");
      } catch {
        // Покажем в окне для ручного копирования
      }
      if (DialogV2?.wait) {
        await DialogV2.wait({
          window: { title: "Экспорт каталога подсумков (JSON)" },
          content: `<textarea readonly style="width:100%; height:260px; font-family:monospace; font-size:11.5px;">${escapeHtml(json)}</textarea>`,
          buttons: [{ action: "close", label: "Закрыть", icon: "fa-solid fa-check" }]
        });
      }
    });

    el.querySelector("[data-action='gm-import-catalog']")?.addEventListener("click", async () => {
      if (!game.user.isGM || !DialogV2?.prompt) return;
      const result = await DialogV2.prompt({
        window: { title: "Импорт каталога подсумков (JSON)" },
        content: `
          <p style="font-size:12px; margin-bottom:6px;">Вставь JSON-массив подсумков:</p>
          <textarea name="catalogJson" style="width:100%; height:240px; font-family:monospace; font-size:11.5px;" placeholder='[{ "id": "...", "name": "..." }]'></textarea>
        `,
        ok: {
          label: "Импортировать",
          icon: "fa-solid fa-file-import",
          callback: (event, button, dialog) => (dialog?.element ?? dialog)?.querySelector("[name='catalogJson']")?.value || ""
        },
        rejectClose: false
      });
      if (!result) return;
      try {
        const parsed = JSON.parse(result);
        if (!Array.isArray(parsed) || !parsed.length) throw new Error("Ожидается непустой JSON-массив.");
        await savePouchCatalog(parsed);
        ui.notifications.info(`Импортировано подсумков: ${parsed.length}.`);
        updateFloatingWidget();
        this.render({ force: false });
      } catch (err) {
        ui.notifications.error(`Ошибка импорта JSON: ${err.message}`);
      }
    });

    el.querySelector("[data-action='gm-toggle-raid']")?.addEventListener("click", async () => {
      if (!game.user.isGM) return;
      const next = !isShopLocked();
      await game.settings.set(MODULE_ID, "raidModeLocked", next);
      ui.notifications.info(next ? "Режим вылазки включён: лавка подсумков закрыта." : "Отряд на базе: лавка подсумков открыта.");
      this.render({ force: false });
    });

    el.querySelector("[data-action='gm-extract-report']")?.addEventListener("click", async () => {
      if (!game.user.isGM) return;
      const catalog = getPouchCatalog();
      const state = getBackpackState(actor);
      const delerium = getDeleriumSummary(state, catalog);
      const info = getBackpackCompartments(actor, state, catalog);
      const totalVal = Math.round(state.items.reduce((s, i) => s + (Number(i.priceGp) || 0) * i.qty, 0) * 100) / 100;

      const listHtml = state.items.length
        ? state.items.map((i) => {
            const comp = info.byId[i.compartment];
            const tag = isDeleriumItem(i)
              ? (comp?.shieldDelerium ? " <em style='color:#9ea9bc;'>(экранирован)</em>" : " <em style='color:#c084fc;'>(⚠ без экрана)</em>")
              : "";
            return `<li>${escapeHtml(i.name)} ×${i.qty}${tag}</li>`;
          }).join("")
        : "<li>Рюкзак пуст</li>";

      await ChatMessage.create({
        content: `
          <div style="border-left:3px solid #d4a24c; padding:8px 10px; background:#121621; color:#ece2cf; border-radius:4px; font-size:13px;">
            <div style="font-weight:700; color:#f2cf80; margin-bottom:4px;">ОПИСЬ РЮКЗАКА — ${escapeHtml(actor.name)}</div>
            <div>Слоты: <strong>${state.items.length}/${info.total}</strong> • Оценка лута: <strong>~${totalVal} зм</strong></div>
            ${(delerium.shieldedQty || delerium.unshieldedQty) ? `
              <div style="font-size:12px; margin-top:2px;">
                Делириум: экранировано <strong>${delerium.shieldedQty}</strong>, без экрана <strong style="color:${delerium.hasDanger ? "#c084fc" : "inherit"};">${delerium.unshieldedQty}</strong>
              </div>` : ""}
            <ul style="margin:6px 0 0 16px; padding:0;">${listHtml}</ul>
          </div>`
      });
    });

    el.querySelector("[data-action='gm-clear-bag']")?.addEventListener("click", async () => {
      if (!game.user.isGM) return;
      const state = getBackpackState(actor);
      if (!state.items.length) {
        ui.notifications.info("Рюкзак уже пуст.");
        return;
      }
      const ok = await confirmDialog(
        "Очистить рюкзак",
        `<p>Удалить все предметы (<strong>${state.items.length}</strong> слотов) из рюкзака <strong>${escapeHtml(actor.name)}</strong>?</p>`
      );
      if (!ok) return;
      state.items = [];
      this._selectedSlotId = null;
      await saveBackpackState(actor, state);
      ui.notifications.info(`Рюкзак ${actor.name} очищен.`);
    });

    // Пресеты делириума
    el.querySelectorAll("[data-action='gm-add-preset']").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!game.user.isGM) return;
        const preset = DELERIUM_PRESETS.find((p) => p.id === btn.dataset.preset);
        if (!preset) return;
        const ok = await addItemToActorBackpack(actor, {
          name: preset.name,
          img: preset.img,
          type: preset.type,
          uuid: "",
          qty: preset.qty,
          sizeMode: preset.sizeMode,
          priceGp: preset.priceGp,
          weight: 0,
          description: preset.description,
          isDelerium: true
        });
        if (ok) ui.notifications.info(`Добавлено в рюкзак ${actor.name}: ${preset.name}`);
      });
    });

    // FilePicker иконки для кастомного лута
    const customIconInput = el.querySelector("[name='customIcon']");
    const customIconPreview = el.querySelector("[data-role='custom-icon-preview']");
    customIconInput?.addEventListener("input", () => {
      this._customIconDraft = customIconInput.value.trim() || "icons/svg/chest.svg";
      if (customIconPreview) customIconPreview.src = this._customIconDraft;
    });

    el.querySelector("[data-action='gm-pick-custom-icon']")?.addEventListener("click", () => {
      openImageFilePicker(this._customIconDraft, (path) => {
        this._customIconDraft = path;
        if (customIconInput) customIconInput.value = path;
        if (customIconPreview) customIconPreview.src = path;
      });
    });

    el.querySelector("[data-action='gm-add-custom']")?.addEventListener("click", async () => {
      if (!game.user.isGM) return;
      const panel = el.querySelector("[data-panel='gm']");
      const name = panel.querySelector("[name='customName']")?.value?.trim();
      const type = panel.querySelector("[name='customType']")?.value || "loot";
      const qty = Math.max(1, Number(panel.querySelector("[name='customQty']")?.value) || 1);
      const priceGp = Math.max(0, Number(panel.querySelector("[name='customPrice']")?.value) || 0);
      const customIcon = panel.querySelector("[name='customIcon']")?.value?.trim();
      const markDelerium = Boolean(panel.querySelector("[name='customDelerium']")?.checked);

      if (!name) {
        ui.notifications.warn("Введи название предмета.");
        return;
      }

      const ok = await addItemToActorBackpack(actor, {
        name,
        img: customIcon || "icons/svg/chest.svg",
        type,
        uuid: "",
        qty,
        sizeMode: detectDefaultSizeMode(type),
        priceGp,
        weight: 0,
        description: "",
        isDelerium: markDelerium ? true : null
      });

      if (ok) {
        panel.querySelector("[name='customName']").value = "";
        ui.notifications.info(`Добавлено в рюкзак ${actor.name}: ${name} ×${qty}`);
      }
    });

    el.querySelector("[data-action='gm-save-world-cfg']")?.addEventListener("click", async () => {
      if (!game.user.isGM) return;
      const panel = el.querySelector("[data-panel='gm']");
      const maxEqVal = Math.max(1, Math.min(12, Number(panel.querySelector("[name='cfgMaxEq']")?.value) || 3));
      const kwVal = String(panel.querySelector("[name='cfgDeleriumKw']")?.value ?? DEFAULT_DELERIUM_KEYWORDS).trim();

      await game.settings.set(MODULE_ID, "maxEquippedPouches", maxEqVal);
      await game.settings.set(MODULE_ID, "deleriumKeywords", kwVal || DEFAULT_DELERIUM_KEYWORDS);
      ui.notifications.info("Настройки мира сохранены.");
      this.render({ force: false });
    });
  }

  async _handleDrop(event, actor, preferred) {
    const data = getDragData(event);
    if (!data) return;

    // 1. Внутренний или межрюкзачный перенос из нашего модуля
    if (data.ebpSource?.slotId && data.ebpSource?.actorId) {
      clearPendingExternalDrag();
      if (data.ebpSource.actorId === actor.id) {
        if (!preferred) return;
        let targetIndex = preferred.slotIndex;
        if (!Number.isInteger(targetIndex)) {
          const state = getBackpackState(actor);
          const info = getBackpackCompartments(actor, state);
          const cap = info.byId[preferred.compartment]?.capacity ?? 0;
          const used = new Set(state.items.filter((i) => i.compartment === preferred.compartment).map((i) => i.slotIndex));
          for (let i = 0; i < cap; i++) {
            if (!used.has(i)) { targetIndex = i; break; }
          }
        }
        if (Number.isInteger(targetIndex)) {
          await moveOrSwapInternalSlot(actor, data.ebpSource.slotId, preferred.compartment, targetIndex);
        }
        return;
      } else {
        const srcActor = game.actors.get(data.ebpSource.actorId);
        if (!srcActor) return;
        await requestTransferItem(srcActor, actor.id, data.ebpSource.slotId, data.ebpSource.qty || 1, preferred);
        return;
      }
    }

    // 2. Внешний предмет из Foundry (лист, компендиум, директория предметов, произвольный Item data)
    if (data.type === "Item") {
      let payload = null;
      if (data.uuid) {
        const doc = await fromUuid(data.uuid);
        if (!doc) {
          ui.notifications.warn("Не удалось загрузить перетащенный предмет.");
          return;
        }
        payload = buildPayloadFromFoundryItem(doc);
      } else if (data.data) {
        payload = buildPayloadFromFoundryItem(data.data);
      }

      if (!payload) return;
      const ok = await addItemToActorBackpack(actor, payload, preferred);
      if (ok) {
        ui.notifications.info(`В рюкзак добавлено: ${payload.name} ×${payload.qty}`);
      }
    }
  }
}
