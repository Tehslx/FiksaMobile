// Папки для записей.
//
// Папка здесь — виртуальная: файлы на диске не двигаются и не переименовываются,
// плеер лишь запоминает «эта запись лежит в такой-то папке». Поэтому раскладывать
// можно сколько угодно, не боясь сломать OBS, который пишет в свою директорию.
//
// Хранится в localStorage и отдельно для каждого аккаунта: пути к файлам
// принадлежат конкретной машине, поэтому в облачные настройки (они ходят между
// компьютерами) это не кладём. Запись состоит максимум в одной папке.
import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { dirOf, dirKey, fileOf, joinPath } from "./paths";
import { isHex, normalizeHex } from "./colors";

export const FOLDER_COLORS = [
  "#8b8b8b", "#ef5350", "#ff9800", "#f2c230", "#4caf50",
  "#26a69a", "#42a5f5", "#7e6cf0", "#ec6aa8",
];
export const MAX_FOLDER_NAME = 40;
export const MAX_CUSTOM_COLORS = 1;   // один «свой» цвет: новый заменяет прежний

// Виды списка помимо пользовательских папок.
export const VIEW_ALL = "all";
export const VIEW_NONE = "none";

const storeKey = (account) => `kw-folders:${account || "_"}`;
const EMPTY = { folders: [], map: {}, colors: [] };

// Раньше набор хранился под порядковым номером аккаунта. Забираем его, только если
// он на этом компьютере один: при нескольких не узнать, чей он.
function adoptNumbered(account) {
  if (!account || localStorage.getItem(storeKey(account))) return;
  const numbered = Object.keys(localStorage).filter((k) => /^kw-folders:\d+$/.test(k));
  if (numbered.length !== 1) return;
  localStorage.setItem(storeKey(account), localStorage.getItem(numbered[0]));
  localStorage.removeItem(numbered[0]);
}

function load(account) {
  try {
    adoptNumbered(account);
    const raw = JSON.parse(localStorage.getItem(storeKey(account)) || "null");
    if (!raw || !Array.isArray(raw.folders)) return EMPTY;
    const folders = raw.folders
      .filter((f) => f && typeof f.id === "string" && typeof f.name === "string")
      .map((f) => ({ id: f.id, name: f.name, color: isHex(f.color) ? f.color.toLowerCase() : FOLDER_COLORS[0] }));
    const ids = new Set(folders.map((f) => f.id));
    const map = {};
    for (const [p, id] of Object.entries(raw.map || {})) if (ids.has(id)) map[p] = id;
    // Свои цвета — только настоящие HEX, без повторов и без тех, что уже есть в наборе.
    const colors = (Array.isArray(raw.colors) ? raw.colors : []).map(normalizeHex)
      .filter((c, i, a) => c && a.indexOf(c) === i && !FOLDER_COLORS.includes(c)).slice(0, MAX_CUSTOM_COLORS);
    return { folders, map, colors };
  } catch {
    return EMPTY;
  }
}

function save(account, data) {
  try { localStorage.setItem(storeKey(account), JSON.stringify(data)); } catch {}
}

const newId = () => "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const clean = (name) => String(name || "").replace(/\s+/g, " ").trim().slice(0, MAX_FOLDER_NAME);

/**
 * @param {string|null} account  localKey аккаунта — у каждого свой набор папок
 * @param {Array<{path:string}>} recordings  текущий список (для счётчиков)
 */
export function useFolders(account, recordings) {
  const [data, setData] = useState(() => load(account));
  const accountRef = useRef(account);

  // Сменился аккаунт — подтягиваем его набор.
  useEffect(() => {
    if (accountRef.current === account) return;
    accountRef.current = account;
    setData(load(account));
  }, [account]);

  // Любая правка сразу пишется на диск; setData получает функцию, чтобы
  // подряд идущие правки не затирали друг друга.
  const update = useCallback((fn) => {
    setData((prev) => {
      const next = fn(prev);
      if (next !== prev) save(accountRef.current, next);
      return next;
    });
  }, []);

  /** Имя занято? (без учёта регистра; `exceptId` — сама переименовываемая папка) */
  const nameTaken = useCallback(
    (name, exceptId) => {
      const n = clean(name).toLowerCase();
      return data.folders.some((f) => f.id !== exceptId && f.name.toLowerCase() === n);
    },
    [data.folders]
  );

  const create = useCallback(
    (name, color) => {
      const n = clean(name);
      if (!n) return null;
      const id = newId();
      update((p) => ({
        ...p,
        folders: [...p.folders, { id, name: n, color: color || FOLDER_COLORS[p.folders.length % (FOLDER_COLORS.length - 1) + 1] }],
      }));
      return id;
    },
    [update]
  );

  const rename = useCallback(
    (id, name) => {
      const n = clean(name);
      if (!n) return;
      update((p) => ({ ...p, folders: p.folders.map((f) => (f.id === id ? { ...f, name: n } : f)) }));
    },
    [update]
  );

  const recolor = useCallback(
    (id, color) => {
      const c = normalizeHex(color);
      if (c) update((p) => ({ ...p, folders: p.folders.map((f) => (f.id === id ? { ...f, color: c } : f)) }));
    },
    [update]
  );

  /** Запоминает свой цвет: он остаётся в палитре, свежие — первыми. */
  const addCustomColor = useCallback(
    (color) => {
      const c = normalizeHex(color);
      if (!c || FOLDER_COLORS.includes(c)) return;
      update((p) => ({ ...p, colors: [c, ...(p.colors || []).filter((x) => x !== c)].slice(0, MAX_CUSTOM_COLORS) }));
    },
    [update]
  );

  /** Удаляет папку; записи возвращаются в «Без папки», файлы не трогаются. */
  const remove = useCallback(
    (id) =>
      update((p) => {
        const map = {};
        for (const [path, fid] of Object.entries(p.map)) if (fid !== id) map[path] = fid;
        return { ...p, folders: p.folders.filter((f) => f.id !== id), map };
      }),
    [update]
  );

  /** Переместить записи в папку (`folderId = null` — убрать из папки). */
  const assign = useCallback(
    (paths, folderId) =>
      update((p) => {
        const map = { ...p.map };
        for (const path of paths) {
          if (folderId) map[path] = folderId;
          else delete map[path];
        }
        return { ...p, map };
      }),
    [update]
  );

  /** Файл переименован — папка должна поехать вместе с ним. */
  const movePath = useCallback(
    (from, to) =>
      update((p) => {
        if (!p.map[from] || from === to) return p;
        const map = { ...p.map, [to]: p.map[from] };
        delete map[from];
        return { ...p, map };
      }),
    [update]
  );

  /**
   * Источник переехал (правка пути): записи с прежней папкой получают новую, а с
   * ними — и свои виртуальные папки.
   */
  const remapDir = useCallback(
    (from, to) =>
      update((p) => {
        const fk = dirKey(from);
        let changed = false;
        const map = {};
        for (const [path, fid] of Object.entries(p.map)) {
          if (dirKey(dirOf(path)) === fk) { map[joinPath(to, fileOf(path))] = fid; changed = true; }
          else map[path] = fid;
        }
        return changed ? { ...p, map } : p;
      }),
    [update]
  );

  /** Файл удалён с диска — забываем и про его папку. */
  const forget = useCallback(
    (paths) =>
      update((p) => {
        if (!paths.some((x) => x in p.map)) return p;
        const map = { ...p.map };
        for (const x of paths) delete map[x];
        return { ...p, map };
      }),
    [update]
  );

  // Счётчики — только по тем записям, что сейчас реально есть в списке.
  const counts = useMemo(() => {
    const c = { all: recordings.length, none: 0 };
    for (const r of recordings) {
      const fid = data.map[r.path];
      if (fid) c[fid] = (c[fid] || 0) + 1;
      else c.none++;
    }
    return c;
  }, [recordings, data.map]);

  const folderOf = useCallback((path) => data.map[path] || null, [data.map]);

  return {
    folders: data.folders,
    customColors: data.colors || [],
    addCustomColor,
    map: data.map,
    counts,
    folderOf,
    nameTaken,
    create,
    rename,
    recolor,
    remove,
    assign,
    movePath,
    remapDir,
    forget,
  };
}
