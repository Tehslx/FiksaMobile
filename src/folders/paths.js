// Мелочи с путями. Плеер работает на Windows, но пути не должны ломаться и от
// «/» — их приносит перетаскивание и вставка.

/** Папка, в которой лежит файл. */
export const dirOf = (p) => String(p || "").replace(/[\\/][^\\/]*$/, "");
/** Имя файла без папки. */
export const fileOf = (p) => String(p || "").replace(/^.*[\\/]/, "");
/** Одна и та же папка при любом написании: регистр, слэши, хвостовой разделитель. */
export const dirKey = (d) => {
  const k = String(d || "").trim().replace(/\//g, "\\").toLowerCase();
  return k.replace(/\\+$/, "") || k;
};
/** Последний элемент пути: «E:\Videos\OBS» → «OBS» (корень диска — «E:»). */
export const baseName = (p) => {
  const m = String(p || "").replace(/[\\/]+$/, "").match(/[^\\/]+$/);
  return m ? m[0] : String(p || "");
};
/** Путь без имени: «E:\Videos\OBS» → «E:\Videos». */
export const parentOf = (p) => {
  const t = String(p || "").replace(/[\\/]+$/, "");
  const i = Math.max(t.lastIndexOf("\\"), t.lastIndexOf("/"));
  return i > 0 ? t.slice(0, i) : "";
};
/** Склеивает папку и имя файла тем разделителем, что уже в пути. */
export const joinPath = (dir, name) => {
  const d = String(dir || "").replace(/[\\/]+$/, "");
  return `${d}${d.includes("/") && !d.includes("\\") ? "/" : "\\"}${name}`;
};
/** Длинный путь с многоточием посередине: начало (диск) и конец (папка) видны. */
export const shortPath = (p, max = 44) => {
  const s = String(p || "");
  if (s.length <= max) return s;
  const head = Math.ceil((max - 1) * 0.35), tail = max - 1 - head;
  return `${s.slice(0, head)}…${s.slice(-tail)}`;
};
