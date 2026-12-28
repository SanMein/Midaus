"use strict";
/* ==========================================================================
   1. УТИЛИТЫ
   ========================================================================== */
const $  = id => document.getElementById(id);
const qs = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
const uid = () => "b" + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };

function escapeHtml(v){
    return String(v ?? "")
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}
function getByPath(obj, path){
    return String(path).split(".").reduce((o, k) => (o == null ? o : o[k]), obj);
}
function setByPath(obj, path, value){
    const keys = String(path).split(".");
    let o = obj;
    for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]];
    o[keys[keys.length - 1]] = value;
}
function deepMerge(base, patch){
    if (Array.isArray(base)) return Array.isArray(patch) ? patch : base;
    if (base && typeof base === "object"){
        const out = { ...base };
        if (patch && typeof patch === "object"){
            for (const k of Object.keys(patch)) out[k] = (k in base) ? deepMerge(base[k], patch[k]) : patch[k];
        }
        return out;
    }
    return patch === undefined ? base : patch;
}
const clone = o => (typeof structuredClone === "function" ? structuredClone(o) : JSON.parse(JSON.stringify(o)));

/* ============ ПУЛ ИЗОБРАЖЕНИЙ ============
   base64 живёт в localStorage под ключом ASSETS_KEY.
   В LIVE и его истории — только ID (хэш от dataURL). */
const ASSETS_KEY = "midaus-assets";
let ASSETS = {};

function hashStr(s){
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return "i" + (h >>> 0).toString(36);
}
function assetsLoad(){
    try {
        if (window.__ASSETS){ ASSETS = window.__ASSETS; return; }
        const raw = localStorage.getItem(ASSETS_KEY);
        if (raw) ASSETS = JSON.parse(raw);
    } catch { ASSETS = {}; }
}
function assetsSave(){
    try { localStorage.setItem(ASSETS_KEY, JSON.stringify(ASSETS)); }
    catch (e){ console.warn("Пул изображений: не удалось сохранить", e); }
}
function assetAdd(dataUrl){
    if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image")) return dataUrl;
    const id = hashStr(dataUrl);
    if (!ASSETS[id]){ ASSETS[id] = dataUrl; assetsSave(); }
    return id;
}
function assetGet(id){
    if (!id) return "";
    if (id.startsWith("data:")) return id;
    return ASSETS[id] || "";
}
function assetHas(id){
    if (!id) return false;
    if (id.startsWith("data:")) return true;
    return !!ASSETS[id];
}
/* Сборщик мусора: удалить id, на которые нет ссылок в LIVE */
function assetsGc(){
    const used = new Set();
    const collect = o => {
        if (!o || typeof o !== "object") return;
        if (Array.isArray(o)) return o.forEach(collect);
        for (const v of Object.values(o)){
            if (typeof v === "string" && (v.startsWith("i") || v.startsWith("data:"))) used.add(v);
            else if (v && typeof v === "object") collect(v);
        }
    };
    LIVE.pages.forEach(collect);
    let removed = 0;
    for (const id of Object.keys(ASSETS)){
        if (!used.has(id)){ delete ASSETS[id]; removed++; }
    }
    if (removed) assetsSave();
}
function walkImages(obj, fn){
    if (!obj || typeof obj !== "object") return;
    if (Array.isArray(obj)) { obj.forEach(x => walkImages(x, fn)); return; }
    for (const k of Object.keys(obj)){
        const v = obj[k];
        if (typeof v === "string" && v.startsWith("data:image")) obj[k] = fn(v);
        else if (v && typeof v === "object") walkImages(v, fn);
    }
}
function migrateToAssets(state){
    walkImages(state, dataUrl => assetAdd(dataUrl));
    return state;
}

/* Mini-markdown → HTML */
function fmtRich(raw){
    let s = escapeHtml(raw ?? "");
    s = s.replace(/`([^`\n]+)`/g, "<code>$1</code>");
    s = s.replace(/==([^=\n]+)==/g, "<mark>$1</mark>");
    s = s.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
    s = s.replace(/__([^_\n]+)__/g, "<u>$1</u>");
    s = s.replace(/~~([^~\n]+)~~/g, "<s>$1</s>");
    s = s.replace(/\{\{([^}\n]+)\}\}/g, '<span class="np-small">$1</span>');
    s = s.replace(/\^\^([^\^\n]+)\^\^/g, "<sup>$1</sup>");
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<i>$2</i>");
    s = s.replace(/(^|[^_])_([^_\n]+)_/g, "$1<i>$2</i>");

    // ▼▼▼ ГЛАВНОЕ: сначала переводим переносы, потом ищем списки/цитаты ▼▼▼
    s = s.replace(/\n{2,}/g, "<br><br>").replace(/\n/g, "<br>");

    // списки (теперь реально работают)
    s = s.replace(/(?:^|<br>)((?:- .+?(?:<br>|$)){1,})/g, (m, inner) => {
        const items = inner.split("<br>").filter(x => x.trim().startsWith("- "))
            .map(x => "<li>" + x.trim().slice(2) + "</li>").join("");
        return "<br><ul style='margin:.35em 0 .35em 1.1em;padding:0'>" + items + "</ul>";
    });
    // цитата
    s = s.replace(/(?:^|<br>)&gt;\s?(.+?)(?=<br>|$)/g,
        "<br><span style='display:block;border-left:3px solid var(--accent);padding-left:8px;font-style:italic'>$1</span>");

    return s;
}

/* Toast */
function toast(msg, kind){
    const host = $("toast"); if (!host) return;
    const el = document.createElement("div");
    el.className = "toast" + (kind ? " " + kind : "");
    el.textContent = msg;
    host.appendChild(el);
    setTimeout(() => { el.style.opacity = "0"; el.style.transition = "opacity .3s"; }, 2000);
    setTimeout(() => el.remove(), 2400);
}
function confirmBox(msg){ return window.confirm(msg); }

/* Загрузка файла-картинки */
function pickImage(cb, multi){
    const input = document.createElement("input");
    input.type = "file"; input.accept = "image/*"; if (multi) input.multiple = true;
    input.onchange = e => {
        const files = Array.from(e.target.files || []);
        if (!files.length) return;
        let left = files.length; const out = [];
        files.forEach(f => {
            if (!f.type.startsWith("image/")) { if (--left === 0) cb(multi ? out : out[0]); return; }
            const r = new FileReader();
            r.onload = ev => { out.push(ev.target.result); if (--left === 0) cb(multi ? out : out[0]); };
            r.readAsDataURL(f);
        });
    };
    input.click();
}
function fileToDataUrl(file){
    return new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = e => res(e.target.result);
        r.onerror = rej;
        r.readAsDataURL(file);
    });
}
function downloadBlob(blob, name){
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
}
function downloadText(text, name, mime){
    downloadBlob(new Blob([text], { type: mime || "text/plain;charset=utf-8" }), name);
}

/* ==========================================================================
   2. КОНСТАНТЫ: ШРИФТЫ, ТЕМЫ, БУМАГА
   ========================================================================== */
const FONTS = {
    serif:     'Georgia,"Times New Roman",Times,serif',
    display:   '"Playfair Display","Bodoni MT",Didot,"Times New Roman",Georgia,serif',
    antiqua:   '"Book Antiqua",Palatino,"Palatino Linotype",Georgia,serif',
    slab:      'Rockwell,"Bookman Old Style",Georgia,serif',
    condensed: '"Arial Narrow",Haettenschweiler,Impact,"Franklin Gothic Medium",sans-serif',
    sans:      '"Helvetica Neue",Arial,"Segoe UI",sans-serif',
    mono:      '"Cascadia Code","Courier New",monospace'
};
const FONT_LABELS = {
    serif:"Гарнитура классика", display:"Заголовочная", antiqua:"Антиква",
    slab:"Брусковая", condensed:"Узкая", sans:"Гротеск", mono:"Телеграф (моно)"
};

const THEMES = {
    classic: { label:"Классическая",    ink:"#141110", paper:"#f6f1e6", accent:"#8c1c13", head:"serif",     body:"serif",     title:30,  text:13.5 },
    vintage: { label:"Архивная",        ink:"#2b2118", paper:"#efe3c8", accent:"#7a4a10", head:"antiqua",   body:"antiqua",   title:32,  text:13   },
    tabloid: { label:"Таблоид",         ink:"#111111", paper:"#fbfbf7", accent:"#b91c1c", head:"condensed", body:"sans",      title:38,  text:13.5 },
    modern:  { label:"Современная",     ink:"#0f172a", paper:"#ffffff", accent:"#0369a1", head:"sans",      body:"sans",      title:32,  text:14   },
    navy:    { label:"Флотская сводка", ink:"#0b1d2a", paper:"#eef3f4", accent:"#0e5a75", head:"slab",      body:"serif",     title:30,  text:13.5 },
    noir:    { label:"Ночная вахта",    ink:"#111111", paper:"#e9e7e2", accent:"#000000", head:"display",   body:"serif",     title:36,  text:13.5 }
};

const PAPER_TEX = {
    none:  "",
    linen: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='180' height='180' filter='url(%23n)' opacity='0.35'/%3E%3C/svg%3E",
    rough: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='200'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.045 0.9' numOctaves='3'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='200' height='200' filter='url(%23n)' opacity='0.5'/%3E%3C/svg%3E",
    dots:  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='6' height='6'%3E%3Ccircle cx='1.5' cy='1.5' r='0.7' fill='%23000' opacity='0.22'/%3E%3C/svg%3E"
};

/* ==========================================================================
   3. СОСТОЯНИЕ
   ========================================================================== */
const BUILD = "v0.1.0";
const STORAGE_KEY = "midaus-newspaper-editor";
const LEGACY_KEYS = ["midaus-newspaper-editor-v0.0.7","midaus-newspaper-editor-v0.0.6","asper-newspaper-editor-v5","asper-newspaper-editor-v4","asper-newspaper-editor-v3","asper-newspaper-editor-v2"];

function emptyPage(name){
    return {
        id: uid(), name: name || "Полоса",
        masthead: "mini",       // full | mini | none
        leftWidth: 50,
        top: [], left: [], right: [], bottom: []
    };
}

const DEFAULTS = {
    version: 6,
    meta: {
        title: "«ГЛУБИННЫЙ КУРЬЕР»",
        ornament: "",
        subtitle: "Газетное издание Военно-морского флота «ASPER»",
        size: 60,
        style: "classic",        // classic | modern | banner
        issue: "8301",
        year: "2452",
        date: "29 сентября",
        volume: "III",
        price: "2 кредита",
        circulation: "Тираж: 6201",
        edition: "Утренний выпуск",
        leftNote: "Погода: мокро и холодно",
        rightNote: "Подписка: канал 7-Δ",
        earLeft: "1\\n2",
        earRight: "1\\n2",
        showEars: true,
        logo: false
    },
    look: {
        theme: "classic",
        ink: "#141110", paperColor: "#f6f1e6", accent: "#8c1c13",
        pageWidth: 900,
        pageMinHeight: 1240,
        padding: 38,
        colGap: 16,
        stackGap: 16,
        paper: "linen",
        paperOpacity: 22,
        aging: 0,
        sepia: false,
        gray: false,
        halftone: false,
        inkBleed: false,
        fold: false,
        colRule: true,
        hyphens: true,
        watermark: false,
        watermarkText: "ОБРАЗЕЦ",
        spread: false,
        zoom: 1
    },
    type: {
        headFont: "serif", bodyFont: "serif",
        titleSize: 30, deckSize: 15, textSize: 13.5, bylineSize: 11, kickerSize: 11,
        titleMargin: 18,
        deckMargin: 12,
        lineHeight: 150, align: "justify",
        dropcapSize: 31, dropcap: false,
        titleLead: 1.45,          // множитель для лид-статьи
        regularTitle: 0.62,       // множитель для «брифов»
        letterSpacing: 0, wordSpacing: 0,
        photoHeight: 220, photoGap: 8
    },
    folio: { show: true, left: "«Глубинный курьер»", center: "страница {n}", right: "ВМФ «ASPER» · {year}" },
    pages: [],
    activePage: 0,
    ui: { exportScale: 2 }
};
DEFAULTS.pages = [ emptyPage("Первая полоса") ];

/* ---- Демонстрационная первая полоса ---- */
function demoPage1(){
    const p = emptyPage("Первая полоса");
    p.masthead = "full";
    p.leftWidth = 62;
    p.left = [
        leadArticle({
            kicker:"Срочно · Гидросфера",
            title:"Флагман «ASPER» вошёл в разлом Марианской впадины",
            deck:"Экипаж сообщает о стабильной связи с базой: операция «Тихий горизонт» перешла в финальную фазу.",
            byline:"Собственный корреспондент",
            dateline:"БОРТ ФЛАГМАНА, 11 сентября",
            text:"В 04:12 по бортовому времени тяжёлый крейсер «ASPER» миновал кромку шельфа и начал спуск **вдоль южной стенки разлома**. Глубина погружения составила {{10 984 метра}}, давление на корпус — 1 120 атмосфер.\n\nКомандир корабля капитан 1-го ранга И. Ветров подтвердил, что все системы работают штатно: «Экипаж прошёл четырнадцать недель подготовки. Мы знаем этот маршрут так же хорошо, как коридоры родной базы».\n\n- Гидроакустики зафиксировали аномалию на горизонте 40 миль\n- Группа связи установила резервный канал через буй-ретранслятор\n- Медицинский отсек переведён в режим повышенной готовности",
            pullquote:"Мы знаем этот маршрут так же хорошо, как коридоры родной базы",
            pqAttr:"капитан 1-го ранга И. Ветров",
            dropcap:true, cols:2, jump:"Продолжение на полосе 2"
        }),
        dividerBlock(),
        article({
            kicker:"Порт",
            title:"Док №4 принял первую партию груза",
            text:"Ремонтная бригада завершила герметизацию стыков на двое суток раньше графика. По словам инженера-механика Л. Сафиной, запас прочности швов составил 118 процентов от расчётного.",
            cols:1, byline:"Отдел новостей порта"
        })
    ];
    p.right = [
        weatherBlock(),
        breakingBlock(),
        editorialBlock()
    ];
    p.bottom = [ adBlock() ];
    return p;
}

/* ==========================================================================
   4. ФАБРИКИ БЛОКОВ
   ========================================================================== */
function baseBlock(type, data){
    return Object.assign({ id: uid(), type, style: "none" }, data);
}
function article(o){
    return baseBlock("article", Object.assign({
        kicker:"", title:"Заголовок новости", deck:"",
        byline:"", dateline:"",
        text:"Текст новости. Поддерживается **жирный**, *курсив*, __подчёркнутый__, ==выделение==, `код`, ^^сноска^^, {{мелкий шрифт}}, списки (- пункт) и цитаты (> фраза).",
        cols:1, colRule:false, dropcap:false, endmark:false,
        pullquote:"", pqAttr:"", pqSide:false,
        jump:"", variant:"standard",
        images:[]
    }, o || {}));
}
function leadArticle(o){ return article(Object.assign({ variant:"lead", cols:2, dropcap:true }, o || {})); }
function photoBlock(o){
    return baseBlock("photo", Object.assign({
        title:"", images:[ { src:"", caption:"", credit:"", pos:"50% 50%" } ],
        height:220, gap:8, layout:"row", frame:"thin", halftone:false, captionBelow:true
    }, o || {}));
}
function weatherBlock(o){
    return baseBlock("weather", Object.assign({
        title:"Сводка гидрометеоцентра",
        rows:[
            { place:"Впадина Тихого Шельфа", icon:"≈", temp:"+4°", note:"волнение 3 балла" },
            { place:"Район Абиссаль-7",      icon:"◍", temp:"−1°", note:"течение 2 узла" },
            { place:"Полигон «Северный»",     icon:"✦", temp:"+7°", note:"ясно, видимость 40 миль" },
            { place:"Кромка ледника К-12",    icon:"❄", temp:"−9°", note:"снежные заряды" }
        ],
        note:"Штормовое предупреждение для судов III класса: переходить к маршруту «Б» после 18:00."
    }, o || {}));
}
function tableBlock(o){
    return baseBlock("table", Object.assign({
        title:"Таблица", headers:["Команда","И","В","Очки"],
        rows:[ ["«ASPER»", "12", "9", "27"], ["«Нереида»", "12", "7", "21"], ["«Глубинный дозор»", "12", "6", "18"], ["«Силур»", "12", "3", "9"] ],
        zebra:true, numCols:[1,2,3], stressRow:0, note:""
    }, o || {}));
}
function classifiedsBlock(o){
    return baseBlock("classifieds", Object.assign({
        title:"Объявления",
        items:[
            { head:"Продам", text:"Гидрокостюм «Морж-4», размер 52, пробег 40 часов.", contact:"канал 12-Δ" },
            { head:"Меняю", text:"Комплект баллонов на сонар-пеленгатор 3-й серии.", contact:"док №2, А. Ким" },
            { head:"Требуется", text:"Старшина-гидроакустик, контракт на 2 рейса.", contact:"отдел кадров, 09:00" },
            { head:"Потеряно", text:"Жетон с гравировкой «ГК-118». Нашедшего просьба…", contact:"вахта" }
        ], cols:1
    }, o || {}));
}
function lettersBlock(o){
    return baseBlock("letters", Object.assign({
        title:"Письма читателей",
        items:[
            { author:"М. Гущин", city:"док №1", text:"Спасибо за репортаж о ремонте дока. Впервые за год всё написано человеческим языком." },
            { author:"В. Тарковская", city:"гидропост 6", text:"Прошу рассказать, как рассчитывается норма запаса кислорода для дальних рейсов." }
        ]
    }, o || {}));
}
function editorialBlock(o){
    return baseBlock("editorial", Object.assign({
        title:"Слово редактора",
        author:"А. С. Дроздов", role:"главный редактор", portrait:"",
        text:"Четыреста двадцать восьмой год издание выходит без единого пропуска. В этом выпуске мы впервые публикуем данные, которые ещё вчера считались закрытыми.\n\nМы обязаны это читателю — тому, кто каждое утро разворачивает свежую полосу на холодном столе вахты."
    }, o || {}));
}
function horoscopeBlock(o){
    return baseBlock("horoscope", Object.assign({
        title:"Прогноз глубин",
        items:[
            { sign:"Кракен",   stars:5, text:"Удачный день для решительных действий." },
            { sign:"Морская звезда", stars:4, text:"Вас ждёт разговор, который многое изменит." },
            { sign:"Абиссаль",  stars:3, text:"Не берите лишнюю вахту — берегите силы." },
            { sign:"Ламантин",  stars:4, text:"Новый знакомый окажется полезен." },
            { sign:"Нереида",   stars:2, text:"Отложите спорные вопросы до конца недели." },
            { sign:"Тритон",    stars:5, text:"Звёзды благоволят смене курса." }
        ]
    }, o || {}));
}
function wordsearchBlock(o){
    return baseBlock("wordsearch", Object.assign({
        title:"Найди слова", note:"Слова спрятаны по горизонтали и вертикали.",
        size: 11, words: [], grid: [], placed: [], seed: 7
    }, o || {}));
}
function sudokuBlock(o){
    return baseBlock("sudoku", Object.assign({
        title:"Судоку вахтенного", note:"Заполните пустые клетки: в строке, столбце и блоке — все цифры от 1 до 9.",
        puzzle: "", solution: "", showSolution: false, seed: 3
    }, o || {}));
}
function comicBlock(o){
    return baseBlock("comic", Object.assign({
        title:"Приключения старшины Баркаса",
        panels:[
            { img:"", cap:"— Товарищ старшина, давление падает!" },
            { img:"", cap:"— Это не давление, матрос. Это тишина." },
            { img:"", cap:"— А тишина, она… какая на вкус?" }
        ]
    }, o || {}));
}
function pollBlock(o){
    return baseBlock("poll", Object.assign({
        title:"Опрос экипажа",
        rows:[
            { label:"За продление рейса", value:62 },
            { label:"За возвращение в порт", value:28 },
            { label:"Затрудняюсь ответить", value:10 }
        ], accent:false, note:"Опрошено 1 240 человек, погрешность ±2,8%."
    }, o || {}));
}
function timelineBlock(o){
    return baseBlock("timeline", Object.assign({
        title:"Хроника суток",
        items:[
            { date:"04:12", text:"«ASPER» миновал кромку шельфа." },
            { date:"07:40", text:"Установлен резервный канал связи." },
            { date:"11:05", text:"Гидроакустики зафиксировали аномалию." },
            { date:"15:30", text:"Медицинский отсек — режим готовности." }
        ]
    }, o || {}));
}
function adBlock(o){
    return baseBlock("ad", Object.assign({
        kicker:"реклама",
        head:"Магазин «Гидротехника»",
        text:"Костюмы, баллоны, фонари. Скидка держателю жетона флота — 15%.",
        contact:"док №2, круглосуточно", invert:false, dashed:false
    }, o || {}));
}
function quoteBlock(o){
    return baseBlock("quote", Object.assign({
        text:"Газета — это хроника тех, кто не вернулся в срок.",
        author:"из редакционного архива, 2103 год"
    }, o || {}));
}
function dividerBlock(o){ return baseBlock("divider", Object.assign({ style:"ornament", char:"" }, o || {})); }
function sectionBlock(o){
    return baseBlock("section", Object.assign({ text:"Раздел", style:"banner" }, o || {}));
}
function couponBlock(o){
    return baseBlock("coupon", Object.assign({
        head:"Купон на подписку", text:"Вырежьте и предъявите в экспедиции порта.",
        code:"ГК-2452-8298", price:"24 кредита за квартал", barcode:"ГК-8298"
    }, o || {}));
}
function profileBlock(o){
    return baseBlock("profile", Object.assign({
        name:"Ирина Ветрова", role:"капитан 1-го ранга", photo:"",
        quote:"Море не прощает спешки, но уважает точность.",
        facts:"Командует флагманом «ASPER» с 2449 года\nАвтор наставления «Глубина и манёвр»\nНаграждена знаком «За дальний рейс»"
    }, o || {}));
}
function scheduleBlock(o){
    return baseBlock("schedule", Object.assign({
        title:"Сетка передач канала 7-Δ",
        rows:[
            { time:"06:00", what:"Утренняя сводка флота", chan:"7-Δ" },
            { time:"09:00", what:"Разбор навигации", chan:"7-Δ" },
            { time:"13:00", what:"Концерт по заявкам", chan:"7-Δ" },
            { time:"18:30", what:"Вечерний выпуск новостей", chan:"7-Δ" },
            { time:"22:00", what:"Архив: экспедиция 2438", chan:"7-Δ" }
        ]
    }, o || {}));
}
function statsBlock(o){
    return baseBlock("stats", Object.assign({
        title:"Числа выпуска",
        items:[
            { value:"10 984", label:"метров глубины" },
            { value:"1 120", label:"атмосфер" },
            { value:"14", label:"недель подготовки" },
            { value:"3", label:"балла волнения" }
        ]
    }, o || {}));
}
function briefsBlock(o){
    return baseBlock("briefs", Object.assign({
        title:"Короткой строкой",
        items:[
            { text:"Буй-ретранслятор вышел на связь с задержкой в две секунды." },
            { text:"В доке №4 сменилась вахта: бригада сдала смену на двое суток раньше графика." },
            { text:"Танкер «Кит» пришвартуется к причалу B в 21:00." },
            { text:"Медицинский отсек переведён в режим повышенной готовности." }
        ]
    }, o || {}));
}
function tocBlock(o){
    return baseBlock("toc", Object.assign({
        title:"В этом номере",
        items:[
            { text:"Флагман вошёл в разлом", page:"1" },
            { text:"Четырнадцать недель на дне", page:"2" },
            { text:"Погода и штормовое предупреждение", page:"1" },
            { text:"Письма читателей", page:"2" }
        ]
    }, o || {}));
}
function colophonBlock(o){
    return baseBlock("colophon", Object.assign({
        title:"Выходные данные",
        lines:"Главный редактор — А. С. Дроздов\nЗаместитель — М. Гущин\nОтдел новостей порта — Л. Сафина\nКорректор — В. Тарковская",
        address:"Редакция и издатель: ВМФ «ASPER», док №4, причал B",
        print:"Отпечатано в типографии №2 флота. Подписано в печать в 04:00",
        note:"Рукописи не рецензируются и не возвращаются."
    }, o || {}));
}
function breakingBlock(o){
    return baseBlock("breaking", Object.assign({
        title:"Срочные новости",
        items:[
            { title:"Буй-ретранслятор вышел на связь", text:"Резервный канал подтверждён, задержка — 2 секунды." },
            { title:"Смена вахты в доке №4", text:"Ремонтная бригада передаёт смену на двое суток раньше." },
            { title:"Поставки топлива", text:"Танкер «Кит» пришвартуется к причалу B в 21:00." }
        ]
    }, o || {}));
}
/* ==========================================================================
   5. РЕНДЕР ГАЗЕТНОЙ ПОЛОСЫ
   ========================================================================== */
const STYLE_CLASS = { none:"", boxed:"blk-boxed", shaded:"blk-shaded", ruled:"blk-ruled", invert:"blk-invert", accent:"blk-accent" };

function svgBarcode(text){
    let x = 0, bars = "", seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed % 1000) / 1000; };
    for (const ch of String(text || "0000")){
        const code = ch.charCodeAt(0) || 65;
        for (let i = 0; i < 6; i++){
            const w = 1 + Math.floor(rnd() * 3);
            if ((code + i) % 2 === 0){ bars += '<rect x="' + x + '" y="0" width="' + w + '" height="34" fill="#000"/>'; }
            x += w;
        }
        x += 1;
    }
    const w = Math.max(x, 10);
    return '<svg viewBox="0 0 ' + w + ' 46" width="100%" height="46" preserveAspectRatio="none" role="img" aria-label="штрихкод">' +
           '<rect width="' + w + '" height="46" fill="#fff"/>' + bars +
           '<text x="' + (w / 2) + '" y="44" text-anchor="middle" font-family="monospace" font-size="7" fill="#000">' + escapeHtml(String(text || "")) + '</text></svg>';
}

function figureHtml(img, opts){
    opts = opts || {};
    const o = Object.assign({ height: 220, frame: "thin", halftone: false, pos: "50% 50%" }, opts);
    const has = img && img.src;
    const cap = (img && (img.caption || img.credit)) ?
        '<figcaption>' + escapeHtml(img.caption || "") +
        (img.credit ? ' <span class="credit">' + escapeHtml(img.credit) + '</span>' : '') + '</figcaption>' : "";
    return '<figure class="np-fig" style="--fig-h:' + num(o.height, 220) + 'px;--fig-pos:' + escapeHtml((img && img.pos) || o.pos) + '">' +
        '<div class="frame f-' + escapeHtml(o.frame) + (o.halftone ? " duo" : "") + '"' + (o.halftone ? ' style="--halftone-op:.55"' : "") + '>' +
        (has ? '<img src="' + escapeHtml(assetGet(img.src)) + '" alt="' + escapeHtml(img.caption || "") + '">' : '<span class="empty">фото</span>') +
        '</div>' + cap + '</figure>';
}

function stars(n){ return "★".repeat(clamp(Math.round(num(n, 0)), 0, 5)) + "☆".repeat(clamp(5 - Math.round(num(n, 0)), 0, 5)); }

const RENDERERS = {
    article(b){
        const lead = b.variant === "lead", brief = b.variant === "brief";
        const titleCls = ["np-title", lead ? "huge" : "", brief ? "" : ""].filter(Boolean).join(" ");
        const colsCls = b.cols > 1 ? "cols-" + b.cols + (b.colRule ? " ruled" : "") : "";
        const dc = b.dropcap ? " np-dropcap" + (b.dropcapAccent ? " accent" : "") : "";
        const endmark = b.endmark ? '<span class="np-endmark">■</span>' : "";
        const imgs = (b.images || []).filter(i => i && i.src).length
            ? '<div class="np-figs" style="--fig-gap:' + num(LIVE.type.photoGap, 8) + 'px;margin-top:10px">' +
              (b.images || []).map(i => figureHtml(i, { height: LIVE.type.photoHeight, frame: "thin", halftone: b.halftone })).join("") + '</div>' : "";

        const byline = (b.byline || b.dateline)
            ? '<div class="np-byline">' +
              (b.byline ? '<span class="np-author">' + escapeHtml(b.byline) + '</span> · ' : "") +
              (b.dateline ? '<span class="np-dateline">' + escapeHtml(b.dateline) + '</span>' : "") + '</div>'
            : "";
        const pq = b.pullquote ? '<div class="np-pullquote' + (b.pqSide ? " side" : "") + '">«' + escapeHtml(b.pullquote) + '»' +
            (b.pqAttr ? '<span class="pq-attr">— ' + escapeHtml(b.pqAttr) + '</span>' : "") + '</div>' : "";
        const text = b.text
            ? '<div class="np-text' + dc + " " + colsCls + '">' + fmtRich(b.text) + endmark + '</div>'
            : '<div class="blk-empty">Текст статьи отсутствует.</div>';

        return '<article class="blk ' + STYLE_CLASS[b.style || "none"] + '">' +
            (b.kicker ? '<div class="np-kicker">' + escapeHtml(b.kicker) + '</div>' : "") +
            '<h2 class="' + titleCls + '">' + escapeHtml(b.title || "(без заголовка)") + '</h2>' +
            (b.deck ? '<p class="np-deck">' + fmtRich(b.deck) + '</p>' : "") +
            byline +
            (b.imgPos === "before" ? imgs : "") +
            text + pq +
            (b.imgPos === "before" ? "" : imgs) +
            (b.jump ? '<div class="np-jump">' + escapeHtml(b.jump) + '</div>' : "") +
            '</article>';
    },

    photo(b){
        const imgs = (b.images && b.images.length) ? b.images : [{ src:"", caption:"", credit:"" }];
        return '<div class="blk ' + STYLE_CLASS[b.style || "none"] + '">' +
            (b.title ? '<div class="np-kicker">' + escapeHtml(b.title) + '</div>' : "") +
            '<div class="np-figs ' + (b.layout === "stack" ? "np-fig-layout-stack" : "") + '" style="--fig-gap:' + num(b.gap, 8) + 'px">' +
            imgs.map(i => figureHtml(i, { height: b.height, frame: b.frame, halftone: b.halftone })).join("") + '</div></div>';
    },

    weather(b){
        return '<div class="blk np-weather ' + STYLE_CLASS[b.style || "none"] + '">' +
            '<div class="wx-head">' + escapeHtml(b.title || "Погода") + '</div>' +
            (b.rows || []).map(r => '<div class="wx-row"><span class="wx-icon">' + escapeHtml(r.icon || "•") + '</span>' +
                '<span class="wx-place">' + escapeHtml(r.place || "") + '<br><span style="font-weight:400;text-transform:none;letter-spacing:0">' + escapeHtml(r.note || "") + '</span></span>' +
                '<span class="wx-temp">' + escapeHtml(r.temp || "") + '</span></div>').join("") +
            (b.note ? '<div class="wx-note">' + escapeHtml(b.note) + '</div>' : "") + '</div>';
    },

    table(b){
        const head = (b.headers || []).map((h, i) =>
            '<th class="' + ((b.numCols || []).includes(i) ? "num" : "") + '">' + escapeHtml(h) + '</th>').join("");
        const body = (b.rows || []).map((row, ri) =>
            '<tr class="' + ((b.zebra ? "zebra" : "") + (b.stressRow === ri ? " win" : "")) + '">' +
            row.map((c, i) => '<td class="' + ((b.numCols || []).includes(i) ? "num" : "") + '">' + escapeHtml(c) + '</td>').join("") + '</tr>').join("");
        return '<div class="blk ' + STYLE_CLASS[b.style || "none"] + '">' +
            '<table class="np-table">' +
            (b.title ? '<caption>' + escapeHtml(b.title) + '</caption>' : "") +
            '<thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table>' +
            (b.note ? '<div class="tnote">' + escapeHtml(b.note) + '</div>' : "") + '</div>';
    },

    classifieds(b){
        return '<div class="blk np-class ' + STYLE_CLASS[b.style || "none"] + '" style="--cl-cols:' + num(b.cols, 1) + '">' +
            '<h5>' + escapeHtml(b.title || "Объявления") + '</h5><div class="cl-list">' +
            (b.items || []).map(it => '<div class="cl-item">' + (it.head ? '<b>' + escapeHtml(it.head) + '</b>' : "") +
                escapeHtml(it.text || "") + (it.contact ? ' <span class="cl-contact">· ' + escapeHtml(it.contact) + '</span>' : "") + '</div>').join("") +
            '</div></div>';
    },

    letters(b){
        return '<div class="blk np-letters ' + STYLE_CLASS[b.style || "none"] + '">' +
            (b.title ? '<div class="np-kicker">' + escapeHtml(b.title) + '</div>' : "") +
            (b.items || []).map(it => '<div class="lt"><div class="lt-head"><span>' + escapeHtml(it.author || "") + '</span>' +
                (it.city ? ' · ' + escapeHtml(it.city) : "") + '</div><div class="lt-body">«' + escapeHtml(it.text || "") + '»</div></div>').join("") + '</div>';
    },

    editorial(b){
        return '<div class="blk np-editorial ' + STYLE_CLASS[b.style || "none"] + '">' +
            '<div class="portrait">' + (b.portrait ? '<img src="' + escapeHtml(assetGet(b.portrait)) + '" alt="">' :
                '<span class="ph">портрет<br>редактора</span>') + '</div>' +
            '<div class="body">' + (b.title ? '<div class="np-kicker">' + escapeHtml(b.title) + '</div>' : "") +
            '<div class="np-text">' + fmtRich(b.text) + '</div>' +
            '<div class="sig">' + escapeHtml(b.author || "") + '</div>' +
            (b.role ? '<div class="role">' + escapeHtml(b.role) + '</div>' : "") + '</div></div>';
    },

    horoscope(b){
        return '<div class="blk np-horo ' + STYLE_CLASS[b.style || "none"] + '">' +
            '<div class="h-title">' + escapeHtml(b.title || "Прогноз") + '</div><div class="h-grid">' +
            (b.items || []).map(it => '<div class="h-item"><div class="h-sign"><span>' + escapeHtml(it.sign || "") + '</span>' +
                '<span class="h-stars">' + stars(it.stars) + '</span></div>' + escapeHtml(it.text || "") + '</div>').join("") + '</div></div>';
    },

    wordsearch(b){
        const g = (b.grid && b.grid.length) ? b.grid : genWordsearch(b);
        const size = g.length || 11;
        let cells = "";
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++)
            cells += '<div>' + escapeHtml((g[y] && g[y][x]) || "") + '</div>';
        return '<div class="blk np-puzzle ' + STYLE_CLASS[b.style || "none"] + '">' +
            '<div class="pz-head">' + escapeHtml(b.title || "Найди слова") + '</div>' +
            (b.note ? '<div class="pz-note">' + escapeHtml(b.note) + '</div>' : "") +
            '<div class="pz-wordgrid" style="grid-template-columns:repeat(' + size + ',1fr);--cell:' + (Math.max(13, Math.floor(220 / size))) + 'px">' + cells + '</div>' +
            ((b.words || []).length ? '<div class="pz-words">' + b.words.map(w => '<span>— ' + escapeHtml(w) + '</span>').join("") + '</div>' : "") +
            '</div>';
    },

    sudoku(b){
        const puzzle = (b.puzzle && b.puzzle.length === 81) ? b.puzzle : (genSudoku(b), b.puzzle);
        let cells = "";
        for (let i = 0; i < 81; i++){
            const r = Math.floor(i / 9), c = i % 9;
            const ch = puzzle[i] === "." ? "" : puzzle[i];
            const cls = (ch ? "given " : "") + (c % 3 === 2 && c !== 8 ? "box-r " : "") + (r % 3 === 2 && r !== 8 ? "box-b " : "");
            cells += '<div class="' + cls.trim() + '">' + ch + '</div>';
        }
        return '<div class="blk np-puzzle ' + STYLE_CLASS[b.style || "none"] + '">' +
            '<div class="pz-head">' + escapeHtml(b.title || "Судоку") + '</div>' +
            (b.note ? '<div class="pz-note">' + escapeHtml(b.note) + '</div>' : "") +
            '<div class="sudoku' + (b.showSolution ? " solved" : "") + '">' + cells + '</div>' +
            (b.showSolution && b.solution ? '<div class="pz-note">Ответ: ' + escapeHtml(b.solution) + '</div>' : "") + '</div>';
    },

    comic(b){
        return '<div class="blk np-comic ' + STYLE_CLASS[b.style || "none"] + '">' +
            (b.title ? '<div class="cm-title">' + escapeHtml(b.title) + '</div>' : "") +
            '<div class="cm-panels">' + (b.panels || []).map(p => '<div class="cm-panel"><div class="cm-art">' +
                (p.img ? '<img src="' + escapeHtml(assetGet(p.img)) + '" alt="">' : '<span class="ph">кадр</span>') + '</div>' +
                '<div class="cm-cap">' + escapeHtml(p.cap || "") + '</div></div>').join("") + '</div></div>';
    },

    poll(b){
        const max = Math.max(1, ...(b.rows || []).map(r => num(r.value, 0)));
        return '<div class="blk np-poll ' + STYLE_CLASS[b.style || "none"] + '">' +
            '<div class="pl-head">' + escapeHtml(b.title || "Опрос") + '</div>' +
            (b.rows || []).map(r => '<div class="pl-row"><div class="pl-label"><span>' + escapeHtml(r.label || "") + '</span><span>' +
                escapeHtml(String(r.value)) + '%</span></div><div class="pl-bar' + (b.accent ? " accent" : "") + '"><i style="width:' +
                clamp(num(r.value, 0) / max * 100, 0, 100) + '%"></i></div></div>').join("") +
            (b.note ? '<div class="pl-note">' + escapeHtml(b.note) + '</div>' : "") + '</div>';
    },

    timeline(b){
        return '<div class="blk ' + STYLE_CLASS[b.style || "none"] + '">' +
            (b.title ? '<div class="np-kicker">' + escapeHtml(b.title) + '</div>' : "") +
            '<div class="np-timeline">' + (b.items || []).map(it => '<div class="tl"><div class="tl-date">' +
                escapeHtml(it.date || "") + '</div><div class="tl-text">' + escapeHtml(it.text || "") + '</div></div>').join("") + '</div></div>';
    },

    ad(b){
        return '<div class="blk np-ad ' + (b.invert ? "invert" : "") + ' ' + (b.dashed ? "dashed" : "") + '">' +
            (b.kicker ? '<div class="ad-kicker">' + escapeHtml(b.kicker) + '</div>' : "") +
            '<div class="ad-head">' + escapeHtml(b.head || "") + '</div>' +
            '<div class="ad-text">' + escapeHtml(b.text || "") + '</div>' +
            (b.contact ? '<div class="ad-contact">' + escapeHtml(b.contact) + '</div>' : "") + '</div>';
    },

    quote(b){
        return '<div class="blk np-quote ' + STYLE_CLASS[b.style || "none"] + '">' +
            '<div class="q-mark">«</div><div class="q-text">' + escapeHtml(b.text || "") + '</div>' +
            '<div class="q-attr">' + escapeHtml(b.author || "") + '</div></div>';
    },

    divider(b){
        const st = b.style || "ornament";
        if (st === "rule")    return '<div class="blk np-divider rule"></div>';
        if (st === "drule")   return '<div class="blk np-divider drule"></div>';
        return '<div class="blk np-divider">' + (st === "ornament" ? escapeHtml(b.char || "") : "") + '</div>';
    },

    section(b){
        const st = b.style || "banner";
        return '<div class="blk np-sect ' + (st === "invert" ? "invert" : st === "underlined" ? "underlined" : "") + '">' +
            '<span class="s-text">' + escapeHtml(b.text || "Раздел") + '</span></div>';
    },

    coupon(b){
        return '<div class="blk np-coupon ' + STYLE_CLASS[b.style || "none"] + '">' +
            '<div class="cp-head">' + escapeHtml(b.head || "") + '</div>' +
            '<div class="cp-text">' + escapeHtml(b.text || "") + '</div>' +
            (b.price ? '<div class="cp-price">' + escapeHtml(b.price) + '</div>' : "") +
            (b.code ? '<div class="cp-code">' + escapeHtml(b.code) + '</div>' : "") +
            svgBarcode(b.barcode || b.code || "0000") + '</div>';
    },

    profile(b){
        return '<div class="blk np-profile ' + STYLE_CLASS[b.style || "none"] + '">' +
            '<div class="pf-head"><div class="pf-photo">' + (b.photo ? '<img src="' + escapeHtml(assetGet(b.photo)) + '" alt="">' :
                '<span class="ph">фото</span>') + '</div><div><div class="pf-name">' + escapeHtml(b.name || "") + '</div>' +
            '<div class="pf-role">' + escapeHtml(b.role || "") + '</div></div></div>' +
            (b.quote ? '<div class="pf-quote">«' + escapeHtml(b.quote) + '»</div>' : "") +
            (b.facts ? '<ul>' + String(b.facts).split("\n").filter(Boolean).map(f => '<li>' + escapeHtml(f) + '</li>').join("") + '</ul>' : "") +
            '</div>';
    },

    schedule(b){
        return '<div class="blk np-sched ' + STYLE_CLASS[b.style || "none"] + '">' +
            '<div class="sc-head">' + escapeHtml(b.title || "Расписание") + '</div>' +
            (b.rows || []).map(r => '<div class="sc-row"><span class="sc-time">' + escapeHtml(r.time || "") + '</span>' +
                '<span class="sc-what">' + escapeHtml(r.what || "") + '</span>' +
                '<span class="sc-chan">' + escapeHtml(r.chan || "") + '</span></div>').join("") + '</div>';
    },

    stats(b){
        return '<div class="blk ' + STYLE_CLASS[b.style || "none"] + '">' +
            (b.title ? '<div class="np-kicker">' + escapeHtml(b.title) + '</div>' : "") +
            '<div class="np-stats">' + (b.items || []).map(it => '<div class="st"><div class="v">' + escapeHtml(it.value || "") + '</div>' +
                '<div class="l">' + escapeHtml(it.label || "") + '</div></div>').join("") + '</div></div>';
    },

    briefs(b){
        return '<div class="blk ' + STYLE_CLASS[b.style || "none"] + '">' +
            (b.title ? '<div class="np-kicker" style="border-bottom:2px solid var(--ink);padding-bottom:3px;margin-bottom:6px">' + escapeHtml(b.title) + '</div>' : "") +
            (b.items || []).map(it => '<div style="display:flex;gap:6px;padding:3px 0;border-bottom:1px dotted rgba(0,0,0,.28);font-size:calc(var(--t-text) * .95);line-height:1.35">' +
                '<span style="color:var(--accent)">▪</span><span>' + fmtRich(it.text || "") + '</span></div>').join("") + '</div>';
    },
    toc(b){
        return '<div class="blk ' + STYLE_CLASS[b.style || "none"] + '">' +
            (b.title ? '<div class="np-kicker" style="text-align:center;border-top:2px solid var(--ink);border-bottom:1px solid var(--ink);padding:4px 0;margin-bottom:6px">' + escapeHtml(b.title) + '</div>' : "") +
            (b.items || []).map(it => '<div style="display:flex;align-items:baseline;gap:4px;font-size:calc(var(--t-text) * .95);padding:2px 0">' +
                '<span>' + escapeHtml(it.text || "") + '</span>' +
                '<span style="flex:1 1 auto;border-bottom:1px dotted rgba(0,0,0,.4);transform:translateY(-3px)"></span>' +
                '<b style="font-family:var(--font-head)">' + escapeHtml(it.page || "") + '</b></div>').join("") + '</div>';
    },
    colophon(b){
        return '<div class="blk ' + STYLE_CLASS[b.style || "none"] + '" style="font-size:calc(var(--t-text) * .82);line-height:1.4">' +
            (b.title ? '<div class="np-kicker" style="text-align:center">' + escapeHtml(b.title) + '</div>' : "") +
            (b.lines ? '<div style="text-align:center;white-space:pre-line">' + escapeHtml(b.lines) + '</div>' : "") +
            (b.address ? '<div style="text-align:center;margin-top:4px">' + escapeHtml(b.address) + '</div>' : "") +
            (b.print ? '<div style="text-align:center;font-style:italic;margin-top:4px">' + escapeHtml(b.print) + '</div>' : "") +
            (b.note ? '<div style="text-align:center;font-size:.9em;opacity:.75;margin-top:4px;border-top:1px solid var(--rule);padding-top:4px">' + escapeHtml(b.note) + '</div>' : "") +
            '</div>';
    },
    breaking(b){
        return '<div class="blk ' + STYLE_CLASS[b.style || "none"] + '" style="border-top:4px solid var(--ink);padding-top:10px">' +
            '<div class="np-kicker" style="color:var(--accent)">' + escapeHtml(b.title || "Срочно") + '</div>' +
            (b.items || []).map(it => '<div style="margin-bottom:10px"><h4 style="margin:0 0 3px;font-family:var(--font-head);font-size:calc(var(--t-text) * 1.12);line-height:1.15">' +
                escapeHtml(it.title || "") + '</h4><p style="margin:0;font-size:calc(var(--t-text) * .92);line-height:1.4">' + fmtRich(it.text) + '</p></div>').join("") + '</div>';
    }
};
const BLOCK_LABELS = {
    article:"Статья", photo:"Фоторепортаж", weather:"Погода", table:"Таблица", classifieds:"Объявления",
    letters:"Письма", editorial:"Колонка", horoscope:"Прогноз", wordsearch:"Найди слова", sudoku:"Судоку",
    comic:"Комикс", poll:"Опрос", timeline:"Хроника", ad:"Реклама", quote:"Цитата", divider:"Разделитель",
    section:"Заголовок раздела", coupon:"Купон", profile:"Личность", schedule:"Расписание", stats:"Числа",
    breaking:"Срочные новости", briefs:"Короткой строкой", toc:"Содержание номера", colophon:"Выходные данные"
};
const BLOCK_ICONS = {
    article:"§", photo:"▣", weather:"≈", table:"▤", classifieds:"▥", letters:"✉", editorial:"✎",
    horoscope:"✦", wordsearch:"▩", sudoku:"▦", comic:"◫", poll:"▮", timeline:"◷", ad:"◈",
    quote:"❝", divider:"—", section:"▬", coupon:"▭", profile:"☺", schedule:"◔", stats:"№", breaking:"⚡",
    briefs:"▪", toc:"☰", colophon:"◆"
};
function renderBlock(b){
    const fn = RENDERERS[b.type];
    if (!fn) return '<div class="blk-empty">Неизвестный блок: ' + escapeHtml(b.type) + '</div>';
    try { return fn(b); }
    catch (err){ return '<div class="blk-empty">Ошибка в блоке «' + escapeHtml(b.type) + '»</div>'; }
}

/* ---------- Генераторы головоломок ---------- */
const WORD_BANK = ["АСПЕР","КУРЬЕР","ГЛУБИНА","ФЛАГМАН","ГИДРОФОН","ВАХТА","КУРС","ШТОРМ","ЭКИПАЖ","ЛОЦИЯ","ПРИЧАЛ","БАЛЛОН","ТРАЛ","МАЯК","ДОК"];
function rngFactory(seed){
    let s = (num(seed, 1) * 9301 + 49297) % 233280 || 1;
    return () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
}
function genWordsearch(b){
    const rnd = rngFactory(b.seed || 7);
    const size = clamp(num(b.size, 11), 6, 16);
    const words = (b.words && b.words.length) ? b.words : WORD_BANK.slice(0, 8);
    const grid = Array.from({ length: size }, () => Array(size).fill(""));
    const A = "АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШЩЭЮЯ";
    const placed = [];
    words.slice(0, 10).forEach(w => {
        const word = String(w || "").toUpperCase().replace(/[^А-ЯЁ]/g, "");
        if (word.length < 3 || word.length > size) return;
        for (let attempt = 0; attempt < 60; attempt++){
            const horiz = rnd() > .5;
            const x = Math.floor(rnd() * (horiz ? size - word.length + 1 : size));
            const y = Math.floor(rnd() * (horiz ? size : size - word.length + 1));
            let ok = true;
            for (let i = 0; i < word.length; i++){
                const cx = horiz ? x + i : x, cy = horiz ? y : y + i;
                const cur = grid[cy][cx];
                if (cur && cur !== word[i]) { ok = false; break; }
            }
            if (ok){
                for (let i = 0; i < word.length; i++){
                    const cx = horiz ? x + i : x, cy = horiz ? y : y + i;
                    grid[cy][cx] = word[i];
                }
                placed.push(word); break;
            }
        }
    });
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++)
        if (!grid[y][x]) grid[y][x] = A[Math.floor(rnd() * A.length)];
    b.grid = grid;
    if (!b.words || !b.words.length) b.words = placed;
    return grid;
}
function solveSudoku(grid){
    const find = () => {
        for (let i = 0; i < 81; i++) if (grid[i] === 0) return i;
        return -1;
    };
    const ok = (i, v) => {
        const r = Math.floor(i / 9) * 9, c = i % 9;
        for (let k = 0; k < 9; k++) if (grid[r + k] === v || grid[k * 9 + c] === v) return false;
        const br = Math.floor(i / 27) * 27, bc = Math.floor((i % 9) / 3) * 3;
        for (let k = 0; k < 3; k++) for (let m = 0; m < 3; m++) if (grid[br + k * 9 + bc + m] === v) return false;
        return true;
    };
    const idx = find();
    if (idx === -1) return true;
    const nums = [1,2,3,4,5,6,7,8,9];
    for (let i = nums.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); [nums[i], nums[j]] = [nums[j], nums[i]]; }
    for (const v of nums){
        if (ok(idx, v)){ grid[idx] = v; if (solveSudoku(grid)) return true; grid[idx] = 0; }
    }
    return false;
}
function genSudoku(b){
    const g = new Array(81).fill(0);
    solveSudoku(g);
    b.solution = g.join("");
    const puz = g.slice();
    const holes = clamp(num(b.holes, 42), 20, 60);
    const idx = Array.from({ length: 81 }, (_, i) => i).sort(() => Math.random() - .5);
    for (let i = 0; i < holes; i++) puz[idx[i]] = 0;
    b.puzzle = puz.map(v => v || ".").join("");
    b.seed = Math.floor(Math.random() * 9999);
    return b;
}

/* ==========================================================================
   6. РЕНДЕР ПОЛОСЫ / ВСЕЙ ГАЗЕТЫ
   ========================================================================== */
function lookVars(){
    const t = LIVE.type, l = LIVE.look;
    const theme = THEMES[l.theme] || THEMES.classic;
    return {
        "--page-w": l.pageWidth + "px",
        "--page-min-h": l.pageMinHeight + "px",
        "--pad": l.padding + "px",
        "--col-gap": l.colGap + "px",
        "--stack-gap": l.stackGap + "px",

        "--ink": l.ink || theme.ink,
        "--paper": l.paperColor || theme.paper,
        "--accent": l.accent || theme.accent,
        "--rule":   l.ink    || theme.ink,

        "--font-head": FONTS[t.headFont] || FONTS.serif,
        "--font-body": FONTS[t.bodyFont] || FONTS.serif,

        "--t-title": t.titleSize + "px",
        "--t-deck": t.deckSize + "px",
        "--t-text": t.textSize + "px",
        "--t-byline": t.bylineSize + "px",
        "--t-kicker": t.kickerSize + "px",

        "--lh": (num(t.lineHeight, 150) / 100),
        "--align": t.align,
        "--dropcap": (num(t.dropcapSize, 31) / 10) + "em",
        "--ls": (num(t.letterSpacing, 0) / 100) + "em",
        "--ws": (num(t.wordSpacing, 0) / 100) + "em",

        "--tex-img": PAPER_TEX[l.paper] ? "url(\"" + PAPER_TEX[l.paper] + "\")" : "none",
        "--tex-op": (l.paper === "none" ? 0 : num(l.paperOpacity, 20) / 100),
        "--age-op": num(l.aging, 0) / 100,

        "--space-title-after": (t.titleMargin ?? 18) + "px",
        "--space-deck-after":  (t.deckMargin  ?? 12) + "px"
    };
}
function applyPaperVars(){
    const paper = $("paper"), vars = lookVars();
    Object.entries(vars).forEach(([k, v]) => paper.style.setProperty(k, v));
    const l = LIVE.look;
    paper.classList.toggle("sepia", !!l.sepia);
    paper.classList.toggle("gray-look", !!l.gray);
    paper.classList.toggle("ink-bleed", !!l.inkBleed);
    paper.classList.toggle("fold", !!l.fold);
    paper.classList.toggle("no-hyphens", !l.hyphens);
    paper.classList.toggle("no-colrule", !l.colRule);
    paper.classList.toggle("spread", !!l.spread);
    $("stage").classList.toggle("spread", !!l.spread);
}

function mastheadHtml(mode, pageIndex){
    const m = LIVE.meta;
    if (mode === "none") return "";
    if (mode === "mini"){
        return '<header class="masthead mini">' +
            '<div class="mh-mini-row"><span class="mh-mini-title">' + escapeHtml(m.title) + '</span>' +
            '<span class="mh-mini-meta">№ ' + escapeHtml(m.issue) + ' · ' + escapeHtml(m.date) + ' ' + escapeHtml(m.year) + ' · ' + escapeHtml(m.edition) + '</span></div>' +
            '</header>';
    }
    const ear = txt => '<div class="mh-ear">' + String(txt || "").split("\\n").map(s => '<div>' + escapeHtml(s) + '</div>').join("") + '</div>';
    const meta = '<div class="mh-meta">' +
        '<span>Том ' + escapeHtml(m.volume) + ' · № ' + escapeHtml(m.issue) + '</span>' +
        '<span>' + escapeHtml(m.edition) + ' · ' + escapeHtml(m.circulation) + '</span>' +
        '<span>Цена: ' + escapeHtml(m.price) + '</span></div>';
    const core = meta +
        '<div class="mh-ornament">' + escapeHtml(m.ornament) + '</div>' +
        '<h1 class="mh-title" style="font-size:' + num(m.size, 54) + 'px">' + escapeHtml(m.title) + '</h1>' +
        (m.subtitle ? '<div class="mh-sub">' + escapeHtml(m.subtitle) + '</div>' : "") +
        '<div class="mh-strip"><span>' + escapeHtml(m.leftNote) + '</span><span>' + escapeHtml(m.date) + ' ' + escapeHtml(m.year) + ' года</span><span>' + escapeHtml(m.rightNote) + '</span></div>' +
        '<div class="mh-rule-thick"></div><div class="mh-rule-thin"></div>';
    return '<header class="masthead' + (m.showEars ? " with-ears" : "") + (m.logo ? " logo" : "") + '">' +
        (m.showEars ? ear(m.earLeft) : "") + '<div class="mh-core">' + core + '</div>' + (m.showEars ? ear(m.earRight) : "") + '</header>';
}
function folioHtml(pageIndex){
    const f = LIVE.folio;
    if (!f.show) return "";
    const rep = s => String(s || "").replace(/\{n\}/g, String(pageIndex + 1)).replace(/\{year\}/g, LIVE.meta.year).replace(/\{issue\}/g, LIVE.meta.issue);
    return '<div class="folio"><span>' + escapeHtml(rep(f.left)) + '</span>' +
        '<span class="f-page">' + escapeHtml(rep(f.center)) + '</span>' +
        '<span>' + escapeHtml(rep(f.right)) + '</span></div>';
}
function columnHtml(list){
    if (!list.length) return "";
    return list.map(b => '<div class="blk-slot" data-blk-id="' + b.id + '">' + renderBlock(b) + '</div>').join("");
}
function renderPage(page, index){
    const w = num(page.leftWidth, 60);
    const cols = '<div class="page-cols">' +
        '<div class="col col-left" style="flex:0 0 calc(' + w + '% - 5px)">' + columnHtml(page.left) + '</div>' +
        '<div class="resizer" title="Потяните, чтобы изменить ширину колонок" data-page="' + index + '"></div>' +
        '<div class="col col-right" style="flex:0 0 calc(' + (100 - w) + '% - 5px)">' + columnHtml(page.right) + '</div>' +
        '</div>';
    return '<section class="page" data-page="' + index + '">' +
        '<div class="paper-tex" aria-hidden="true"></div>' +
        '<div class="paper-age" aria-hidden="true"></div>' +
        (LIVE.look.fold ? '<div class="fold-line"></div>' : "") +
        (LIVE.look.watermark ? '<div class="watermark"><span>' + escapeHtml(LIVE.look.watermarkText) + '</span></div>' : "") +
        '<div class="page-inner">' +
        mastheadHtml(page.masthead, index) +
        (page.top.length ? '<div class="page-top">' + columnHtml(page.top) + '</div>' : "") +
        cols +
        (page.bottom.length ? '<div class="page-bottom">' + columnHtml(page.bottom) + '</div>' : "") +
        folioHtml(index) +
        '</div></section>';
}
function renderPaper(){
    document.title = LIVE.meta.title.replace(/[«»]/g, "") + " — № " + LIVE.meta.issue + " · редактор газеты";
    const paper = $("paper");
    const scroll = $("stage").scrollTop;
    applyPaperVars();
    paper.innerHTML = LIVE.pages.map(renderPage).join("");
    $("stage").scrollTop = scroll;
    updatePageChip();
    updateStats();
}
/* ==========================================================================
   7. РЕДАКТОР-ПАНЕЛЬ: СХЕМЫ ПОЛЕЙ
   ========================================================================== */
const UI = { tab: "issue", open: {}, zone: "left", addZone: "left" };
let CLIPBOARD = null;

const OPT = (...pairs) => pairs.map(([v, l]) => ({ v, l }));
const STYLE_F = { k:"style", label:"Оформление блока", type:"select",
    options: OPT(["none","без рамки"],["boxed","в рамке"],["shaded","плашка"],["ruled","линейки сверху/снизу"],["invert","инверсия"],["accent","акцентная линейка"]) };

const SCHEMAS = {
    article: [
        { k:"kicker", label:"Рубрика (надзаголовок)", type:"text" },
        { k:"title", label:"Заголовок", type:"text" },
        { k:"deck", label:"Подзаголовок-лид", type:"textarea", rows:2 },
        { k:"variant", label:"Вид статьи", type:"select", options: OPT(["standard","обычная"],["lead","главная (лид)"],["brief","короткая"]) },
        { k:"byline", label:"Автор", type:"text" },
        { k:"dateline", label:"Дата/место", type:"text" },
        { k:"text", label:"Текст (mini-markdown)", type:"md", rows:9 },
        { k:"cols", label:"Колонок в тексте", type:"cols", max:4 },
        { k:"colRule", label:"Линейка между колонками", type:"check" },
        { k:"dropcap", label:"Буквица", type:"check" },
        { k:"dropcapAccent", label:"Цветная буквица", type:"check" },
        { k:"endmark", label:"Концовка ■", type:"check" },
        { k:"pullquote", label:"Выносная цитата", type:"text" },
        { k:"pqAttr", label:"Кто сказал", type:"text" },
        { k:"pqSide", label:"Цитата в оборку", type:"check" },
        { k:"images", label:"Фотографии", type:"images" },
        { k:"imgPos", label:"Фото относительно текста", type:"select", options: OPT(["after","после текста"],["before","до текста"]) },
        { k:"jump", label:"Строка продолжения", type:"text" },
        STYLE_F
    ],
    photo: [
        { k:"title", label:"Подзаголовок блока", type:"text" },
        { k:"height", label:"Высота кадра, px", type:"range", min:60, max:600, step:10 },
        { k:"gap", label:"Зазор между кадрами", type:"range", min:0, max:30 },
        { k:"layout", label:"Раскладка", type:"select", options: OPT(["row","в ряд"],["stack","друг под другом"]) },
        { k:"frame", label:"Рамка", type:"select", options: OPT(["thin","тонкая"],["plain","без рамки"],["thick","толстая"],["double","двойная"],["round","скруглённая"]) },
        { k:"halftone", label:"Полутоновая сетка (ретро)", type:"check" },
        { k:"images", label:"Фотографии", type:"images" },
        STYLE_F
    ],
    weather: [
        { k:"title", label:"Заголовок", type:"text" },
        { k:"rows", label:"Строки прогноза", type:"items", fields:[
            { k:"place", label:"Место", type:"text" },
            { k:"icon", label:"Знак", type:"text" },
            { k:"temp", label:"Значение", type:"text" },
            { k:"note", label:"Примечание", type:"text" }
        ], proto: () => ({ place:"Новый район", icon:"≈", temp:"+0°", note:"" }) },
        { k:"note", label:"Сноска", type:"textarea", rows:2 },
        STYLE_F
    ],
    table: [
        { k:"title", label:"Заголовок таблицы", type:"text" },
        { k:"headers", label:"Шапка (через | )", type:"text", parse:"headers" },
        { k:"rows", label:"Строки (через | )", type:"rows" },
        { k:"numCols", label:"Числовые колонки (индексы через запятую)", type:"text", parse:"numcols" },
        { k:"zebra", label:"Чередование строк", type:"check" },
        { k:"stressRow", label:"Выделить строку № (с 0)", type:"number" },
        { k:"note", label:"Сноска", type:"textarea", rows:2 },
        STYLE_F
    ],
    classifieds: [
        { k:"title", label:"Заголовок", type:"text" },
        { k:"cols", label:"Колонок", type:"range", min:1, max:3 },
        { k:"items", label:"Объявления", type:"items", fields:[
            { k:"head", label:"Рубрика", type:"text" },
            { k:"text", label:"Текст", type:"textarea", rows:2 },
            { k:"contact", label:"Контакт", type:"text" }
        ], proto: () => ({ head:"Продам", text:"", contact:"" }) },
        STYLE_F
    ],
    letters: [
        { k:"title", label:"Заголовок", type:"text" },
        { k:"items", label:"Письма", type:"items", fields:[
            { k:"author", label:"Автор", type:"text" },
            { k:"city", label:"Откуда", type:"text" },
            { k:"text", label:"Текст письма", type:"textarea", rows:3 }
        ], proto: () => ({ author:"", city:"", text:"" }) },
        STYLE_F
    ],
    editorial: [
        { k:"title", label:"Надзаголовок", type:"text" },
        { k:"author", label:"Автор", type:"text" },
        { k:"role", label:"Должность", type:"text" },
        { k:"portrait", label:"Портрет", type:"image" },
        { k:"text", label:"Текст колонки (mini-markdown)", type:"md", rows:8 },
        STYLE_F
    ],
    horoscope: [
        { k:"title", label:"Заголовок", type:"text" },
        { k:"items", label:"Знаки", type:"items", fields:[
            { k:"sign", label:"Знак", type:"text" },
            { k:"stars", label:"Звёзд (0-5)", type:"range", min:0, max:5 },
            { k:"text", label:"Прогноз", type:"textarea", rows:2 }
        ], proto: () => ({ sign:"", stars:3, text:"" }) },
        STYLE_F
    ],
    wordsearch: [
        { k:"title", label:"Заголовок", type:"text" },
        { k:"note", label:"Подсказка", type:"text" },
        { k:"size", label:"Размер поля", type:"range", min:7, max:16 },
        { k:"words", label:"Слова (через запятую)", type:"text", parse:"words" },
        { k:"gen", label:"Генерация", type:"gen", gen:"ws" },
        STYLE_F
    ],
    sudoku: [
        { k:"title", label:"Заголовок", type:"text" },
        { k:"note", label:"Подсказка", type:"text" },
        { k:"holes", label:"Сложность (пустых клеток)", type:"range", min:20, max:60 },
        { k:"showSolution", label:"Показывать ответ", type:"check" },
        { k:"gen", label:"Генерация", type:"gen", gen:"sudoku" },
        STYLE_F
    ],
    comic: [
        { k:"title", label:"Название", type:"text" },
        { k:"panels", label:"Кадры", type:"items", fields:[
            { k:"img", label:"Рисунок", type:"image" },
            { k:"cap", label:"Текст кадра", type:"textarea", rows:2 }
        ], proto: () => ({ img:"", cap:"" }) },
        STYLE_F
    ],
    poll: [
        { k:"title", label:"Заголовок", type:"text" },
        { k:"accent", label:"Цветные полосы", type:"check" },
        { k:"rows", label:"Пункты", type:"items", fields:[
            { k:"label", label:"Пункт", type:"text" },
            { k:"value", label:"Значение", type:"number" }
        ], proto: () => ({ label:"", value:0 }) },
        { k:"note", label:"Сноска", type:"text" },
        STYLE_F
    ],
    timeline: [
        { k:"title", label:"Заголовок", type:"text" },
        { k:"items", label:"События", type:"items", fields:[
            { k:"date", label:"Время", type:"text" },
            { k:"text", label:"Событие", type:"textarea", rows:2 }
        ], proto: () => ({ date:"", text:"" }) },
        STYLE_F
    ],
    ad: [
        { k:"kicker", label:"Надзаголовок", type:"text" },
        { k:"head", label:"Заголовок", type:"text" },
        { k:"text", label:"Текст", type:"textarea", rows:3 },
        { k:"contact", label:"Контакт", type:"text" },
        { k:"invert", label:"Инверсия (чёрный фон)", type:"check" },
        { k:"dashed", label:"Пунктирная рамка", type:"check" }
    ],
    quote: [
        { k:"text", label:"Цитата", type:"textarea", rows:3 },
        { k:"author", label:"Источник", type:"text" },
        STYLE_F
    ],
    divider: [
        { k:"style", label:"Вид", type:"select", options: OPT(["ornament","орнамент"],["rule","линейка"],["drule","двойная линейка"],["stars","звёзды"]) },
        { k:"char", label:"Свой орнамент", type:"text" }
    ],
    section: [
        { k:"text", label:"Название раздела", type:"text" },
        { k:"style", label:"Вид", type:"select", options: OPT(["banner","плашка"],["invert","инверсия"],["underlined","подчёркнутый"]) }
    ],
    coupon: [
        { k:"head", label:"Заголовок", type:"text" },
        { k:"text", label:"Текст", type:"textarea", rows:2 },
        { k:"price", label:"Цена: ", type:"text" },
        { k:"code", label:"Код", type:"text" },
        { k:"barcode", label:"Штрихкод (что кодировать)", type:"text" },
        STYLE_F
    ],
    profile: [
        { k:"name", label:"Имя", type:"text" },
        { k:"role", label:"Должность", type:"text" },
        { k:"photo", label:"Фото", type:"image" },
        { k:"quote", label:"Цитата", type:"textarea", rows:2 },
        { k:"facts", label:"Факты (по строке)", type:"textarea", rows:4 },
        STYLE_F
    ],
    schedule: [
        { k:"title", label:"Заголовок", type:"text" },
        { k:"rows", label:"Передачи", type:"items", fields:[
            { k:"time", label:"Время", type:"text" },
            { k:"what", label:"Передача", type:"text" },
            { k:"chan", label:"Канал", type:"text" }
        ], proto: () => ({ time:"", what:"", chan:"" }) }
        , STYLE_F
    ],
    stats: [
        { k:"title", label:"Заголовок", type:"text" },
        { k:"items", label:"Показатели", type:"items", fields:[
            { k:"value", label:"Значение", type:"text" },
            { k:"label", label:"Подпись", type:"text" }
        ], proto: () => ({ value:"", label:"" }) }
        , STYLE_F
    ],
    briefs: [
        { k:"title", label:"Заголовок", type:"text" },
        { k:"items", label:"Заметки", type:"items", fields:[
            { k:"text", label:"Текст", type:"textarea", rows:2 }
        ], proto: () => ({ text:"" }) },
        STYLE_F
    ],
    toc: [
        { k:"title", label:"Заголовок", type:"text" },
        { k:"items", label:"Строки", type:"items", fields:[
            { k:"text", label:"Материал", type:"text" },
            { k:"page", label:"Полоса", type:"text" }
        ], proto: () => ({ text:"", page:"" }) },
        STYLE_F
    ],
    colophon: [
        { k:"title", label:"Заголовок", type:"text" },
        { k:"lines", label:"Редакция (по строке)", type:"textarea", rows:4 },
        { k:"address", label:"Адрес и издатель", type:"text" },
        { k:"print", label:"Типография", type:"text" },
        { k:"note", label:"Сноска", type:"text" },
        STYLE_F
    ],
    breaking: [
        { k:"title", label:"Заголовок", type:"text" },
        { k:"items", label:"Новости", type:"items", fields:[
            { k:"title", label:"Заголовок", type:"text" },
            { k:"text", label:"Текст", type:"textarea", rows:2 }
        ], proto: () => ({ title:"", text:"" }) }
        , STYLE_F
    ]
};
const BLOCK_FACTORY = {
    article, photo: photoBlock, weather: weatherBlock, table: tableBlock, classifieds: classifiedsBlock,
    letters: lettersBlock, editorial: editorialBlock, horoscope: horoscopeBlock, wordsearch: wordsearchBlock,
    sudoku: sudokuBlock, comic: comicBlock, poll: pollBlock, timeline: timelineBlock, ad: adBlock,
    quote: quoteBlock, divider: dividerBlock, section: sectionBlock, coupon: couponBlock,
    profile: profileBlock, schedule: scheduleBlock, stats: statsBlock, breaking: breakingBlock,
    briefs: briefsBlock, toc: tocBlock, colophon: colophonBlock,
    lead: leadArticle
};

/* ==========================================================================
   8. ПОСТРОЕНИЕ ФОРМ
   ========================================================================== */
function fieldInput(f, path, value, id){
    const v = value === undefined || value === null ? "" : value;
    const pid = id || ("f_" + path.replace(/\./g, "_"));
    switch (f.type){
        case "text":
            return '<input type="text" id="' + pid + '" data-path="' + path + '"' + (f.parse ? ' data-parse="' + f.parse + '"' : '') +
                ' value="' + escapeHtml(v) + '" placeholder="' + escapeHtml(f.ph || "") + '">';
        case "number":
            return '<input type="number" id="' + pid + '" data-path="' + path + '" value="' + escapeHtml(v) + '">';
        case "textarea":
        case "md": {
            const tb = f.type === "md" ? '<div class="picker small" style="margin-bottom:4px">' +
                '<button type="button" data-act="fmt" data-md="**" data-target="' + pid + '" title="Жирный"><b>Ж</b></button>' +
                '<button type="button" data-act="fmt" data-md="*"  data-target="' + pid + '" title="Курсив"><i>К</i></button>' +
                '<button type="button" data-act="fmt" data-md="__" data-target="' + pid + '" title="Подчёркнутый"><u>Ч</u></button>' +
                '<button type="button" data-act="fmt" data-md="==" data-target="' + pid + '" title="Выделение">▮</button>' +
                '<button type="button" data-act="fmt" data-md="^^" data-target="' + pid + '" title="Верхний индекс">xⁿ</button>' +
                '<button type="button" data-act="fmt" data-md="{{}}" data-target="' + pid + '" title="Мелкий шрифт">мелкий</button>' +
                '<button type="button" data-act="fmt-prefix" data-md="> " data-target="' + pid + '" title="Цитата">»</button>' +
                '<button type="button" data-act="typograph" data-target="' + pid + '" title="Типограф: кавычки, тире, неразрывные пробелы">Тп</button>' +
                '</div>' : "";
            return tb + '<textarea id="' + pid + '" data-path="' + path + '" rows="' + (f.rows || 4) + '">' + escapeHtml(v) + '</textarea>';
        }
        case "rows":
            return '<textarea id="' + pid + '" data-path="' + path + '" data-parse="rows" rows="5">' +
                escapeHtml((v || []).map(r => (Array.isArray(r) ? r : [r]).join(" | ")).join("\n")) + '</textarea>' +
                '<div class="muted">Одна строка таблицы — одна строка текста, ячейки разделяет «|»</div>';
        case "check":
            return '<label class="check-row"><input type="checkbox" id="' + pid + '" data-path="' + path + '"' + (v ? " checked" : "") + '><span>' + escapeHtml(f.label) + '</span></label>';
        case "color":
            return '<div style="display:flex;gap:6px;align-items:center"><input type="color" id="' + pid + '" data-path="' + path +
                '" value="' + escapeHtml(String(v || "#000000")).slice(0, 7) + '" style="width:46px;height:32px;padding:2px">' +
                '<input type="text" data-path="' + path + '" value="' + escapeHtml(v || "") + '"></div>';
        case "select":
            return '<select id="' + pid + '" data-path="' + path + '">' +
                (f.options || []).map(o => '<option value="' + escapeHtml(o.v) + '"' + (String(o.v) === String(v) ? " selected" : "") + '>' + escapeHtml(o.l) + '</option>').join("") + '</select>';
        case "range":
            return '<div class="range-row"><input type="range" id="' + pid + '" data-path="' + path + '" min="' + num(f.min, 0) + '" max="' + num(f.max, 100) + '" step="' + num(f.step, 1) + '" value="' + escapeHtml(v) + '">' +
                '<span class="value">' + escapeHtml(v) + '</span></div>';
        case "cols": {
            const max = f.max || 4;
            return '<div class="picker small" data-cols-picker="' + path + '">' +
                Array.from({ length: max }, (_, i) => '<button type="button" data-act="setnum" data-path="' + path + '" data-val="' + (i + 1) + '" class="' + (num(v, 1) === i + 1 ? "active" : "") + '">' + (i + 1) + '</button>').join("") + '</div>';
        }
        case "gen":
            return '<div class="btn-row"><button class="btn btn-sm" type="button" data-act="gen" data-path="' + path + '" data-gen="' + f.gen + '">Сгенерировать заново</button></div>';
        case "image":
            return '<div style="display:flex;gap:8px;align-items:flex-start">' +
                '<div class="photo-thumb" style="width:96px;flex:0 0 96px" data-act="pickimg" data-path="' + path + '" data-single="1">' +
                (v ? '<img src="' + escapeHtml(assetGet(v)) + '" alt="">' : '<span style="display:flex;height:100%;align-items:center;justify-content:center;color:#9ca3af">+</span>') + '</div>' +
                '<div style="flex:1 1 auto"><div class="btn-row" style="margin-top:0">' +
                '<button class="btn btn-sm" type="button" data-act="pickimg" data-path="' + path + '" data-single="1">' + (v ? "Заменить" : "Выбрать") + '</button>' +
                (v ? '<button class="btn btn-sm btn-danger" type="button" data-act="clearimg" data-path="' + path + '">×</button>' : "") +
                '</div><div class="muted" style="margin-top:5px">или перетащите файл на полосу</div></div></div>';
        case "images": {
            const arr = Array.isArray(v) ? v : [];
            return '<div class="photo-grid">' + arr.map((img, i) =>
                '<div class="photo-thumb" data-act="replimg" data-path="' + path + '.' + i + '.src" title="Клик — заменить">' +
                (img.src ? '<img src="' + escapeHtml(img.src) + '" alt="">' : '+') +
                '<button type="button" class="photo-remove" data-act="delimg" data-path="' + path + '" data-index="' + i + '">×</button></div>').join("") +
                '<div class="photo-thumb photo-thumb-empty" data-act="addimg" data-path="' + path + '" title="Добавить фото">+</div></div>' +
                arr.map((img, i) => '<div style="margin-top:8px;border-top:1px dashed var(--line);padding-top:6px">' +
                    '<label>Кадр ' + (i + 1) + ' — подпись</label>' +
                    '<input type="text" data-path="' + path + '.' + i + '.caption" value="' + escapeHtml(img.caption || "") + '">' +
                    '<label>Источник</label>' +
                    '<input type="text" data-path="' + path + '.' + i + '.credit" value="' + escapeHtml(img.credit || "") + '">' +
                    '<label>Смещение кадра</label>' +
                    '<div class="picker small"><button type="button" data-act="setpos" data-path="' + path + '.' + i + '.pos" data-val="50% 20%">верх</button>' +
                    '<button type="button" data-act="setpos" data-path="' + path + '.' + i + '.pos" data-val="50% 50%">центр</button>' +
                    '<button type="button" data-act="setpos" data-path="' + path + '.' + i + '.pos" data-val="50% 80%">низ</button></div>' +
                    '</div>').join("");
        }
        case "items": {
            const arr = Array.isArray(v) ? v : [];
            return arr.map((it, i) => '<div class="card" style="background:var(--panel)">' +
                '<div class="card-head"><span class="sub-label">№ ' + (i + 1) + '</span><div class="card-tools">' +
                '<button type="button" data-act="itemup" data-path="' + path + '" data-index="' + i + '" title="Выше">↑</button>' +
                '<button type="button" data-act="itemdown" data-path="' + path + '" data-index="' + i + '" title="Ниже">↓</button>' +
                '<button type="button" data-act="itemdup" data-path="' + path + '" data-index="' + i + '" title="Дублировать">⧉</button>' +
                '<button type="button" class="danger" data-act="itemdel" data-path="' + path + '" data-index="' + i + '" title="Удалить">×</button>' +
                '</div></div>' +
                (f.fields || []).map(ff => '<label>' + escapeHtml(ff.label) + '</label>' +
                    fieldInput(ff, path + "." + i + "." + ff.k, it[ff.k], pid + "_" + i + "_" + ff.k)).join("") +
                '</div>').join("") +
                '<div class="btn-row"><button class="btn btn-sm btn-success" type="button" data-act="itemadd" data-path="' + path + '">+ Добавить пункт</button></div>';
        }
        default:
            return '<div class="muted">—</div>';
    }
}
function fieldBlock(f, path, block){
    if (f.type === "check") return fieldInput(f, path, block[f.k]);
    return '<div><label>' + escapeHtml(f.label) + '</label>' + fieldInput(f, path, block[f.k]) + '</div>';
}
function blockEditorHtml(block, path){
    const schema = SCHEMAS[block.type] || [];
    return schema.map(f => fieldBlock(f, path + "." + f.k, block)).join("");
}

/* ---------- Карточка блока ---------- */
function blockCardHtml(block, zone, index, pageIndex){
    const path = "pages." + pageIndex + "." + zone + "." + index;
    const open = !!UI.open[block.id];
    const label = BLOCK_LABELS[block.type] || block.type;
    const icon = BLOCK_ICONS[block.type] || "▪";
    const title = (block.title || block.head || block.text || block.name || "").toString().slice(0, 46);
    return '<div class="card' + (open ? " selected" : "") + '" data-block-id="' + block.id + '" data-zone="' + zone + '" data-index="' + index + '" draggable="true">' +
        '<div class="card-head">' +
        '<button type="button" class="card-tools" style="position:static" data-act="toggle" data-block="' + block.id + '">' + (open ? "▾" : "▸") + '</button>' +
        '<span class="card-icon">' + icon + '</span>' +
        '<span class="card-name">' + escapeHtml(label) + (title ? ' <span class="sub-label">· ' + escapeHtml(title) + '</span>' : "") + '</span>' +
        '<div class="card-tools">' +
        '<button type="button" class="drag-handle" title="Перетащить">⠿</button>' +
        '<button type="button" data-act="blkup" data-path="' + path + '" title="Выше">↑</button>' +
        '<button type="button" data-act="blkdown" data-path="' + path + '" title="Ниже">↓</button>' +
        '<button type="button" data-act="blkmove" data-path="' + path + '" title="В другую зону">⇄</button>' +
        '<button type="button" data-act="copyblk" data-path="' + path + '" title="Скопировать блок в буфер">📋</button>' +
        '<button type="button" data-act="blkdup" data-path="' + path + '" title="Дублировать">⧉</button>' +
        '<button type="button" class="danger" data-act="blkdel" data-path="' + path + '" title="Удалить">×</button>' +
        '</div></div>' +
        (open ? '<div class="sec-body">' + blockEditorHtml(block, path) + '</div>' : "") +
        '</div>';
}
const ZONE_LABELS = { top:"На всю ширину · верх", left:"Левая колонка", right:"Правая колонка", bottom:"На всю ширину · низ" };
function zoneHtml(zone, page, pageIndex){
    const list = page[zone] || [];
    return '<div class="zone" data-zone-drop="' + zone + '"><div class="zone-title"><span>' + ZONE_LABELS[zone] + '</span><span>' + list.length + '</span></div>' +
        (list.length ? list.map((b, i) => blockCardHtml(b, zone, i, pageIndex)).join("")
                     : '<div class="empty-zone">Пусто — перетащите блок сюда</div>') + '</div>';
}
function renderTabBlocks(){
    const pi = LIVE.activePage, page = LIVE.pages[pi];
    if (!page) return '<div class="muted">Нет полос.</div>';
    const palette = '<div class="picker" style="margin-bottom:8px">' +
        Object.keys(ZONE_LABELS).map(z => '<button type="button" data-act="setaddzone" data-zone="' + z + '" class="' + (UI.addZone === z ? "active" : "") + '">' + z + '</button>').join("") + '</div>' +
        '<div class="palette">' + Object.keys(BLOCK_FACTORY).map(t =>
            '<button type="button" class="pal-btn" data-act="addblock" data-type="' + t + '"><span>' + (BLOCK_ICONS[t] || "▪") + '</span>' + escapeHtml(BLOCK_LABELS[t] || t) + '</button>').join("") + '</div>';
    return '<h4 class="group">Полоса ' + (pi + 1) + ' — ' + escapeHtml(page.name) + '</h4>' +
        '<div class="btn-row"><button class="btn btn-sm" data-act="prevpage">◀ полоса</button>' +
        '<button class="btn btn-sm" data-act="nextpage">полоса ▶</button>' +
        '<button class="btn btn-sm" data-act="expandall">раскрыть все</button>' +
        '<button class="btn btn-sm" data-act="collapseall">свернуть все</button>' +
        '<button class="btn btn-sm" data-act="pasteblk"' + (CLIPBOARD ? "" : " disabled") + ' title="Вставить ранее скопированный блок в выбранную зону">📋 вставить блок</button></div>' +
        '<details class="sec"><summary>Добавить блок</summary><div class="sec-body">' + palette + '</div></details>' +
        '<div class="zones" style="margin-top:12px">' +
        zoneHtml("top", page, pi) + zoneHtml("left", page, pi) +
        zoneHtml("right", page, pi) + zoneHtml("bottom", page, pi) + '</div>' +
        '<div class="tip tip-blue">Карточки можно перетаскивать мышью между зонами. Клик по блоку на полосе выделит его в панели.</div>';
}
/* ==========================================================================
   9. ВКЛАДКИ ПАНЕЛИ
   ========================================================================== */
function fRow(f, path){
    const v = getByPath(LIVE, path);
    if (f.type === "check") return '<div style="margin-top:6px">' + fieldInput(f, path, v) + '</div>';
    return '<div><label>' + escapeHtml(f.label) + '</label>' + fieldInput(f, path, v) + '</div>';
}

function renderTabIssue(){
    const m = LIVE.meta;
    return '<h4 class="group">Шапка номера</h4>' +
        fRow({ label:"Название газеты", type:"text" }, "meta.title") +
        fRow({ label:"Орнамент над названием", type:"text" }, "meta.ornament") +
        fRow({ label:"Подзаголовок (девиз)", type:"text" }, "meta.subtitle") +
        fRow({ label:"Размер названия, px", type:"range", min:60, max:80 }, "meta.size") +
        '<label class="check-row"><input type="checkbox" data-path="meta.showEars"' + (m.showEars ? " checked" : "") + '><span>«Ушки» по краям шапки</span></label>' +
        '<div class="grid-2">' + fRow({ label:"Левое ушко (\\n — перенос)", type:"text" }, "meta.earLeft") +
        fRow({ label:"Правое ушко", type:"text" }, "meta.earRight") + '</div>' +
        '<label class="check-row"><input type="checkbox" data-path="meta.logo"' + (m.logo ? " checked" : "") + '><span>Цветная первая буква в названии</span></label>' +

        '<h4 class="group">Выходные данные</h4>' +
        '<div class="grid-2">' +
        fRow({ label:"Номер выпуска", type:"text" }, "meta.issue") +
        fRow({ label:"Год", type:"text" }, "meta.year") +
        fRow({ label:"Том", type:"text" }, "meta.volume") +
        fRow({ label:"Дата", type:"text" }, "meta.date") +
        fRow({ label:"Цена: ", type:"text" }, "meta.price") +
        fRow({ label:"Тираж: ", type:"text" }, "meta.circulation") +
        '</div>' +
        fRow({ label:"Выпуск", type:"text" }, "meta.edition") +
        '<div class="grid-2">' + fRow({ label:"Сноска слева", type:"text" }, "meta.leftNote") +
        fRow({ label:"Сноска справа", type:"text" }, "meta.rightNote") + '</div>' +

        '<h4 class="group">Колонтитул (низ полосы)</h4>' +
        '<label class="check-row"><input type="checkbox" data-path="folio.show"' + (LIVE.folio.show ? " checked" : "") + '><span>Показывать колонтитул</span></label>' +
        fRow({ label:"Слева", type:"text" }, "folio.left") +
        fRow({ label:"По центру ({n} — номер полосы)", type:"text" }, "folio.center") +
        fRow({ label:"Справа", type:"text" }, "folio.right") +

        '<h4 class="group">Готовые выпуски (шаблоны)</h4>' +
        '<div class="btn-row">' +
        '<button class="btn btn-sm btn-primary" data-act="tpl" data-tpl="standard">Штатный номер · 2 полосы</button>' +
        '<button class="btn btn-sm" data-act="tpl" data-tpl="storm">Экстренный выпуск</button>' +
        '<button class="btn btn-sm" data-act="tpl" data-tpl="gala">Парадный номер · 3 полосы</button>' +
        '</div><div class="muted" style="margin-top:4px">Шаблон заменяет весь выпуск — текущая работа будет потеряна (отменить: Ctrl+Z).</div>' +

        '<h4 class="group">Случайные данные выпуска</h4>' +
        '<div class="btn-row"><button class="btn btn-sm" data-act="rand-issue">⟳ Новый номер и дата</button>' +
        '<button class="btn btn-sm" data-act="rand-weather">⟳ Случайная погода</button>' +
        '<button class="btn btn-sm" data-act="fill-lorem">✎ Заполнить тексты рыбой</button></div>' +
        '<div class="muted" style="margin-top:6px">Генераторы работают во вселенной ВМФ «ASPER»: флот, глубина, вахта.</div>';
}

function renderTabPages(){
    let html = '<div class="btn-row"><button class="btn btn-sm btn-success" data-act="pageadd">+ Новая полоса</button>' +
        '<button class="btn btn-sm" data-act="pageaddblank">+ Чистая полоса</button></div>';
    html += LIVE.pages.map((p, i) => {
        const active = i === LIVE.activePage;
        return '<div class="card' + (active ? " selected" : "") + '">' +
            '<div class="card-head"><span class="card-icon">' + (active ? "▣" : "▢") + '</span>' +
            '<span class="card-name">Полоса ' + (i + 1) + '</span><div class="card-tools">' +
            '<button type="button" data-act="pageup" data-index="' + i + '">↑</button>' +
            '<button type="button" data-act="pagedown" data-index="' + i + '">↓</button>' +
            '<button type="button" data-act="pagedup" data-index="' + i + '">⧉</button>' +
            '<button type="button" class="danger" data-act="pagedel" data-index="' + i + '">×</button>' +
            '</div></div>' +
            '<label>Название полосы</label><input type="text" data-path="pages.' + i + '.name" value="' + escapeHtml(p.name) + '">' +
            '<label>Шапка на полосе</label><select data-path="pages.' + i + '.masthead">' +
            OPT(["full","полная"],["mini","короткая"],["none","без шапки"]).map(o =>
                '<option value="' + o.v + '"' + (p.masthead === o.v ? " selected" : "") + '>' + o.l + '</option>').join("") + '</select>' +
            '<label>Ширина левой колонки — <b>' + num(p.leftWidth, 60) + '%</b></label>' +
            '<input type="range" min="20" max="80" data-path="pages.' + i + '.leftWidth" value="' + num(p.leftWidth, 60) + '">' +
            '<div class="btn-row"><button class="btn btn-sm btn-primary" data-act="pagesel" data-index="' + i + '">Редактировать</button>' +
            '<button class="btn btn-sm btn-danger" data-act="pageclear" data-index="' + i + '">Очистить</button>' +
            '<button class="btn btn-sm" data-act="pagefill" data-index="' + i + '">Заполнить по шаблону</button></div>' +
            '<div class="muted" style="margin-top:6px">Блоков: ' + (p.top.length + p.left.length + p.right.length + p.bottom.length) + '</div></div>';
    }).join("");
    return html;
}

function renderTabType(){
    const t = LIVE.type;
    const fontPicker = (label, path) => '<div><label>' + label + '</label><div class="picker">' +
        Object.keys(FONTS).map(k => '<button type="button" data-act="setfont" data-path="' + path + '" data-val="' + k + '" class="' +
            (getByPath(LIVE, path) === k ? "active" : "") + '" style="font-family:' + FONTS[k] + '">' + escapeHtml(FONT_LABELS[k].split(" ")[0]) + '</button>').join("") + '</div></div>';
    return '<h4 class="group">Гарнитуры</h4>' +
        fontPicker("Заголовочная", "type.headFont") +
        fontPicker("Текстовая", "type.bodyFont") +
        '<div class="muted" style="margin-top:6px">Образцы: ' + Object.keys(FONTS).map(k =>
            '<span style="font-family:' + FONTS[k] + ';font-size:15px">' + escapeHtml(FONT_LABELS[k].split(" ")[0]) + '</span>').join(" · ") + '</div>' +

        '<h4 class="group">Размеры</h4>' +
        fRow({ label:"Заголовок статьи, px", type:"range", min:20, max:55 }, "type.titleSize") +
        fRow({ label:"Отступ от заголовка до автора, px", type:"range", min:0, max:60 }, "type.titleMargin") +
        fRow({ label:"Отступ от подзаголовка до автора, px", type:"range", min:0, max:40 }, "type.deckMargin") +
        fRow({ label:"Подзаголовок-лид, px", type:"range", min:8, max:20 }, "type.deckSize") +
        fRow({ label:"Текст, px", type:"range", min:10, max:25, step:.5 }, "type.textSize") +
        fRow({ label:"Подпись автора, px", type:"range", min:5, max:15 }, "type.bylineSize") +
        fRow({ label:"Рубрика, px", type:"range", min:10, max:25 }, "type.kickerSize") +
        fRow({ label:"Интерлиньяж (×100)", type:"range", min:100, max:250, step:5 }, "type.lineHeight") +
        fRow({ label:"Размер буквицы (×10)", type:"range", min:10, max:60, step:1 }, "type.dropcapSize") +
        fRow({ label:"Высота фотографий, px", type:"range", min:60, max:600, step:10 }, "type.photoHeight") +

        '<h4 class="group">Вёрстка текста</h4>' +
        '<div><label>Выключка</label><div class="picker">' +
        OPT(["justify","по формату"],["left","влево"],["center","по центру"]).map(o =>
            '<button type="button" data-act="setalign" data-val="' + o.v + '" class="' + (t.align === o.v ? "active" : "") + '">' + o.l + '</button>').join("") + '</div></div>' +
        '<label class="check-row"><input type="checkbox" data-path="type.dropcap"' + (t.dropcap ? " checked" : "") + '><span>Буквица в статьях по умолчанию</span></label>' +
        '<label class="check-row"><input type="checkbox" data-path="look.hyphens"' + (LIVE.look.hyphens ? " checked" : "") + '><span>Переносы слов</span></label>' +
        fRow({ label:"Межбуквенный интервал, em", type:"range", min:-5, max:30, step:1 }, "type.letterSpacing") +
        fRow({ label:"Межсловный интервал, em", type:"range", min:-5, max:30, step:1 }, "type.wordSpacing") +
        '<div class="tip tip-blue">Для плотной газетной вёрстки включите переносы и выключку «по формату» — текст ляжет ровными колонками.</div>';
}

function renderTabStyle(){
    const l = LIVE.look;
    const themes = Object.keys(THEMES).map(k =>
        '<button type="button" class="pal-btn" data-act="theme" data-val="' + k + '" style="' + (l.theme === k ? "border-color:var(--accent);background:var(--panel-2)" : "") + '">' +
        '<span style="display:flex;gap:2px">' +
        '<i style="width:9px;height:14px;background:' + THEMES[k].paper + ';border:1px solid #888"></i>' +
        '<i style="width:9px;height:14px;background:' + THEMES[k].ink + '"></i>' +
        '<i style="width:9px;height:14px;background:' + THEMES[k].accent + '"></i>' +
        '</span>' + escapeHtml(THEMES[k].label) + '</button>').join("");
    return '<h4 class="group">Тема оформления</h4>' +
        '<div class="palette" style="grid-template-columns:repeat(3,1fr)">' + themes + '</div>' +
        '<div class="grid-3">' +
        fRow({ label:"Чернила", type:"color" }, "look.ink") +
        fRow({ label:"Бумага", type:"color" }, "look.paperColor") +
        fRow({ label:"Акцент", type:"color" }, "look.accent") + '</div>' +
        '<div class="btn-row"><button class="btn btn-sm" data-act="themecolors">Взять цвета темы</button></div>' +

        '<h4 class="group">Геометрия полосы</h4>' +
        fRow({ label:"Ширина полосы, px", type:"range", min:480, max:1600, step:10 }, "look.pageWidth") +
        fRow({ label:"Минимальная высота, px", type:"range", min:400, max:2600, step:20 }, "look.pageMinHeight") +
        fRow({ label:"Поля, px", type:"range", min:10, max:90 }, "look.padding") +
        fRow({ label:"Зазор между колонками", type:"range", min:0, max:60 }, "look.colGap") +
        fRow({ label:"Зазор между блоками", type:"range", min:0, max:60 }, "look.stackGap") +

        '<h4 class="group">Бумага и печать</h4>' +
        '<div><label>Текстура бумаги</label><div class="picker">' +
        OPT(["none","гладкая"],["linen","льняная"],["rough","газетная"],["dots","точки"]).map(o =>
            '<button type="button" data-act="settex" data-val="' + o.v + '" class="' + (l.paper === o.v ? "active" : "") + '">' + o.l + '</button>').join("") + '</div></div>' +
        fRow({ label:"Заметность текстуры, %", type:"range", min:0, max:100 }, "look.paperOpacity") +
        fRow({ label:"Старение бумаги, %", type:"range", min:0, max:100 }, "look.aging") +
        '<div class="grid-2">' +
        '<label class="check-row"><input type="checkbox" data-path="look.sepia"' + (l.sepia ? " checked" : "") + '><span>Сепия</span></label>' +
        '<label class="check-row"><input type="checkbox" data-path="look.gray"' + (l.gray ? " checked" : "") + '><span>Ч/Б</span></label>' +
        '<label class="check-row"><input type="checkbox" data-path="look.inkBleed"' + (l.inkBleed ? " checked" : "") + '><span>Растекание</span></label>' +
        '<label class="check-row"><input type="checkbox" data-path="look.fold"' + (l.fold ? " checked" : "") + '><span>Сгиб</span></label>' +
        '<label class="check-row"><input type="checkbox" data-path="look.colRule"' + (l.colRule ? " checked" : "") + '><span>Линейка</span></label>' +
        '<label class="check-row"><input type="checkbox" data-path="look.spread"' + (l.spread ? " checked" : "") + '><span>Разворот</span></label>' +
        '</div>' +

        '<h4 class="group">Водяной знак</h4>' +
        '<label class="check-row"><input type="checkbox" data-path="look.watermark"' + (l.watermark ? " checked" : "") + '><span>Показывать водяной знак</span></label>' +
        fRow({ label:"Текст", type:"text" }, "look.watermarkText") +

        '<h4 class="group">Картинка</h4>' +
        fRow({ label:"Масштаб полосы на экране, %", type:"range", min:30, max:150, step:5 }, "look.zoom");
}

function renderTabExport(){
    const s = computeStats();
    return '<h4 class="group">Готовый номер</h4>' +
        '<div class="btn-row">' +
        '<button class="btn btn-primary" data-act="png-current">🖼 PNG — текущая полоса</button>' +
        '<button class="btn btn-primary" data-act="png-all">🖼 PNG — все полосы</button>' +
        '<button class="btn" data-act="pdf">📕 PDF — весь номер</button>' +
        '<button class="btn btn-warning" data-act="print">🖨 Печать</button>' +
        '</div>' +
        '<div class="tip">PNG и PDF собираются прямо в браузере, без интернета и внешних библиотек. Масштаб экспорта: ' +
        '<select data-path="ui.exportScale" style="width:auto;display:inline-block">' +
        OPT([1,"1×"],[2,"2×"],[3,"3×"]).map(o => '<option value="' + o.v + '"' + (num(LIVE.ui && LIVE.ui.exportScale, 2) === num(o.v) ? " selected" : "") + '>' + o.l + '</option>').join("") + '</select></div>' +

        '<h4 class="group">Проект</h4>' +
        '<div class="btn-row">' +
        '<button class="btn btn-success" data-act="save-json">💾 Сохранить .json</button>' +
        '<button class="btn btn-outline" data-act="load-json">📂 Загрузить .json</button>' +
        '<button class="btn btn-outline" data-act="export-html">🌐 Экспорт .html</button>' +
        '<button class="btn btn-danger" data-act="reset">♻ Сбросить всё</button>' +
        '</div>' +

        '<h4 class="group">Сводка по номеру</h4>' +
        '<div class="np-stats" style="--ink:var(--text)">' +
        [["Полос", s.pages],["Блоков", s.blocks],["Слов", s.words],["Знаков", s.chars],["Фото", s.photos]]
            .map(([l, v]) => '<div class="st" style="border-color:var(--line);color:var(--text)"><div class="v" style="color:var(--text)">' + v + '</div><div class="l">' + l + '</div></div>').join("") +
        '</div>' +
        '<div class="muted" style="margin-top:8px">Чтение номера займёт примерно <b>' + s.minutes + '</b> мин.</div>' +

        '<h4 class="group">Подсказки</h4>' +
        '<div class="tip tip-green">Фотографии проще всего вставлять перетаскиванием файла прямо на полосу или клавишами Ctrl+V — картинка попадёт в блок под курсором.</div>' +
        '<div class="tip">Mini-markdown в текстах: <code>**жирный**</code> <code>*курсив*</code> <code>__подчёркнутый__</code> <code>==маркер==</code> <code>^^сноска^^</code> <code>{{мелко}}</code>, строка с <code>- </code> — список, с <code>&gt; </code> — цитата.</div>' +
        '<h4 class="group">Инструменты редактора</h4>' +
        '<div class="btn-row">' +
        '<button class="btn btn-sm btn-primary" data-act="audit">🔎 Проверить номер</button>' +
        '<button class="btn btn-sm" data-act="typograph">✒ Типограф: весь номер</button>' +
        '<button class="btn btn-sm" data-act="help">⌨ Горячие клавиши</button>' +
        '</div>' +
        '<div class="muted" style="margin-top:6px">Типограф расставляет «ёлочки», длинные тире, неразрывные пробелы после коротких слов и перед №.</div>';
}

const TAB_RENDERERS = {
    issue: renderTabIssue, pages: renderTabPages, blocks: renderTabBlocks,
    type: renderTabType, style: renderTabStyle, export: renderTabExport
};
function renderPanel(){
    const body = $("panelBody");
    const active = document.activeElement;
    const selStart = active && active.selectionStart;
    const activePath = active && active.dataset ? active.dataset.path : null;
    const scroll = body.scrollTop;
    const panelScroll = $("panel").scrollTop;
    $$(".tabpage", body).forEach(tp => { tp.innerHTML = ""; });
    const target = qs('.tabpage[data-tab="' + UI.tab + '"]', body);
    if (target) target.innerHTML = (TAB_RENDERERS[UI.tab] || (() => ""))();
    body.scrollTop = scroll;
    $("panel").scrollTop = panelScroll;
    if (activePath){
        const again = qs('[data-path="' + activePath + '"]', body);
        if (again){
            again.focus();
            if (selStart != null && again.setSelectionRange){ try { again.setSelectionRange(selStart, selStart); } catch (_) {} }
        }
    }
    updateHistoryButtons();
}

/* ---------- Статистика ---------- */
function computeStats(){
    let words = 0, chars = 0, blocks = 0, photos = 0;
    LIVE.pages.forEach(p => ["top","left","right","bottom"].forEach(z => {
        (p[z] || []).forEach(b => {
            blocks++;
            if (hasImage(b)) photos++;
            const countText = o => {
                if (!o || typeof o !== "object") return;
                if (Array.isArray(o)) return o.forEach(countText);
                for (const v of Object.values(o)){
                    if (typeof v === "string" && !v.startsWith("data:") && !v.startsWith("i") || (typeof v === "string" && !assetHas(v))){
                        if (["text","deck","title","kicker","byline","dateline","pullquote","note","caption","head"].some(k => o[k] === v || false)){
                            chars += v.length;
                            const w = v.trim().split(/\s+/).filter(Boolean).length;
                            if (w) words += w;
                        }
                    } else if (v && typeof v === "object") countText(v);
                }
            };
            countText(b);
        });
    }));
    return { pages: LIVE.pages.length, blocks, words, chars, photos, minutes: Math.max(1, Math.round(words / 180)) };
}
function updateStats(){
    const s = computeStats();
    const chip = $("statChip");
    if (chip) chip.innerHTML = s.pages + " пол. · " + s.blocks + " бл. · <b>" + s.words + "</b> слов";
}
function updatePageChip(){
    $("pageNo").textContent = String(LIVE.activePage + 1);
    $("pageTotal").textContent = String(LIVE.pages.length);
    $("zoomLabel").textContent = Math.round(num(LIVE.look.zoom, 1) * 100) + "%";
}
/* ==========================================================================
   10. СОХРАНЕНИЕ, ИСТОРИЯ, МИГРАЦИЯ
   ========================================================================== */
let LIVE = null;
let saveTimer = null, histTimer = null;
let historyStack = [], historyIndex = -1;

function migrateState(s){
    if (!s || typeof s !== "object") return s;
    /* v6: lineHeight и dropcapSize переведены в целочисленный формат */
    if (num(s.version, 0) >= 5){
        if (s.type && typeof s.type.lineHeight === "number" && s.type.lineHeight < 10){
            s.type.lineHeight = Math.round(s.type.lineHeight * 100);
        }
        if (s.type && typeof s.type.dropcapSize === "number" && s.type.dropcapSize < 10){
            s.type.dropcapSize = Math.round(s.type.dropcapSize * 10);
        }
        s.version = 6;
        return s;
    }
    // ---- миграция из версии 4 (и более ранних) ----
    const out = clone(DEFAULTS);
    out.version = 6;
    const m = s.meta || {};
    out.meta.title = s.mastheadTitle || m.title || out.meta.title;
    out.meta.ornament = s.mastheadOrnament || out.meta.ornament;
    out.meta.issue = s.issue || out.meta.issue;
    out.meta.year = s.year || out.meta.year;
    out.meta.size = num(s.mastheadSize, out.meta.size);
    if (s.footerText) out.folio.left = s.footerText;
    if (s.typography){
        const t = s.typography;
        out.type.titleSize = num(t.articleTitleSize, out.type.titleSize);
        out.type.textSize = num(t.articleTextSize, out.type.textSize);
        const lh = num(t.articleLineHeight, 0);
        out.type.lineHeight = lh > 0 && lh < 10 ? Math.round(lh * 100) : (lh || out.type.lineHeight);
        out.type.align = t.articleTextAlign || out.type.align;
        out.type.bylineSize = num(t.breakingTitleSize, out.type.bylineSize);
        out.type.photoHeight = num(t.articlePhotoHeight, out.type.photoHeight);
    }
    out.look.pageWidth = num(s.newspaperWidth, out.look.pageWidth);
    out.look.zoom = num(s.zoom, 1);
    out.look.gray = !!s.bwMode;

    const p = emptyPage("Полоса 1");
    p.masthead = "full";
    p.leftWidth = num(s.leftWidth, 60);
    const convArt = (it, lead) => {
        if (!it) return null;
        return article({
            title: it.title, text: it.text, cols: num(it.cols, 1),
            images: (it.images || []).map(src => ({ src, caption:"", credit:"" })),
            variant: lead ? "lead" : "standard"
        });
    };
    const convPhoto = blk => {
        if (!blk || blk.visible === false) return null;
        return photoBlock({
            images: (blk.images || []).map(src => ({ src, caption:"", credit:"" })),
            height: num(blk.frameHeight, 220), gap: num(blk.gap, 8)
        });
    };
    const left = [];
    (s.leftMain || []).forEach(it => { const a = convArt(it, true); if (a) left.push(a); });
    const lp = convPhoto(s.leftPhotoBlock); if (lp) left.push(lp);
    (s.leftRegular || []).forEach(it => { const a = convArt(it, false); if (a) left.push(a); });
    p.left = left;

    const right = [];
    if (s.sidebarTitle || s.sidebarText) right.push(article({ title: s.sidebarTitle || "Сайдбар", text: s.sidebarText || "", variant:"standard" }));
    if ((s.rightUrgent || s.breaking || []).length)
        right.push(breakingBlock({ title: s.breakingTitle || "Срочные новости", items: (s.rightUrgent || s.breaking).map(i => ({ title:i.title, text:i.text })) }));
    (s.rightRegular || []).forEach(it => { const a = convArt(it, false); if (a) right.push(a); });
    const rp = convPhoto(s.rightPhotoBlock); if (rp) right.push(rp);
    p.right = right;

    out.pages = [p];
    out.activePage = 0;
    return out;
}
function loadState(){
    if (window.PRELOAD_STATE){
        const pre = migrateState(window.PRELOAD_STATE);
        return deepMerge(clone(DEFAULTS), pre);
    }
    try {
        const raw = localStorage.getItem(STORAGE_KEY) || LEGACY_KEYS.map(k => localStorage.getItem(k)).find(Boolean);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        migrateToAssets(parsed);
        return deepMerge(clone(DEFAULTS), migrateState(parsed));
    } catch (e){ console.warn("Не удалось прочитать автосохранение:", e); return null; }
}
function saveNow(){
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(LIVE));
        assetsGc();
        setSaved(true);
    }
    catch (e){ setSaved(false); console.warn("Автосохранение недоступно", e); }
}
function setSaved(ok){
    const dot = $("saveDot"), txt = $("saveText");
    if (!dot) return;
    dot.classList.toggle("pending", !ok);
    txt.textContent = ok ? "сохранено" : "не сохранено";
}
function markDirty(){ setSaved(false); clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 700); scheduleHistory(); }
function scheduleHistory(){
    clearTimeout(histTimer);
    histTimer = setTimeout(pushHistory, 900);
}
function pushHistory(){
    const snap = JSON.stringify(LIVE);
    if (historyStack[historyIndex] === snap) return;
    historyStack = historyStack.slice(0, historyIndex + 1);
    historyStack.push(snap);
    if (historyStack.length > 60) historyStack.shift();
    historyIndex = historyStack.length - 1;
    updateHistoryButtons();
}
function undo(){
    if (historyIndex <= 0) return;
    historyIndex--;
    LIVE = JSON.parse(historyStack[historyIndex]);
    syncAfterHistory();
}
function redo(){
    if (historyIndex >= historyStack.length - 1) return;
    historyIndex++;
    LIVE = JSON.parse(historyStack[historyIndex]);
    syncAfterHistory();
}
function syncAfterHistory(){
    renderPaper(); renderPanel(); saveNow(); updateHistoryButtons();
}
function updateHistoryButtons(){
    const u = $("undoBtn"), r = $("redoBtn");
    if (u) u.disabled = historyIndex <= 0;
    if (r) r.disabled = historyIndex >= historyStack.length - 1;
}
function renderAll(){ renderPaper(); renderPanel(); }

/* ==========================================================================
   11. ДЕЙСТВИЯ ПАНЕЛИ
   ========================================================================== */
function pageOf(pi){ return LIVE.pages[pi]; }
function findBlock(id){
    for (let pi = 0; pi < LIVE.pages.length; pi++){
        const p = LIVE.pages[pi];
        for (const z of ["top","left","right","bottom"]){
            const i = (p[z] || []).findIndex(b => b.id === id);
            if (i >= 0) return { page: pi, zone: z, index: i, block: p[z][i], list: p[z] };
        }
    }
    return null;
}
function blockPathPrefix(path){ return path.split(".").slice(0, -1).join("."); }
function setActive(btn){
    if (!btn) return;
    const box = btn.parentElement;
    if (box) $$("button", box).forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
}
function addBlock(type, zone){
    const page = pageOf(LIVE.activePage);
    if (!page) return;
    const factory = BLOCK_FACTORY[type] || article;
    const blk = factory();
    if (type === "article" && !page.left.length && !page.right.length) blk.variant = "lead";
    if (type === "wordsearch") genWordsearch(blk);
    if (type === "sudoku") genSudoku(blk);
    page[zone].push(blk);
    UI.open[blk.id] = true;
    UI.tab = "blocks";
    renderPaper(); renderPanel();
    scrollToCard(blk.id);
    markDirty();
}
function scrollToCard(id){
    requestAnimationFrame(() => {
        const card = qs('[data-block-id="' + id + '"]', $("panelBody"));
        if (card && card.scrollIntoView) card.scrollIntoView({ block:"center" });
    });
}
function selectBlock(id){
    const found = findBlock(id);
    if (!found) return;
    LIVE.activePage = found.page;
    UI.tab = "blocks";
    UI.open[id] = true;
    renderPanel();
    scrollToCard(id);
    highlightBlock(id);
}
function highlightBlock(id){
    $$(".blk-slot").forEach(el => el.classList.toggle("hot", el.dataset.blkId === id));
}

/* ---------- Обработчик ввода ---------- */
function onPanelInput(e){
    const t = e.target;
    const path = t.dataset && t.dataset.path;
    if (!path) return;
    let v;
    if (t.type === "checkbox") v = t.checked;
    else if (t.type === "number" || t.type === "range") v = Number(t.value);
    else v = t.value;
    const parse = t.dataset.parse;
    if (parse === "rows")
        v = String(v).split("\n").filter(s => s.trim()).map(line => line.split("|").map(c => c.trim()));
    else if (parse === "headers")
        v = String(v).split("|").map(s => s.trim());
    else if (parse === "numcols")
        v = String(v).split(",").map(s => parseInt(s.trim(), 10)).filter(n => !isNaN(n));
    else if (parse === "words")
        v = String(v).split(/[,\n]/).map(s => s.trim().toUpperCase()).filter(Boolean);
    setByPath(LIVE, path, v);
    const disp = t.parentElement && t.parentElement.classList && t.parentElement.classList.contains("range-row")
        ? t.parentElement.querySelector(".value") : null;
    if (disp) disp.textContent = v;
    if (path.indexOf("type.") === 0 || path.indexOf("look.") === 0 || path.indexOf("meta.") === 0 || path.indexOf("folio.") === 0 || path === "pages." + LIVE.activePage + ".leftWidth")
        applyPaperVars();
    if (path.indexOf("look.zoom") === 0) applyZoom();
    scheduleRender();
    markDirty();
}

let renderQueued = false;
function scheduleRender(){
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; renderPaper(); });
}

/* ---------- Обработчик кликов ---------- */
function onPanelClick(e){
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const act = btn.dataset.act;
    const path = btn.dataset.path;
    const page = pageOf(LIVE.activePage);

    const STRUCTURAL = ["blkdel","blkdup","blkup","blkdown","blkmove","itemadd","itemdel","itemdup","itemup","itemdown",
        "addimg","delimg","replimg","pickimg","clearimg","gen","pageadd","pageaddblank","pagedel","pagedup",
        "pageup","pagedown","pageclear","pagefill","addblock","fmt","fmt-prefix","setnum","setpos","setfont","setalign","settex"];
    if (STRUCTURAL.indexOf(act) >= 0) pushHistory();

    switch (act){
        case "toggle": {
            const id = btn.dataset.block;
            UI.open[id] = !UI.open[id];
            renderPanel(); scrollToCard(id); break;
        }
        case "setnum": {
            setByPath(LIVE, path, Number(btn.dataset.val));
            setActive(btn); scheduleRender(); markDirty(); break;
        }
        case "setpos": {
            setByPath(LIVE, path, btn.dataset.val);
            setActive(btn); scheduleRender(); markDirty(); break;
        }
        case "setfont": {
            setByPath(LIVE, btn.dataset.path, btn.dataset.val);
            setActive(btn); applyPaperVars(); scheduleRender(); markDirty(); break;
        }
        case "setalign": {
            LIVE.type.align = btn.dataset.val; setActive(btn); applyPaperVars(); scheduleRender(); markDirty(); break;
        }
        case "settex": {
            LIVE.look.paper = btn.dataset.val; setActive(btn); applyPaperVars(); scheduleRender(); markDirty(); break;
        }
        case "setaddzone": { UI.addZone = btn.dataset.zone; renderPanel(); break; }
        case "addblock": { addBlock(btn.dataset.type, UI.addZone); break; }
        case "theme": {
            const k = btn.dataset.val, th = THEMES[k];
            LIVE.look.theme = k;
            LIVE.look.ink = th.ink; LIVE.look.paperColor = th.paper; LIVE.look.accent = th.accent;
            LIVE.type.headFont = th.head; LIVE.type.bodyFont = th.body;
            LIVE.type.titleSize = th.title; LIVE.type.textSize = th.text;
            applyPaperVars(); renderPanel(); scheduleRender(); markDirty();
            toast("Тема: " + th.label, "good"); break;
        }
        case "themecolors": {
            const th = THEMES[LIVE.look.theme] || THEMES.classic;
            LIVE.look.ink = th.ink; LIVE.look.paperColor = th.paper; LIVE.look.accent = th.accent;
            applyPaperVars(); renderPanel(); scheduleRender(); markDirty(); break;
        }
        case "blkdel": {
            const list = getByPath(LIVE, blockPathPrefix(path));
            const i = Number(path.split(".").pop());
            if (!list || !list[i]) break;
            if (!confirmBox("Удалить блок «" + (BLOCK_LABELS[list[i].type] || "") + "»?")) break;
            list.splice(i, 1); renderPaper(); renderPanel(); markDirty(); break;
        }
        case "blkdup": {
            const list = getByPath(LIVE, blockPathPrefix(path));
            const i = Number(path.split(".").pop());
            if (!list || !list[i]) break;
            list.splice(i + 1, 0, clone(list[i]));
            renderPaper(); renderPanel(); markDirty(); break;
        }
        case "blkup": case "blkdown": {
            const list = getByPath(LIVE, blockPathPrefix(path));
            const i = Number(path.split(".").pop());
            const j = i + (act === "blkup" ? -1 : 1);
            if (!list || j < 0 || j >= list.length) break;
            [list[i], list[j]] = [list[j], list[i]];
            renderPaper(); renderPanel(); markDirty(); break;
        }
        case "blkmove": {
            const list = getByPath(LIVE, blockPathPrefix(path));
            const i = Number(path.split(".").pop());
            const zone = path.split(".")[2];
            const order = ["top", "left", "right", "bottom"];
            const nz = order[(order.indexOf(zone) + 1) % order.length];
            if (!list || !list[i]) break;
            page[nz].push(list.splice(i, 1)[0]);
            renderPaper(); renderPanel(); markDirty();
            toast("Блок перенесён: " + ZONE_LABELS[nz]); break;
        }
        case "itemadd": {
            const list = getByPath(LIVE, path) || [];
            const proto = (findFieldProto(path) || (() => ({})))();
            list.push(proto); setByPath(LIVE, path, list);
            renderPaper(); renderPanel(); markDirty(); break;
        }
        case "itemdel": {
            const list = getByPath(LIVE, path); const i = Number(btn.dataset.index);
            if (!list) break;
            list.splice(i, 1); renderPaper(); renderPanel(); markDirty(); break;
        }
        case "itemdup": {
            const list = getByPath(LIVE, path); const i = Number(btn.dataset.index);
            if (!list) break;
            list.splice(i + 1, 0, clone(list[i]));
            renderPaper(); renderPanel(); markDirty(); break;
        }
        case "itemup": case "itemdown": {
            const list = getByPath(LIVE, path); const i = Number(btn.dataset.index);
            const j = i + (act === "itemup" ? -1 : 1);
            if (!list || j < 0 || j >= list.length) break;
            [list[i], list[j]] = [list[j], list[i]];
            renderPaper(); renderPanel(); markDirty(); break;
        }
        case "addimg": {
            pickImage(src => {
                if (!src) return;
                list.push({ src: assetAdd(src), caption:"", credit:"", pos:"50% 50%" });
                setByPath(LIVE, path, list);
                renderPaper(); renderPanel(); markDirty();
            }, true); break;
        }
        case "replimg": {
            pickImage(src => {
                if (!src) return;
                setByPath(LIVE, path, assetAdd(src));
                renderPaper(); renderPanel(); markDirty();
            }); break;
        }
        case "delimg": {
            const list = getByPath(LIVE, path);
            if (!list) break;
            list.splice(Number(btn.dataset.index), 1);
            renderPaper(); renderPanel(); markDirty(); break;
        }
        case "pickimg": {
            pickImage(src => {
                if (!src) return;
                setByPath(LIVE, path, assetAdd(src));
                renderPaper(); renderPanel(); markDirty();
            }); break;
        }
        case "clearimg": {
            setByPath(LIVE, path, "");
            renderPaper(); renderPanel(); markDirty(); break;
        }
        case "typograph": { runTypograph(btn.dataset.target); break; }
        case "audit": { showAudit(); break; }
        case "copyblk": {
            const b = getByPath(LIVE, path);
            if (!b) break;
            CLIPBOARD = clone(b);
            toast("Блок скопирован — вставьте его кнопкой «Вставить блок»", "good");
            renderPanel(); break;
        }
        case "pasteblk": {
            if (!CLIPBOARD){ toast("Буфер пуст", "bad"); break; }
            pushHistory();
            const copy = clone(CLIPBOARD); copy.id = uid();
            page[UI.addZone].push(copy);
            UI.open[copy.id] = true;
            renderPaper(); renderPanel(); markDirty();
            toast("Блок вставлен в «" + ZONE_LABELS[UI.addZone] + "»", "good"); break;
        }
        case "gen": {
            const blkPath = blockPathPrefix(path);
            const blk = getByPath(LIVE, blkPath);
            if (!blk) break;
            if (btn.dataset.gen === "ws"){ blk.seed = Math.floor(Math.random() * 99999); blk.words = []; genWordsearch(blk); }
            if (btn.dataset.gen === "sudoku"){ blk.holes = num(blk.holes, 42); genSudoku(blk); }
            renderPaper(); renderPanel(); markDirty();
            toast("Головоломка пересобрана", "good"); break;
        }
        case "fmt": case "fmt-prefix": {
            const ta = $(btn.dataset.target);
            if (!ta) break;
            wrapSelection(ta, btn.dataset.md, act === "fmt-prefix");
            ta.dispatchEvent(new Event("input", { bubbles:true }));
            break;
        }
        case "prevpage": { gotoPage(LIVE.activePage - 1); break; }
        case "nextpage": { gotoPage(LIVE.activePage + 1); break; }
        case "expandall": {
            page && ["top","left","right","bottom"].forEach(z => page[z].forEach(b => UI.open[b.id] = true));
            renderPanel(); break;
        }
        case "collapseall": { UI.open = {}; renderPanel(); break; }
        case "pagesel": { LIVE.activePage = Number(btn.dataset.index); renderPaper(); renderPanel(); markDirty(); break; }
        case "pageadd": {
            const np = templatePage("second", LIVE.pages.length + 1);
            LIVE.pages.push(np); LIVE.activePage = LIVE.pages.length - 1;
            renderPaper(); renderPanel(); markDirty(); toast("Полоса добавлена", "good"); break;
        }
        case "pageaddblank": {
            const np = emptyPage("Полоса " + (LIVE.pages.length + 1));
            np.masthead = "mini";
            LIVE.pages.push(np); LIVE.activePage = LIVE.pages.length - 1;
            renderPaper(); renderPanel(); markDirty(); break;
        }
        case "pagedel": {
            if (LIVE.pages.length <= 1){ toast("Последнюю полосу удалить нельзя", "bad"); break; }
            if (!confirmBox("Удалить полосу " + (Number(btn.dataset.index) + 1) + "?")) break;
            LIVE.pages.splice(Number(btn.dataset.index), 1);
            LIVE.activePage = clamp(LIVE.activePage, 0, LIVE.pages.length - 1);
            renderPaper(); renderPanel(); markDirty(); break;
        }
        case "pagedup": {
            const i = Number(btn.dataset.index);
            const copy = clone(LIVE.pages[i]);
            copy.id = uid(); copy.name = LIVE.pages[i].name + " (копия)";
            ["top","left","right","bottom"].forEach(z => copy[z] = (copy[z] || []).map(b => Object.assign(clone(b), { id: uid() })));
            LIVE.pages.splice(i + 1, 0, copy);
            renderPaper(); renderPanel(); markDirty(); break;
        }
        case "pageup": case "pagedown": {
            const i = Number(btn.dataset.index), j = i + (act === "pageup" ? -1 : 1);
            if (j < 0 || j >= LIVE.pages.length) break;
            [LIVE.pages[i], LIVE.pages[j]] = [LIVE.pages[j], LIVE.pages[i]];
            LIVE.activePage = j;
            renderPaper(); renderPanel(); markDirty(); break;
        }
        case "pageclear": {
            if (!confirmBox("Очистить полосу " + (Number(btn.dataset.index) + 1) + "?")) break;
            const p = LIVE.pages[Number(btn.dataset.index)];
            p.top = []; p.left = []; p.right = []; p.bottom = [];
            UI.open = {};
            renderPaper(); renderPanel(); markDirty(); break;
        }
        case "pagefill": {
            const i = Number(btn.dataset.index);
            const filled = templatePage(i === 0 ? "first" : "second", i + 1);
            filled.id = LIVE.pages[i].id;
            filled.name = LIVE.pages[i].name;
            LIVE.pages[i] = filled; UI.open = {};
            renderPaper(); renderPanel(); markDirty();
            toast("Полоса заполнена по шаблону", "good"); break;
        }
        case "rand-issue": {
            LIVE.meta.issue = String(8000 + Math.floor(Math.random() * 1999));
            const months = ["января","февраля","марта","апреля","мая","июня","июля","августа","сентября","октября","ноября","декабря"];
            LIVE.meta.date = (1 + Math.floor(Math.random() * 28)) + " " + months[Math.floor(Math.random() * 12)];
            renderPaper(); renderPanel(); markDirty(); break;
        }
        case "rand-weather": {
            const cond = ["штиль","волнение 2 балла","волнение 4 балла","шторм 6 баллов","туман","ливневые осадки","чистое небо","ледяная крошка"];
            const rndArr = a => a[Math.floor(Math.random() * a.length)];
            LIVE.pages.forEach(p => ["top","left","right","bottom"].forEach(z => p[z].forEach(b => {
                if (b.type !== "weather") return;
                (b.rows || []).forEach(r => { r.temp = (Math.random() > .5 ? "+" : "−") + Math.floor(Math.random() * 14) + "°"; r.note = rndArr(cond); });
            })));
            renderPaper(); markDirty(); toast("Погода обновлена", "good"); break;
        }
        case "fill-lorem": {
            LIVE.pages.forEach(p => ["top","left","right","bottom"].forEach(z => p[z].forEach(b => {
                if (b.type === "article" || b.type === "editorial"){ b.text = lorem(num(Math.random() > .5 ? 3 : 2, 3)); }
                if (b.type === "breaking") (b.items || []).forEach(it => it.text = lorem(1));
                if (b.type === "letters") (b.items || []).forEach(it => it.text = lorem(1));
            })));
            renderPaper(); renderPanel(); markDirty();
            toast("Тексты заполнены", "good"); break;
        }
        case "help": { showHelp(); break; }
        case "png-current": { exportPNG([LIVE.activePage]); break; }
        case "png-all": { exportPNG(LIVE.pages.map((_, i) => i)); break; }
        case "pdf": { exportPDF(); break; }
        case "print": { window.print(); break; }
        case "save-json": { saveProject(); break; }
        case "load-json": { $("loadProject").click(); break; }
        case "export-html": { exportHTML(); break; }
        case "reset": {
            if (!confirmBox("Сбросить весь выпуск к образцу?")) break;
            LIVE = clone(DEFAULTS);
            UI.open = {}; UI.tab = "issue";
            renderPaper(); renderPanel(); saveNow(); pushHistory();
            toast("Сброшено", "good"); break;
        }
        case "tpl": { applyTemplate(btn.dataset.tpl); break; }
    }
}

function findFieldProto(path){
    const keys = String(path).split(".");
    const bi = Number(keys[3]);
    const blk = LIVE.pages[Number(keys[1])] && LIVE.pages[Number(keys[1])][keys[2]] && LIVE.pages[Number(keys[1])][keys[2]][bi];
    if (!blk) return null;
    const schema = SCHEMAS[blk.type] || [];
    const field = schema.find(f => f.k === keys[4]);
    return field && field.proto ? field.proto : null;
}
function wrapSelection(ta, md, prefixMode){
    const start = ta.selectionStart, end = ta.selectionEnd;
    const val = ta.value;
    let sel = val.slice(start, end);
    if (prefixMode){
        const lineStart = val.lastIndexOf("\n", start - 1) + 1;
        const newVal = val.slice(0, lineStart) + md + val.slice(lineStart);
        ta.value = newVal;
        ta.selectionStart = ta.selectionEnd = end + md.length;
    } else {
        const open = md.replace(/\}$/, "}").replace("{{}}", "{{");
        const isWrapPair = md === "{{}}";
        const before = isWrapPair ? "{{" : md;
        const after = isWrapPair ? "}}" : md;
        if (!sel) sel = md === "^^" ? "сноска" : (md === "==" ? "важно" : "текст");
        const newVal = val.slice(0, start) + before + sel + after + val.slice(end);
        ta.value = newVal;
        ta.selectionStart = start + before.length;
        ta.selectionEnd = ta.selectionStart + sel.length;
    }
    ta.focus();
}
function gotoPage(i){
    LIVE.activePage = clamp(i, 0, LIVE.pages.length - 1);
    renderPaper();
    const el = qs('.page[data-page="' + LIVE.activePage + '"]');
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior:"smooth", block:"start" });
    if (UI.tab === "blocks" || UI.tab === "pages") renderPanel();
    updatePageChip();
}
/* ==========================================================================
   12. ШАБЛОНЫ И ГЕНЕРАТОРЫ ТЕКСТА
   ========================================================================== */
const LOREM_SUBJ = ["флагман «ASPER»","экипаж глубоководного аппарата","гидроакустическая группа","ремонтная бригада дока №4","экспедиция «Тихий горизонт»","вахтенный расчёт","медицинский отсек","навигационная служба","группа связи","старшина Баркас"];
const LOREM_VERB = ["завершила","продолжила","приостановила","взяла под контроль","доложила о завершении","начала подготовку к","взяла курс на","провела испытания"];
const LOREM_OBJ = ["погружение на предельную глубину","ремонт стыков обшивки","прокладку резервного кабеля","смену баллонов высокого давления","проверку шлюзовых камер","юстировку гидрофонов","разгрузку трюма №2","эвакуацию с полигона"];
const LOREM_TAIL = ["по данным вахтенного журнала","сообщает корреспондент «Глубинного курьера»","об этом говорится в сводке штаба","по уточнённым данным на 18:00","как стало известно редакции","по предварительной оценке инженеров"];
function lorem(paragraphs){
    const rnd = arr => arr[Math.floor(Math.random() * arr.length)];
    const sent = () => {
        const tpl = Math.random();
        if (tpl < .35) return rnd(LOREM_SUBJ) + " " + rnd(LOREM_VERB) + " " + rnd(LOREM_OBJ) + ", " + rnd(LOREM_TAIL) + ".";
        if (tpl < .6)  return "По словам специалистов, " + rnd(LOREM_OBJ) + " займёт " + (2 + Math.floor(Math.random() * 30)) + " часов, " + rnd(LOREM_TAIL) + ".";
        if (tpl < .8)  return "**" + rnd(LOREM_SUBJ) + "** " + rnd(LOREM_VERB) + " работу в штатном режиме: " + rnd(LOREM_TAIL) + ".";
        return "На глубине " + (500 + Math.floor(Math.random() * 10500)) + " метров " + rnd(LOREM_SUBJ) + " " + rnd(LOREM_VERB) + " " + rnd(LOREM_OBJ) + ".";
    };
    const out = [];
    for (let p = 0; p < (paragraphs || 3); p++){
        const s = [];
        const n = 2 + Math.floor(Math.random() * 3);
        for (let i = 0; i < n; i++) s.push(sent());
        out.push(s.join(" "));
    }
    return out.join("\n\n");
}

function templatePage(kind, n){
    const p = emptyPage(kind === "first" ? "Первая полоса" : "Полоса " + n);
    if (kind === "first"){
        p.masthead = "full"; p.leftWidth = 62;
        p.left = [
            leadArticle({
                kicker:"Срочно · Гидросфера",
                title:"Флагман «ASPER» вошёл в разлом Марианской впадины",
                deck:"Экипаж сообщает о стабильной связи с базой: операция «Тихий горизонт» перешла в финальную фазу.",
                byline:"Собственный корреспондент", dateline:"БОРТ ФЛАГМАНА, 11 сентября",
                text:"В 04:12 по бортовому времени тяжёлый крейсер «ASPER» миновал кромку шельфа и начал спуск **вдоль южной стенки разлома**. Глубина погружения составила {{10 984 метра}}, давление на корпус — 1 120 атмосфер.\n\nКомандир корабля капитан 1-го ранга И. Ветров подтвердил, что все системы работают штатно: «Экипаж прошёл четырнадцать недель подготовки. Мы знаем этот маршрут так же хорошо, как коридоры родной базы».\n\n- Гидроакустики зафиксировали аномалию на горизонте 40 миль\n- Группа связи установила резервный канал через буй-ретранслятор\n- Медицинский отсек переведён в режим повышенной готовности",
                pullquote:"Мы знаем этот маршрут так же хорошо, как коридоры родной базы",
                pqAttr:"капитан 1-го ранга И. Ветров", dropcap:true, cols:2, endmark:true,
                jump:"Продолжение на полосе 2"
            }),
            dividerBlock(),
            article({ kicker:"Порт", title:"Док №4 принял первую партию груза",
                text:"Ремонтная бригада завершила герметизацию стыков на двое суток раньше графика. По словам инженера-механика Л. Сафиной, запас прочности швов составил **118 процентов** от расчётного.",
                byline:"Отдел новостей порта", cols:2, dropcap:false }),
            statsBlock()
        ];
        p.right = [ weatherBlock(), breakingBlock(), tocBlock(), editorialBlock() ];
        p.bottom = [ adBlock(), colophonBlock() ];
        return p;
    }
    // ---- вторая и последующие полосы ----
    p.masthead = "mini"; p.leftWidth = 58;
    p.top = [ sectionBlock({ text:"Продолжение темы номера", style:"banner" }) ];
    p.left = [
        leadArticle({ kicker:"Репортаж", title:"Четырнадцать недель на дне",
            deck:"Как готовили экипаж к спуску в разлом — репортаж из учебного бассейна-гипербара.",
            byline:"А. С. Дроздов", text:lorem(4), cols:2, dropcap:true, endmark:true }),
        article({ kicker:"Техника", title:"Что держит корпус на глубине", text:lorem(2), cols:1 }),
        tableBlock({ title:"Сводная таблица рейдов", headers:["Корабль","Рейсов","Глубина, м","Очки"],
            rows:[["«ASPER»","12","10 984","27"],["«Нереида»","9","7 420","21"],["«Глубинный дозор»","11","6 180","18"],["«Силур»","7","3 950","9"]],
            numCols:[1,2,3], stressRow:0, note:"Данные навигационной службы на 12 сентября." })
    ];
    p.right = [
        briefsBlock(),
        profileBlock(),
        wordsearchBlock(),
        classifiedsBlock(),
        lettersBlock(),
        comicBlock()
    ];
    p.bottom = [ couponBlock(), horoscopeBlock(), sudokuBlock(), colophonBlock() ];
    return p;
}

const TEMPLATES = {
    standard: () => {
        const s = clone(DEFAULTS);
        s.pages = [ templatePage("first", 1), templatePage("second", 2) ];
        s.look.theme = "classic";
        return s;
    },
    storm: () => {
        const s = clone(DEFAULTS);
        const th = THEMES.navy;
        s.look.theme = "navy"; s.look.ink = th.ink; s.look.paperColor = th.paper; s.look.accent = th.accent;
        s.type.headFont = th.head; s.type.bodyFont = th.body;
        s.meta.title = "«ШТОРМОВОЙ ЛИСТОК»";
        s.meta.subtitle = "Экстренный выпуск гидрометеослужбы флота";
        s.meta.leftNote = "Штормовое предупреждение";
        s.meta.rightNote = "Действует до 06:00";
        const p = emptyPage("Экстренная полоса");
        p.masthead = "full"; p.leftWidth = 66;
        p.left = [
            leadArticle({ kicker:"Предупреждение", title:"Шторм 8 баллов надвигается на полигон «Северный»",
                deck:"Всем судам III класса приказано уйти на маршрут «Б» до наступления темноты.",
                byline:"Гидрометеослужба", dateline:"ПОЛИГОН «СЕВЕРНЫЙ», 12 сентября",
                text:lorem(3), cols:2, dropcap:true, endmark:true }),
            weatherBlock({ rows:[
                { place:"Полигон «Северный»", icon:"⚠", temp:"−4°", note:"шторм 8 баллов" },
                { place:"Кромка ледника К-12", icon:"❄", temp:"−11°", note:"снежные заряды" },
                { place:"Район Абиссаль-7", icon:"◍", temp:"−2°", note:"течение 5 узлов" }
            ], note:"Запрет выхода в море для маломерных судов." }),
            timelineBlock()
        ];
        p.right = [ breakingBlock(), pollBlock({ title:"Готовность экипажей", rows:[
            { label:"К выходу готовы", value:44 }, { label:"Требуется ремонт", value:31 }, { label:"В резерве", value:25 } ], accent:true }), scheduleBlock() ];
        p.bottom = [ adBlock({ head:"Спасательные жилеты «Морж»", text:"Проверка и переоснащение за один заход.", contact:"док №2" }) ];
        s.pages = [p];
        return s;
    },
    gala: () => {
        const s = clone(DEFAULTS);
        const th = THEMES.vintage;
        s.look.theme = "vintage"; s.look.ink = th.ink; s.look.paperColor = th.paper; s.look.accent = th.accent;
        s.type.headFont = th.head; s.type.bodyFont = th.body; s.type.titleSize = th.title;
        s.look.aging = 35; s.look.paper = "rough"; s.look.paperOpacity = 30;
        s.meta.title = "«ПАРАДНЫЙ КУРЬЕР»";
        s.meta.subtitle = "Торжественный выпуск в честь 428-летия издания";
        s.meta.ornament = "";
        s.pages = [ templatePage("first", 1), templatePage("second", 2), templatePage("second", 3) ];
        s.pages[2].top = [ sectionBlock({ text:"Архив и память", style:"invert" }) ];
        s.pages[2].left = [ quoteBlock(), leadArticle({ kicker:"Архив", title:"Первый номер вышел без фотографий", text:lorem(4), cols:2, dropcap:true }) ];
        s.pages[2].right = [ profileBlock({ name:"А. С. Дроздов", role:"главный редактор" }), sudokuBlock(), horoscopeBlock() ];
        s.pages[2].bottom = [ couponBlock() ];
        return s;
    }
};
function applyTemplate(id){
    const f = TEMPLATES[id];
    if (!f) return;
    if (!confirmBox("Заменить весь выпуск шаблоном?")) return;
    pushHistory();
    LIVE = f();
    LIVE.activePage = 0; UI.open = {}; UI.tab = "issue";
    renderPaper(); renderPanel(); saveNow(); pushHistory();
    toast("Шаблон применён", "good");
}

/* ==========================================================================
   13. ЭКСПОРТ
   ========================================================================== */
let _cssCache = null;
async function collectCss(){
    if (_cssCache) return _cssCache;
    const links = $$('link[rel="stylesheet"]');
    const parts = await Promise.all(links.map(async link => {
        try {
            const resp = await fetch(link.href);
            if (resp.ok) return await resp.text();
        } catch { /* fallback below */ }
        return "";
    }));
    const inline = $$("style").map(s => s.textContent);
    _cssCache = parts.concat(inline).join("\n");
    return _cssCache;
}
async function pageToCanvas(pi, scale){
    const paper = $("paper");
    const pageEl = qs('.page[data-page="' + pi + '"]');
    if (!pageEl) throw new Error("Полоса не найдена");
    const prevZoom = paper.style.zoom;
    paper.style.zoom = "1";
    const w = Math.ceil(pageEl.offsetWidth), h = Math.ceil(pageEl.offsetHeight);
    const cloneEl = pageEl.cloneNode(true);
    cloneEl.querySelectorAll("img").forEach(el => {
        const s = el.getAttribute("src");
        if (s && !s.startsWith("data:")) el.src = assetGet(s);
    });
    cloneEl.style.width = w + "px";
    cloneEl.style.minHeight = "0px";
    cloneEl.style.height = h + "px";
    cloneEl.style.margin = "0";
    cloneEl.style.boxShadow = "none";
    $$(".resizer", cloneEl).forEach(r => r.remove());
    const vars = lookVars();
    Object.entries(vars).forEach(([k, v]) => cloneEl.style.setProperty(k, v));
    let filt = "";
    if (LIVE.look.sepia) filt += " sepia(.55) contrast(1.04) saturate(.85)";
    if (LIVE.look.gray) filt += " grayscale(1) contrast(1.06)";
    if (filt) cloneEl.style.filter = filt.trim();
    const bg = LIVE.look.paperColor || (THEMES[LIVE.look.theme] || THEMES.classic).paper;
    const css = await collectCss();
    // собираем XHTML-обёртку и сериализуем её как корректный XML (важно: <br> → <br/>)
    const wrap = document.createElement("div");
    wrap.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
    wrap.setAttribute("style", "width:" + w + "px;height:" + h + "px;margin:0;padding:0;background:" + bg);
    const styleEl = document.createElement("style");
    styleEl.textContent = css;
    wrap.appendChild(styleEl);
    wrap.appendChild(cloneEl);
    const inner = new XMLSerializer().serializeToString(wrap);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' +
        '<foreignObject x="0" y="0" width="' + w + '" height="' + h + '">' + inner + '</foreignObject></svg>';
    paper.style.zoom = prevZoom;
    const img = new Image();
    const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error("Не удалось отрисовать полосу")); img.src = url; });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
}
function b64ToBytes(b64){
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}
async function exportPNG(indices){
    const scale = num(LIVE.ui && LIVE.ui.exportScale, 2);
    toast("Готовим PNG…");
    try {
        for (const pi of indices){
            const canvas = await pageToCanvas(pi, scale);
            const blob = await new Promise(res => canvas.toBlob(res, "image/png"));
            downloadBlob(blob, fileName("png", pi, indices.length));
            if (indices.length > 1) await new Promise(r => setTimeout(r, 600));
        }
        toast("PNG готов" + (indices.length > 1 ? " (" + indices.length + " файла)" : ""), "good");
    } catch (err){
        console.error(err);
        toast("Ошибка экспорта PNG", "bad");
    }
}
function fileName(ext, pi, total){
    const issue = LIVE.meta.issue || "issue";
    const base = "Глубинный курьер №" + issue;
    if (ext === "png" && total > 1) return base + " — полоса " + (pi + 1) + ".png";
    if (ext === "png") return base + " — полоса " + (pi + 1) + ".png";
    return base + ".pdf";
}
/* ---- минималистичный PDF (без внешних библиотек) ---- */
function buildPdf(pages){
    const enc = new TextEncoder();
    const chunks = [];
    let len = 0;
    const push = d => { const u = (typeof d === "string") ? enc.encode(d) : d; chunks.push(u); len += u.length; };
    const offsets = [];
    const N = pages.length;
    const maxObj = 2 + N * 3;
    push("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");
    offsets[1] = len; push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
    const kids = pages.map((_, i) => (4 + i * 3) + " 0 R").join(" ");
    offsets[2] = len; push("2 0 obj\n<< /Type /Pages /Kids [" + kids + "] /Count " + N + " >>\nendobj\n");
    pages.forEach((p, i) => {
        const imgObj = 3 + i * 3, pageObj = 4 + i * 3, contObj = 5 + i * 3;
        const pw = +(p.w * 72 / (96 * p.scale)).toFixed(2);
        const ph = +(p.h * 72 / (96 * p.scale)).toFixed(2);
        offsets[imgObj] = len;
        push(imgObj + " 0 obj\n<< /Type /XObject /Subtype /Image /Width " + p.w + " /Height " + p.h +
             " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + p.bytes.length + " >>\nstream\n");
        push(p.bytes); push("\nendstream\nendobj\n");
        const content = "q\n" + pw + " 0 0 " + ph + " 0 0 cm\n/Im0 Do\nQ\n";
        offsets[contObj] = len;
        push(contObj + " 0 obj\n<< /Length " + content.length + " >>\nstream\n" + content + "endstream\nendobj\n");
        offsets[pageObj] = len;
        push(pageObj + " 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + pw + " " + ph + "] " +
             "/Resources << /XObject << /Im0 " + imgObj + " 0 R >> >> /Contents " + contObj + " 0 R >>\nendobj\n");
    });
    const startxref = len;
    push("xref\n0 " + (maxObj + 1) + "\n0000000000 65535 f \n");
    for (let i = 1; i <= maxObj; i++) push(String(offsets[i] || 0).padStart(10, "0") + " 00000 n \n");
    push("trailer\n<< /Size " + (maxObj + 1) + " /Root 1 0 R >>\nstartxref\n" + startxref + "\n%%EOF\n");
    let total = 0; chunks.forEach(c => total += c.length);
    const out = new Uint8Array(total);
    let off = 0;
    chunks.forEach(c => { out.set(c, off); off += c.length; });
    return out;
}
async function exportPDF(){
    const scale = num(LIVE.ui && LIVE.ui.exportScale, 2);
    toast("Собираем PDF…");
    try {
        const pages = [];
        for (let pi = 0; pi < LIVE.pages.length; pi++){
            const canvas = await pageToCanvas(pi, scale);
            pages.push({ bytes: b64ToBytes(canvas.toDataURL("image/jpeg", .92).split(",")[1]), w: canvas.width, h: canvas.height, scale });
        }
        const bytes = buildPdf(pages);
        downloadBlob(new Blob([bytes], { type:"application/pdf" }), fileName("pdf", 0, 1));
        toast("PDF готов (" + LIVE.pages.length + " пол.)", "good");
    } catch (err){
        console.error(err);
        toast("Ошибка экспорта PDF", "bad");
    }
}
function saveProject(){
    downloadText(JSON.stringify(LIVE, null, 2), "Газета — выпуск " + (LIVE.meta.issue || "б/н") + ".json", "application/json");
}
async function exportHTML(){
    const css = await collectCss();
    const stateScript = '<script>window.PRELOAD_STATE=' + JSON.stringify(LIVE) + ';<\/script>';
    const assetsScript = '<script>window.__ASSETS=' + JSON.stringify(ASSETS) + ';<\/script>';
    const styleInline = '<style>' + css + '</style>';
    const html = document.documentElement.outerHTML;
    const out = html
        .replace(/<link[^>]*rel="stylesheet"[^>]*>/g, styleInline)
        .replace('</head>', assetsScript + stateScript + '</head>');
    downloadText(out, "Газета — выпуск " + (LIVE.meta.issue || "б/н") + ".html", "text/html;charset=utf-8");
    toast("HTML сохранён — файл открывается как готовый редактор с этим выпуском", "good");
}

/* ==========================================================================
   14. ТИПОГРАФ, ПРОВЕРКА НОМЕРА, СПРАВКА
   ========================================================================== */
const SHORT_WORDS = ["в","во","на","за","к","ко","с","со","о","об","от","по","до","из","и","а","но","не","ни","у","же","ли","бы","для","при","над","под"];
function typographText(s){
    if (!s || typeof s !== "string") return s;
    var t = s;
    t = t.replace(/(^|[\s(\[{«„"\-—])(["'])([^"'\n]{1,140})\2/g, "$1«$3»");     // кавычки-ёлочки
    t = t.replace(/(?<=\s)--?(?=\s)|--+/g, "—");                                 // длинное тире
    t = t.replace(/(\d)\s?[-–]\s?(\d)/g, "$1–$2");                               // диапазоны чисел
    t = t.replace(/\s+([,.;:!?%])/g, "$1");                                      // пробел перед знаком
    t = t.replace(/([.,;:!?])(?=[А-Яа-яЁёA-Za-z«(])/g, "$1 ");                   // пробел после знака
    t = t.replace(/\.{3,}/g, "…");
    t = t.replace(/[ \t]{2,}/g, " ");
    var re = new RegExp("(^|[\\s(«\\u00a0])(" + SHORT_WORDS.join("|") + ") ", "gmi");
    t = t.replace(re, "$1$2\u00a0");
    t = t.replace(/(№|§)\s*(\d)/g, "$1\u00a0$2");
    return t;
}
const TYPO_FIELDS = {
    article:["deck","text","pullquote","jump"], editorial:["text"], quote:["text","author"],
    ad:["text","head"], coupon:["text"], profile:["facts"], weather:["note"], poll:["note"],
    toc:["title"], colophon:["lines","address","print","note"], comic:["title"], letters:["title"],
    schedule:["title"], stats:["title"], briefs:["title"], section:["text"], classifieds:["title"], breaking:["title"]
};
const TYPO_ITEMS = {
    breaking:["title","text"], letters:["text"], classifieds:["text"], briefs:["text"],
    timeline:["text"], schedule:["what"], stats:["label"], poll:["label"], horoscope:["text"],
    comic:["cap"], weather:["place","note"], toc:["text"], letters2:["city"]
};
function typographBlock(b){
    (TYPO_FIELDS[b.type] || []).forEach(k => { if (typeof b[k] === "string") b[k] = typographText(b[k]); });
    const itemFields = TYPO_ITEMS[b.type];
    if (!itemFields) return;
    const collect = [];
    ["items","rows","panels"].forEach(listKey => { if (Array.isArray(b[listKey])) b[listKey].forEach(it => collect.push(it)); });
    collect.forEach(it => itemFields.forEach(k => { if (typeof it[k] === "string") it[k] = typographText(it[k]); }));
}
function typographAll(){
    LIVE.pages.forEach(p => ["top","left","right","bottom"].forEach(z => (p[z] || []).forEach(typographBlock)));
}

function hasImage(b){ return (b.images || []).some(i => i && i.src) || !!b.photo || !!b.portrait; }
function auditIssue(){
    const problems = [], good = [];
    const m = LIVE.meta;
    if (!String(m.title || "").trim()) problems.push(["Шапка: пустое название газеты", "Вкладка «Выпуск» → Шапка номера."]);
    if (!String(m.issue || "").trim()) problems.push(["Шапка: не указан номер выпуска", "Любая уважающая себя газета имеет номер."]);
    if (!String(m.date || "").trim()) problems.push(["Шапка: не указана дата", "Вкладка «Выпуск» → Выходные данные."]);
    if (!p_header()) problems.push(["Ни на одной полосе нет полной шапки", "Первая полоса обычно несёт полную шапку издания."]);
    function p_header(){ return LIVE.pages.some(p => p.masthead === "full"); }
    let textWords = 0;
    LIVE.pages.forEach((p, pi) => {
        const list = [].concat(p.top || [], p.left || [], p.right || [], p.bottom || []);
        const title = "Полоса " + (pi + 1);
        if (!list.length){ problems.push([title + " пуста", "Добавьте блоки на вкладке «Блоки»."]); return; }
        if (!list.some(hasImage)) problems.push([title + ": нет ни одной фотографии", "Газетная полоса без картинок выглядит сухо."]);
        if (!list.some(b => ["article","editorial","breaking","briefs"].includes(b.type)))
            problems.push([title + ": нет ни одного текстового материала", "Добавьте статью, колонку или новости."]);
        list.forEach(b => {
            if (b.type === "article"){
                const t = String(b.title || "").trim();
                if (!t) problems.push([title + ": статья без заголовка", "Любой материал должен иметь заголовок."]);
                else if (t.length > 95) problems.push([title + ": слишком длинный заголовок (" + t.length + " знаков)", "«" + t.slice(0, 46) + "…» — заголовки в 3–4 строки не читаются."]);
                if (!String(b.text || "").trim()) problems.push([title + ": пустой текст статьи «" + t.slice(0, 34) + "»", "Заполните материал или удалите блок."]);
                else textWords += String(b.text).trim().split(/\s+/).length;
                if (b.variant === "lead" && !b.pullquote) good.push([title + ": у главного материала нет выносной цитаты", "Это не ошибка, но цитата украшает первую полосу."]);
                (b.images || []).forEach((im, i) => { if (im.src && !String(im.caption || "").trim())
                    problems.push([title + ": фото №" + (i + 1) + " в «" + t.slice(0, 26) + "» без подписи", "Подпись под фотографией — обязательный элемент вёрстки."]); });
            }
            if (b.type === "photo" && (b.images || []).some(im => im.src && !String(im.caption || "").trim()))
                problems.push([title + ": фотоблок без подписей", "Заполните подписи и источники кадров."]);
            if (b.type === "wordsearch" && !(b.grid && b.grid.length)) problems.push([title + ": поле «найди слова» не сгенерировано", "Нажмите «Сгенерировать заново» в карточке блока."]);
            if (b.type === "sudoku" && (b.puzzle || "").length !== 81) problems.push([title + ": судоку не сгенерировано", "Нажмите «Сгенерировать заново»."]);
            if (b.type === "classifieds" && !(b.items || []).length) problems.push([title + ": блок объявлений пуст", "Добавьте хотя бы одно объявление."]);
        });
        if (list.length > 14) good.push([title + ": очень много блоков (" + list.length + ")", "Возможно, часть стоит перенести на другую полосу."]);
        if ((p.left || []).length > 10) good.push([title + ": левая колонка перегружена (" + (p.left || []).length + " блоков)", "Проверьте, не «уехала» ли полоса вниз."]);
    });
    if (textWords < 200) good.push(["В номере мало текста (" + textWords + " слов)", "Полосе нужен объём — 800+ слов на полосу."]);
    if (!LIVE.pages.some(p => [].concat(p.left || [], p.right || []).some(b => b.type === "article" && b.variant === "lead")))
        good.push(["Нет ни одного главного материала", "Блок «Статья» → вид «главная (лид)»."]);
    return { problems, good };
}
function showModal(title, html){
    const host = $("modalHost");
    host.innerHTML = '<div class="modal-back" data-close="1"><div class="modal"><header><h3>' + escapeHtml(title) +
        '</h3><button class="btn btn-sm" data-close="1">✕</button></header><div class="mbody">' + html + '</div></div></div>';
    host.onclick = e => { if (e.target.dataset && e.target.dataset.close) host.innerHTML = ""; };
    document.addEventListener("keydown", function esc(ev){ if (ev.key === "Escape"){ host.innerHTML = ""; document.removeEventListener("keydown", esc); } });
}
function showAudit(){
    const { problems, good } = auditIssue();
    const s = computeStats();
    const list = (arr, cls, icon) => arr.length ? '<ul style="margin:6px 0 14px;padding-left:18px;line-height:1.55">' +
        arr.map(([t, hint]) => '<li style="margin-bottom:6px"><b>' + escapeHtml(t) + '</b><br><span class="muted">' + escapeHtml(hint) + '</span></li>').join("") + '</ul>'
        : '<div class="muted" style="margin-bottom:12px">— ничего —</div>';
    showModal("Проверка номера", 
        '<div class="muted" style="margin-bottom:10px">Полос: <b>' + s.pages + '</b> · блоков: <b>' + s.blocks + '</b> · слов: <b>' + s.words + '</b> · фото: <b>' + s.photos + '</b> · время чтения ≈ <b>' + s.minutes + '</b> мин.</div>' +
        '<h4 class="group">' + (problems.length ? "Требует внимания (" + problems.length + ")" : "Ошибок не найдено") + '</h4>' +
        (problems.length ? list(problems) : '<div class="tip tip-green">Номер собран аккуратно — можно отдавать в печать.</div>') +
        '<h4 class="group">Советы редактора (' + good.length + ')</h4>' + list(good));
}
function runTypograph(target){
    if (target){
        const ta = $(target);
        if (ta){ ta.value = typographText(ta.value); ta.dispatchEvent(new Event("input", { bubbles:true })); toast("Типограф применён к полю", "good"); }
        return;
    }
    pushHistory();
    typographAll();
    renderPaper(); renderPanel(); markDirty();
    toast("Типограф прошёл по всему номеру", "good");
}
function showHelp(){
    const host = $("modalHost");
    const rows = [
        ["Ctrl + Z", "отменить"], ["Ctrl + Shift + Z", "повторить"],
        ["Ctrl + S", "экспорт PNG текущей полосы"], ["Ctrl + P", "печать"],
        ["Ctrl + B", "скрыть/показать панель"], ["Ctrl + 0", "вписать полосу по ширине"],
        ["Ctrl + «+» / «−»", "масштаб"], ["PgUp / PgDn", "предыдущая / следующая полоса"],
        ["Ctrl + V", "вставить картинку из буфера"], ["Ctrl + D", "дублировать выделенный блок"],
        ["Del", "удалить выделенный блок"], ["F1", "эта подсказка"],
        ["Двойной клик по полосе", "открыть блок в панели"]
    ];
    host.innerHTML = '<div class="modal-back" data-close="1"><div class="modal"><header><h3>Горячие клавиши и советы</h3>' +
        '<button class="btn btn-sm" data-close="1">✕</button></header><div class="mbody">' +
        '<div class="shortcuts">' + rows.map(([k, v]) => '<span class="kbd">' + escapeHtml(k) + '</span><span>' + escapeHtml(v) + '</span>').join("") + '</div>' +
        '<h4 class="group">Как собрать номер</h4>' +
        '<div class="muted" style="line-height:1.6">1. Вкладка <b>Выпуск</b> — шапка и выходные данные.<br>' +
        '2. Вкладка <b>Блоки</b> — добавьте статьи, фото, погоду, таблицы, объявления, кроссворд и прочее; карточки перетаскиваются между колонками.<br>' +
        '3. Вкладка <b>Шрифты</b> — гарнитуры и размеры, <b>Оформление</b> — бумага, темы, старение, водяной знак.<br>' +
        '4. Вкладка <b>Экспорт</b> — PNG, PDF, HTML, JSON или печать.</div>' +
        '<div class="tip tip-blue" style="margin-top:12px">Фотографии: перетащите файл на нужное место полосы либо нажмите Ctrl+V — картинка встанет в блок под курсором.</div>' +
        '</div></div></div>';
    host.querySelector("[data-close]").onclick = () => { host.innerHTML = ""; };
    host.addEventListener("click", function h(e){
        if (e.target.dataset && e.target.dataset.close){ host.innerHTML = ""; host.removeEventListener("click", h); }
    });
}
/* ==========================================================================
   15. ВЗАИМОДЕЙСТВИЕ С ПОЛОСОЙ
   ========================================================================== */
let hoverBlock = null;

function bindPaper(){
    const paper = $("paper");

    /* выбор блока кликом */
    paper.addEventListener("click", e => {
        const slot = e.target.closest(".blk-slot");
        if (slot){ selectBlock(slot.dataset.blkId); }
        const r = e.target.closest(".resizer");
        if (e.detail === 2 && r){
            LIVE.pages[Number(r.dataset.page)].leftWidth = 60;
            scheduleRender(); markDirty();
        }
    });

    paper.addEventListener("mousemove", e => {
        const slot = e.target.closest(".blk-slot");
        hoverBlock = slot ? slot.dataset.blkId : null;
    });

    /* перетаскивание картинок */
    paper.addEventListener("dragover", e => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; });
    paper.addEventListener("drop", async e => {
        e.preventDefault();
        const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []).filter(f => f.type.startsWith("image/"));
        if (!files.length) return;
        const slot = e.target.closest(".blk-slot");
        const target = slot ? findBlock(slot.dataset.blkId) : null;
        const srcs = [];
        for (const f of files) srcs.push(await fileToDataUrl(f));
        putImages(target ? target.block : null, srcs);
    });

    /* изменение ширины колонок */
    let rz = null;
    const pointX = e => (e.touches ? e.touches[0].clientX : e.clientX);
    paper.addEventListener("mousedown", e => {
        const r = e.target.closest(".resizer");
        if (!r) return;
        rz = { page: Number(r.dataset.page), cols: r.parentElement,
               left: r.parentElement.querySelector(".col-left"), right: r.parentElement.querySelector(".col-right") };
        r.classList.add("active");
        document.body.style.cursor = "col-resize";
        e.preventDefault();
    });
    paper.addEventListener("touchstart", e => {
        const r = e.target.closest(".resizer");
        if (!r) return;
        rz = { page: Number(r.dataset.page), cols: r.parentElement,
               left: r.parentElement.querySelector(".col-left"), right: r.parentElement.querySelector(".col-right") };
        e.preventDefault();
    }, { passive:false });
    document.addEventListener("mousemove", e => moveResizer(e, pointX(e)));
    document.addEventListener("touchmove", e => moveResizer(e, pointX(e)), { passive:false });
    document.addEventListener("mouseup", endResizer);
    document.addEventListener("touchend", endResizer);

    function moveResizer(e, x){
        if (!rz) return;
        const rect = rz.cols.getBoundingClientRect();
        if (!rect.width) return;
        const pct = clamp(((x - rect.left) / rect.width) * 100, 20, 80);
        LIVE.pages[rz.page].leftWidth = Math.round(pct * 10) / 10;
        rz.left.style.flex = "0 0 calc(" + pct + "% - 5px)";
        rz.right.style.flex = "0 0 calc(" + (100 - pct) + "% - 5px)";
        e.preventDefault();
    }
    function endResizer(){
        if (!rz) return;
        $$(".resizer").forEach(r => r.classList.remove("active"));
        document.body.style.cursor = "";
        rz = null;
        markDirty();
        if (UI.tab === "pages") renderPanel();
    }

    /* вставка картинки из буфера */
    document.addEventListener("paste", async e => {
        const items = e.clipboardData ? Array.from(e.clipboardData.items) : [];
        const imgs = items.filter(it => it.type && it.type.startsWith("image/"));
        if (!imgs.length) return;
        const file = imgs[0].getAsFile();
        if (!file) return;
        const src = await fileToDataUrl(file);
        const target = hoverBlock ? findBlock(hoverBlock) : null;
        putImages(target ? target.block : null, [src]);
        e.preventDefault();
    });
}
function putImages(block, srcs){
    srcs = srcs.map(assetAdd);
    if (!block){
        const page = pageOf(LIVE.activePage);
        const pb = photoBlock({ images: srcs.map(s => ({ src: s, caption:"", credit:"", pos:"50% 50%" })) });
        page.left.push(pb);
        UI.open[pb.id] = true;
        renderPaper(); renderPanel(); markDirty();
        toast("Создан новый фотоблок", "good");
        return;
    }
    const t = block.type;
    if (t === "article" || t === "photo"){
        block.images = block.images || [];
        srcs.forEach(s => block.images.push({ src: s, caption:"", credit:"", pos:"50% 50%" }));
    } else if (t === "editorial"){
        block.portrait = srcs[0];
    } else if (t === "profile"){
        block.photo = srcs[0];
    } else if (t === "comic"){
        block.panels = block.panels || [];
        srcs.forEach((s, i) => {
            const empty = block.panels.findIndex(p => !p.img);
            if (empty >= 0) block.panels[empty].img = s;
            else block.panels.push({ img: s, cap:"" });
        });
    } else if (t === "ad"){
        block.text = block.text + (block.text ? " " : "") + "[иллюстрация не поддерживается]";
        toast("В этот блок картинку положить нельзя — выберите статью или фотоблок", "bad");
        return;
    } else {
        const page = pageOf(LIVE.activePage);
        const pb = photoBlock({ images: srcs.map(s => ({ src: s, caption:"", credit:"", pos:"50% 50%" })) });
        const found = findBlock(block.id);
        const list = found ? found.list : page.left;
        const idx = found ? found.index + 1 : list.length;
        list.splice(idx, 0, pb);
        UI.open[pb.id] = true;
        renderPaper(); renderPanel(); markDirty();
        toast("Фото добавлено рядом с блоком", "good");
        return;
    }
    renderPaper(); renderPanel(); markDirty();
    toast("Фото добавлено", "good");
}

/* ==========================================================================
   16. МАСШТАБ, ПАНЕЛЬ, КЛАВИШИ
   ========================================================================== */
function applyZoom(){
    $("paper").style.zoom = num(LIVE.look.zoom, 1);
    updatePageChip();
}
function setZoom(z){
    LIVE.look.zoom = clamp(Number(z), .2, 2);
    applyZoom(); markDirty();
}
function zoomFit(){
    const stage = $("stage");
    const avail = (stage.clientWidth || 900) - 48;
    setZoom(clamp(avail / num(LIVE.look.pageWidth, 900), .2, 1));
    toast("Масштаб: " + Math.round(LIVE.look.zoom * 100) + "%");
}

function bindTopbar(){
    $("undoBtn").onclick = undo;
    $("redoBtn").onclick = redo;
    $("prevPage").onclick = () => gotoPage(LIVE.activePage - 1);
    $("nextPage").onclick = () => gotoPage(LIVE.activePage + 1);
    $("addPageTop").onclick = () => { LIVE.pages.push(emptyPage("Полоса " + (LIVE.pages.length + 1))); LIVE.activePage = LIVE.pages.length - 1; renderPaper(); renderPanel(); markDirty(); };
    $("zoomIn").onclick = () => setZoom(num(LIVE.look.zoom, 1) + .1);
    $("zoomOut").onclick = () => setZoom(num(LIVE.look.zoom, 1) - .1);
    $("zoomFit").onclick = zoomFit;
    $("viewToggle").onclick = () => { LIVE.look.spread = !LIVE.look.spread; applyPaperVars(); renderPanel(); markDirty(); };
    $("darkToggle").onclick = () => {
        const cur = document.documentElement.getAttribute("data-theme");
        const next = cur === "dark" ? "light" : "dark";
        if (window.WolframiumTheme) window.WolframiumTheme.apply(window.WolframiumTheme.get().family, next);
        else document.documentElement.setAttribute("data-theme", next);
        updatePageChip();
    };
    $("auditBtn").onclick = showAudit;
    $("helpBtn").onclick = showHelp;
    $("quickPNG").onclick = () => exportPNG([LIVE.activePage]);
    $("quickPDF").onclick = exportPDF;
    $("printBtn").onclick = () => window.print();
    $("hidePanel").onclick = () => { document.body.classList.add("panel-hidden"); $("showPanel").hidden = false; };
    $("showPanel").onclick = () => { document.body.classList.remove("panel-hidden"); $("showPanel").hidden = true; };
    $("panelTitle").onclick = () => showHelp();
}
function bindTabs(){
    $("tabs").addEventListener("click", e => {
        const btn = e.target.closest(".tab");
        if (!btn) return;
        UI.tab = btn.dataset.tab;
        $$(".tab", $("tabs")).forEach(b => b.classList.toggle("active", b === btn));
        $$(".tabpage", $("panelBody")).forEach(tp => tp.classList.toggle("active", tp.dataset.tab === UI.tab));
        renderPanel();
    });
}
function bindPanelResize(){
    let dragging = false;
    const start = e => { dragging = true; e.preventDefault(); };
    const move = e => {
        if (!dragging) return;
        const w = clamp(window.innerWidth - e.clientX - 14, 320, 760);
        $("panel").style.flexBasis = w + "px";
        $("panel").style.width = w + "px";
    };
    const stop = () => { dragging = false; };
    $("panelResizer").addEventListener("mousedown", start);
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", stop);
}
function bindKeys(){
    document.addEventListener("keydown", e => {
        const ctrl = e.ctrlKey || e.metaKey;
        const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName || "");
        if (ctrl && e.key.toLowerCase() === "z"){ e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
        if (ctrl && e.key.toLowerCase() === "y"){ e.preventDefault(); redo(); return; }
        if (ctrl && e.key.toLowerCase() === "s"){ e.preventDefault(); exportPNG([LIVE.activePage]); return; }
        if (ctrl && e.key.toLowerCase() === "p"){ e.preventDefault(); window.print(); return; }
        if (ctrl && e.key.toLowerCase() === "b"){ e.preventDefault(); $("hidePanel").click(); return; }
        if (ctrl && (e.key === "0")){ e.preventDefault(); zoomFit(); return; }
        if (ctrl && (e.key === "+" || e.key === "=")){ e.preventDefault(); setZoom(num(LIVE.look.zoom, 1) + .1); return; }
        if (ctrl && e.key === "-"){ e.preventDefault(); setZoom(num(LIVE.look.zoom, 1) - .1); return; }
        if (e.key === "F1"){ e.preventDefault(); showHelp(); return; }
        if (ctrl && e.key.toLowerCase() === "d"){
            e.preventDefault();
            const slot = qs(".blk-slot.hot");
            if (slot) selectBlock(slot.dataset.blkId);
            const f = slot ? findBlock(slot.dataset.blkId) : null;
            if (f){ pushHistory(); f.list.splice(f.index + 1, 0, Object.assign(clone(f.block), { id: uid() })); renderPaper(); renderPanel(); markDirty(); toast("Блок продублирован"); }
            return;
        }
        if (e.key === "Tab" && !typing){ e.preventDefault(); $("hidePanel").click(); return; }
        if (typing) return;
        if (e.key === "PageUp"){ e.preventDefault(); gotoPage(LIVE.activePage - 1); return; }
        if (e.key === "PageDown"){ e.preventDefault(); gotoPage(LIVE.activePage + 1); return; }
        if (e.key === "Delete" || e.key === "Backspace"){
            const slot = document.querySelector(".blk-slot.hot");
            if (slot){ e.preventDefault(); const f = findBlock(slot.dataset.blkId); if (f) f.list.splice(f.index, 1), renderPaper(), renderPanel(), markDirty(); }
        }
    });
}
function bindProjectIO(){
    const input = document.createElement("input");
    input.type = "file"; input.id = "loadProject"; input.accept = "application/json,.json"; input.hidden = true;
    document.body.appendChild(input);
    input.addEventListener("change", e => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = ev => {
            try {
                LIVE = deepMerge(clone(DEFAULTS), migrateState(JSON.parse(ev.target.result)));
                UI.open = {}; UI.tab = "issue";
                renderPaper(); renderPanel(); applyZoom(); saveNow(); pushHistory();
                toast("Проект загружен", "good");
            } catch (err){ console.error(err); toast("Не удалось прочитать файл проекта", "bad"); }
        };
        reader.readAsText(file);
        e.target.value = "";
    });
}

/* ==========================================================================
   17. ЗАПУСК
   ========================================================================== */
(function init(){
    assetsLoad();
    const saved = loadState();
    LIVE = saved || clone(DEFAULTS);
    if (!LIVE.pages || !LIVE.pages.length) LIVE.pages = [emptyPage("Полоса 1")];
    if (!LIVE.ui) LIVE.ui = { exportScale: 2 };
    LIVE.activePage = clamp(num(LIVE.activePage, 0), 0, LIVE.pages.length - 1);
    /* Оформление интерфейса (светлое/тёмное) задаётся атрибутами data-theme-family / data-theme
       через assets/js/theme.js и сохраняется в localStorage независимо. */
    const sub = $("panelSub"); if (sub) sub.textContent = "ВМФ «ASPER» · " + BUILD;

    bindTabs(); bindTopbar(); bindPaper(); bindPanelResize(); bindKeys(); bindProjectIO();
    $("panelBody").addEventListener("input", onPanelInput);
    $("panelBody").addEventListener("change", onPanelInput);
    $("panelBody").addEventListener("click", onPanelClick);

    renderPaper();
    renderPanel();
    applyZoom();
    if (!saved) requestAnimationFrame(zoomFit);
    pushHistory();
    setSaved(true);

    /* P0-5: регистрация service worker */
    if ("serviceWorker" in navigator && window.isSecureContext){
        navigator.serviceWorker.register("./service-worker.js").catch(() => {});
    }

    window.addEventListener("beforeunload", saveNow);
    window.addEventListener("resize", () => { if (num(LIVE.look.zoom, 1) < 1) applyZoom(); });

    console.log("%cГЛУБИННЫЙ КУРЬЕР — редактор газеты " + BUILD, "font-weight:bold;font-size:14px");
})();
