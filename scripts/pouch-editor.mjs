/**
 * Extraction Slot Backpack v2.0.0 — Конструктор и редактор подсумков (ApplicationV2 + FilePicker v14)
 */

import {
  ASSETS_BASE,
  COMPARTMENT_ACCENTS,
  FILTER_TYPE_OPTIONS
} from "./constants.mjs";
import {
  isImageIconPath,
  renderPouchIconHtml,
  buildAutoTag,
  normalizePouch,
  upsertPouchInCatalog
} from "./storage.mjs";
import { escapeHtml, openImageFilePicker } from "./logic.mjs";

const { ApplicationV2 } = foundry.applications.api;

const ICON_PRESETS = [
  { label: "Поясной",     value: `${ASSETS_BASE}/pouch-belt.webp` },
  { label: "Аптечный",    value: `${ASSETS_BASE}/pouch-med.webp` },
  { label: "Ремесленный", value: `${ASSETS_BASE}/pouch-craft.webp` },
  { label: "Свинцовый",   value: `${ASSETS_BASE}/pouch-lead.webp` },
  { label: "Рейдовый",    value: `${ASSETS_BASE}/pouch-raid.webp` }
];

export class PouchEditorApp extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "ebp-pouch-editor",
    classes: ["ebp-pouch-editor-app"],
    window: {
      title: "Конструктор подсумка",
      icon: "fa-solid fa-pen-ruler",
      resizable: true
    },
    position: {
      width: 540,
      height: "auto"
    }
  };

  constructor(options = {}) {
    super(options);
    this._originalId = options.pouch?.id ?? null;
    this._isNew = !options.pouch;
    this._onSaved = typeof options.onSaved === "function" ? options.onSaved : null;
    this._draft = options.pouch
      ? foundry.utils.deepClone(options.pouch)
      : {
          id: `pouch_${foundry.utils.randomID(6).toLowerCase()}`,
          name: "",
          icon: `${ASSETS_BASE}/pouch-belt.webp`,
          price: 100,
          inShop: true,
          compartmentMode: "dedicated",
          slots: 2,
          filterType: "any",
          filterKeywords: "",
          shieldDelerium: false,
          slotMaxStack: 0,
          stackBonusConsumable: 0,
          stackBonusLoot: 0,
          accent: "gold",
          tag: "",
          desc: ""
        };
  }

  get title() {
    return this._isNew ? "Создать подсумок" : `Редактировать: ${this._draft.name || "Подсумок"}`;
  }

  _syncDraftFromDom() {
    const el = this.element;
    if (!el) return;
    const val = (sel) => el.querySelector(sel)?.value;
    const checked = (sel) => Boolean(el.querySelector(sel)?.checked);

    this._draft.name = String(val("[name='name']") ?? this._draft.name).trim();
    this._draft.icon = String(val("[name='icon']") ?? this._draft.icon).trim();
    this._draft.price = Math.max(0, Math.round(Number(val("[name='price']")) || 0));
    this._draft.slots = Math.max(1, Math.min(12, Math.round(Number(val("[name='slots']")) || 2)));
    this._draft.inShop = checked("[name='inShop']");
    this._draft.compartmentMode = val("[name='compartmentMode']") === "main" ? "main" : "dedicated";
    this._draft.filterType = val("[name='filterType']") || "any";
    this._draft.filterKeywords = String(val("[name='filterKeywords']") ?? "").trim();
    this._draft.shieldDelerium = checked("[name='shieldDelerium']");
    this._draft.slotMaxStack = Math.max(0, Math.min(50, Math.round(Number(val("[name='slotMaxStack']")) || 0)));
    this._draft.stackBonusConsumable = Math.max(0, Math.min(50, Math.round(Number(val("[name='stackBonusConsumable']")) || 0)));
    this._draft.stackBonusLoot = Math.max(0, Math.min(50, Math.round(Number(val("[name='stackBonusLoot']")) || 0)));
    this._draft.tag = String(val("[name='tag']") ?? "").trim();
    this._draft.desc = String(val("[name='desc']") ?? "").trim();
  }

  async _prepareContext() {
    return {
      isNew: this._isNew,
      draft: this._draft,
      autoTagPreview: buildAutoTag(this._draft)
    };
  }

  async _renderHTML(ctx) {
    const d = ctx.draft;
    const isDedicated = d.compartmentMode === "dedicated";
    const root = document.createElement("div");
    root.className = "ebp-editor-root";

    const accentButtons = Object.entries(COMPARTMENT_ACCENTS).map(([key, meta]) => `
      <button type="button"
              class="ebp-accent-dot ${d.accent === key ? "is-active" : ""}"
              data-action="pick-accent"
              data-accent="${key}"
              title="${escapeHtml(meta.label)}"
              style="--dot-color:${meta.color};">
      </button>
    `).join("");

    const presetButtons = ICON_PRESETS.map((pr) => `
      <button type="button"
              class="ebp-preset-icon-btn ${d.icon === pr.value ? "is-active" : ""}"
              data-action="preset-icon"
              data-path="${escapeHtml(pr.value)}"
              title="${escapeHtml(pr.label)}">
        <img src="${escapeHtml(pr.value)}" alt="${escapeHtml(pr.label)}">
      </button>
    `).join("");

    root.innerHTML = `
      <div class="ebp-ed-hero">
        <div class="ebp-ed-icon-preview" data-role="icon-preview">
          ${renderPouchIconHtml(d.icon, d.name || "Иконка")}
        </div>
        <div class="ebp-ed-icon-controls">
          <label class="ebp-ed-label">Иконка подсумка (FilePicker или путь / FontAwesome)</label>
          <div class="ebp-ed-file-row">
            <input type="text" name="icon" value="${escapeHtml(d.icon)}" placeholder="modules/.../icon.webp или fa-solid fa-box">
            <button type="button" class="ebp-btn btn-gold" data-action="browse-icon" title="Выбрать изображение через FilePicker">
              <i class="fa-solid fa-folder-open"></i> FilePicker
            </button>
          </div>
          <div class="ebp-ed-presets">
            <span class="ebp-ed-presets-label">Готовые:</span>
            ${presetButtons}
          </div>
        </div>
      </div>

      <div class="ebp-ed-grid two-col">
        <label class="ebp-ed-field span-2">
          <span>Название подсумка *</span>
          <input type="text" name="name" value="${escapeHtml(d.name)}" placeholder="Напр.: Свинцовый подсумок, Сумка алхимика">
        </label>

        <label class="ebp-ed-field">
          <span>Цена в лавке (зм)</span>
          <input type="number" name="price" min="0" step="5" value="${d.price}">
        </label>

        <label class="ebp-ed-field">
          <span>Количество слотов (+1..12)</span>
          <input type="number" name="slots" min="1" max="12" step="1" value="${d.slots}">
        </label>
      </div>

      <label class="ebp-ed-check">
        <input type="checkbox" name="inShop" ${d.inShop ? "checked" : ""}>
        <span>Доступен для покупки игроками в лавке (иначе выдаётся только Мастером)</span>
      </label>

      <div class="ebp-ed-section">
        <div class="ebp-ed-section-title">Устройство отсека</div>
        <div class="ebp-ed-grid two-col">
          <label class="ebp-ed-field span-2">
            <span>Куда добавляются слоты</span>
            <select name="compartmentMode">
              <option value="dedicated" ${isDedicated ? "selected" : ""}>Отдельный выделенный отсек в рюкзаке (со своей иконкой и правилами)</option>
              <option value="main" ${!isDedicated ? "selected" : ""}>Расширяет Основной отсек (универсальные слоты)</option>
            </select>
          </label>
        </div>

        <div class="ebp-ed-dedicated-box ${isDedicated ? "" : "hidden"}" data-role="dedicated-box">
          <div class="ebp-ed-grid two-col">
            <label class="ebp-ed-field">
              <span>Фильтр предметов</span>
              <select name="filterType">
                ${FILTER_TYPE_OPTIONS.map((opt) => `
                  <option value="${opt.id}" ${d.filterType === opt.id ? "selected" : ""}>${escapeHtml(opt.label)}</option>
                `).join("")}
              </select>
            </label>

            <label class="ebp-ed-field">
              <span>Лимит стака внутри отсека (0 = по умолчанию)</span>
              <input type="number" name="slotMaxStack" min="0" max="50" step="1" value="${d.slotMaxStack}" title="Например, 1 для Свинцового подсумка: 1 кристалл на слот">
            </label>

            <label class="ebp-ed-field span-2 ${d.filterType === "keywords" ? "" : "hidden"}" data-role="keywords-row">
              <span>Ключевые слова (через запятую)</span>
              <input type="text" name="filterKeywords" value="${escapeHtml(d.filterKeywords)}" placeholder="напр.: свиток, ключ, амулет, реагент">
            </label>
          </div>

          <label class="ebp-ed-check is-delerium">
            <input type="checkbox" name="shieldDelerium" ${d.shieldDelerium ? "checked" : ""}>
            <span><i class="fa-solid fa-shield-halved"></i> Экранирование делириума — предметы внутри этого отсека не вызывают заражения</span>
          </label>

          <div class="ebp-ed-accent-row">
            <span>Цвет отсека:</span>
            <div class="ebp-accent-dots">${accentButtons}</div>
          </div>
        </div>
      </div>

      <div class="ebp-ed-section">
        <div class="ebp-ed-section-title">Бонус стака по всему рюкзаку (необязательно)</div>
        <div class="ebp-ed-grid two-col">
          <label class="ebp-ed-field">
            <span>Стак зелий / расходников (0 = без бонуса)</span>
            <input type="number" name="stackBonusConsumable" min="0" max="50" step="1" value="${d.stackBonusConsumable}" placeholder="напр. 8">
          </label>
          <label class="ebp-ed-field">
            <span>Стак лута / материалов (0 = без бонуса)</span>
            <input type="number" name="stackBonusLoot" min="0" max="50" step="1" value="${d.stackBonusLoot}" placeholder="напр. 10">
          </label>
        </div>
      </div>

      <div class="ebp-ed-grid">
        <label class="ebp-ed-field">
          <span>Краткий тег (оставь пустым для авто: «${escapeHtml(ctx.autoTagPreview)}»)</span>
          <input type="text" name="tag" value="${escapeHtml(d.tag)}" placeholder="${escapeHtml(ctx.autoTagPreview)}">
        </label>
        <label class="ebp-ed-field">
          <span>Описание подсумка</span>
          <textarea name="desc" rows="3" placeholder="Краткое художественное и игровое описание подсумка...">${escapeHtml(d.desc)}</textarea>
        </label>
      </div>

      <div class="ebp-ed-footer">
        <button type="button" class="ebp-btn btn-cancel" data-action="cancel">Отмена</button>
        <button type="button" class="ebp-btn btn-save-pouch" data-action="save">
          <i class="fa-solid fa-floppy-disk"></i> ${ctx.isNew ? "Создать подсумок" : "Сохранить изменения"}
        </button>
      </div>
    `;

    return root;
  }

  _replaceHTML(result, content) {
    content.replaceChildren(result);
  }

  _onRender() {
    const el = this.element;
    const iconInput = el.querySelector("[name='icon']");
    const preview = el.querySelector("[data-role='icon-preview']");
    const dedicatedBox = el.querySelector("[data-role='dedicated-box']");
    const keywordsRow = el.querySelector("[data-role='keywords-row']");

    const refreshPreview = () => {
      if (!preview) return;
      preview.innerHTML = renderPouchIconHtml(iconInput?.value || "", this._draft.name || "Иконка");
    };

    iconInput?.addEventListener("input", () => {
      this._draft.icon = iconInput.value.trim();
      refreshPreview();
    });

    // Выбор иконки через Foundry v14 FilePicker
    el.querySelector("[data-action='browse-icon']")?.addEventListener("click", () => {
      this._syncDraftFromDom();
      const current = isImageIconPath(this._draft.icon) ? this._draft.icon : "";
      openImageFilePicker(current, (path) => {
        this._draft.icon = path;
        if (iconInput) iconInput.value = path;
        refreshPreview();
      });
    });

    // Готовые иконки-пресеты
    el.querySelectorAll("[data-action='preset-icon']").forEach((btn) => {
      btn.addEventListener("click", () => {
        const path = btn.dataset.path;
        this._draft.icon = path;
        if (iconInput) iconInput.value = path;
        refreshPreview();
        el.querySelectorAll("[data-action='preset-icon']").forEach((b) => b.classList.toggle("is-active", b === btn));
      });
    });

    // Переключение режима отсека
    el.querySelector("[name='compartmentMode']")?.addEventListener("change", (e) => {
      const isDed = e.currentTarget.value === "dedicated";
      this._draft.compartmentMode = isDed ? "dedicated" : "main";
      dedicatedBox?.classList.toggle("hidden", !isDed);
    });

    // Переключение типа фильтра
    el.querySelector("[name='filterType']")?.addEventListener("change", (e) => {
      const ft = e.currentTarget.value;
      this._draft.filterType = ft;
      keywordsRow?.classList.toggle("hidden", ft !== "keywords");
    });

    // Цвет акцента отсека
    el.querySelectorAll("[data-action='pick-accent']").forEach((btn) => {
      btn.addEventListener("click", () => {
        this._draft.accent = btn.dataset.accent;
        el.querySelectorAll("[data-action='pick-accent']").forEach((b) => b.classList.toggle("is-active", b === btn));
      });
    });

    // Отмена
    el.querySelector("[data-action='cancel']")?.addEventListener("click", () => this.close());

    // Сохранение
    el.querySelector("[data-action='save']")?.addEventListener("click", async () => {
      this._syncDraftFromDom();
      if (!this._draft.name) {
        ui.notifications.warn("Укажи название подсумка.");
        el.querySelector("[name='name']")?.focus();
        return;
      }

      const clean = normalizePouch(this._draft);
      await upsertPouchInCatalog(clean, this._originalId);
      ui.notifications.info(this._isNew ? `Подсумок «${clean.name}» создан.` : `Подсумок «${clean.name}» обновлён.`);
      if (this._onSaved) this._onSaved(clean);
      this.close();
    });
  }
}
