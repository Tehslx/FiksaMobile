// The editor's timeline, as in CapCut: the playhead stands in the middle and the tracks
// scroll under it. Clips in a row with their frames; text, music / voice-over and the
// picture in picture on rows below. A tap selects, a long press on a clip lifts it to
// move it, two fingers zoom; the handles of a selected bar stretch it, its body moves
// it, and both stick to the playhead and to other edges with a light tick.
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Fiksa, fileSrc } from "../native";
import { Icon, fmtTime } from "../ui";
import { t } from "../../../src/i18n";
import { layout, total, moveClip, patchText, patchAudio, patchPip } from "./project";

const SNAP_PX = 10;
const STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];

// Frames of a source, fetched once per file for the whole session.
const strips = new Map();
function useFrames(c) {
  const key = c.kind === "image" ? null : `${c.vid || c.uri}-${c.modified || 0}`;
  const [paths, setPaths] = useState(() => strips.get(key) || []);
  useEffect(() => {
    if (!key || strips.has(key)) return;
    let alive = true;
    Fiksa.frames({ uri: c.uri, key: `ed-${key}`.replace(/[^\w-]/g, "_"), count: 12, width: 120, height: 68 })
      .then((r) => { const s = r.paths.map(fileSrc); strips.set(key, s); if (alive) setPaths(s); }, () => {});
    return () => { alive = false; };
  }, [key, c.uri]);
  return paths;
}

// A sound's loudness (Fiksa.peaks), once per file for the whole session: its waveform.
const WAVE_RATE = 20;
const waves = new Map();
const Wave = memo(function Wave({ uri, a, b }) {
  const [d, setD] = useState(null);
  useEffect(() => {
    let alive = true;
    if (!waves.has(uri)) {
      waves.set(uri, Fiksa.peaks({ uri, rate: WAVE_RATE }).then((r) => {
        const v = r.peaks.split(",").map(Number);
        // Mirrored about the middle: along the top, then back along the bottom.
        return `M0 128${v.map((x, i) => `L${i} ${128 - x / 2}`).join("")}${v.map((x, i) => `L${i} ${128 + x / 2}`).reverse().join("")}Z`;
      }));
    }
    waves.get(uri).then((path) => alive && setD(path), () => {});
    return () => { alive = false; };
  }, [uri]);
  // The file's whole waveform, the part from a to b (seconds on it) stretched over the bar.
  return d && (
    <svg className="tl-wave" viewBox={`${a * WAVE_RATE} 0 ${Math.max(0.01, (b - a) * WAVE_RATE)} 256`} preserveAspectRatio="none" aria-hidden="true">
      <path d={d} />
    </svg>
  );
});

/** A clip on the row: its source's frames, shifted so the cut part shows. */
const Block = memo(function Block({ c, left, width, pps, on, lifted }) {
  const frames = useFrames(c);
  const full = (c.src / (c.kind === "image" ? 1 : c.speed)) * pps;
  const shift = (c.in / (c.kind === "image" ? 1 : c.speed)) * pps;
  return (
    <div className={`tl-clip${on ? " on" : ""}${lifted ? " lifted" : ""}`} data-clip={c.id} style={{ left, width }}>
      {c.kind === "image"
        ? <div className="tl-still" style={{ backgroundImage: `url("${fileSrc(c.uri)}")` }} />
        : <div className="tl-frames" style={{ width: full, transform: `translateX(${-shift}px)` }}>{frames.map((src, i) => <img key={i} src={src} alt="" />)}</div>}
      {c.kind === "image" && <span className="tl-tag"><Icon name={c.uri.startsWith("content:") ? "image" : "snowflake"} className="ic-xs" /></span>}
      {c.speed !== 1 && c.kind !== "image" && <span className="tl-tag">{c.speed}×</span>}
      {c.volume === 0 && c.kind !== "image" && <span className="tl-tag r"><Icon name="mute" className="ic-xs" /></span>}
    </div>
  );
});

export default function Timeline({ locale, p, T, pps, setPps, sel, onSelect, onSeek, onEdit, onTransition, onAdd }) {
  const ref = useRef(null);
  const [vw, setVw] = useState(360);
  const [lift, setLift] = useState(null);   // a clip held up to move: { from, x }
  const end = total(p);
  const segs = layout(p);
  const pad = vw / 2;
  const X = (s) => pad + s * pps;

  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => setVw(e.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);

  // The playhead in the middle: T moves the tracks, a finger on them moves T.
  const lock = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const want = T * pps;
    if (Math.abs(el.scrollLeft - want) > 1) { lock.current = want; el.scrollLeft = want; }
  }, [T, pps, vw]);
  const onScroll = () => {
    const el = ref.current;
    if (lock.current != null && Math.abs(el.scrollLeft - lock.current) <= 1.5) return;
    lock.current = null;
    onSeek(Math.min(end, Math.max(0, el.scrollLeft / pps)));
  };

  const live = useRef({});
  live.current = { p, T, pps, segs, end, onEdit, setPps, onSelect, lift };

  // ── Two fingers zoom; a long press on a clip lifts it to move ─────────────
  useEffect(() => {
    const el = ref.current;
    let pinch = null, hold = null, timer = 0;
    const dist = (e) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const contentX = (clientX) => clientX - el.getBoundingClientRect().left + el.scrollLeft;
    const start = (e) => {
      clearTimeout(timer);
      if (e.touches.length === 2) { hold = null; pinch = { d: dist(e), pps: live.current.pps }; return; }
      const block = e.target.closest("[data-clip]");
      if (!block) return;
      const t0 = e.touches[0];
      hold = { x: t0.clientX, y: t0.clientY, id: block.dataset.clip, on: false };
      timer = setTimeout(() => {
        const from = live.current.p.clips.findIndex((c) => c.id === hold.id);
        if (from < 0) return;
        hold.on = true;
        Fiksa.haptic().catch(() => {});
        setLift({ from, x: contentX(hold.x) });
      }, 380);
    };
    const move = (e) => {
      if (pinch && e.touches.length === 2) {
        e.preventDefault();
        live.current.setPps(Math.max(4, Math.min(400, pinch.pps * (dist(e) / pinch.d))));
        return;
      }
      if (!hold) return;
      const t0 = e.touches[0];
      if (!hold.on) {
        if (Math.hypot(t0.clientX - hold.x, t0.clientY - hold.y) > 8) { clearTimeout(timer); hold = null; }
        return;
      }
      e.preventDefault();   // the clip follows the finger; the row must not scroll under it
      setLift((l) => l && { ...l, x: contentX(t0.clientX) });
    };
    const finish = () => {
      clearTimeout(timer);
      pinch = null;
      if (hold?.on) {
        const { lift, p, onEdit, onSelect } = live.current;
        if (lift) {
          const to = dropIndex(lift);
          if (to !== lift.from) onEdit(moveClip(p, lift.from, to));
          onSelect({ kind: "clip", id: p.clips[lift.from].id });
        }
        setLift(null);
      }
      hold = null;
    };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", finish);
    el.addEventListener("touchcancel", finish);
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", finish);
      el.removeEventListener("touchcancel", finish);
    };
    // dropIndex reads refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Where a lifted clip lands: before the first of the others whose middle is right of the finger. */
  function dropIndex(l) {
    const { segs, pps } = live.current;
    const at = (l.x - ref.current.clientWidth / 2) / pps;
    let t0 = 0;
    const mids = segs.filter((_, i) => i !== l.from).map((s) => { const m = t0 + (s.end - s.start) / 2; t0 += s.end - s.start; return m; });
    const i = mids.findIndex((m) => at < m);
    return i < 0 ? mids.length : i;
  }

  // ── Snapping ──────────────────────────────────────────────────────────────
  const snapper = (skip) => {
    const pts = [0, end, T, ...segs.map((s) => s.end),
      ...p.texts.filter((x) => x.id !== skip).flatMap((x) => [x.start, x.end]),
      ...[...p.audio, ...p.pips].filter((x) => x.id !== skip).flatMap((x) => [x.start, x.start + x.out - x.in])];
    let last = null;
    return (v) => {
      let best = null;
      for (const q of pts) if (best == null || Math.abs(q - v) < Math.abs(best - v)) best = q;
      if (best != null && Math.abs(best - v) * pps <= SNAP_PX) {
        if (last !== best) { last = best; Fiksa.haptic().catch(() => {}); }
        return best;
      }
      last = null;
      return v;
    };
  };

  /** A finger on a selected bar: "l" / "r" stretch it, "body" moves it. */
  const barDrag = (kind, base, part) => (e) => {
    e.stopPropagation();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const snap = snapper(base.id);
    const move = (ev) => {
      const d = (ev.clientX - x0) / pps;
      onEdit((q) => {
        if (kind === "text") {
          const len = base.end - base.start;
          if (part === "l") {
            // Keyframes stay where they were on the timeline.
            const start = Math.max(0, Math.min(snap(base.start + d), base.end - 0.3));
            return patchText(q, base.id, { start, ...(base.keys ? { keys: base.keys.map((k) => ({ ...k, t: k.t + base.start - start })) } : {}) });
          }
          if (part === "r") return patchText(q, base.id, { end: Math.min(total(q), Math.max(snap(base.end + d), base.start + 0.3)) });
          let s = base.start + d;
          const s1 = snap(s);
          s = s1 !== s ? s1 : snap(s + len) - len;
          s = Math.max(0, Math.min(s, total(q) - len));
          return patchText(q, base.id, { start: s, end: s + len });
        }
        // Music, voice, picture in picture: the left handle trims the start, the right one the end.
        const patch = (x) => (kind === "pip" ? patchPip : patchAudio)(q, base.id, x);
        const len = base.out - base.in;
        if (part === "l") {
          const s = Math.max(0, base.start - base.in, Math.min(snap(base.start + d), base.start + len - 0.3));
          return patch({ start: s, in: base.in + (s - base.start) });
        }
        if (part === "r") {
          const e2 = Math.max(base.start + 0.3, Math.min(snap(base.start + len + d), base.start + (base.src - base.in)));
          return patch({ out: base.in + (e2 - base.start) });
        }
        let s = base.start + d;
        const s1 = snap(s);
        s = s1 !== s ? s1 : snap(s + len) - len;
        return patch({ start: Math.max(0, s) });
      }, `bar-${base.id}`);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", () => el.removeEventListener("pointermove", move), { once: true });
  };

  const bar = (kind, x, from, to, label, cls) => {
    const id = x.id;
    const on = sel?.kind === kind && sel.id === id;
    return (
      <div key={id} className={`tl-bar ${cls}${on ? " on" : ""}`} style={{ left: X(from), width: Math.max(4, (to - from) * pps) }}
        onClick={(e) => { e.stopPropagation(); onSelect({ kind, id }); }} onPointerDown={on ? barDrag(kind, x, "body") : undefined}>
        {kind === "audio" && <Wave uri={x.uri} a={x.in} b={x.out} />}
        <span className="tl-bar-label">{label}</span>
        {on && <>
          <span className="tl-grip l" onPointerDown={barDrag(kind, x, "l")} />
          <span className="tl-grip r" onPointerDown={barDrag(kind, x, "r")} />
          {/* Keyframes: a tap puts the playhead on one. */}
          {x.keys?.filter((k) => k.t >= 0 && k.t <= to - from).map((k) => (
            <span key={k.t} className="tl-key" style={{ left: k.t * pps }}
              onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onSeek(from + k.t); }} />
          ))}
        </>}
      </div>
    );
  };

  // A tick every 60 px or more.
  const step = STEPS.find((s) => s * pps >= 60) || 3600;
  const ticks = [];
  for (let s = 0; s <= end + 1e-6; s += step) ticks.push(s);
  const music = p.audio.filter((a) => a.kind === "music");
  const voice = p.audio.filter((a) => a.kind === "voice");
  // Layers at the same time on rows of their own, so each stays in reach.
  // ponytail: three rows at most (the preview keeps its height), past that they overlap on the last.
  const lanesOf = (list, endOf) => {
    const lanes = [];
    for (const x of [...list].sort((a, b) => a.start - b.start)) {
      const i = lanes.findIndex((l) => endOf(l.at(-1)) <= x.start + 0.01);
      if (i >= 0) lanes[i].push(x); else if (lanes.length < 3) lanes.push([x]); else lanes[2].push(x);
    }
    return lanes;
  };
  const lanes = lanesOf(p.texts, (x) => x.end);
  const pipEnd = (x) => x.start + x.out - x.in;
  const width = end * pps + vw;
  const dragged = lift && segs[lift.from];

  return (
    <div className="tl-wrap">
      <div className="tl-scroll scroll" ref={ref} onScroll={onScroll} onClick={() => onSelect(null)}>
        <div className="tl-inner" style={{ width }}>
          <div className="tl-ruler">
            {ticks.map((s) => <span key={s} style={{ left: X(s) }}>{s % 1 ? "·" : fmtTime(s)}</span>)}
          </div>
          <div className="tl-row clips" onClick={(e) => e.stopPropagation()}>
            {segs.map((s) => (
              <div key={s.clip.id} onClick={() => onSelect({ kind: "clip", id: s.clip.id })}>
                <Block c={s.clip} pps={pps} left={X(s.start)} width={Math.max(2, (s.end - s.start) * pps - 2)}
                  on={sel?.kind === "clip" && sel.id === s.clip.id} lifted={dragged?.clip.id === s.clip.id} />
              </div>
            ))}
            {segs.slice(1).map((s) => (
              <button key={`tr-${s.clip.id}`} className={`tl-trans${s.clip.trans !== "none" ? " on" : ""}`} style={{ left: X(s.start) }}
                aria-label={t("edTransition", locale)} onClick={(e) => { e.stopPropagation(); onTransition(s.clip.id); }}>
                <Icon name={s.clip.trans !== "none" ? "blend" : "plus"} className="ic-xs" />
              </button>
            ))}
            <button className="tl-add" style={{ left: X(end) + 10 }} aria-label={t("edAddVideo", locale)} onClick={(e) => { e.stopPropagation(); onAdd(); }}>
              <Icon name="plus" className="ic-s" />
            </button>
            {lift && dragged && (
              <div className="tl-ghost" style={{ left: lift.x - Math.min(60, (dragged.end - dragged.start) * pps) / 2, width: Math.min(120, (dragged.end - dragged.start) * pps) }} />
            )}
          </div>
          {lanes.map((l, i) => <div key={i} className="tl-row">{l.map((x) => bar("text", x, x.start, x.end,
            x.kind === "shape" ? t(`edShape_${x.shape}`, locale) : x.kind === "image" ? t("edOverlay", locale) : x.text, "text"))}</div>)}
          {lanesOf(p.pips, pipEnd).map((l, i) => <div key={`pip${i}`} className="tl-row">{l.map((x) => bar("pip", x, x.start, pipEnd(x), x.name || t("edPip", locale), "pip"))}</div>)}
          {music.length > 0 && <div className="tl-row">{music.map((a) => bar("audio", a, a.start, a.start + a.out - a.in, a.name || t("edMusic", locale), "music"))}</div>}
          {voice.length > 0 && <div className="tl-row">{voice.map((a) => bar("audio", a, a.start, a.start + a.out - a.in, t("edVoice", locale), "voice"))}</div>}
        </div>
      </div>
      <div className="tl-head" />
    </div>
  );
}
