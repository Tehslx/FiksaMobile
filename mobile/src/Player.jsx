// Screen 05: one video. Playback and seeking, speed, fullscreen, a frame to the
// gallery, and a clip cut between the two handles on the filmstrip (Media3 on the
// phone, FiksaPlugin.kt → clip). Rounded corners, auto-hiding controls and the
// elapsed / remaining time are the account's preferences, shared with the desktop;
// the frame button is one too, the phone's own (playerShot).
import { useEffect, useRef, useState } from "react";
import { App as CapApp } from "@capacitor/app";
import { t, tf, localeTag } from "../../src/i18n";
import { useSetting } from "../../src/settings/cloud";
import { Fiksa, fileSrc } from "./native";
import { Icon, Sheet, useBack, fmtTime } from "./ui";
import ClipStrip, { drag } from "./ClipStrip";

const SPEEDS = [0.5, 1, 1.25, 1.5, 2];
const FRAMES = 10;
// Until the preview arrives: transparent, or WebView draws its own grey play icon.
const BLANK = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

export default function Player({ locale, video, onBack, onMenu, onSaved, onGone, toast }) {
  const ref = useRef(null);
  const stripRef = useRef(null);
  const laneRef = useRef(null);
  const [dur, setDur] = useState(video.duration / 1000 || 0);
  const [cur, setCur] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [full, setFull] = useState(false);
  const [error, setError] = useState(false);
  const [flash, setFlash] = useState(null);
  const [frames, setFrames] = useState([]);
  const [poster, setPoster] = useState(BLANK);
  const [sel, setSel] = useState(null);            // [start, end] in seconds; null = the whole video
  const [name, setName] = useState("");
  const [clipping, setClipping] = useState(null);  // export progress 0–100, null when idle
  const [speedOpen, setSpeedOpen] = useState(false);
  const [timemode, setTimemode] = useSetting("timemode");
  const [rounded] = useSetting("rounded");
  const [autohide] = useSetting("autohide");
  const [playerShot] = useSetting("playerShot");
  const [idle, setIdle] = useState(false);         // controls hidden by auto-hide
  const [touched, setTouched] = useState(0);       // bumped by every touch on the video
  const tapWoke = useRef(false);                   // this touch only brought the controls back
  const [a, b] = sel || [0, dur];
  const base = video.name.replace(/\.[^.]+$/, "");

  useBack(onBack);
  useBack(() => setFull(false), full);

  useEffect(() => {
    Fiksa.frames({ uri: video.uri, key: `${video.id}-${video.modified}`, count: FRAMES, width: 160, height: 90 })
      .then((r) => setFrames(r.paths.map(fileSrc)), () => {});
    Fiksa.thumbnail({ id: video.id, modified: video.modified }).then((r) => setPoster(fileSrc(r.path)), () => {});
  }, [video]);

  // Fullscreen is the phone's: bars hidden, turned sideways for a wide video.
  useEffect(() => {
    if (!full) return;
    const v = ref.current;
    Fiksa.setFullscreen({ on: true, landscape: !v || v.videoWidth >= v.videoHeight });
    return () => { Fiksa.setFullscreen({ on: false }); };
  }, [full]);

  // The handles sit near the screen edges, where a swipe would be Android's "back".
  // The strip keeps clear of them too (.tl in mobile.css): not every phone honours this.
  useEffect(() => {
    if (full) return;
    const band = () => {
      const r = stripRef.current.getBoundingClientRect();
      Fiksa.excludeGestures({ top: r.top - 8, height: r.height + 16 }).catch(() => {});
    };
    band();
    window.addEventListener("resize", band);
    return () => { window.removeEventListener("resize", band); Fiksa.excludeGestures({ height: 0 }).catch(() => {}); };
  }, [full]);

  // Auto-hide, as on the desktop: while playing, the controls go 2.5 s after the
  // last touch; paused, they stay.
  useEffect(() => {
    setIdle(false);
    if (autohide !== "on" || !playing) return;
    const id = setTimeout(() => setIdle(true), 2500);
    return () => clearTimeout(id);
  }, [touched, playing, autohide]);
  const wake = () => setTouched((n) => n + 1);

  // Going to the background stops the sound.
  useEffect(() => {
    const sub = CapApp.addListener("pause", () => ref.current?.pause());
    return () => { sub.then((s) => s.remove()); };
  }, []);

  const seek = (sec) => {
    const v = ref.current;
    if (!v || !dur) return;
    v.currentTime = Math.max(0, Math.min(dur, sec));
    setCur(v.currentTime);
  };
  const toggle = () => {
    const v = ref.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {}); else v.pause();
  };
  const show = (side, text) => setFlash({ side, text, key: Date.now() });

  // One tap plays or pauses; two quick taps on a side jump 10 s that way.
  const taps = useRef({ at: 0, timer: 0 });
  const onTap = (e) => {
    if (e.target.closest(".vbar, .vseek")) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const now = Date.now();
    if (now - taps.current.at < 300) {
      clearTimeout(taps.current.timer);
      taps.current.at = 0;
      if (x < 0.4) { seek(ref.current.currentTime - 10); show("l", "−10"); }
      else if (x > 0.6) { seek(ref.current.currentTime + 10); show("r", "+10"); }
      return;
    }
    taps.current.at = now;
    // A tap on hidden controls shows them, as in any phone player; it does not pause.
    if (!tapWoke.current) taps.current.timer = setTimeout(toggle, 300);
  };

  // A finger on a track (the lane, the seek bar): the controls stay while it moves.
  const follow = (e, el, onMove) => drag(e, el, (p) => { onMove(p); wake(); });
  // The handle drags the picture with it, so the cut is chosen by what is on screen.
  const handle = (side, p) => {
    const s = p * dur;
    const gap = Math.min(1, dur);
    const next = side === "l" ? [Math.min(s, b - gap), b] : [a, Math.max(s, a + gap)];
    setSel(next);
    seek(side === "l" ? next[0] : next[1]);
  };

  const clip = async () => {
    setClipping(0);
    const sub = await Fiksa.addListener("clipProgress", (e) => setClipping(Math.round(e.progress)));
    try {
      await Fiksa.clip({ uri: video.uri, startMs: Math.round(a * 1000), endMs: Math.round(b * 1000), name: name.trim() || `${base} ${t("clip", locale)}` });
      toast(t("mClipSaved", locale));
      onSaved();
    } catch {
      toast(t("mClipFailed", locale), true);
    } finally {
      sub.remove();
      setClipping(null);
    }
  };

  const screenshot = () => {
    const at = ref.current?.currentTime || 0;
    Fiksa.screenshot({ uri: video.uri, timeMs: Math.round(at * 1000), name: `${base} ${fmtTime(at).replace(/:/g, "-")}` })
      .then(() => toast(t("mShotSaved", locale)), () => toast(t("mShotFailed", locale), true));
  };

  const pct = (s) => `${dur ? (s / dur) * 100 : 0}%`;
  // "-0:12 / 1:00" when remaining; a plain 0:00 at the very end, not a "-0:00".
  const rem = Math.max(0, dur - cur);
  const time = timemode === "remaining" ? `${rem >= 0.5 ? "-" : ""}${fmtTime(rem)}` : fmtTime(cur);
  const speed = (n) => n.toLocaleString(localeTag(locale));

  return (
    <div className="screen no-tabs">
      <div className="topbar">
        <button className="iconbtn" aria-label={t("back", locale)} onClick={onBack}><Icon name="chevron-left" /></button>
        <div className="topbar-title">{video.name}</div>
        <button className="iconbtn" aria-label={t("mActions", locale)} onClick={() => onMenu(video)}><Icon name="more" /></button>
      </div>

      <div className={`video${full ? " full" : ""}${rounded === "off" ? " square" : ""}${idle ? " idle" : ""}`} onClick={onTap}
        onPointerDownCapture={() => { tapWoke.current = idle; wake(); }}>
        <video ref={ref} src={fileSrc(video.uri)} poster={poster} playsInline preload="metadata" muted={muted}
          onLoadedMetadata={(e) => { if (isFinite(e.target.duration)) setDur(e.target.duration); }}
          onTimeUpdate={(e) => setCur(e.target.currentTime)}
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
          // A file deleted behind the list's back is gone, not broken: out of the list.
          onError={() => Fiksa.exists({ uri: video.uri }).then((r) => (r.exists ? setError(true) : onGone()), () => setError(true))} />
        {error && <div className="verror">{t("mVideoError", locale)}</div>}
        {flash && <div key={flash.key} className={`vflash ${flash.side}`}>{flash.text}</div>}
        <div className="vseek">
          <div className="vseek-fill" style={{ width: pct(cur) }} />
          <div className="vseek-knob" style={{ left: pct(cur) }} />
          <div className="vseek-hit" onPointerDown={(e) => follow(e, e.currentTarget.parentElement, (p) => seek(p * dur))} />
        </div>
        <div className="vbar">
          <div className="vgroup">
            <button className="vbtn" aria-label={t(playing ? "mPause" : "mPlay", locale)} onClick={toggle}>
              <Icon name={playing ? "pause" : "play"} className="ic-s" />
            </button>
            <button className="vbtn" aria-label={t(muted ? "mSoundOn" : "mSoundOff", locale)} onClick={() => setMuted(!muted)}>
              <Icon name={muted ? "mute" : "volume"} className="ic-s" />
            </button>
            <button className="vtime" onClick={() => setTimemode(timemode === "remaining" ? "elapsed" : "remaining")}>{time} / {fmtTime(dur)}</button>
          </div>
          <div className="vgroup">
            <button className="vbtn" aria-label={t(full ? "mExitFullscreen" : "fullscreen", locale)} onClick={() => setFull(!full)}>
              <Icon name={full ? "shrink" : "expand"} className="ic-s" />
            </button>
          </div>
        </div>
      </div>

      <div className="tl">
        <div className="lane" ref={laneRef} onPointerDown={(e) => follow(e, laneRef.current, (p) => seek(p * dur))}>
          <div className="lane-track"><div className="lane-fill" style={{ width: pct(cur) }} /></div>
          <div className="lane-dot" style={{ left: pct(cur) }} />
        </div>
        <ClipStrip ref={stripRef} locale={locale} frames={frames} dur={dur} a={a} b={b} cur={cur}
          onSeek={(p) => seek(p * dur)} onHandle={handle} onHandleStart={() => ref.current?.pause()} onTouch={wake} />
        <div className="tl-info">
          <span>{fmtTime(0)}</span>
          <span className="tl-mid"><span className="mode">{t("clip", locale)}</span><span>{tf("mFragment", locale, { time: fmtTime(b - a) })}</span></span>
          <span>{fmtTime(dur)}</span>
        </div>
      </div>

      <div className="clipbar">
        <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("clipTitle", locale)}
          maxLength={120} enterKeyHint="done" disabled={clipping != null} />
        <button className="btn" onClick={clip} disabled={clipping != null || !dur || error}>
          {clipping != null
            // A trimmed copy reports no progress until it is nearly done: no "0 %" meanwhile.
            ? <><span className="spin" />{clipping > 0 ? tf("mClipping", locale, { n: clipping }) : t("createClip", locale)}</>
            : <><Icon name="scissors" className="ic-s" />{t("createClip", locale)}</>}
        </button>
        <div className="pair">
          {playerShot === "on" && <button className="btn neutral" onClick={screenshot} disabled={error}><Icon name="camera" className="ic-s" />{t("mScreenshot", locale)}</button>}
          <button className="btn neutral" onClick={() => setSpeedOpen(true)}><Icon name="gauge" className="ic-s" />{tf("mSpeed", locale, { n: speed(rate) })}</button>
        </div>
      </div>

      {speedOpen && (
        <Sheet onClose={() => setSpeedOpen(false)}>
          <h2 className="h-md" style={{ marginBottom: 16 }}>{t("playbackSpeed", locale)}</h2>
          <div className="segtrack" role="radiogroup" aria-label={t("playbackSpeed", locale)}>
            {SPEEDS.map((n) => (
              <button key={n} className={`seg${rate === n ? " on" : ""}`} role="radio" aria-checked={rate === n}
                onClick={() => { ref.current.playbackRate = n; setRate(n); setSpeedOpen(false); }}>
                {speed(n)}×
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </div>
  );
}
