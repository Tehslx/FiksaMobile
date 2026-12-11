// The Editor tab: full editing, next to the quick actions of Recordings (which keep their
// own trim and merge). The tab lists drafts and starts projects; a project opens over
// the tabs as a screen of its own — preview, timeline, tools along the bottom within a
// thumb's reach, and the export (editor/project.js → FiksaPlugin.render).
import { useCallback, useEffect, useRef, useState } from "react";
import { App as CapApp } from "@capacitor/app";
import { t, tf, localeTag } from "../../../src/i18n";
import BrandMark from "../../../src/ui/BrandMark";
import { Fiksa, fileSrc } from "../native";
import { Icon, Sheet, useBack, fmtTime, fmtDate } from "../ui";
import { Thumb } from "../Records";
import ClipStrip from "../ClipStrip";
import Preview, { Shape } from "./Preview";
import Timeline from "./Timeline";
import * as P from "./project";

const stamp = () => {
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}`;
};
const strip = ({ _new, ...p }) => p;   // eslint-disable-line no-unused-vars
const pct = (n) => `${Math.round(n * 100)} %`;

// ── The tab ──────────────────────────────────────────────────────────────────

export function EditorHome({ locale, lib, version, onOpen, toast }) {
  const [list, setList] = useState(() => P.drafts.list());
  const [picking, setPicking] = useState(false);
  const [menu, setMenu] = useState(null);
  useEffect(() => setList(P.drafts.list()), [version]);
  const videos = lib.videos || [];

  const create = (vs) => onOpen(P.newProject(vs, tf("edDefaultName", locale, { date: stamp() })));
  // One tap: the newest video, upright 9:16 on its own blurred picture, straight to the export.
  const shorts = () => {
    const v = videos[0];
    if (!v) return toast(t("mNoVideos", locale), true);
    onOpen({ ...P.newProject([v], v.name.replace(/\.[^.]+$/, "")), format: "9:16", fill: "blur" }, "shorts");
  };
  const remove = (d) => {
    P.drafts.remove(d.id);
    Fiksa.deleteFiles({ paths: P.ownFiles(d) }).catch(() => {});
    setList(P.drafts.list());
    setMenu(null);
  };

  return (
    <>
      <div className="topbar" style={{ paddingLeft: 16 }}>
        <div className="brandline"><BrandMark size={22} /><span className="rule" /><b>FIKSA</b></div>
      </div>
      <div className="lib-head"><h1 className="h-xl">{t("mEditor", locale)}</h1></div>
      <div className="body scroll" style={{ paddingBottom: 16 }}>
        <button className="ed-new" onClick={() => setPicking(true)} disabled={!videos.length}>
          <span className="ed-new-ic"><Icon name="plus" /></span>
          <span><b>{t("edNew", locale)}</b><span>{t("edNewSub", locale)}</span></span>
        </button>
        <div className="box" style={{ marginTop: 12 }}>
          <button className="row" onClick={shorts} disabled={!videos.length}>
            <Icon name="sparkles" />
            <span className="row-main"><span className="row-title">{t("edShortsTpl", locale)}</span><span className="row-desc">{t("edShortsTplSub", locale)}</span></span>
            <Icon name="chevron-right" className="ic-s go" />
          </button>
        </div>
        <div className="gap20" />
        <div className="lbl">{t("edDrafts", locale)}</div>
        {list.length ? (
          <div className="box">
            {list.map((d) => {
              const first = d.clips[0];
              return (
                <div key={d.id} className="row split">
                  <button className="row-hit" onClick={() => onOpen(d)}>
                    <span className="ed-dthumb">
                      {first?.kind === "image" ? <img src={fileSrc(first.uri)} alt="" /> : first && <Thumb video={{ id: first.vid, modified: first.modified }} />}
                    </span>
                    <span className="row-main">
                      <span className="row-title">{d.name}</span>
                      <span className="row-desc tnum">{fmtTime(P.total(d))} · {fmtDate(d.updated, locale)}</span>
                    </span>
                  </button>
                  <button className="iconbtn" aria-label={t("mActions", locale)} onClick={() => setMenu(d)}><Icon name="more" className="ic-s" /></button>
                </div>
              );
            })}
          </div>
        ) : <div className="note">{t("edNoDrafts", locale)}</div>}
      </div>
      {picking && <VideoPicker locale={locale} videos={videos} onClose={() => setPicking(false)} onPick={create} />}
      {menu && (
        <Sheet onClose={() => setMenu(null)}>
          <h2 className="h-md" style={{ marginBottom: 16 }}>{menu.name}</h2>
          <div className="box">
            <button className="row" onClick={() => { onOpen(menu); setMenu(null); }}><Icon name="film" /><span className="row-main"><span className="row-title">{t("edOpen", locale)}</span></span></button>
            <button className="row danger" onClick={() => remove(menu)}><Icon name="trash" /><span className="row-main"><span className="row-title">{t("edDeleteDraft", locale)}</span></span></button>
          </div>
        </Sheet>
      )}
    </>
  );
}

/** The phone's videos to pick from: several in the order tapped, or one. */
export function VideoPicker({ locale, videos, single, onClose, onPick }) {
  const [picked, setPicked] = useState([]);
  const tap = (v) => {
    if (single) { onPick([v]); onClose(); return; }
    setPicked((s) => (s.includes(v) ? s.filter((x) => x !== v) : [...s, v]));
  };
  return (
    <Sheet onClose={onClose}>
      <h2 className="h-md">{t(single ? "edPickOne" : "edPickTitle", locale)}</h2>
      <p className="sub" style={{ margin: "6px 0 14px" }}>{t(single ? "edPickOneSub" : "edPickSub", locale)}</p>
      <div className="ed-grid">
        {videos.map((v) => {
          const n = picked.indexOf(v) + 1;
          return (
            <button key={v.id} className={`ed-cell${n ? " on" : ""}`} onClick={() => tap(v)}>
              <span className="thumb"><Thumb video={v} />
                {n > 0 && <span className="pick on">{n}</span>}
                {v.duration > 0 && <span className="glass dur">{fmtTime(v.duration / 1000)}</span>}
              </span>
            </button>
          );
        })}
      </div>
      {!single && (
        <button className="btn" style={{ marginTop: 16 }} disabled={!picked.length} onClick={() => { onPick(picked); onClose(); }}>
          {tf("edAddN", locale, { n: picked.length })}
        </button>
      )}
    </Sheet>
  );
}

// ── The project ──────────────────────────────────────────────────────────────

/**
 * Undo / redo over snapshots of the project. Edits under one `key` close together (a
 * slider being dragged, a bar being moved) are one step.
 */
function useHistory(first) {
  const [h, setH] = useState({ past: [], now: first, future: [], key: null, at: 0 });
  const edit = useCallback((fn, key) => setH((h) => {
    const next = typeof fn === "function" ? fn(h.now) : fn;
    if (!next || next === h.now) return h;
    const now = Date.now();
    const merge = key && h.key === key && now - h.at < 1000;
    return { past: merge ? h.past : [...h.past.slice(-99), h.now], now: next, future: [], key, at: now };
  }), []);
  const undo = () => setH((h) => (h.past.length ? { past: h.past.slice(0, -1), now: h.past[h.past.length - 1], future: [h.now, ...h.future], key: null, at: 0 } : h));
  const redo = () => setH((h) => (h.future.length ? { past: [...h.past, h.now], now: h.future[0], future: h.future.slice(1), key: null, at: 0 } : h));
  // Facts about the files (a video's size) are no edit: into the project, past the history.
  const quiet = useCallback((fn) => setH((h) => ({ ...h, now: fn(h.now) })), []);
  return { p: h.now, edit, undo, redo, quiet, canUndo: h.past.length > 0, canRedo: h.future.length > 0 };
}

export default function Editor({ locale, project, auto, videos, toast, onBack }) {
  const { p, edit, undo, redo, quiet, canUndo, canRedo } = useHistory(P.upgrade(project));
  const [T, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [sel, setSel] = useState(null);
  const [pps, setPps] = useState(() => Math.max(8, Math.min(120, 700 / Math.max(1, P.total(project)))));
  const [sheet, setSheet] = useState(null);
  // After mount: a sheet there from the first render would take the back button below the editor.
  useEffect(() => { if (auto === "shorts") setSheet({ kind: "export", preset: "shorts" }); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const [trim, setTrim] = useState(null);       // { id, at, at0 }: the clip being trimmed, the source time shown
  const [picker, setPicker] = useState(null);   // "add" | "pip"
  const [rec, setRec] = useState(null);         // a voice-over being recorded: { start }
  const [flash, setFlash] = useState(null);
  const end = P.total(p);
  const bottom = useRef(null);

  const live = useRef(p);
  live.current = p;
  const save = () => P.drafts.save(live.current);

  // Every change is the draft at once; leaving or going to the background saves too.
  useEffect(() => { const id = setTimeout(save, 400); return () => clearTimeout(id); }, [p]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const sub = CapApp.addListener("pause", () => { setPlaying(false); save(); });
    return () => { sub.then((s) => s.remove()); };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const leave = () => { setPlaying(false); save(); onBack(); };
  useBack(leave);
  useBack(() => setSel(null), !!sel);
  useBack(() => setTrim(null), !!trim);

  useEffect(() => { if (T > end) setT(end); }, [end, T]);

  // The timeline runs to the screen edges, where a swipe is Android's "back".
  useEffect(() => {
    const band = () => {
      const r = bottom.current?.getBoundingClientRect();
      if (r) Fiksa.excludeGestures({ top: r.top, height: Math.min(r.height, 200) }).catch(() => {});
    };
    band();
    window.addEventListener("resize", band);
    return () => { window.removeEventListener("resize", band); Fiksa.excludeGestures({ height: 0 }).catch(() => {}); };
  }, [trim]);

  // What is selected, if it is still there (undo may have taken it).
  const item = !sel ? null
    : sel.kind === "clip" ? p.clips.find((c) => c.id === sel.id)
    : sel.kind === "text" ? p.texts.find((x) => x.id === sel.id)
    : sel.kind === "audio" ? p.audio.find((x) => x.id === sel.id)
    : sel.kind === "pip" ? p.pips.find((x) => x.id === sel.id) : p.logo;
  const selected = item ? sel : null;
  const pick = (s) => { setSel(s); setPlaying(false); };
  const seek = (s) => { setPlaying(false); setT(Math.max(0, Math.min(end, s))); };
  const showFlash = (side, text) => setFlash({ side, text, key: Date.now() });

  // A video's size, from its first load: the "source" frame's shape and the fit.
  const onDims = useCallback((uri, w, h) => {
    if (!w || !h) return;
    quiet((q) => q.clips.some((c) => c.uri === uri && !c.w)
      ? { ...q, clips: q.clips.map((c) => (c.uri === uri && !c.w ? { ...c, w, h } : c)) } : q);
  }, [quiet]);

  // ── Tools ──────────────────────────────────────────────────────────────────
  const clipAtHead = P.at(p, Math.min(T, end - 1e-3));
  const splitHere = () => {
    const q = P.split(p, T);
    if (!q) return toast(t("edSplitEdge", locale), true);
    edit(q);
    setSel({ kind: "clip", id: q.clips[clipAtHead.i].id });
  };
  const freeze = async () => {
    const h = clipAtHead;
    if (!h || h.clip.kind !== "video") return;
    try {
      const frame = await Fiksa.frameAt({ uri: h.clip.uri, timeMs: Math.round(h.local * 1000) });
      edit((q) => P.freeze(q, T, frame));
      toast(t("edFrozen", locale));
    } catch {
      toast(t("edFreezeFailed", locale), true);
    }
  };
  const addText = () => {
    const q = P.addText(p, Math.min(T, end), t("edTextDefault", locale));
    edit(strip(q));
    setSel({ kind: "text", id: q._new });
    setSheet({ kind: "text-edit" });
  };
  const addMusic = async () => {
    const r = await Fiksa.pickFile({ mime: "audio/*" }).catch(() => ({}));
    if (!r.uri) return;
    const q = P.addAudio(p, "music", r, T);
    edit(strip(q));
    setSel({ kind: "audio", id: q._new });
  };
  // A layer over the video at the playhead: a sticker, a shape or an image; selected to be placed.
  const addLayer = (extra) => {
    const q = P.addText(p, Math.min(T, end), extra.text ?? "", extra);
    edit(strip(q));
    setSel({ kind: "text", id: q._new });
  };
  const pickImage = async () => {
    const r = await Fiksa.pickFile({ mime: "image/*" }).catch(() => ({}));
    if (!r.uri) return null;
    const img = new Image();
    img.src = fileSrc(r.uri);
    try { await img.decode(); } catch { toast(t("edPhotoFailed", locale), true); return null; }
    return { ...r, w: img.naturalWidth, h: img.naturalHeight };
  };
  const addPhoto = async () => {
    const f = await pickImage();
    if (!f) return;
    const q = P.addClips(live.current, [f], T, (x) => P.photoClip(x, x.w, x.h));
    edit(strip(q));
    setSel({ kind: "clip", id: q._new });
  };
  const addOverlay = async () => {
    const f = await pickImage();
    if (f) addLayer({ kind: "image", uri: f.uri, text: f.name || "", size: 0.4, x: 0.5, y: 0.45, anim: "none" });
  };
  const addSticker = () => setSheet({ kind: "sticker", pick: (e) => addLayer({ kind: "sticker", text: e, size: 0.12, x: 0.5, y: 0.4, anim: "pop" }) });
  const addShape = () => addLayer({ kind: "shape", shape: "ellipse", color: "#ff4d4d", size: 0.35, x: 0.5, y: 0.45, anim: "none" });
  const detach = (c) => {
    const q = P.detachAudio(p, c.id);
    if (!q) return toast(t(c.speed !== 1 ? "edDetachSpeed" : "edDetachNone", locale), true);
    edit(strip(q));
    setSel({ kind: "audio", id: q._new });
    toast(t("edDetached", locale));
  };
  const addLogo = async () => {
    const r = await Fiksa.pickFile({ mime: "image/*" }).catch(() => ({}));
    if (!r.uri) return;
    edit({ ...p, logo: { uri: r.uri, name: r.name, x: 0.85, y: 0.12, size: 0.18, opacity: 0.9 } });
    setSel({ kind: "logo", id: "logo" });
  };
  const addPip = ([v]) => {
    const q = P.addPip(p, v, T);
    if (!q) return toast(tf("edPipMax", locale, { n: P.MAX_PIPS }), true);
    edit(strip(q));
    setSel({ kind: "pip", id: q._new });
  };
  const starting = useRef(false);   // a second tap while the mic permission dialog is up
  const voice = async () => {
    if (rec) return stopVoice();
    if (starting.current) return;
    starting.current = true;
    try {
      await Fiksa.recordStart();
      setRec({ start: T >= end - 0.1 ? 0 : T });
      if (T >= end - 0.1) setT(0);
      setPlaying(true);
    } catch (e) {
      toast(t(e?.code === "mic_denied" ? "edMicDenied" : "edRecordFailed", locale), true);
    } finally {
      starting.current = false;
    }
  };
  const stopVoice = async () => {
    const r0 = rec;
    setRec(null);
    setPlaying(false);
    try {
      const r = await Fiksa.recordStop();
      const q = P.addAudio(live.current, "voice", r, r0.start);
      edit(strip(q));
      setSel({ kind: "audio", id: q._new });
    } catch {
      toast(t("edRecordFailed", locale), true);
    }
  };
  // The timeline reaching its end stops the take.
  useEffect(() => { if (rec && !playing) stopVoice(); }, [playing]);   // eslint-disable-line react-hooks/exhaustive-deps

  const del = () => {
    if (selected.kind === "clip") {
      if (p.clips.length < 2) return toast(t("edLastClip", locale), true);
      edit(P.removeClip(p, item.id));
    } else if (selected.kind === "text") edit({ ...p, texts: p.texts.filter((x) => x.id !== item.id) });
    else if (selected.kind === "audio") edit({ ...p, audio: p.audio.filter((x) => x.id !== item.id) });
    else if (selected.kind === "pip") edit({ ...p, pips: p.pips.filter((x) => x.id !== item.id) });
    else edit({ ...p, [selected.kind]: null });
    setSel(null);
  };
  const open = (kind) => setSheet({ kind });
  const splitItem = (kind) => {
    const q = P.splitItem(p, kind, item.id, T);
    if (!q) return toast(t("edSplitEdge", locale), true);
    edit(q);
  };
  // A key at the playhead, or, on one, none. From the second key on, the layer moves.
  const toggleKey = () => {
    setPlaying(false);
    const q = P.toggleKey(p, item.id, T);
    if (!q) return toast(t("edKeyOff", locale), true);
    edit(q);
    const n = q.texts.find((x) => x.id === item.id).keys.length;
    toast(n === 0 ? t("edKeysGone", locale) : n === 1 ? t("edKeyFirst", locale) : tf("edKeyCount", locale, { n }));
  };

  let tools;
  if (selected?.kind === "clip") {
    const c = item;
    tools = c.kind === "video" ? [
      ["split", "edSplit", splitHere],
      ["scissors", "edTrim", () => { setPlaying(false); setTrim({ id: c.id, at: c.in, at0: clipAtHead?.clip.id === c.id ? clipAtHead.local : null }); }],
      ["gauge", "edSpeed", () => open("speed")],
      [c.volume ? "volume" : "mute", "edVolume", () => open("volume")],
      ["droplet", "edColor", () => open("color")],
      ["rotate", "edRotate", () => edit(P.patchClip(p, c.id, { rotate: (c.rotate + 90) % 360 }))],
      ["flip", "edFlip", () => edit(P.patchClip(p, c.id, { flip: !c.flip }))],
      ["crop", "edFrame", () => open("frame")],
      ["snowflake", "edFreeze", freeze],
      ["unlink", "edDetach", () => detach(c)],
      ["copy", "edDuplicate", () => edit(P.duplicateClip(p, c.id))],
      ["trash", "delete", del],
    ] : [
      ["clock", "edDuration", () => open("duration")],
      ["droplet", "edColor", () => open("color")],
      ["rotate", "edRotate", () => edit(P.patchClip(p, c.id, { rotate: (c.rotate + 90) % 360 }))],
      ["crop", "edFrame", () => open("frame")],
      ["copy", "edDuplicate", () => edit(P.duplicateClip(p, c.id))],
      ["trash", "delete", del],
    ];
  } else if (selected?.kind === "text") {
    const kind = item.kind || "text";
    tools = [
      ...(kind === "text" ? [["type", "edEditText", () => open("text-edit")]] : []),
      ...(kind === "sticker" ? [["smile", "edSticker", () => setSheet({ kind: "sticker", pick: (e) => edit(P.patchText(p, item.id, { text: e })) })]] : []),
      ...(kind === "text" || kind === "shape" ? [["sparkles", "edStyle", () => open("text-style")]] : []),
      ["move", "edLayer", () => open("layer")],
      [P.hasKeyAt(item, T) ? "diamond-on" : "diamond", P.hasKeyAt(item, T) ? "edKeyDel" : "edKeyAdd", toggleKey],
      ["split", "edSplit", () => splitItem("text")],
      ["copy", "edDuplicate", () => edit(P.duplicateText(p, item.id))],
      ["trash", "delete", del],
    ];
  } else if (selected) {
    tools = [
      [selected.kind === "logo" ? "image" : "volume", selected.kind === "logo" ? "edLogoLook" : selected.kind === "pip" ? "edPipLook" : "edVolume", () => open(selected.kind)],
      ...(selected.kind !== "logo" ? [
        ["clock", "edToHead", () => edit((selected.kind === "pip" ? P.patchPip : P.patchAudio)(p, item.id, { start: Math.min(T, Math.max(0, end - 0.5)) }))],
        ["split", "edSplit", () => splitItem(selected.kind)],
      ] : []),
      ["trash", "delete", del],
    ];
  } else {
    tools = [
      ["plus", "edAddVideo", () => setPicker("add")],
      ["camera", "edPhoto", addPhoto],
      ["type", "edText", addText],
      ["smile", "edSticker", addSticker],
      ["shapes", "edShape", addShape],
      ["layers", "edOverlay", addOverlay],
      ["music", "edMusic", addMusic],
      ["mic", "edVoice", voice],
      ["pip", "edPip", () => setPicker("pip")],
      ["image", "edLogo", addLogo],
      ["ratio", "edFormat", () => open("format")],
    ];
  }

  // ── Trimming: the shared filmstrip over the clip's whole source ───────────
  const trimmed = trim && p.clips.find((c) => c.id === trim.id);
  const stripRef = useRef(null);
  const [frames, setFrames] = useState([]);
  useEffect(() => {
    if (!trimmed) return;
    Fiksa.frames({ uri: trimmed.uri, key: `${trimmed.vid}-${trimmed.modified}`, count: 10, width: 160, height: 90 })
      .then((r) => setFrames(r.paths.map(fileSrc)), () => setFrames([]));
  }, [trimmed?.uri]);   // eslint-disable-line react-hooks/exhaustive-deps
  const snapLast = useRef(null);
  const trimHandle = (side, f) => {
    const c = trimmed;
    let s = f * c.src;
    // Sticks to where the playhead was, with a tick.
    if (trim.at0 != null && Math.abs(s - trim.at0) * (stripRef.current.clientWidth / c.src) <= 10) {
      s = trim.at0;
      if (snapLast.current !== side) { snapLast.current = side; Fiksa.haptic().catch(() => {}); }
    } else snapLast.current = null;
    const next = side === "l" ? { in: Math.min(s, c.out - P.MIN_CLIP) } : { out: Math.max(s, c.in + P.MIN_CLIP) };
    edit(P.patchClip(p, c.id, next), `trim-${c.id}`);
    setTrim({ ...trim, at: side === "l" ? next.in : next.out });
  };

  const exportBtn = (
    <button className="ed-export" onClick={() => { setPlaying(false); open("export"); }} disabled={!p.clips.length}>
      <Icon name="upload" className="ic-s" />{t("edExport", locale)}
    </button>
  );

  return (
    <div className="screen no-tabs ed">
      <div className="topbar">
        <button className="iconbtn" aria-label={t("back", locale)} onClick={leave}><Icon name="chevron-left" /></button>
        <button className="topbar-title ed-title" onClick={() => open("rename")}>{p.name}</button>
        {exportBtn}
      </div>

      <Preview p={p} T={T} playing={playing} onTime={setT} onPlaying={setPlaying} sel={selected} onSelect={pick}
        trim={trimmed ? { clip: trimmed, at: trim.at } : null} silent={!!rec} onDims={onDims} onFlash={showFlash}
        onMoveItem={(kind, id, x, y) => edit((q) => (kind === "text" ? P.setLayer(q, id, T, { x, y }) : kind === "pip" ? P.patchPip(q, id, { x, y }) : { ...q, logo: { ...q.logo, x, y } }), `move-${id}`)}
        onPinch={(kind, id, size, rot) => edit((q) => {
          // Within the sheets' own ranges.
          const lim = (a, b) => Math.min(b, Math.max(a, size));
          if (kind === "pip") return P.patchPip(q, id, { size: lim(0.15, 1) });
          if (kind === "logo") return { ...q, logo: { ...q.logo, size: lim(0.06, 0.5) } };
          const x = q.texts.find((o) => o.id === id);
          const font = !x.kind || x.kind === "text" || x.kind === "sticker";
          return P.setLayer(q, id, T, { size: font ? lim(0.03, 0.3) : lim(0.08, 1), rot });
        }, `pinch-${id}`)} />
      {flash && <div key={flash.key} className={`vflash ed-flash ${flash.side}`}>{flash.text}</div>}

      <div className="ed-controls">
        <button className="iconbtn" aria-label={t(playing ? "mPause" : "mPlay", locale)} disabled={!!trim}
          onClick={() => { if (!playing && T >= end - 0.05) setT(0); setPlaying(!playing); }}>
          <Icon name={playing ? "pause" : "play"} />
        </button>
        <span className="ed-time tnum">{fmtTime(T)} <span>/ {fmtTime(end)}</span></span>
        {rec && <span className="ed-rec"><span className="ed-rec-dot" />{t("edRecording", locale)}</span>}
        <span style={{ flex: 1 }} />
        <button className="iconbtn" aria-label={t("edUndo", locale)} onClick={undo} disabled={!canUndo || !!trim}><Icon name="undo" /></button>
        <button className="iconbtn" aria-label={t("edRedo", locale)} onClick={redo} disabled={!canRedo || !!trim}><Icon name="redo" /></button>
      </div>

      <div ref={bottom} className="ed-bottom">
        {trimmed ? (
          <div className="ed-trim">
            <ClipStrip ref={stripRef} locale={locale} frames={frames} dur={trimmed.src} a={trimmed.in} b={trimmed.out} cur={trim.at}
              onSeek={(f) => setTrim({ ...trim, at: Math.max(trimmed.in, Math.min(trimmed.out, f * trimmed.src)) })}
              onHandle={trimHandle} />
            <div className="tl-info">
              <span>{fmtTime(trimmed.in)}</span>
              <span className="tl-mid"><span className="mode">{t("edTrim", locale)}</span><span>{tf("mFragment", locale, { time: fmtTime(trimmed.out - trimmed.in) })}</span></span>
              <span>{fmtTime(trimmed.out)}</span>
            </div>
            <button className="btn" style={{ marginTop: 14 }} onClick={() => setTrim(null)}><Icon name="check" className="ic-s" />{t("edDone", locale)}</button>
          </div>
        ) : (
          <>
            <Timeline locale={locale} p={p} T={T} pps={pps} setPps={setPps} sel={selected} onSelect={pick} onSeek={seek} onEdit={edit}
              onTransition={(id) => { setSel({ kind: "clip", id }); open("transition"); }} onAdd={() => setPicker("add")} />
            <div className="ed-tools scroll" role="toolbar">
              {selected && (
                <button className="ed-tool back" onClick={() => setSel(null)} aria-label={t("selClear", locale)}><Icon name="chevron-left" /></button>
              )}
              {tools.map(([icon, label, fn]) => (
                <button key={label} className={`ed-tool${label === "delete" ? " danger" : ""}${label === "edVoice" && rec ? " live" : ""}`} onClick={fn}>
                  <Icon name={label === "edVoice" && rec ? "stop" : icon} />{t(label === "edVoice" && rec ? "edStop" : label, locale)}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {picker && (
        <VideoPicker locale={locale} videos={videos} single={picker === "pip"} onClose={() => setPicker(null)}
          onPick={(vs) => (picker === "pip" ? addPip(vs) : edit(strip(P.addClips(p, vs, T))))} />
      )}
      {sheet && (
        <ToolSheet locale={locale} sheet={sheet} p={p} item={item} T={T} edit={edit} toast={toast} onClose={() => setSheet(null)} />
      )}
    </div>
  );
}

// ── Sheets ───────────────────────────────────────────────────────────────────

function Slider({ label, value, min, max, step = 0.01, show, onChange }) {
  return (
    <label className="ed-slider">
      <span className="ed-slider-top"><span>{label}</span><b className="tnum">{show(value)}</b></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

function Seg({ value, options, onChange, label }) {
  return (
    <div className="segtrack" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={String(v)} className={`seg${value === v ? " on" : ""}`} role="radio" aria-checked={value === v} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  );
}

const COLORS = ["#ffffff", "#111111", "#ffd400", "#ff4d4d", "#4dd2ff", "#7cff6b", "#ff7ad9"];
const BARS = ["#000000", "#ffffff", "#ffd400", "#ff4d4d", "#4dd2ff", "#7cff6b"];

function ToolSheet({ locale, sheet, p, item, T, edit, toast, onClose }) {
  const L = (k) => t(k, locale);
  const num = (n, d = 0) => n.toLocaleString(localeTag(locale), { maximumFractionDigits: d, minimumFractionDigits: d });
  const sec = (n) => `${num(n, 1)} ${L("edSec")}`;
  const clip = (patch, key) => edit(P.patchClip(p, item.id, patch), key && `${key}-${item.id}`);
  let body;
  switch (sheet.kind) {
    case "speed":
      body = <>
        <h2 className="h-md ed-h">{L("edSpeed")}</h2>
        <div className="ed-chips">
          {P.SPEEDS.map((n) => <button key={n} className={`chip${item.speed === n ? " on" : ""}`} onClick={() => clip({ speed: n })}>{num(n, 2).replace(/[.,]?0+$/, "")}×</button>)}
        </div>
        <p className="note">{tf("edSpeedNote", locale, { time: fmtTime(P.clipLen(item)) })}</p>
      </>;
      break;
    case "volume":
      body = <>
        <h2 className="h-md ed-h">{L("edVolume")}</h2>
        <Slider label={L("edLevel")} value={item.volume} min={0} max={1} show={pct} onChange={(v) => clip({ volume: v }, "vol")} />
        <div className="pair" style={{ marginTop: 14 }}>
          <button className="btn neutral" onClick={() => clip({ volume: item.volume ? 0 : 1 })}><Icon name={item.volume ? "mute" : "volume"} className="ic-s" />{L(item.volume ? "edMute" : "edUnmute")}</button>
          <button className="btn neutral" onClick={() => { edit({ ...p, clips: p.clips.map((c) => (c.kind === "video" ? { ...c, volume: item.volume } : c)) }); toast(L("edAppliedAll")); }}>{L("edToAll")}</button>
        </div>
      </>;
      break;
    case "color": {
      const a = item.adjust || { b: 0, c: 0, s: 0 };
      const adj = (k, v) => clip({ adjust: { ...a, [k]: v } }, `adj-${k}`);
      const signed = (v) => `${v > 0 ? "+" : ""}${Math.round(v * 100)}`;
      body = <>
        <h2 className="h-md ed-h">{L("edColor")}</h2>
        <div className="ed-chips">
          {P.FILTERS.map((f) => <button key={f} className={`chip${item.filter === f ? " on" : ""}`} onClick={() => clip({ filter: f })}>{L(`edF_${f}`)}</button>)}
        </div>
        <Slider label={L("edBrightness")} value={a.b} min={-0.3} max={0.3} show={(v) => signed(v / 0.3)} onChange={(v) => adj("b", v)} />
        <Slider label={L("edContrast")} value={a.c} min={-0.5} max={0.5} show={(v) => signed(v / 0.5)} onChange={(v) => adj("c", v)} />
        <Slider label={L("edSaturation")} value={a.s} min={-1} max={1} show={signed} onChange={(v) => adj("s", v)} />
        <Slider label={L("edBlur")} value={item.blur || 0} min={0} max={1} show={pct} onChange={(v) => clip({ blur: v }, "blur")} />
        <div className="pair" style={{ marginTop: 14 }}>
          <button className="btn neutral" onClick={() => clip({ adjust: { b: 0, c: 0, s: 0 }, filter: "none", blur: 0 })}>{L("edReset")}</button>
          <button className="btn neutral" onClick={() => { edit({ ...p, clips: p.clips.map((c) => ({ ...c, adjust: a, filter: item.filter })) }); toast(L("edAppliedAll")); }}>{L("edToAll")}</button>
        </div>
      </>;
      break;
    }
    case "frame":
      body = <>
        <h2 className="h-md ed-h">{L("edFrame")}</h2>
        <div className="lbl">{L("edPushIn")}</div>
        <Seg value={item.zoom} label={L("edPushIn")} onChange={(v) => clip({ zoom: v })}
          options={[["none", L("edZoomNone")], ["in", L("edZoomIn")], ["out", L("edZoomOut")]]} />
        <div className="gap16" />
        {p.format !== "source" && p.fill === "crop"
          ? <Slider label={L("edPan")} value={item.pan} min={0} max={1} show={pct} onChange={(v) => clip({ pan: v }, "pan")} />
          : <p className="note">{L("edPanHint")}</p>}
      </>;
      break;
    case "duration":
      body = <>
        <h2 className="h-md ed-h">{L("edDuration")}</h2>
        <Slider label={L("edFreezeLen")} value={item.out} min={0.5} max={10} step={0.1} show={sec} onChange={(v) => clip({ src: v, in: 0, out: v }, "dur")} />
      </>;
      break;
    case "transition":
      body = <>
        <h2 className="h-md ed-h">{L("edTransition")}</h2>
        <Seg value={item.trans} label={L("edTransition")} onChange={(v) => clip({ trans: v })}
          options={[["none", L("edTransNone")], ["black", L("edTransBlack")], ["white", L("edTransWhite")]]} />
        <button className="btn neutral" style={{ marginTop: 14 }}
          onClick={() => { edit({ ...p, clips: p.clips.map((c, i) => (i ? { ...c, trans: item.trans } : c)) }); toast(L("edAppliedAll")); }}>{L("edToAllCuts")}</button>
      </>;
      break;
    case "format":
      body = <>
        <h2 className="h-md ed-h">{L("edFormat")}</h2>
        <div className="ed-chips">
          {Object.keys(P.FORMATS).map((f) => <button key={f} className={`chip${p.format === f ? " on" : ""}`} onClick={() => edit({ ...p, format: f })}>{f === "source" ? L("edFmtSource") : f}</button>)}
        </div>
        <div className="lbl" style={{ marginTop: 6 }}>{L("edFill")}</div>
        <Seg value={p.fill} label={L("edFill")} onChange={(v) => edit({ ...p, fill: v })}
          options={[["blur", L("edFillBlur")], ["black", L("edFillBlack")], ["crop", L("edFillCrop")]]} />
        {p.fill === "black" && (() => {
          const bg = p.bg || "#000000";
          return (
            <div className="ed-swatches" role="group" aria-label={L("edBarColor")}>
              {BARS.map((col) => <button key={col} className={`swatch${bg === col ? " on" : ""}`} aria-label={col} onClick={() => edit({ ...p, bg: col })}><span style={{ background: col }} /></button>)}
              {/* Any other colour: the system's own picker. */}
              <label className={`swatch${BARS.includes(bg) ? "" : " on"}`} aria-label={L("edBarColor")}>
                <span className="ed-any" style={BARS.includes(bg) ? undefined : { background: bg }} />
                <input type="color" value={bg} onChange={(e) => edit({ ...p, bg: e.target.value }, "bg")} hidden />
              </label>
            </div>
          );
        })()}
        <p className="note">{L("edFillNote")}</p>
      </>;
      break;
    case "text-edit":
      if (!item) return null;
      return <TextEdit locale={locale} text={item.text} onDone={(text) => { edit(P.patchText(p, item.id, { text: text || L("edTextDefault") })); onClose(); }} />;
    case "text-style": {
      const x = (patch, key) => edit(P.setLayer(p, item.id, T, patch), key && `${key}-${item.id}`);
      const v = P.layerAt(item, T);
      if (item.kind === "shape") {
        body = <>
          <h2 className="h-md ed-h">{L("edShape")}</h2>
          <div className="ed-chips">
            {P.SHAPES.map((s) => (
              <button key={s} className={`ed-shape-btn${item.shape === s ? " on" : ""}`} aria-label={L(`edShape_${s}`)} onClick={() => x({ shape: s })}>
                <Shape shape={s} color={item.color} w={40} />
              </button>
            ))}
          </div>
          <div className="ed-swatches">
            {COLORS.map((col) => <button key={col} className={`swatch${item.color === col ? " on" : ""}`} aria-label={col} onClick={() => x({ color: col })}><span style={{ background: col }} /></button>)}
          </div>
        </>;
        break;
      }
      body = <>
        <h2 className="h-md ed-h">{L("edStyle")}</h2>
        <Seg value={item.style} label={L("edStyle")} onChange={(v) => x({ style: v })}
          options={[["plain", L("edTsPlain")], ["outline", L("edTsOutline")], ["shadow", L("edTsShadow")], ["box", L("edTsBox")]]} />
        <div style={{ marginTop: 8 }}>
          <Seg value={item.align || "center"} label={L("edAlign")} onChange={(v) => x({ align: v })}
            options={[["left", L("edAlignLeft")], ["center", L("edAlignCenter")], ["right", L("edAlignRight")]]} />
        </div>
        <div className="ed-chips" style={{ marginTop: 10 }}>
          {P.FONTS.map((f) => <button key={f} className={`chip${(item.font || "sans-serif") === f ? " on" : ""}`} style={{ fontFamily: f, fontWeight: 700 }} onClick={() => x({ font: f })}>{L(`edFont_${f}`)}</button>)}
        </div>
        <div className="ed-swatches">
          {COLORS.map((col) => <button key={col} className={`swatch${item.color === col ? " on" : ""}`} aria-label={col} onClick={() => x({ color: col })}><span style={{ background: col }} /></button>)}
        </div>
        <Slider label={L("edTextSize")} value={v.size} min={0.03} max={0.15} step={0.005} show={(v) => num(v * 100, 1)} onChange={(v) => x({ size: v }, "size")} />
        <div className="lbl" style={{ marginTop: 8 }}>{L("edAnim")}</div>
        <Seg value={item.anim} label={L("edAnim")} onChange={(v) => x({ anim: v })}
          options={[["none", L("edAnimNone")], ["fade", L("edAnimFade")], ["slide", L("edAnimSlide")], ["pop", L("edAnimPop")]]} />
        <p className="note">{L("edTextHint")}</p>
      </>;
      break;
    }
    case "audio": {
      const a = (patch, key) => edit(P.patchAudio(p, item.id, patch), key && `${key}-${item.id}`);
      const len = item.out - item.in;
      body = <>
        <h2 className="h-md ed-h">{L(item.kind === "voice" ? "edVoice" : "edMusic")}</h2>
        {item.name && <p className="sub" style={{ marginBottom: 12 }}>{item.name}</p>}
        <Slider label={L("edLevel")} value={item.volume} min={0} max={1} show={pct} onChange={(v) => a({ volume: v }, "vol")} />
        <Slider label={L("edFadeIn")} value={item.fadeIn} min={0} max={Math.min(5, len / 2)} step={0.1} show={sec} onChange={(v) => a({ fadeIn: v }, "fin")} />
        <Slider label={L("edFadeOut")} value={item.fadeOut} min={0} max={Math.min(5, len / 2)} step={0.1} show={sec} onChange={(v) => a({ fadeOut: v }, "fout")} />
      </>;
      break;
    }
    case "pip": {
      const x = (patch, key) => edit(P.patchPip(p, item.id, patch), `${key}-${item.id}`);
      body = <>
        <h2 className="h-md ed-h">{L("edPip")}</h2>
        <Slider label={L("edSize")} value={item.size} min={0.15} max={1} show={pct} onChange={(v) => x({ size: v }, "pip-size")} />
        <Slider label={L("edOpacity")} value={item.opacity ?? 1} min={0.1} max={1} show={pct} onChange={(v) => x({ opacity: v }, "pip-op")} />
        <Slider label={L("edLevel")} value={item.volume} min={0} max={1} show={pct} onChange={(v) => x({ volume: v }, "pip-vol")} />
        <p className="note">{L("edMoveHint")}</p>
      </>;
      break;
    }
    case "logo": {
      const x = (patch, key) => edit({ ...p, logo: { ...p.logo, ...patch } }, key);
      body = <>
        <h2 className="h-md ed-h">{L("edLogo")}</h2>
        <Slider label={L("edSize")} value={item.size} min={0.06} max={0.5} show={pct} onChange={(v) => x({ size: v }, "logo-size")} />
        <Slider label={L("edOpacity")} value={item.opacity} min={0.2} max={1} show={pct} onChange={(v) => x({ opacity: v }, "logo-op")} />
        <p className="note">{L("edMoveHint")}</p>
      </>;
      break;
    }
    case "sticker":
      body = <>
        <h2 className="h-md ed-h">{L("edSticker")}</h2>
        <div className="ed-chips">
          {P.STICKERS.map((e) => <button key={e} className="ed-emoji" onClick={() => { sheet.pick(e); onClose(); }}>{e}</button>)}
        </div>
      </>;
      break;
    case "layer": {
      const x = (patch, key) => edit(P.setLayer(p, item.id, T, patch), key && `${key}-${item.id}`);
      const v = P.layerAt(item, T);
      const font = !item.kind || item.kind === "text" || item.kind === "sticker";
      body = <>
        <h2 className="h-md ed-h">{L("edLayer")}</h2>
        {font
          ? <Slider label={L("edSize")} value={v.size} min={0.03} max={0.3} step={0.005} show={(n) => num(n * 100, 1)} onChange={(n) => x({ size: n }, "size")} />
          : <Slider label={L("edSize")} value={v.size} min={0.08} max={1} show={pct} onChange={(n) => x({ size: n }, "size")} />}
        <Slider label={L("edRotation")} value={v.rot} min={-180} max={180} step={1} show={(n) => `${Math.round(n)}°`} onChange={(n) => x({ rot: n }, "rot")} />
        <Slider label={L("edOpacity")} value={v.opacity} min={0.1} max={1} show={pct} onChange={(n) => x({ opacity: n }, "op")} />
        <div className="pair" style={{ marginTop: 12 }}>
          <button className="btn neutral" onClick={() => edit(P.moveLayer(p, item.id, false))}>{L("edToBack")}</button>
          <button className="btn neutral" onClick={() => edit(P.moveLayer(p, item.id, true))}>{L("edToFront")}</button>
        </div>
        {item.keys?.length > 0 && <>
          <p className="note">{tf("edKeysNote", locale, { n: item.keys.length })}</p>
          <button className="btn neutral" style={{ marginTop: 8 }} onClick={() => edit(P.patchText(p, item.id, { keys: [], ...v }))}>{L("edKeysClear")}</button>
        </>}
        {item.kind && item.kind !== "text" && <>
          <div className="lbl" style={{ marginTop: 8 }}>{L("edAnim")}</div>
          <Seg value={item.anim} label={L("edAnim")} onChange={(v) => x({ anim: v })}
            options={[["none", L("edAnimNone")], ["fade", L("edAnimFade")], ["slide", L("edAnimSlide")], ["pop", L("edAnimPop")]]} />
        </>}
        <p className="note">{L("edMoveHint")}</p>
      </>;
      break;
    }
    case "rename":
      return <TextEdit locale={locale} title={L("edRename")} text={p.name} single onDone={(name) => { if (name.trim()) edit({ ...p, name: name.trim() }); onClose(); }} />;
    case "export":
      return <ExportSheet locale={locale} p={p} preset0={sheet.preset} toast={toast} onClose={onClose} />;
    default:
      return null;
  }
  if (!item && sheet.kind !== "format" && sheet.kind !== "sticker") return null;
  return <Sheet onClose={onClose}>{body}</Sheet>;
}

function TextEdit({ locale, title, text, single, onDone }) {
  const [value, setValue] = useState(text);
  const Field = single ? "input" : "textarea";
  return (
    <Sheet onClose={() => onDone(value)}>
      <h2 className="h-md ed-h">{title || t("edEditText", locale)}</h2>
      <Field className={`field${single ? "" : " ed-area"}`} value={value} autoFocus maxLength={single ? 120 : 300}
        onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.target.select()} enterKeyHint="done"
        onKeyDown={(e) => { if (single && e.key === "Enter") onDone(value); }} />
      <button className="btn" style={{ marginTop: 14 }} onClick={() => onDone(value)}>{t("edDone", locale)}</button>
    </Sheet>
  );
}

// ── Export ───────────────────────────────────────────────────────────────────

const PRESETS = {
  original: { short: 0, fps: 0 },
  shorts: { aspect: 9 / 16, short: 1080, fps: 60 },
  youtube: { aspect: 16 / 9, short: 1080, fps: 0 },
  discord: null,
};
const QUALITIES = [0, 720, 1080, 1440, 2160];
const LIMITS = [10, 50, 500];

function ExportSheet({ locale, p, preset0, toast, onClose }) {
  const L = (k) => t(k, locale);
  const [preset, setPreset] = useState(preset0 || "original");
  const [short, setShort] = useState(null);   // null: the preset's own
  const [fps, setFps] = useState(null);
  const [mb, setMb] = useState(10);
  const [name, setName] = useState(p.name);
  const [busy, setBusy] = useState(null);
  const [done, setDone] = useState(null);

  const base = PRESETS[preset];
  const opts = base ? { aspect: base.aspect, short: short ?? base.short, fps: fps ?? base.fps, lossless: preset === "original" } : P.sizeLimit(p, mb);
  const copy = preset === "original" && P.onlyCuts(p) && !opts.short && !opts.fps;
  const reshape = opts.aspect && Math.abs(opts.aspect - (P.FORMATS[p.format] || 0)) > 0.01;

  const run = async () => {
    setBusy(0);
    const sub = await Fiksa.addListener("renderProgress", (e) => setBusy(Math.round(e.progress)));
    try {
      const title = name.trim() || p.name;
      const r = await Fiksa.render({ spec: P.toSpec(p, { ...opts, name: title, notify: { title: tf("edExporting", locale, { name: title }), done: L("edExportDone"), failed: L("edExportFailed") } }) });
      setDone(r);
    } catch (e) {
      if (e?.code !== "cancelled") toast(L("edExportFailed"), true);
      setBusy(null);
    } finally {
      sub.remove();
    }
  };
  const working = busy !== null && !done;

  if (done) {
    return (
      <Sheet onClose={onClose}>
        <div className="badge plain"><Icon name="check" /></div>
        <h2 className="h-md">{L("edExportDone")}</h2>
        <p className="sub" style={{ margin: "6px 0 20px" }}>{L("edSavedTo")}</p>
        <div className="pair">
          <button className="btn alt" onClick={onClose}>{L("edDone")}</button>
          <button className="btn" onClick={() => Fiksa.share({ uri: done.uri }).catch(() => {})}><Icon name="share" className="ic-s" />{L("edShare")}</button>
        </div>
      </Sheet>
    );
  }

  const chips = (list, value, set, show) => (
    <div className="ed-chips">
      {list.map((v) => <button key={v} className={`chip${value === v ? " on" : ""}`} disabled={working} onClick={() => set(v)}>{show(v)}</button>)}
    </div>
  );
  return (
    <Sheet onClose={working ? () => {} : onClose}>
      <h2 className="h-md ed-h">{L("edExport")}</h2>
      <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder={L("clipTitle")} maxLength={120} enterKeyHint="done" disabled={working} />
      <div className="lbl" style={{ marginTop: 16 }}>{L("edPreset")}</div>
      {chips(Object.keys(PRESETS), preset, (v) => { setPreset(v); setShort(null); setFps(null); }, (v) => L(`edP_${v}`))}
      {base ? <>
        <div className="lbl">{L("edQuality")}</div>
        {chips(QUALITIES, opts.short, setShort, (v) => (v ? (v === 2160 ? "4K" : `${v}p`) : L("edAsSource")))}
        <div className="lbl">{L("edFps")}</div>
        {chips([0, 30, 60], opts.fps, setFps, (v) => (v ? String(v) : L("edAsSource")))}
      </> : <>
        <div className="lbl">{L("edLimit")}</div>
        {chips(LIMITS, mb, setMb, (v) => `${v} ${t("admUnits", locale).split(",")[2]}`)}
      </>}
      <p className="note">
        {copy ? L("edCopyNote")
          : !base ? tf("edLimitNote", locale, { rate: num1(opts.bitrate / 1e6, locale), p: opts.short })
          : reshape ? tf("edReshapeNote", locale, { shape: opts.aspect > 1 ? "16:9" : "9:16", fill: L(`edFill${p.fill[0].toUpperCase()}${p.fill.slice(1)}`) })
          : L("edEncodeNote")}
      </p>
      <div className="gap16" />
      {working ? (
        <div className="pair">
          <button className="btn alt" onClick={() => Fiksa.cancelRender()}>{L("cancel")}</button>
          <button className="btn" disabled><span className="spin" />{busy > 0 ? tf("edExportingN", locale, { n: busy }) : L("edExportingDots")}</button>
        </div>
      ) : (
        <button className="btn" onClick={run}><Icon name="upload" className="ic-s" />{L("edExport")}</button>
      )}
      {working && <p className="note">{L("edBackgroundNote")}</p>}
    </Sheet>
  );
}

const num1 = (n, locale) => n.toLocaleString(localeTag(locale), { maximumFractionDigits: 1 });
