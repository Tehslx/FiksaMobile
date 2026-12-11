// The editor's picture: the project played back in the WebView, put together the way
// Render.kt puts the export together — the same colour matrix (as an SVG filter), the same
// fit into the output frame, blurred fill, transitions, push-in, text, logo and picture in
// picture, from the same project JSON. One <video> plays the clips one after another;
// music, voice-over and the picture in picture follow the timeline beside it.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Fiksa, fileSrc } from "../native";
import { FORMATS, TRANSITION, SHAPE_ASPECT, at, layout, total, colorMatrix, svgMatrix, layerAt } from "./project";

const HALF = TRANSITION / 2;
const clamp01 = (n) => Math.max(0, Math.min(1, n));

/** A clip's picture as shown, width over height, rotation applied. 16:9 until known. */
export const aspectOf = (c) => {
  const w = c.w || 16, h = c.h || 9;
  return c.rotate % 180 ? h / w : w / h;
};
export const outAspect = (p) => FORMATS[p.format] || (p.clips[0] ? aspectOf(p.clips[0]) : 16 / 9);

/** How far into a transition the picture is at T (0–1) and its colour. */
function dipAt(segs, T) {
  for (const s of segs) {
    const d = Math.abs(T - s.start);
    if (s.start > 0 && s.clip.trans !== "none" && d < HALF) return { k: 1 - d / HALF, color: s.clip.trans };
  }
  return { k: 0, color: "black" };
}

/** The camera push-in at T: the frame's scale. */
function zoomAt(segs, T) {
  const s = segs.find((x) => T >= x.start && T < x.end && x.clip.zoom !== "none");
  if (!s) return 1;
  const k = (T - s.start) / (s.end - s.start);
  return s.clip.zoom === "in" ? 1 + 0.25 * k : 1.25 - 0.25 * k;
}

/** The volume of the clip's own sound at T: its level, dipping with a transition. */
function clipGain(segs, s, T) {
  let g = s.clip.volume;
  const next = segs[s.i + 1];
  if (s.i > 0 && s.clip.trans !== "none") g *= clamp01((T - s.start) / HALF);
  if (next && next.clip.trans !== "none") g *= clamp01((s.end - T) / HALF);
  return clamp01(g);
}

/** A track beside the video (music, voice, picture in picture) cut where the video ends. */
const cutAt = (x, end) => Math.min(x.out - x.in, end - x.start);

export function gainAt(a, T, end) {
  const t = T - a.start;
  const len = cutAt(a, end);
  let g = a.volume;
  if (a.fadeIn > 0 && t < a.fadeIn) g *= t / a.fadeIn;
  if (a.fadeOut > 0 && t > len - a.fadeOut) g *= (len - t) / a.fadeOut;
  return clamp01(g);
}

/**
 * Where the pan slider puts the picture: the element is turned and flipped by CSS, while
 * object-position works in its own unturned axes. `along`: the output axis the crop slides on.
 */
function panPosition(c, along) {
  const F = c.flip ? -1 : 1;
  const map = { 0: { x: ["u", F], y: ["v", 1] }, 90: { x: ["v", -1], y: ["u", F] }, 180: { x: ["u", -F], y: ["v", -1] }, 270: { x: ["v", 1], y: ["u", -F] } }[c.rotate || 0];
  const [axis, dir] = map[along];
  const f = (dir > 0 ? c.pan : 1 - c.pan) * 100;
  return axis === "u" ? `${f}% 50%` : `50% ${f}%`;
}

/** An outlined shape `w` px wide, drawn as Render.kt's shapeBitmap draws it. */
export function Shape({ shape, color, w, ...rest }) {
  const h = w / SHAPE_ASPECT[shape];
  const sw = Math.max(1.5, w * 0.04);
  const s = { fill: "none", stroke: color, strokeWidth: sw, strokeLinecap: "round", strokeLinejoin: "round" };
  const right = w - sw / 2;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} {...rest}>
      {shape === "rect" ? <rect x={sw / 2} y={sw / 2} width={w - sw} height={h - sw} rx={sw} {...s} />
        : shape === "arrow" ? <path d={`M${sw / 2} ${h / 2}H${right}M${right} ${h / 2}L${right - h * 0.42} ${sw}M${right} ${h / 2}L${right - h * 0.42} ${h - sw}`} {...s} />
        : <ellipse cx={w / 2} cy={h / 2} rx={(w - sw) / 2} ry={(h - sw) / 2} {...s} />}
    </svg>
  );
}

export default function Preview({ p, T, playing, onTime, onPlaying, trim, sel, onSelect, onMoveItem, onPinch, onDims, onFlash, silent }) {
  const box = useRef(null);
  const stage = useRef(null);
  const vRef = useRef(null);
  const imgRef = useRef(null);
  const bgRef = useRef(null);
  const pipEls = useRef({});
  const auds = useRef({});
  const [size, setSize] = useState([0, 0]);

  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize([e.contentRect.width, e.contentRect.height]));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  const R = outAspect(p);
  const W = Math.max(1, Math.min(size[0], size[1] * R));
  const H = W / R;
  const end = total(p);
  const segs = layout(p);
  // What the picture shows: the timeline at T, or while trimming the clip's own source.
  const cur = trim ? { clip: trim.clip, local: trim.at, i: -1, start: 0, end: 0 } : at(p, Math.min(T, Math.max(0, end - 1e-3)));
  const c = cur?.clip;
  const image = c?.kind === "image";
  const A = c ? aspectOf(c) : R;
  const same = Math.abs(A - R) < 0.01;
  const fit = same || p.fill !== "crop" ? "contain" : "cover";
  const blurBg = !same && p.fill === "blur";
  const m = c && colorMatrix(c);

  const live = useRef({});
  // silent: a voice-over is being recorded, the phone's speaker must not get into it.
  live.current = { p, T, end, playing, onTime, onPlaying, blurBg, image, silent };

  // ── The <video> follows the timeline ───────────────────────────────────────
  // Its source is set here, not in JSX: a clip change mid-play must not wait for React.
  const load = (v, uri, time) => {
    if (v.dataset.uri === uri) return false;
    v.dataset.uri = uri;
    v.dataset.want = String(time);
    v.src = fileSrc(uri);
    return true;
  };

  const paintBg = () => {
    const cv = bgRef.current;
    if (!cv) return;
    const src = live.current.image ? imgRef.current : vRef.current;
    try { cv.getContext("2d").drawImage(src, 0, 0, cv.width, cv.height); } catch { /* not ready yet */ }
  };

  // Paused: the picture at T (scrubbing, a tap on the timeline, the trim handles).
  useEffect(() => {
    if (playing || !c || image) return;
    const v = vRef.current;
    if (!load(v, c.uri, cur.local) && Math.abs(v.currentTime - cur.local) > 0.02) v.currentTime = cur.local;
    v.volume = 0;
  }, [playing, c?.uri, cur?.local, image]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Beside the video: each track plays from its own place, nudged back when it drifts.
  const syncAux = (T, on) => {
    const { p, end } = live.current;
    const follow = (el, x, sound) => {
      if (!el) return;
      const t = T - x.start;
      const inside = t >= 0 && t < cutAt(x, end);
      const want = x.in + t;
      if (!on) {
        if (!el.paused) el.pause();
        if (inside && el.tagName === "VIDEO" && Math.abs(el.currentTime - want) > 0.05) el.currentTime = want;
        return;
      }
      if (!inside) { if (!el.paused) el.pause(); return; }
      if (el.paused) { el.currentTime = want; el.play().catch(() => {}); }
      else if (Math.abs(el.currentTime - want) > 0.3) el.currentTime = want;
      el.volume = sound && !live.current.silent ? gainAt(x, T, end) : 0;
    };
    for (const a of p.audio) follow(auds.current[a.id], a, true);
    for (const x of p.pips) follow(pipEls.current[x.id], x, x.volume > 0);
  };

  useEffect(() => { if (!playing) syncAux(T, false); });   // eslint-disable-line react-hooks/exhaustive-deps

  // Playing: the clock is the video's own (an image's, the wall clock's).
  useEffect(() => {
    if (!playing || trim) return;
    const v = vRef.current;
    let raf = 0;
    let last = performance.now();
    let segI = -1;
    const step = (now) => {
      const { p, T, end, onTime, onPlaying } = live.current;
      const dt = (now - last) / 1000;
      last = now;
      const segs = layout(p);
      const s = at(p, T);
      if (!s) { onPlaying(false); return; }
      let t = T;
      if (s.clip.kind === "image") {
        if (!v.paused) v.pause();
        segI = s.i;
        t = T + dt;
      } else {
        if (s.i !== segI) {
          // Into a clip: its source at its own place (a piece of the same file may already be there).
          segI = s.i;
          if (!load(v, s.clip.uri, s.local) && Math.abs(v.currentTime - s.local) > 0.15) v.currentTime = s.local;
        }
        v.playbackRate = s.clip.speed;
        v.volume = live.current.silent ? 0 : clipGain(segs, s, T);
        const ready = v.readyState >= 2 && !v.seeking;
        if (ready && v.paused) v.play().catch(() => {});
        if (ready) t = Math.max(s.start, s.start + (v.currentTime - s.clip.in) / s.clip.speed);
        if (v.ended || v.currentTime >= s.clip.out - 0.03) t = s.end + 1e-4;
      }
      if (live.current.blurBg) paintBg();
      if (t >= end - 1e-3) { onTime(end); onPlaying(false); return; }
      onTime(t);
      syncAux(t, true);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); v.pause(); };
  }, [playing, trim]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ── Taps: as in the player — one plays or pauses, two on a side jump 10 s ──
  const taps = useRef({ at: 0, timer: 0 });
  const pinchedAt = useRef(0);
  const onTap = (e) => {
    // The lift of a pinch's finger is no tap.
    if (Date.now() - pinchedAt.current < 500) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const now = Date.now();
    if (now - taps.current.at < 300) {
      clearTimeout(taps.current.timer);
      taps.current.at = 0;
      const { T, end, onTime } = live.current;
      if (x < 0.4) { onTime(Math.max(0, T - 10)); onFlash("l", "−10"); }
      else if (x > 0.6) { onTime(Math.min(end, T + 10)); onFlash("r", "+10"); }
      return;
    }
    taps.current.at = now;
    taps.current.timer = setTimeout(() => {
      const { playing, onPlaying, T, end, onTime } = live.current;
      if (!playing && T >= end - 0.05) onTime(0);
      onPlaying(!playing);
    }, 300);
  };

  // A layer, the logo or a video over the picture: a tap selects it, then a finger moves it.
  // Near the frame's middle lines it sticks to them, with a tick and a guide line. A second
  // finger anywhere on the frame makes it a pinch: the two scale the item and turn a layer.
  const [guide, setGuide] = useState("");
  const gest = useRef(null);   // { kind, id, item, pts: pointer → [x, y], pinch }
  const pinchMove = (g) => {
    if (g.pts.size < 2) return;
    const [a, b] = [...g.pts.values()];
    const k = Math.hypot(b[0] - a[0], b[1] - a[1]) / g.pinch.d;
    let rot = g.pinch.rot + ((Math.atan2(b[1] - a[1], b[0] - a[0]) - g.pinch.a) * 180) / Math.PI;
    rot = ((rot + 540) % 360) - 180;
    onPinch(g.kind, g.id, g.pinch.size * k, Math.abs(rot) < 3 ? 0 : Math.round(rot));
  };
  const second = (e) => {
    const g = gest.current;
    if (!g || g.pts.size !== 1 || g.pts.has(e.pointerId)) return false;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    g.pts.set(e.pointerId, [e.clientX, e.clientY]);
    const [a, b] = [...g.pts.values()];
    g.pinch = { d: Math.max(1, Math.hypot(b[0] - a[0], b[1] - a[1])), a: Math.atan2(b[1] - a[1], b[0] - a[0]), size: g.item.size, rot: g.item.rot || 0 };
    setGuide("");
    return true;
  };
  const stageMove = (e) => {
    const g = gest.current;
    if (!g?.pinch || !g.pts.has(e.pointerId)) return;
    g.pts.set(e.pointerId, [e.clientX, e.clientY]);
    pinchMove(g);
  };
  const stageUp = (e) => {
    const g = gest.current;
    if (!g?.pts.has(e.pointerId)) return;
    g.pts.delete(e.pointerId);
    if (g.pinch) pinchedAt.current = Date.now();
  };
  const grab = (kind, id, item) => (e) => {
    e.stopPropagation();
    if (second(e)) return;
    if (!(sel?.kind === kind && sel.id === id)) { onSelect({ kind, id }); return; }
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const r = stage.current.getBoundingClientRect();
    const dx = e.clientX - (r.left + item.x * W);
    const dy = e.clientY - (r.top + item.y * H);
    let last = "";
    const g = gest.current = { kind, id, item, pts: new Map([[e.pointerId, [e.clientX, e.clientY]]]), pinch: null };
    const move = (ev) => {
      g.pts.set(ev.pointerId, [ev.clientX, ev.clientY]);
      // After a pinch the finger left behind holds still.
      if (g.pinch) return pinchMove(g);
      let x = clamp01((ev.clientX - dx - r.left) / W), y = clamp01((ev.clientY - dy - r.top) / H);
      const lines = (Math.abs(x - 0.5) * W < 8 ? "v" : "") + (Math.abs(y - 0.5) * H < 8 ? "h" : "");
      if (lines.includes("v")) x = 0.5;
      if (lines.includes("h")) y = 0.5;
      if (lines !== last) {
        if (lines.length > last.length) Fiksa.haptic().catch(() => {});
        last = lines;
        setGuide(lines);
      }
      onMoveItem(kind, id, x, y);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", () => {
      el.removeEventListener("pointermove", move);
      setGuide("");
      if (gest.current === g) gest.current = null;
    }, { once: true });
  };
  const stop = (e) => e.stopPropagation();

  // ── The frame ──────────────────────────────────────────────────────────────
  const turned = c && c.rotate % 180 !== 0;
  const pic = c && {
    width: turned ? H : W, height: turned ? W : H,
    transform: `translate(-50%, -50%) rotate(${c.rotate}deg) scaleX(${c.flip ? -1 : 1})`,
    objectFit: fit, objectPosition: fit === "cover" ? panPosition(c, A > R ? "x" : "y") : "50% 50%",
    // Render.kt blurs the source by blur/40 of its longer side: the same share of the picture as shown.
    filter: [m ? "url(#ed-cm)" : "", c.blur ? `blur(${(c.blur * Math.max(c.w, c.h) * (fit === "cover" ? Math.max : Math.min)(W / (turned ? c.h : c.w), H / (turned ? c.w : c.h))) / 40}px)` : ""].join(" ").trim() || "none",
  };
  const dip = trim ? { k: 0 } : dipAt(segs, T);
  const zoom = trim ? 1 : zoomAt(segs, T);

  return (
    <div className="ed-preview" ref={box}>
      <div className="ed-stage" ref={stage} style={{ width: W, height: H, background: p.fill === "black" ? p.bg : undefined, touchAction: sel ? "none" : undefined }} onClick={onTap}
        onPointerDown={second} onPointerMove={stageMove} onPointerUp={stageUp} onPointerCancel={stageUp}>
        <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
          <filter id="ed-cm" colorInterpolationFilters="sRGB">{m && <feColorMatrix type="matrix" values={svgMatrix(m)} />}</filter>
        </svg>
        <div className="ed-world" style={{ transform: zoom !== 1 ? `scale(${zoom})` : undefined }}>
          {blurBg && (
            <canvas ref={bgRef} width={48} height={27} className="ed-pic ed-bg"
              style={{ ...pic, objectFit: "fill", filter: `${m ? "url(#ed-cm) " : ""}blur(${Math.max(W, H) / 60}px)` }} />
          )}
          <video ref={vRef} className="ed-pic" style={{ ...pic, visibility: image ? "hidden" : undefined }} playsInline preload="auto"
            onLoadedMetadata={(e) => {
              const v = e.target;
              const want = Number(v.dataset.want);
              if (isFinite(want)) v.currentTime = want;
              onDims(v.dataset.uri, v.videoWidth, v.videoHeight);
              if (live.current.playing) v.play().catch(() => {});
            }}
            onSeeked={() => { if (live.current.blurBg) paintBg(); }} onLoadedData={() => { if (live.current.blurBg) paintBg(); }} />
          {image && <img ref={imgRef} className="ed-pic" src={fileSrc(c.uri)} alt="" style={pic} onLoad={paintBg} />}
          {!trim && p.pips.map((x) => {
            const on = sel?.kind === "pip" && sel.id === x.id;
            const inside = T >= x.start && T < x.start + cutAt(x, end);
            return (
              <video key={x.id} ref={(el) => { if (el) pipEls.current[x.id] = el; else delete pipEls.current[x.id]; }}
                className={`ed-pip${on ? " on" : ""}`} src={fileSrc(x.uri)} playsInline preload="auto" muted={!x.volume}
                style={{ left: x.x * W, top: x.y * H, width: x.size * W, opacity: (x.opacity ?? 1) * (inside ? 1 : 0.35), visibility: inside || on ? undefined : "hidden" }}
                onPointerDown={grab("pip", x.id, x)} onClick={stop} />
            );
          })}
          <div className="ed-dip" style={{ background: dip.color === "white" ? "#fff" : "#000", opacity: dip.k }} />
        </div>
        {!trim && p.texts.map((x) => {
          const on = sel?.kind === "text" && sel.id === x.id;
          const inside = T >= x.start && T < x.end;
          if (!inside && !on) return null;
          // Animated only in playback: paused on its first frame it would be invisible.
          const k = inside && playing ? Math.min(1, Math.min(T - x.start, x.end - T) / 0.3) : 1;
          let op = inside ? 1 : 0.35, ty = 0, sc = 1;
          if (inside && x.anim === "fade") op = k;
          if (inside && x.anim === "slide") { op = k; ty = (1 - k) * 0.06 * H; }
          if (inside && x.anim === "pop") { sc = 0.6 + 0.4 * k; op = Math.min(1, k * 2); }
          const kind = x.kind || "text";
          const v = layerAt(x, T);   // where its keyframes have it now
          const look = { left: v.x * W, top: v.y * H, opacity: op * v.opacity,
            transform: `translate(-50%, -50%) translateY(${ty}px) rotate(${v.rot}deg) scale(${sc})` };
          const own = { key: x.id, onPointerDown: grab("text", x.id, v), onClick: stop };
          if (kind === "image") return <img {...own} className={`ed-layer${on ? " on" : ""}`} src={fileSrc(x.uri)} alt="" style={{ ...look, width: v.size * W }} />;
          if (kind === "shape") return <Shape {...own} className={`ed-layer${on ? " on" : ""}`} shape={x.shape} color={x.color} w={v.size * W} style={look} />;
          // As Render.kt draws it: laid out once at the largest size its keys reach, then scaled.
          const big = x.keys?.length ? Math.max(...x.keys.map((q) => q.size)) : v.size;
          return (
            <div {...own} className={`ed-text ${kind === "sticker" ? "plain" : x.style}${on ? " on" : ""}`}
              style={{ ...look, transform: `${look.transform} scale(${v.size / big})`, fontSize: big * H, color: x.color,
                fontFamily: x.font || "sans-serif", textAlign: x.align || "center", maxWidth: 0.9 * W + 0.7 * big * H }}>
              {x.text}
            </div>
          );
        })}
        {!trim && p.logo && (
          <img className={`ed-logo${sel?.kind === "logo" ? " on" : ""}`} src={fileSrc(p.logo.uri)} alt=""
            style={{ left: p.logo.x * W, top: p.logo.y * H, width: p.logo.size * W, opacity: p.logo.opacity }}
            onPointerDown={grab("logo", "logo", p.logo)} onClick={stop} />
        )}
        {guide.includes("v") && <div className="ed-guide v" />}
        {guide.includes("h") && <div className="ed-guide h" />}
        {p.audio.map((a) => <audio key={a.id} ref={(el) => { if (el) auds.current[a.id] = el; else delete auds.current[a.id]; }} src={fileSrc(a.uri)} preload="auto" />)}
      </div>
    </div>
  );
}
