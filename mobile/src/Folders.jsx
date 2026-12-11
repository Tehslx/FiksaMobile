// Virtual folders, the desktop's (src/folders/useFolders.js): a recording is only
// remembered as "in this folder", the file itself stays where it is. The sheets:
// what the list shows, what to do with one recording, and a folder's own card
// (name, colour, adding recordings, deleting) — what the desktop's folder row does.
import { useState } from "react";
import { t, tf } from "../../src/i18n";
import { FOLDER_COLORS, MAX_FOLDER_NAME } from "../../src/folders/useFolders";
import { Icon, Sheet, fmtSize, fmtTime } from "./ui";
import { Thumb } from "./Records";

const Tick = () => <Icon name="check" className="ic-s tick" strokeWidth={2.4} />;
const Dot = ({ color }) => <span className="dot" style={{ background: color }} />;

/**
 * Behind "All recordings": the phone's own folders the videos come from, then the
 * user's virtual ones. `view` is "all", "dir:<relative path>" or a folder id.
 */
export function SourceSheet({ locale, videos, dirs, fold, view, onPick, onNewFolder, onEditFolder, onClose }) {
  const pick = (v) => { onPick(v); onClose(); };
  return (
    <Sheet onClose={onClose}>
      <div className="box">
        <button className="row" onClick={() => pick("all")}>
          <span className="row-main row-title">{t("allRecordings", locale)}</span>
          <span className="n">{videos.length}</span>
          {view === "all" && <Tick />}
        </button>
      </div>
      <div className="lbl">{t("mOnPhone", locale)}</div>
      <div className="box">
        {dirs.map((d) => {
          const where = d.path.replace(/\/$/, "");
          return (
          <button key={d.path} className="row" onClick={() => pick(`dir:${d.path}`)}>
            <span className="row-main">
              <span className="row-title">{d.name}</span>
              {where !== d.name && <span className="row-desc">{where}</span>}
            </span>
            <span className="n">{d.n}</span>
            {view === `dir:${d.path}` && <Tick />}
          </button>
          );
        })}
      </div>
      <div className="lbl">{t("mMyFolders", locale)}</div>
      <div className="box">
        {fold.folders.map((f) => (
          <div key={f.id} className="row split">
            <button className="row-hit" onClick={() => pick(f.id)}>
              <Dot color={f.color} />
              <span className="row-main row-title">{f.name}</span>
              <span className="n">{fold.counts[f.id] || 0}</span>
              {view === f.id && <Tick />}
            </button>
            <button className="iconbtn" aria-label={t("folderMenu", locale)} onClick={() => { onClose(); onEditFolder(f); }}>
              <Icon name="more" className="ic-s" />
            </button>
          </div>
        ))}
        <button className="row" onClick={() => { onClose(); onNewFolder(); }}>
          <Icon name="plus" className="ic-s" />
          <span className="row-main row-title">{t("newFolder", locale)}</span>
        </button>
      </div>
    </Sheet>
  );
}

/** The folders to put `videos` in; the one they all share is ticked. */
function FolderRows({ locale, videos, fold, onDone, onNewFolder }) {
  const uris = videos.map((v) => v.uri);
  const now = new Set(uris.map((u) => fold.folderOf(u)));
  const cur = now.size === 1 ? [...now][0] : null;
  const move = (id) => { fold.assign(uris, id); onDone(); };
  return (
    <div className="box">
      {fold.folders.map((f) => (
        <button key={f.id} className="row" role="radio" aria-checked={cur === f.id} onClick={() => move(f.id)}>
          <Dot color={f.color} />
          <span className="row-main row-title">{f.name}</span>
          {cur === f.id && <Tick />}
        </button>
      ))}
      {uris.some((u) => fold.folderOf(u)) && (
        <button className="row" onClick={() => move(null)}>
          <Icon name="x" className="ic-s" />
          <span className="row-main row-title">{t("removeFromFolder", locale)}</span>
        </button>
      )}
      <button className="row" onClick={onNewFolder}>
        <Icon name="plus" className="ic-s" />
        <span className="row-main row-title">{t("newFolder", locale)}</span>
      </button>
    </div>
  );
}

/** ⋯ on a recording: which folder it is in, a new one, and deleting it. */
export function VideoSheet({ locale, video, fold, onNewFolder, onDelete, onClose }) {
  return (
    <Sheet onClose={onClose}>
      <div className="file" style={{ padding: "0 2px 16px" }}>
        <div className="mini"><Thumb video={video} /></div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="file-name">{video.name}</div>
          <div className="file-meta">{fmtSize(video.size, locale)} · {fmtTime(video.duration / 1000)}</div>
        </div>
      </div>
      <div className="lbl">{t("moveToFolder", locale)}</div>
      <FolderRows locale={locale} videos={[video]} fold={fold} onDone={onClose} onNewFolder={() => { onClose(); onNewFolder(); }} />
      <div className="box" style={{ marginTop: 18 }}>
        <button className="row danger" onClick={() => { onClose(); onDelete(); }}>
          <Icon name="trash" className="ic-s" />
          <span className="row-main row-title">{t("delete", locale)}</span>
        </button>
      </div>
    </Sheet>
  );
}

/** "Move to folder" for the selected recordings. */
export function MoveSheet({ locale, videos, fold, onNewFolder, onDone, onClose }) {
  return (
    <Sheet onClose={onClose}>
      <h2 className="h-md">{t("moveToFolder", locale)}</h2>
      <p className="sub" style={{ margin: "6px 0 18px" }}>{tf("selectedN", locale, { n: videos.length })}</p>
      <FolderRows locale={locale} videos={videos} fold={fold} onDone={onDone} onNewFolder={onNewFolder} />
    </Sheet>
  );
}

/** A new folder (`folder` absent), or one folder's card: name, colour, recordings, delete. */
export function FolderSheet({ locale, fold, folder, videos, onCreated, onClose }) {
  const [name, setName] = useState(folder?.name || "");
  // A new folder starts on the colour the desktop would give it next.
  const [color, setColor] = useState(folder?.color || FOLDER_COLORS[fold.folders.length % (FOLDER_COLORS.length - 1) + 1]);
  const [step, setStep] = useState(null);   // null, "add" or "delete"
  const taken = !!name.trim() && fold.nameTaken(name, folder?.id);

  if (step === "add") return <AddSheet locale={locale} folder={folder} videos={videos} fold={fold} onClose={() => setStep(null)} />;
  if (step === "delete") {
    return (
      <Sheet onClose={() => setStep(null)}>
        <div className="badge danger"><Icon name="trash" /></div>
        <h2 className="h-md">{t("deleteFolderTitle", locale)}</h2>
        <p className="sub" style={{ margin: "6px 0 22px" }}>{t("mDeleteFolderText", locale)}</p>
        <div className="pair">
          <button className="btn alt" onClick={() => setStep(null)}>{t("cancel", locale)}</button>
          <button className="btn danger" onClick={() => { fold.remove(folder.id); onClose(); }}>{t("delete", locale)}</button>
        </div>
      </Sheet>
    );
  }

  const submit = (e) => {
    e.preventDefault();
    if (!name.trim() || taken) return;
    if (folder) {
      fold.rename(folder.id, name);
      fold.recolor(folder.id, color);
    } else onCreated?.(fold.create(name, color));
    onClose();
  };
  return (
    <Sheet onClose={onClose}>
      <form onSubmit={submit}>
        <h2 className="h-md" style={{ marginBottom: 18 }}>{t(folder ? "mEditFolder" : "newFolder", locale)}</h2>
        <input className={`field${taken ? " bad" : ""}`} value={name} onChange={(e) => setName(e.target.value)}
          placeholder={t("folderNamePh", locale)} maxLength={MAX_FOLDER_NAME} autoFocus={!folder} enterKeyHint="done" />
        {taken && <div className="form-error">{t("folderExists", locale)}</div>}
        <div className="lbl" style={{ marginTop: 18 }}>{t("folderColor", locale)}</div>
        <div className="swatches" role="radiogroup" aria-label={t("folderColor", locale)}>
          {FOLDER_COLORS.map((c) => (
            <button key={c} type="button" className={`swatch${color === c ? " on" : ""}`} role="radio" aria-checked={color === c}
              aria-label={c} onClick={() => setColor(c)}><span style={{ background: c }} /></button>
          ))}
        </div>
        {folder && (
          <div className="box" style={{ marginTop: 18 }}>
            <button type="button" className="row" onClick={() => setStep("add")}>
              <Icon name="plus" className="ic-s" />
              <span className="row-main row-title">{t("addRecs", locale)}</span>
            </button>
            <button type="button" className="row danger" onClick={() => setStep("delete")}>
              <Icon name="trash" className="ic-s" />
              <span className="row-main row-title">{t("mDeleteFolder", locale)}</span>
            </button>
          </div>
        )}
        <div className="pair" style={{ marginTop: 20 }}>
          <button type="button" className="btn alt" onClick={onClose}>{t("cancel", locale)}</button>
          <button className="btn" disabled={!name.trim() || taken}>{t(folder ? "save" : "foldersEmptyCta", locale)}</button>
        </div>
      </form>
    </Sheet>
  );
}

/** The desktop's "Add recordings…": tick the ones that are not in the folder yet. */
function AddSheet({ locale, folder, videos, fold, onClose }) {
  const [picked, setPicked] = useState([]);
  const rest = videos.filter((v) => fold.folderOf(v.uri) !== folder.id);
  const n = picked.length;
  const toggle = (uri) => setPicked((p) => (p.includes(uri) ? p.filter((x) => x !== uri) : [...p, uri]));
  return (
    <Sheet onClose={onClose}>
      <h2 className="h-md">{t("addRecsTitle", locale)}</h2>
      <p className="sub" style={{ margin: "6px 0 16px" }}>{rest.length ? tf("addRecsSub", locale, { name: folder.name }) : t("addRecsNone", locale)}</p>
      {rest.length > 0 && (
        <div className="box picks">
          {rest.map((v) => {
            const on = picked.includes(v.uri);
            const other = fold.folders.find((f) => f.id === fold.folderOf(v.uri));
            return (
              <button key={v.id} className="file" role="checkbox" aria-checked={on} onClick={() => toggle(v.uri)}>
                <span className="mini"><Thumb video={v} /></span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span className="file-name">{v.name}</span>
                  <span className="file-meta">
                    {other && <><Dot color={other.color} /> {other.name} · </>}
                    {fmtSize(v.size, locale)} · {fmtTime(v.duration / 1000)}
                  </span>
                </span>
                <span className={`tick${on ? "" : " off"}`}>{on && <Icon name="check" className="ic-xs" strokeWidth={3} />}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="pair" style={{ marginTop: 20 }}>
        <button className="btn alt" onClick={onClose}>{t("cancel", locale)}</button>
        <button className="btn" disabled={!n} onClick={() => { fold.assign(picked, folder.id); onClose(); }}>
          {n ? tf("addRecsBtnN", locale, { n }) : t("addRecsBtn", locale)}
        </button>
      </div>
    </Sheet>
  );
}
