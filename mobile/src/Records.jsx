// Screen 04, the recordings: every video on the phone, as in its gallery,
// newest first. Chips: "All recordings", which opens the phone's folders, and the
// user's virtual folders (./Folders.jsx). Screen 09, deleting, lives here too: the
// player asks for it the same way the list does.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App as CapApp } from "@capacitor/app";
import { t, tf } from "../../src/i18n";
import BrandMark from "../../src/ui/BrandMark";
import { Fiksa, fileSrc } from "./native";
import { Icon, Sheet, useBack, useLeave, fmtTime, fmtSize, fmtDate } from "./ui";
import { SourceSheet } from "./Folders";

/**
 * The phone's videos, re-read when the app comes back to the front. Android's
 * permission dialog is asked for on the first load and from the button only: the
 * dialog itself sends the app through "resume", and asking there would loop.
 */
export function useVideos() {
  const [state, setState] = useState({ permission: null, videos: null });
  const reload = useCallback((ask = false) =>
    Fiksa.listVideos({ ask }).then(setState, () => setState({ permission: "granted", videos: [] })), []);
  useEffect(() => {
    reload(true);
    // Coming back to the app, and any change to the phone's videos while it is open
    // (deleted in a file manager next to it in split screen, say): FiksaPlugin.mediaObserver.
    const subs = [CapApp.addListener("resume", () => reload()), Fiksa.addListener("mediaChanged", () => reload())];
    return () => subs.forEach((s) => s.then((x) => x.remove()));
  }, [reload]);
  return useMemo(() => ({ ...state, reload }), [state, reload]);
}

// Under memo: a sheet, the toast or the player opening in App.jsx must not re-render
// hundreds of cards (40–70 ms on a phone, the animation waits for it).
export default memo(Records);

function Records({ locale, lib, fold, sel, setSel, onOpen, onMenu, onMove, onMerge, onDelete, onNewFolder, onEditFolder }) {
  // "all", "dir:<relative path>" (a folder on the phone) or a virtual folder's id.
  const [view, setView] = useState("all");
  const [sources, setSources] = useState(false);
  const [tries, setTries] = useState(0);
  const videos = lib.videos || [];
  const dirs = useMemo(() => {
    const by = new Map();
    for (const v of videos) {
      const d = by.get(v.path) || { path: v.path, name: v.folder || v.path, n: 0 };
      d.n++;
      by.set(v.path, d);
    }
    return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [videos]);

  // A folder that is gone (deleted, or its last video went) falls back to everything.
  const dir = view.startsWith("dir:") ? dirs.find((d) => `dir:${d.path}` === view) : null;
  const folder = fold.folders.find((f) => f.id === view) || null;
  const current = dir ? view : folder ? folder.id : "all";
  const shown = dir ? videos.filter((v) => v.path === dir.path)
    : folder ? videos.filter((v) => fold.folderOf(v.uri) === folder.id) : videos;

  // Selection: a long press starts it, taps then add and remove; the last one out ends it.
  const selecting = !!sel;
  // The bar at the bottom slides away with the last selection still on it.
  const [bar, barOut] = useLeave(sel, 180);
  const picked = bar ? videos.filter((v) => bar.includes(v.id)) : [];
  const allOn = selecting && shown.length > 0 && shown.every((v) => sel.includes(v.id));
  const toggle = (v) => setSel((s) => {
    const next = s.includes(v.id) ? s.filter((x) => x !== v.id) : [...s, v.id];
    return next.length ? next : null;
  });
  const selectAll = () => setSel(allOn ? null : [...new Set([...sel, ...shown.map((v) => v.id)])]);
  useBack(() => setSel(null), selecting);
  // The click Android sends when a long press lets go must not undo what the press did.
  const pressedAt = useRef(0);

  // Drag to select, as in a gallery: after the long press the finger runs over the cards
  // and takes the whole range from the pressed one; near an edge the list scrolls along.
  const [listEl, setListEl] = useState(null);
  const drag = useRef(null);     // { from, add, base, raf } while a finger selects
  const finger = useRef(null);   // the finger's last point
  const live = useRef({});
  live.current = { shown, setSel };
  const reach = (to) => {
    const d = drag.current;
    const [a, b] = d.from < to ? [d.from, to] : [to, d.from];
    const range = live.current.shown.slice(a, b + 1).map((v) => v.id);
    const next = d.add ? [...new Set([...d.base, ...range])] : d.base.filter((id) => !range.includes(id));
    live.current.setSel(next.length ? next : null);
  };
  // Read down the list's middle, between its top and the selection bar: with the finger on
  // the bar, the chips or the screen's edge, the card it is level with still counts.
  const hit = () => {
    const p = finger.current;
    if (!p) return;
    const r = listEl.getBoundingClientRect();
    const y = Math.min(Math.max(p.y, r.top + 1), r.bottom - 64 - 1);   // the bar covers the last 64px
    const card = document.elementFromPoint(r.left + r.width / 2, y)?.closest("[data-i]");
    if (card) reach(Number(card.dataset.i));
  };
  const press = (e, v, i) => {
    e.preventDefault();
    pressedAt.current = Date.now();
    const on = selecting && sel.includes(v.id);
    drag.current = { from: i, add: !on, base: (sel || []).filter((id) => id !== v.id), raf: 0 };
    reach(i);
    const r = listEl.getBoundingClientRect();
    const top = r.top + 64, bottom = r.bottom - 64 - 64;   // the selection bar covers the list's last 64px
    const follow = () => {
      const d = drag.current, p = finger.current;
      if (!d) return;
      const speed = !p ? 0 : p.y < top ? p.y - top : p.y > bottom ? p.y - bottom : 0;
      if (speed) { listEl.scrollTop += speed * 0.25; hit(); }
      d.raf = requestAnimationFrame(follow);
    };
    drag.current.raf = requestAnimationFrame(follow);
  };
  useEffect(() => {
    if (!listEl) return;
    const at = (e) => { const t = e.touches[0]; if (t) finger.current = { x: t.clientX, y: t.clientY }; };
    const move = (e) => {
      at(e);
      if (!drag.current) return;
      e.preventDefault();   // the finger selects now; the list must not scroll under it
      hit();
    };
    const end = () => { if (drag.current) cancelAnimationFrame(drag.current.raf); drag.current = null; };
    listEl.addEventListener("touchstart", at, { passive: true });
    listEl.addEventListener("touchmove", move, { passive: false });
    listEl.addEventListener("touchend", end);
    listEl.addEventListener("touchcancel", end);
    return () => {
      end();
      listEl.removeEventListener("touchstart", at);
      listEl.removeEventListener("touchmove", move);
      listEl.removeEventListener("touchend", end);
      listEl.removeEventListener("touchcancel", end);
    };
    // hit and reach read only refs, so the first render's copies stay correct.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listEl]);

  let content;
  if (lib.permission === "denied") {
    // The first tap asks again; once Android stops asking, only Settings can grant it.
    const settings = tries > 0;
    content = (
      <div className="empty">
        <Icon name="lock" />
        <div className="empty-title">{t("mNoAccess", locale)}</div>
        <div className="empty-text">{t("mNoAccessHint", locale)}</div>
        <button className="btn" onClick={() => (settings ? Fiksa.openSettings() : lib.reload(true).then(() => setTries(1)))}>
          {t(settings ? "mOpenSettings" : "mAllowAccess", locale)}
        </button>
      </div>
    );
  } else if (lib.videos && !videos.length) {
    content = (
      <div className="empty">
        <Icon name="film" />
        <div className="empty-title">{t("mNoVideos", locale)}</div>
        <div className="empty-text">{t("mNoVideosHint", locale)}</div>
      </div>
    );
  } else {
    content = (
      <>
        <div className="chips" role="tablist">
          <button className={`chip${folder ? "" : " on"}`} role="tab" aria-selected={!folder} aria-haspopup="dialog"
            onClick={() => setSources(true)} onContextMenu={(e) => { e.preventDefault(); setSources(true); }}>
            {dir ? dir.name : t("allRecordings", locale)} <span className="n">{dir ? dir.n : videos.length}</span>
            <Icon name="chevron-down" className="ic-xs" />
          </button>
          {fold.folders.map((f) => (
            <button key={f.id} className={`chip${folder === f ? " on" : ""}`} role="tab" aria-selected={folder === f}
              onClick={() => setView(folder === f ? "all" : f.id)}
              onContextMenu={(e) => { e.preventDefault(); onEditFolder(f); }}>
              <span className="dot" style={{ background: f.color }} />{f.name} <span className="n">{fold.counts[f.id] || 0}</span>
            </button>
          ))}
          <button className="chip add" aria-label={t("newFolder", locale)} onClick={onNewFolder}>
            <Icon name="plus" className="ic-xs" />{!fold.folders.length && t("newFolder", locale)}
          </button>
        </div>
        {folder && !shown.length && (
          <div className="empty">
            <Icon name="folder" />
            <div className="empty-title">{t("folderEmptyTitle", locale)}</div>
            <div className="empty-text">{t("mFolderEmptyHint", locale)}</div>
          </div>
        )}
        <div ref={setListEl} className={`list scroll${selecting ? " selecting" : ""}`} hidden={!shown.length}>
          {shown.map((v, i) => {
            const vf = !folder && fold.folders.find((f) => f.id === fold.folderOf(v.uri));
            const on = selecting && sel.includes(v.id);
            return (
            <article key={v.id} data-i={i} className={`rec${on ? " on" : ""}`} aria-selected={selecting ? on : undefined}
              onClick={() => { if (Date.now() - pressedAt.current > 600) (selecting ? toggle(v) : onOpen(v)); }}
              onContextMenu={(e) => press(e, v, i)}>
              <div className="thumb">
                <Thumb video={v} />
                {selecting && <span className={`pick${on ? " on" : ""}`}>{on && <Icon name="check" className="ic-xs" strokeWidth={3} />}</span>}
                {vf && <span className="glass fd"><span className="dot" style={{ background: vf.color }} />{vf.name}</span>}
                {v.duration > 0 && <span className="glass dur">{fmtTime(v.duration / 1000)}</span>}
              </div>
              <div className="rec-row">
                <span className="rec-name">{v.name}</span>
                {!selecting && (
                  <button className="iconbtn" aria-label={t("mActions", locale)} onClick={(e) => { e.stopPropagation(); onMenu(v); }}>
                    <Icon name="more" className="ic-s" />
                  </button>
                )}
              </div>
              <div className="rec-meta"><span>{fmtSize(v.size, locale)}</span><span>{fmtDate(v.modified, locale)}</span></div>
            </article>
            );
          })}
        </div>
        {bar && (
          <div className={`selbar${barOut ? " out" : ""}`} role="toolbar" aria-label={tf("selectedN", locale, { n: picked.length })}>
            <div className="sel-info">
              <b>{fmtSize(picked.reduce((n, v) => n + (v.size || 0), 0), locale)}</b>
              <span>{fmtTime(picked.reduce((n, v) => n + (v.duration || 0), 0) / 1000)}</span>
            </div>
            <button className="selbtn" onClick={() => onMove(picked)}><Icon name="folder" className="ic-s" />{t("moveToFolder", locale)}</button>
            <button className="selbtn" disabled={picked.length < 2} onClick={() => onMerge(picked)}><Icon name="merge" className="ic-s" />{t("mMerge", locale)}</button>
            <button className="selbtn danger" onClick={() => onDelete(picked)}><Icon name="trash" className="ic-s" />{t("delete", locale)}</button>
          </div>
        )}
        {sources && (
          <SourceSheet locale={locale} videos={videos} dirs={dirs} fold={fold} view={current} onPick={setView}
            onNewFolder={onNewFolder} onEditFolder={onEditFolder} onClose={() => setSources(false)} />
        )}
      </>
    );
  }

  return (
    <>
      {selecting ? (
        <div className="topbar">
          <button className="iconbtn" aria-label={t("selClear", locale)} onClick={() => setSel(null)}><Icon name="x" /></button>
          <div className="topbar-title" style={{ textAlign: "left", paddingLeft: 6 }}>{tf("selectedN", locale, { n: picked.length })}</div>
          <button className="link" style={{ color: "var(--fg)" }} onClick={selectAll}>{t(allOn ? "selClear" : "mSelectAll", locale)}</button>
        </div>
      ) : (
        <div className="topbar" style={{ paddingLeft: 16 }}>
          <div className="brandline"><BrandMark size={22} /><span className="rule" /><b>FIKSA</b></div>
        </div>
      )}
      <div className="lib-head">
        <h1 className="h-xl">{t("mRecordings", locale)}{videos.length > 0 && <span className="count">{videos.length}</span>}</h1>
      </div>
      {content}
    </>
  );
}

/** The preview, fetched once it scrolls near the screen; cached on disk by the plugin. */
export function Thumb({ video }) {
  const [src, setSrc] = useState(null);
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    let alive = true;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      Fiksa.thumbnail({ id: video.id, modified: video.modified })
        .then((r) => { if (alive) setSrc(fileSrc(r.path)); }, () => {});
    }, { rootMargin: "400px" });
    io.observe(el);
    return () => { alive = false; io.disconnect(); };
  }, [video.id, video.modified]);
  return <span ref={ref}>{src && <img src={src} alt="" />}</span>;
}

/** Screen 09: what goes, how much space comes back, and the red button. */
export function DeleteSheet({ locale, videos, onClose, onDeleted, toast }) {
  const [busy, setBusy] = useState(false);
  const many = videos.length > 1;
  const freed = videos.reduce((n, v) => n + (v.size || 0), 0);
  const remove = async () => {
    setBusy(true);
    try {
      // Android shows its own confirmation on top: the files are not ours.
      const { deleted } = await Fiksa.deleteVideos({ ids: videos.map((v) => v.id) });
      if (deleted) onDeleted();
      else onClose();
    } catch {
      toast(t("mDeleteFailed", locale), true);
      onClose();
    }
  };
  return (
    <Sheet onClose={onClose}>
      <div className="badge danger"><Icon name="trash" /></div>
      <h2 className="h-md">{t(many ? "deleteTitleN" : "deleteTitle", locale)}</h2>
      <p className="sub" style={{ margin: "6px 0 18px" }}>{t(many ? "deleteTextN" : "deleteText", locale)}</p>
      <div className="box" style={{ borderRadius: 12 }}>
        {videos.map((v) => (
          <div key={v.id} className="file">
            <div className="mini"><Thumb video={v} /></div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="file-name">{v.name}</div>
              <div className="file-meta">{fmtSize(v.size, locale)} · {fmtTime(v.duration / 1000)}</div>
            </div>
            <span className="tick"><Icon name="check" className="ic-xs" strokeWidth={3} /></span>
          </div>
        ))}
      </div>
      <div className="freed">{tf("mFreed", locale, { size: fmtSize(freed, locale) })}</div>
      <div className="gap20" />
      <div className="pair">
        <button className="btn alt" onClick={onClose}>{t("cancel", locale)}</button>
        <button className="btn danger" onClick={remove} disabled={busy}>{busy ? <span className="spin" /> : t("delete", locale)}</button>
      </div>
    </Sheet>
  );
}

/** Several recordings glued into one video, in the order they were made. */
export function MergeSheet({ locale, videos, onClose, onDone, toast }) {
  const order = [...videos].sort((a, b) => a.modified - b.modified);
  const total = order.reduce((n, v) => n + (v.duration || 0), 0);
  const [name, setName] = useState(() => {
    const d = new Date(), p = (n) => String(n).padStart(2, "0");
    return tf("mMergeDefault", locale, { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}` });
  });
  const [busy, setBusy] = useState(null);   // the progress while merging
  const run = async () => {
    setBusy(0);
    const sub = await Fiksa.addListener("mergeProgress", (e) => setBusy(Math.round(e.progress)));
    try {
      await Fiksa.merge({ uris: order.map((v) => v.uri), name: name.trim() || "FIKSA" });
      toast(t("mMergeSaved", locale));
      onDone();
    } catch {
      toast(t("mMergeFailed", locale), true);
      setBusy(null);
    } finally {
      sub.remove();
    }
  };
  const working = busy !== null;
  return (
    <Sheet onClose={working ? () => {} : onClose}>
      <h2 className="h-md">{t("mMergeTitle", locale)}</h2>
      <p className="sub" style={{ margin: "6px 0 16px" }}>{tf("mMergeSub", locale, { time: fmtTime(total / 1000) })}</p>
      <div className="box picks">
        {order.map((v) => (
          <div key={v.id} className="file">
            <div className="mini"><Thumb video={v} /></div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="file-name">{v.name}</div>
              <div className="file-meta">{fmtSize(v.size, locale)} · {fmtTime(v.duration / 1000)}</div>
            </div>
          </div>
        ))}
      </div>
      <input className="field" style={{ marginTop: 16 }} value={name} onChange={(e) => setName(e.target.value)}
        placeholder={t("mMergeNamePh", locale)} maxLength={120} enterKeyHint="done" disabled={working} />
      <div className="pair" style={{ marginTop: 20 }}>
        <button className="btn alt" onClick={onClose} disabled={working}>{t("cancel", locale)}</button>
        <button className="btn" onClick={run} disabled={working}>
          {working ? <><span className="spin" />{busy > 0 ? tf("mMerging", locale, { n: busy }) : t("mMergingDots", locale)}</> : t("mMerge", locale)}
        </button>
      </div>
    </Sheet>
  );
}
