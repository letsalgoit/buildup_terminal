import { useEffect } from "react";
import { AlertToasts } from "./components/AlertToasts/AlertToasts";
import { TopBar } from "./components/TopBar";
import { DesktopSurface } from "./components/WindowManager/DesktopSurface";
import { WhatsNew } from "./components/WhatsNew/WhatsNew";
import { liveConnection } from "./state/appSingletons";
import { startBackgroundSync } from "./state/backgroundSync";
import { checkForUpdates } from "./lib/updater";
import "./styles/theme.css";
import "./App.css";

function App() {
  useEffect(() => {
    void liveConnection.connect();
    startBackgroundSync();
    void checkForUpdates();

    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => {
      void getCurrentWindow()
        .listen("tauri://focus", () => {
          void import("./state/popout").then(({ restoreAllPopouts }) => void restoreAllPopouts());
        })
        .then((fn) => { unlisten = fn; });
    });

    return () => { unlisten?.(); };
  }, []);

  return (
    <div className="app-shell">
      <TopBar />
      <DesktopSurface />
      <AlertToasts />
      <WhatsNew />
    </div>
  );
}

export default App;
