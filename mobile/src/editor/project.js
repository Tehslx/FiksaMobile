// The editor's project: plain JSON. It is saved as a draft on every change, its snapshots
// are the undo history, and it is the one source for both the preview (Preview.jsx) and
// the export (toSpec → FiksaPlugin.render → Render.kt), so the two agree.
//
// { id, name, created, updated, format, fill: "blur"|"black"|"crop", bg (the bars' colour, fill "black"),
//   clips: [{ id, kind: "video"|"image", uri, name, vid, modified, src, in, out, speed, volume,
//             rotate, flip, adjust: { b, c, s }, filter, pan, zoom, trans }],
//   texts: [{ id, kind?: "text"|"sticker"|"shape"|"image", text, start, end, size, color, style, font,
//             shape, uri, x, y, anim, rot, opacity }],   the layers over the video, one track
//             (text and sticker: size is the font, of the frame's height; shape and image: width, of its width)
//   audio: [{ id, kind: "music"|"voice", uri, name, src, start, in, out, volume, fadeIn, fadeOut }],
//   logo: { uri, name, x, y, size, opacity } | null,
//   pips: [{ id, uri, name, vid, modified, src, start, in, out, x, y, size, volume, opacity }] }
//          videos over the picture, each later one on top of the ones before
// Times are seconds: a clip's in/out on its source, everything else on the output timeline.

export const uid = () => Math.random().toString(36).slice(2, 10);

/** Output shapes; "source" is the first clip's own. */
export const FORMATS = { source: 0, "9:16": 9 / 16, "16:9": 16 / 9, "1:1": 1, "4:5": 4 / 5 };
export const FILTERS = ["none", "mono", "sepia", "warm", "cool", "vivid"];
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
export const TRANSITION = 0.5;   // a dip at a cut, seconds
export const MIN_CLIP = 0.1;

export function clipFrom(v) {
  const src = (v.duration || 0) / 1000;
  return {
    id: uid(), kind: "video", uri: v.uri, name: v.name, vid: v.id, modified: v.modified, src, in: 0, out: src, w: v.width || 0, h: v.height || 0,
    speed: 1, volume: 1, rotate: 0, flip: false, adjust: { b: 0, c: 0, s: 0 }, filter: "none", pan: 0.5, zoom: "none", trans: "none",
  };
}

/** A photo as a clip: 3 s, as long as a freeze frame can be. */
export const photoClip = (f, w, h) => ({
  ...clipFrom({ uri: f.uri, name: f.name, width: w, height: h }), kind: "image", src: 3, in: 0, out: 3, volume: 0,
});

export const FONTS = ["sans-serif", "serif", "monospace", "sans-serif-condensed", "cursive"];
export const SHAPES = ["ellipse", "rect", "arrow"];
/** A shape's width over its height, the same in the preview and Render.kt. */
export const SHAPE_ASPECT = { ellipse: 1.4, rect: 1.6, arrow: 2.6 };
export const STICKERS = ["🔥", "😂", "💀", "😎", "👀", "💯", "❤️", "👍", "🤯", "😡", "🎯", "⚡", "🏆", "👑", "💥", "❗", "❓", "✅", "❌", "⭐", "🎮", "🔫", "🚗", "💰"];

export function newProject(videos, name) {
  const now = Date.now();
  return { id: uid(), name, created: now, updated: now, format: "source", fill: "blur", clips: videos.map(clipFrom), texts: [], audio: [], logo: null, pips: [] };
}

/** A draft from before there could be more than one video over the picture. */
export const upgrade = ({ pip, ...p }) => (p.pips ? p : { ...p, pips: pip ? [{ ...pip, id: uid() }] : [] });

/** At most this many videos over the picture: each is a decoder of its own in the export. */
export const MAX_PIPS = 3;

// ── The timeline ─────────────────────────────────────────────────────────────

/** A clip's length on the output timeline: its cut, sped up or slowed down. */
export const clipLen = (c) => (c.out - c.in) / (c.kind === "image" ? 1 : c.speed);

/** Every clip with where it starts and ends on the output timeline. */
export function layout(p) {
  let t = 0;
  return p.clips.map((clip) => {
    const start = t;
    t += clipLen(clip);
    return { clip, start, end: t };
  });
}

export const total = (p) => p.clips.reduce((n, c) => n + clipLen(c), 0);

/** The clip under output time T: { i, start, end, clip, local } (local: seconds on its source). */
export function at(p, T) {
  const segs = layout(p);
  let i = segs.findIndex((s) => T < s.end);
  if (i < 0) i = segs.length - 1;
  const s = segs[i];
  if (!s) return null;
  const speed = s.clip.kind === "image" ? 1 : s.clip.speed;
  return { ...s, i, local: Math.min(s.clip.out, s.clip.in + Math.max(0, T - s.start) * speed) };
}

// ── Edits: each takes a project and returns a new one ───────────────────────

const put = (p, key, list) => ({ ...p, [key]: list });
export const patchClip = (p, id, patch) => put(p, "clips", p.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)));
export const patchText = (p, id, patch) => put(p, "texts", p.texts.map((x) => (x.id === id ? { ...x, ...patch } : x)));
export const patchAudio = (p, id, patch) => put(p, "audio", p.audio.map((x) => (x.id === id ? { ...x, ...patch } : x)));
export const patchPip = (p, id, patch) => put(p, "pips", p.pips.map((x) => (x.id === id ? { ...x, ...patch } : x)));

/** Cuts the clip under T in two. Null when T is too near an edge to leave two pieces. */
export function split(p, T) {
  const h = at(p, T);
  if (!h || h.local - h.clip.in < MIN_CLIP || h.clip.out - h.local < MIN_CLIP) return null;
  const a = { ...h.clip, out: h.local };
  const b = { ...h.clip, id: uid(), in: h.local, trans: "none" };
  const clips = [...p.clips];
  clips.splice(h.i, 1, a, b);
  return put(p, "clips", clips);
}

export const removeClip = (p, id) => put(p, "clips", p.clips.filter((c) => c.id !== id));

export function duplicateClip(p, id) {
  const i = p.clips.findIndex((c) => c.id === id);
  const clips = [...p.clips];
  clips.splice(i + 1, 0, { ...p.clips[i], id: uid(), trans: "none" });
  return put(p, "clips", clips);
}

export function moveClip(p, from, to) {
  const clips = [...p.clips];
  const [c] = clips.splice(from, 1);
  clips.splice(to, 0, c);
  // A transition belongs to the cut before a clip; the first clip has none.
  if (clips[0].trans !== "none") clips[0] = { ...clips[0], trans: "none" };
  return put(p, "clips", clips);
}

/** A still of the frame at T, `len` seconds long, cut into the timeline right there. */
export function freeze(p, T, frame, len = 2) {
  const cut = split(p, T) || p;
  const h = at(cut, T);
  const still = {
    ...h.clip, id: uid(), kind: "image", uri: frame.path, name: h.clip.name, src: len, in: 0, out: len,
    speed: 1, volume: 0, zoom: "none", trans: "none",
  };
  // Right after the first piece; at a clip's very start, before it.
  const i = T - h.start < MIN_CLIP ? h.i : h.i + 1;
  const clips = [...cut.clips];
  clips.splice(i, 0, still);
  return put(cut, "clips", clips);
}

export function addClips(p, videos, T, make = clipFrom) {
  const segs = layout(p);
  // After the clip under the playhead, as in CapCut; at the very end of the timeline, last.
  const h = at(p, T);
  const i = !h ? 0 : T >= total(p) - 0.01 ? segs.length : h.i + 1;
  const clips = [...p.clips];
  const added = videos.map(make);
  clips.splice(i, 0, ...added);
  return { ...put(p, "clips", clips), _new: added[0]?.id };
}

/** A layer at T, 3 s long: text by default, or a sticker, a shape or an image with `extra`. */
export function addText(p, T, text, extra = {}) {
  const len = Math.max(0.5, Math.min(3, total(p) - T));
  const x = { id: uid(), kind: "text", text, start: Math.max(0, Math.min(T, total(p) - len)), end: 0, size: 0.06, color: "#ffffff",
    style: "outline", font: "sans-serif", x: 0.5, y: 0.8, anim: "fade", rot: 0, opacity: 1, ...extra };
  x.end = x.start + len;
  return { ...put(p, "texts", [...p.texts, x]), _new: x.id };
}

/** The clip's sound, moved to a track of its own; the clip goes quiet. Null when sped up or slowed. */
export function detachAudio(p, id) {
  const s = layout(p).find((x) => x.clip.id === id);
  const c = s?.clip;
  if (!c || c.kind !== "video" || c.speed !== 1 || !c.volume) return null;
  const a = { id: uid(), kind: "music", uri: c.uri, name: c.name || "", src: c.src, start: s.start, in: c.in, out: c.out, volume: c.volume, fadeIn: 0, fadeOut: 0 };
  return { ...put(patchClip(p, id, { volume: 0 }), "audio", [...p.audio, a]), _new: a.id };
}

/** A video over the picture from T, on top of the others; null when there are MAX_PIPS. */
export function addPip(p, v, T) {
  if (p.pips.length >= MAX_PIPS) return null;
  const src = (v.duration || 0) / 1000, end = total(p);
  const x = { id: uid(), uri: v.uri, name: v.name, vid: v.id, modified: v.modified, src, start: Math.min(T, Math.max(0, end - 1)), in: 0,
    out: Math.min(src, Math.max(1, end - T)), x: 0.75, y: 0.25, size: 0.32, volume: 0, opacity: 1 };
  return { ...put(p, "pips", [...p.pips, x]), _new: x.id };
}

export function addAudio(p, kind, file, T) {
  const src = (file.durationMs || 0) / 1000;
  const start = kind === "voice" ? T : 0;
  const a = { id: uid(), kind, uri: file.uri || file.path, name: file.name || "", src, start, in: 0, out: Math.min(src, Math.max(0.5, total(p) - start)), volume: 1, fadeIn: 0, fadeOut: 0 };
  return { ...put(p, "audio", [...p.audio, a]), _new: a.id };
}

// ── Keyframes: a layer's place, size, turn and opacity at moments of its own time ──
// keys: [{ t, x, y, size, rot, opacity }], t from the layer's start, in order. Between two
// keys every value moves in a straight line; before the first and after the last it holds.

const ANIMATED = ["x", "y", "size", "rot", "opacity"];
const pose = (o) => ({ x: o.x, y: o.y, size: o.size, rot: o.rot || 0, opacity: o.opacity ?? 1 });
const KEY_NEAR = 0.05;
const keyAt = (x, T) => x.keys?.find((k) => Math.abs(k.t - (T - x.start)) <= KEY_NEAR);
export const hasKeyAt = (x, T) => !!keyAt(x, T);

/** The layer's x, y, size, rot and opacity at T: its own, or between its keyframes. */
export function layerAt(x, T) {
  const ks = x.keys;
  if (!ks?.length) return pose(x);
  const t = T - x.start;
  const j = ks.findIndex((k) => k.t > t);
  if (j === 0) return pose(ks[0]);
  if (j < 0) return pose(ks[ks.length - 1]);
  const a = ks[j - 1], b = ks[j], f = (t - a.t) / (b.t - a.t);
  return Object.fromEntries(ANIMATED.map((k) => [k, a[k] + (b[k] - a[k]) * f]));
}

/** Changes a layer at T: with keyframes, the key at T (made there if there is none); else the layer. */
export function setLayer(p, id, T, patch) {
  const x = p.texts.find((q) => q.id === id);
  if (!x?.keys?.length) return patchText(p, id, patch);
  const moved = Object.fromEntries(Object.entries(patch).filter(([k]) => ANIMATED.includes(k)));
  const rest = Object.fromEntries(Object.entries(patch).filter(([k]) => !ANIMATED.includes(k)));
  const t = Math.max(0, Math.min(x.end - x.start, T - x.start));
  const old = keyAt(x, x.start + t);
  const k = { ...(old || { t, ...layerAt(x, x.start + t) }), ...moved };
  return patchText(p, id, { ...rest, keys: [...x.keys.filter((q) => q !== old), k].sort((a, b) => a.t - b.t) });
}

/** A keyframe at T, or, when there is one, none. Null when T is off the layer. */
export function toggleKey(p, id, T) {
  const x = p.texts.find((q) => q.id === id);
  const t = T - x.start;
  if (t < -0.01 || t > x.end - x.start + 0.01) return null;
  const old = keyAt(x, T);
  if (!old) return patchText(p, id, { keys: [...(x.keys || []), { t: Math.max(0, t), ...layerAt(x, T) }].sort((a, b) => a.t - b.t) });
  const keys = x.keys.filter((k) => k !== old);
  // The last key gone: the layer stays where that key had it.
  return patchText(p, id, keys.length ? { keys } : { keys: [], ...pose(old) });
}

/** To the top of the pile (drawn last) or the bottom. */
export function moveLayer(p, id, top) {
  const x = p.texts.find((q) => q.id === id);
  const rest = p.texts.filter((q) => q.id !== id);
  return put(p, "texts", top ? [...rest, x] : [x, ...rest]);
}

/** Cuts a layer, a sound or a video over the picture in two at T. Null when T is too near an edge. */
export function splitItem(p, kind, id, T) {
  if (kind === "text") {
    const x = p.texts.find((q) => q.id === id);
    if (T - x.start < MIN_CLIP || x.end - T < MIN_CLIP) return null;
    // Keys past the cut stay on both pieces (out of reach), so the motion runs on unbroken.
    const b = { ...x, id: uid(), start: T, ...(x.keys ? { keys: x.keys.map((k) => ({ ...k, t: k.t - (T - x.start) })) } : {}) };
    return put(p, "texts", p.texts.flatMap((q) => (q.id === id ? [{ ...q, end: T }, b] : [q])));
  }
  const key = kind === "pip" ? "pips" : "audio";
  const a = p[key].find((q) => q.id === id);
  const cut = a.in + (T - a.start);
  if (cut - a.in < MIN_CLIP || a.out - cut < MIN_CLIP) return null;
  const b = { ...a, id: uid(), start: T, in: cut, fadeIn: 0 };
  return put(p, key, p[key].flatMap((q) => (q.id === id ? [{ ...q, out: cut, fadeOut: 0 }, b] : [q])));
}

export const duplicateText = (p, id) => {
  const x = p.texts.find((t) => t.id === id);
  const len = x.end - x.start;
  const start = Math.min(x.end, Math.max(0, total(p) - len));
  return put(p, "texts", [...p.texts, { ...x, id: uid(), start, end: start + len }]);
};

/** Files the app made for this project (freeze frames, voice-overs): to delete with the draft. */
export const ownFiles = (p) => [...p.clips.map((c) => c.uri), ...p.audio.map((a) => a.uri)].filter((u) => u.startsWith("/"));

// ── Colour ───────────────────────────────────────────────────────────────────
// Brightness, contrast, saturation and the filter as one 3×4 matrix on (r, g, b, 1):
// the preview applies it as an SVG feColorMatrix, the export as a Media3 RgbMatrix.

const I = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]];
const mul = (A, B) => A.map((row) => [0, 1, 2, 3].map((j) => row[0] * B[0][j] + row[1] * B[1][j] + row[2] * B[2][j] + (j === 3 ? row[3] : 0)));
const LUMA = [0.2126, 0.7152, 0.0722];
const saturate = (k) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => LUMA[j] * (1 - k) + (i === j ? k : 0)).concat(0));
const contrast = (f) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? f : 0)).concat(0.5 * (1 - f)));
const brightness = (b) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0)).concat(b));
const scale = (r, g, b) => [[r, 0, 0, 0], [0, g, 0, 0], [0, 0, b, 0]];
const FILTER = {
  none: I,
  mono: saturate(0),
  sepia: [[0.393, 0.769, 0.189, 0], [0.349, 0.686, 0.168, 0], [0.272, 0.534, 0.131, 0]],
  warm: scale(1.08, 1, 0.86),
  cool: scale(0.9, 1, 1.1),
  vivid: mul(contrast(1.1), saturate(1.4)),
};

/** The clip's colour matrix, rows of [r, g, b, offset]; null when it changes nothing. */
export function colorMatrix(c) {
  const { b = 0, c: k = 0, s = 0 } = c.adjust || {};
  if (!b && !k && !s && (c.filter || "none") === "none") return null;
  // Brightness first, then contrast, saturation, and the filter last.
  return mul(FILTER[c.filter] || I, mul(saturate(1 + s), mul(contrast(1 + k), brightness(b))));
}

/** As SVG's feColorMatrix wants it: 4×5, row by row, alpha untouched. */
export const svgMatrix = (m) => [...m.flatMap((r) => [r[0], r[1], r[2], 0, r[3]]), 0, 0, 0, 1, 0].map((n) => +n.toFixed(5)).join(" ");

/** As Media3 wants it: 4×4 column-major, applied to (r, g, b, 1). */
const glMatrix = (m) => [m[0][0], m[1][0], m[2][0], 0, m[0][1], m[1][1], m[2][1], 0, m[0][2], m[1][2], m[2][2], 0, m[0][3], m[1][3], m[2][3], 1];

// ── The export ───────────────────────────────────────────────────────────────

/** Nothing but cuts: the streams can be copied as they are, no quality lost. */
export function onlyCuts(p) {
  return p.format === "source" && !p.texts.length && !p.audio.length && !p.logo && !p.pips.length
    && new Set(p.clips.map((c) => `${c.w}x${c.h}`)).size <= 1
    && p.clips.every((c) => c.kind === "video" && c.speed === 1 && c.volume === 1 && !c.rotate && !c.flip
      && !colorMatrix(c) && !c.blur && c.zoom === "none" && c.trans === "none");
}

/**
 * The bitrate and picture for a file of at most `mb` megabytes: Discord's 10 MB, say. Video
 * gets what is left after 128 kbit/s of sound, 8 % kept for the container.
 */
export function sizeLimit(p, mb) {
  const len = Math.max(1, total(p));
  const bitrate = Math.max(150_000, Math.floor((mb * 1_000_000 * 8 * 0.92) / len - 128_000));
  return { bitrate, maxBytes: mb * 1_000_000, short: bitrate >= 4_000_000 ? 1080 : bitrate >= 1_800_000 ? 720 : 480, fps: bitrate >= 3_000_000 ? 0 : 30, h264: true };
}

/**
 * What FiksaPlugin.render takes. `o`: { name, aspect, short, fps, bitrate, h264, lossless, notify }.
 * Milliseconds throughout; overlays, transitions and zooms on the output timeline.
 */
export function toSpec(p, o) {
  const ms = (s) => Math.max(0, Math.round(s * 1000));
  const segs = layout(p);
  const end = total(p);
  const half = (TRANSITION / 2) * 1000;
  const clips = segs.map(({ clip: c }, i) => {
    const m = colorMatrix(c);
    return {
      kind: c.kind, uri: c.uri, in: ms(c.in), out: ms(c.out), speed: c.speed, volume: c.kind === "image" ? 0 : c.volume,
      // The sound dips with the picture at a transition.
      fadeIn: i > 0 && c.trans !== "none" ? half : 0,
      fadeOut: segs[i + 1] && segs[i + 1].clip.trans !== "none" ? half : 0,
      rotate: c.rotate, flip: c.flip, pan: c.pan, blur: c.blur || 0, ...(m ? { matrix: glMatrix(m) } : {}),
    };
  });
  // Music and voice stop where the video does.
  const cut = (x) => ({ ...x, out: Math.min(x.out, x.in + Math.max(0, end - x.start)) });
  return {
    name: o.name, notify: o.notify,
    aspect: o.aspect ?? FORMATS[p.format] ?? 0, short: o.short || 0, fps: o.fps || 0, bitrate: o.bitrate || 0, maxBytes: o.maxBytes || 0, h264: !!o.h264,
    fill: p.fill, bg: p.bg || "#000000", copy: !!o.lossless && onlyCuts(p) && !o.aspect && !o.short && !o.fps && !o.bitrate,
    clips,
    transitions: segs.filter((s, i) => i > 0 && s.clip.trans !== "none").map((s) => ({ at: ms(s.start), dur: TRANSITION * 1000, color: s.clip.trans })),
    zooms: segs.filter((s) => s.clip.zoom !== "none").map((s) => ({
      start: ms(s.start), end: ms(s.end), from: s.clip.zoom === "in" ? 1 : 1.25, to: s.clip.zoom === "in" ? 1.25 : 1,
    })),
    texts: p.texts.filter((x) => x.start < end).map((x) => {
      // With keyframes: drawn once at the largest size, scaled down from it per key.
      const ks = x.keys?.length ? x.keys : null;
      const big = ks ? Math.max(...ks.map((k) => k.size)) : x.size;
      return {
        ...x, size: big, start: ms(x.start), end: ms(Math.min(x.end, end)),
        keys: ks ? ks.map((k) => ({ t: Math.round(k.t * 1000), x: k.x, y: k.y, scale: k.size / big, rot: k.rot, opacity: k.opacity })) : [],
      };
    }),
    audio: p.audio.map(cut).filter((a) => a.out > a.in + 0.05).map((a) => ({
      uri: a.uri, start: ms(a.start), in: ms(a.in), out: ms(a.out), volume: a.volume, fadeIn: ms(a.fadeIn), fadeOut: ms(a.fadeOut),
    })),
    ...(p.logo ? { logo: p.logo } : {}),
    pips: p.pips.map(cut).filter((x) => x.out > x.in + 0.05).map((x) => ({
      uri: x.uri, start: ms(x.start), in: ms(x.in), out: ms(x.out), x: x.x, y: x.y, size: x.size, volume: x.volume, opacity: x.opacity ?? 1,
    })),
  };
}

// ── Drafts ───────────────────────────────────────────────────────────────────
// On this phone only: they point at its files. Small JSON, newest first.

const KEY = "fiksa.editor.drafts";

export const drafts = {
  list() {
    try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; }
  },
  save(p) {
    const { _new, ...clean } = p;   // eslint-disable-line no-unused-vars
    const rest = drafts.list().filter((x) => x.id !== p.id);
    localStorage.setItem(KEY, JSON.stringify([{ ...clean, updated: Date.now() }, ...rest]));
  },
  remove(id) {
    localStorage.setItem(KEY, JSON.stringify(drafts.list().filter((x) => x.id !== id)));
  },
};
