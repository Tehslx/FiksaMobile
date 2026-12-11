// The filmstrip with two handles: the player's clip (Player.jsx) and the editor's trim
// (editor/Editor.jsx). Frames across the whole video, the part between the handles lit,
// a playhead. Times in seconds on the video; the parent owns them.
import { forwardRef } from "react";
import { t } from "../../src/i18n";

/**
 * A finger on a track: where it is, 0–1 along `el`, until it lifts. `onMove` gets each
 * position, the first one included.
 */
export function drag(e, el, onMove) {
  e.stopPropagation();
  const target = e.currentTarget;
  target.setPointerCapture(e.pointerId);
  const at = (ev) => { const r = el.getBoundingClientRect(); return Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)); };
  const move = (ev) => onMove(at(ev));
  move(e);
  target.addEventListener("pointermove", move);
  target.addEventListener("lostpointercapture", () => target.removeEventListener("pointermove", move), { once: true });
}

/**
 * `a`–`b` lit, `cur` the playhead. `onSeek(p)` for a finger on the strip, `onHandle(side, p)`
 * for a handle ("l" or "r"), `onHandleStart(side)` before the first; p is 0–1 along it.
 */
const ClipStrip = forwardRef(function ClipStrip({ locale, frames, dur, a, b, cur, onSeek, onHandle, onHandleStart, onTouch }, ref) {
  const pct = (s) => `${dur ? (s / dur) * 100 : 0}%`;
  const el = () => ref.current;
  const track = (fn) => (p) => { fn(p); onTouch?.(); };
  const handle = (side) => (e) => {
    onHandleStart?.(side);
    drag(e, el(), track((p) => onHandle(side, p)));
  };
  return (
    <div className="strip clip-strip" ref={ref} onPointerDown={(e) => drag(e, el(), track(onSeek))}>
      <div className="frames">{frames.map((src, i) => <img key={i} src={src} alt="" />)}</div>
      <div className="sdim" style={{ left: 0, width: pct(a) }} />
      <div className="sdim" style={{ left: pct(b), right: 0 }} />
      <div className="ssel" style={{ left: pct(a), width: pct(b - a) }} />
      <div className="handle l" style={{ left: pct(a) }} onPointerDown={handle("l")} role="slider"
        aria-label={t("mClipStartHandle", locale)} aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(a)}>
        <span className="grip" />
      </div>
      <div className="handle r" style={{ left: pct(b) }} onPointerDown={handle("r")} role="slider"
        aria-label={t("mClipEndHandle", locale)} aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(b)}>
        <span className="grip" />
      </div>
      <div className="playhead" style={{ left: pct(cur) }} />
    </div>
  );
});
export default ClipStrip;
