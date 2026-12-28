/**
 * Extraction Slot Backpack v2.0.0 — Константы, палитры и стандартный каталог подсумков
 */

export const MODULE_ID = "extraction-backpack";
export const SOCKET_NAME = `module.${MODULE_ID}`;
export const WIDGET_ID = "ebp-floating-widget";
export const POS_STORAGE_KEY = `${MODULE_ID}-widget-pos`;
export const ASSETS_BASE = `modules/${MODULE_ID}/assets`;

export const DEFAULT_DELERIUM_KEYWORDS = "делир, делер, delerium, октарин, octarine";

// Вспомогательные слова, которые в связке с описанием делириума/заражения подтверждают делириумный предмет
export const DELERIUM_FRAGMENT_WORDS = [
  "кристалл", "осколок", "осколк", "кусочек", "кусочк", "пыль", "жеод", "глыб",
  "crystal", "shard", "fragment", "chip", "dust", "geode", "sliver"
];

export const DELERIUM_DESC_HINTS = [
  "делир", "делер", "delerium", "зараж", "contaminat", "октарин", "octarine"
];

export const BACKPACK_THEMES = [
  {
    id: "expedition",
    name: "Походный кожаный",
    subtitle: "Вощёная кожа и латунные пряжки",
    swatch: "#8c5828",
    swatchAccent: "#d8a44e",
    bg: `${ASSETS_BASE}/bg-expedition.webp`
  },
  {
    id: "drakkenheim",
    name: "Октариновый ранец",
    subtitle: "Тёмный сланец и свинцовые заклёпки",
    swatch: "#2c2246",
    swatchAccent: "#b374ff",
    bg: `${ASSETS_BASE}/bg-drakkenheim.webp`
  },
  {
    id: "reliquary",
    name: "Орденский ранец",
    subtitle: "Бордовая кожа и чеканное золото",
    swatch: "#59202a",
    swatchAccent: "#e6c373",
    bg: `${ASSETS_BASE}/bg-reliquary.webp`
  },
  {
    id: "smuggler",
    name: "Мешок контрабандиста",
    subtitle: "Чёрный брезент и воронёная сталь",
    swatch: "#1c2824",
    swatchAccent: "#5cc993",
    bg: `${ASSETS_BASE}/bg-smuggler.webp`
  }
];

export const COMPARTMENT_ACCENTS = {
  gold:     { label: "Латунь / Золото",   color: "#d4a24c", tint: "rgba(212, 162, 76, 0.14)", border: "rgba(212, 162, 76, 0.48)" },
  lead:     { label: "Свинец / Октарин",  color: "#9ea9bc", tint: "rgba(130, 146, 173, 0.16)", border: "rgba(164, 142, 224, 0.52)" },
  emerald:  { label: "Аптечный изумруд",  color: "#52c987", tint: "rgba(46, 204, 113, 0.13)", border: "rgba(82, 201, 135, 0.45)" },
  copper:   { label: "Ремесленная медь",  color: "#e29346", tint: "rgba(226, 147, 70, 0.13)", border: "rgba(226, 147, 70, 0.45)" },
  octarine: { label: "Октарин",           color: "#b374ff", tint: "rgba(179, 116, 255, 0.14)", border: "rgba(179, 116, 255, 0.52)" },
  crimson:  { label: "Багровый",          color: "#e06464", tint: "rgba(224, 100, 100, 0.13)", border: "rgba(224, 100, 100, 0.48)" },
  steel:    { label: "Воронёная сталь",   color: "#7ca2c9", tint: "rgba(124, 162, 201, 0.13)", border: "rgba(124, 162, 201, 0.46)" }
};

export const FILTER_TYPE_OPTIONS = [
  { id: "any",        label: "Любые предметы" },
  { id: "consumable", label: "Только зелья и расходники (consumable)" },
  { id: "loot",       label: "Только лут и материалы (loot)" },
  { id: "delerium",   label: "Только делириум (кристаллы, осколки, кусочки)" },
  { id: "keywords",   label: "По ключевым словам в названии" }
];

export const DEFAULT_POUCH_CATALOG = [
  {
    id: "belt",
    name: "Поясной подсумок",
    icon: `${ASSETS_BASE}/pouch-belt.webp`,
    price: 50,
    inShop: true,
    compartmentMode: "main",
    slots: 2,
    filterType: "any",
    filterKeywords: "",
    shieldDelerium: false,
    slotMaxStack: 0,
    stackBonusConsumable: 0,
    stackBonusLoot: 0,
    accent: "gold",
    tag: "+2 общих слота",
    desc: "Удобный кожаный подсумок на ремень. Добавляет 2 универсальных слота в основной отсек под любые предметы."
  },
  {
    id: "med",
    name: "Аптечный подсумок",
    icon: `${ASSETS_BASE}/pouch-med.webp`,
    price: 100,
    inShop: true,
    compartmentMode: "dedicated",
    slots: 2,
    filterType: "consumable",
    filterKeywords: "",
    shieldDelerium: false,
    slotMaxStack: 0,
    stackBonusConsumable: 8,
    stackBonusLoot: 0,
    accent: "emerald",
    tag: "+2 мед-слота • стак зелий до 8",
    desc: "Выделенный санитарный отсек на 2 слота под зелья и расходники. Дополнительно увеличивает стак всех расходников в рюкзаке с 5 до 8 шт."
  },
  {
    id: "craft",
    name: "Ремесленный пенал",
    icon: `${ASSETS_BASE}/pouch-craft.webp`,
    price: 120,
    inShop: true,
    compartmentMode: "dedicated",
    slots: 2,
    filterType: "loot",
    filterKeywords: "",
    shieldDelerium: false,
    slotMaxStack: 0,
    stackBonusConsumable: 0,
    stackBonusLoot: 10,
    accent: "copper",
    tag: "+2 слота лута • стак лута до 10",
    desc: "Органайзер с перегородками на 2 слота под мелкий лут и материалы. Увеличивает стак лута и реагентов в рюкзаке с 5 до 10 шт."
  },
  {
    id: "lead",
    name: "Свинцовый подсумок",
    icon: `${ASSETS_BASE}/pouch-lead.webp`,
    price: 200,
    inShop: true,
    compartmentMode: "dedicated",
    slots: 2,
    filterType: "delerium",
    filterKeywords: "",
    shieldDelerium: true,
    slotMaxStack: 1,
    stackBonusConsumable: 0,
    stackBonusLoot: 0,
    accent: "lead",
    tag: "+2 слота • 2 делириума без заражения",
    desc: "Тяжёлый футляр со свинцовой обшивкой и клёпаной застёжкой. Позволяет безопасно переносить до 2 кристаллов, осколков или кусочков делириума без риска заражения."
  },
  {
    id: "raid",
    name: "Рейдовый баул",
    icon: `${ASSETS_BASE}/pouch-raid.webp`,
    price: 250,
    inShop: true,
    compartmentMode: "main",
    slots: 4,
    filterType: "any",
    filterKeywords: "",
    shieldDelerium: false,
    slotMaxStack: 0,
    stackBonusConsumable: 0,
    stackBonusLoot: 0,
    accent: "gold",
    tag: "+4 общих слота",
    desc: "Вместительный экспедиционный баул с усиленным каркасом. Максимальная прибавка к основному отсеку (+4 универсальных слота)."
  }
];

export const DEFAULT_BACKPACK = {
  schemaVersion: 2,
  theme: "expedition",
  items: [],           // [{ id, compartment, slotIndex, name, img, type, uuid, qty, sizeMode, priceGp, weight, description, isDelerium }]
  ownedPouches: [],    // ["belt", "lead", ...]
  equippedPouches: []  // ["belt", "lead", ...]
};

export const DELERIUM_PRESETS = [
  {
    id: "chip",
    label: "Кусочек делириума",
    name: "Кусочек делириума",
    type: "loot",
    qty: 1,
    priceGp: 10,
    sizeMode: "small",
    img: "icons/commodities/gems/gem-rough-purple.webp",
    description: "Крошечный фрагмент делириума. Незащищённое ношение создаёт риск заражения.",
    isDelerium: true
  },
  {
    id: "shard",
    label: "Осколок делириума",
    name: "Осколок делириума",
    type: "loot",
    qty: 1,
    priceGp: 100,
    sizeMode: "small",
    img: "icons/commodities/gems/gem-faceted-octagon-purple.webp",
    description: "Острый октариновый осколок делириума. Без свинцового экранирования вызывает риск заражения.",
    isDelerium: true
  },
  {
    id: "crystal",
    label: "Кристалл делириума",
    name: "Кристалл делириума",
    type: "loot",
    qty: 1,
    priceGp: 500,
    sizeMode: "large",
    img: "icons/commodities/gems/gem-cluster-purple.webp",
    description: "Крупный кристалл делириума. Требует свинцового экранирования при переноске.",
    isDelerium: true
  }
];
