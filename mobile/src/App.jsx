// The phone app's frame, the mobile twin of src/shell/Shell.jsx: theme and
// language on the page, the account's settings in after sign-in, and which
// screen the session status calls for. Three tabs: Recordings, Editor and Profile; the
// player, a project in the editor and the admin panel open over them as screens of their own.
import { useCallback, useEffect, useMemo, useState } from "react";
import { App as CapApp } from "@capacitor/app";
import { useAuth } from "../../src/auth/AuthContext";
import { useLocale, t } from "../../src/i18n";
import { useTheme, applyTheme } from "../../src/theme";
import { hydrate, clear } from "../../src/settings/cloud";
import { Fiksa } from "./native";
import { Icon, useToast, useLeave } from "./ui";
import AuthFlow, { Locked } from "./Auth";
import Records, { useVideos, DeleteSheet, MergeSheet } from "./Records";
import { VideoSheet, MoveSheet, FolderSheet } from "./Folders";
import { useFolders } from "../../src/folders/useFolders";
import Player from "./Player";
import Profile from "./Profile";
import Admin from "./Admin";
import Editor, { EditorHome } from "./editor/Editor";

export default function App() {
  const auth = useAuth();
  const locale = useLocale();
  const { pref, resolved } = useTheme();
  const [settingsReady, setSettingsReady] = useState(false);

  // The page, the status bar and the navigation bar in one colour: the theme's --bg.
  useEffect(() => {
    applyTheme(resolved, pref);
    const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
    Fiksa.setTheme({ dark: resolved === "dark", color: bg }).catch(() => {});
  }, [resolved, pref]);

  useEffect(() => { document.documentElement.lang = locale; }, [locale]);

  useEffect(() => {
    if (auth.status !== "ready") { clear(); setSettingsReady(false); return; }
    let alive = true;
    hydrate().then(() => { if (alive) setSettingsReady(true); });
    return () => { alive = false; };
  }, [auth.status]);

  // A change made on the desktop shows up when the phone app comes back; one made
  // here is sent before Android may close the app.
  useEffect(() => {
    const subs = [
      CapApp.addListener("pause", () => window.fiksaSettings.flush()),
      CapApp.addListener("resume", () => { if (auth.status === "ready") window.fiksaSettings.refresh(); }),
    ];
    return () => subs.forEach((s) => s.then((x) => x.remove()));
  }, [auth.status]);

  if (auth.status === "anon") return <AuthFlow locale={locale} />;
  if (auth.status === "locked") return <Locked locale={locale} />;
  if (auth.status !== "ready" || !settingsReady) return <div className="screen" />;
  return <Main locale={locale} />;
}

function Main({ locale }) {
  const auth = useAuth();
  const [tab, setTab] = useState("records");
  const [open, setOpen] = useState(null);       // the video in the player
  const [menu, setMenu] = useState(null);       // the video in the ⋯ sheet
  const [naming, setNaming] = useState(null);   // folder sheet: { folder } to edit, { videos } to file them after creating
  const [sel, setSel] = useState(null);         // ids of the selected videos while selecting
  const [moving, setMoving] = useState(null);   // the selection in the "move to folder" sheet
  const [merging, setMerging] = useState(null); // the selection in the merge sheet
  const [doomed, setDoomed] = useState(null);   // videos in the delete sheet
  const [admin, setAdmin] = useState(false);    // the admin panel, opened from the profile
  const [project, setProject] = useState(null); // the editor's open project: { p, auto }
  const [drafts, setDrafts] = useState(0);      // bumped when a project closes: the tab re-reads its drafts
  const [toastNode, toast] = useToast();
  const lib = useVideos();
  // The desktop's virtual folders, keyed by the video's content:// URI.
  const recs = useMemo(() => (lib.videos || []).map((v) => ({ path: v.uri })), [lib.videos]);
  const folders = useFolders(auth.user?.localKey, recs);
  // useFolders (shared with the desktop) hands out a new object every render; the same one
  // while every field is the same lets memo(Records) skip its hundreds of cards.
  const fold = useMemo(() => folders, Object.values(folders));   // eslint-disable-line react-hooks/exhaustive-deps

  // The open video went from the phone (another app deleted it): back to the list.
  useEffect(() => {
    if (open && lib.videos && !lib.videos.some((v) => v.id === open.id)) setOpen(null);
  }, [lib.videos, open]);

  const deleted = () => {
    fold.forget(doomed.map((v) => v.uri));
    setDoomed(null);
    setSel(null);
    if (open && doomed.some((v) => v.id === open.id)) setOpen(null);
    lib.reload();
  };

  // The player and the admin panel slide in over the tabs, which stay underneath as they
  // were: the list keeps its scroll, folder and previews for the way back.
  const [video, videoOut] = useLeave(open);
  const [adm, admOut] = useLeave(admin);
  const [proj, projOut] = useLeave(project);
  const covered = !!(open || admin || project);
  const newFolder = useCallback(() => setNaming({}), []);
  const editFolder = useCallback((folder) => setNaming({ folder }), []);

  return (
    <>
      {/* aria-hidden, not inert: inert restyles every card (~25–80 ms), and .over's shield
          already keeps fingers off the list while it is covered. */}
      <div className={`screen${covered ? " under" : ""}`} aria-hidden={covered || undefined}>
        <div className="pane" hidden={tab !== "records"}>
          <Records locale={locale} lib={lib} fold={fold} sel={sel} setSel={setSel} onOpen={setOpen} onMenu={setMenu}
            onMove={setMoving} onMerge={setMerging} onDelete={setDoomed}
            onNewFolder={newFolder} onEditFolder={editFolder} />
        </div>
        {tab === "editor" && (
          <div className="pane">
            <EditorHome locale={locale} lib={lib} version={drafts} toast={toast} onOpen={(p, auto) => setProject({ p, auto })} />
          </div>
        )}
        {tab === "profile" && <div className="pane"><Profile locale={locale} toast={toast} onAdmin={() => setAdmin(true)} /></div>}
        <nav className="tabbar">
          {[["records", "records", "mRecordings"], ["editor", "film", "mEditor"], ["profile", "user", "mProfile"]].map(([id, icon, label]) => (
            <button key={id} className={`tab${tab === id ? " on" : ""}`} aria-current={tab === id ? "page" : undefined} onClick={() => { setTab(id); setSel(null); }}>
              <Icon name={icon} />{t(label, locale)}
            </button>
          ))}
        </nav>
      </div>
      {video && (
        <div className={`over${videoOut ? " out" : ""}`}>
          <Player key={video.id} locale={locale} video={video} onBack={() => setOpen(null)} onMenu={setMenu} onSaved={lib.reload} toast={toast}
            onGone={() => { setOpen(null); lib.reload(); toast(t("mVideoGone", locale), true); }} />
        </div>
      )}
      {proj && (
        <div className={`over${projOut ? " out" : ""}`}>
          <Editor key={proj.p.id} locale={locale} project={proj.p} auto={proj.auto} videos={lib.videos || []} toast={toast}
            onBack={() => { setProject(null); setDrafts((n) => n + 1); }} />
        </div>
      )}
      {adm && <div className={`over${admOut ? " out" : ""}`}><Admin locale={locale} toast={toast} onBack={() => setAdmin(false)} /></div>}
      {menu && (
        <VideoSheet locale={locale} video={menu} fold={fold} onClose={() => setMenu(null)}
          onNewFolder={() => setNaming({ videos: [menu] })} onDelete={() => setDoomed([menu])} />
      )}
      {moving && (
        <MoveSheet locale={locale} videos={moving} fold={fold} onClose={() => setMoving(null)}
          onDone={() => { setMoving(null); setSel(null); }}
          onNewFolder={() => { setNaming({ videos: moving }); setMoving(null); }} />
      )}
      {naming && (
        <FolderSheet locale={locale} fold={fold} folder={naming.folder} videos={lib.videos || []} onClose={() => setNaming(null)}
          onCreated={(id) => {
            if (!naming.videos || !id) return;
            fold.assign(naming.videos.map((v) => v.uri), id);
            setSel(null);
          }} />
      )}
      {merging && (
        <MergeSheet locale={locale} videos={merging} toast={toast} onClose={() => setMerging(null)}
          onDone={() => { setMerging(null); setSel(null); lib.reload(); }} />
      )}
      {doomed && <DeleteSheet locale={locale} videos={doomed} onClose={() => setDoomed(null)} onDeleted={deleted} toast={toast} />}
      {toastNode}
    </>
  );
}
