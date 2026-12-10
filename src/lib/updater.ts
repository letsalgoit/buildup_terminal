import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

async function runUpdateCheck(showUpToDate: boolean): Promise<void> {
  const update = await check();
  if (!update) {
    if (showUpToDate) window.alert("You're on the latest version.");
    return;
  }
  const yes = window.confirm(
    `Update v${update.version} is available.\n\n${update.body ?? ""}\n\nInstall now?`
  );
  if (!yes) return;
  await update.downloadAndInstall();
  await relaunch();
}

export async function checkForUpdates(): Promise<void> {
  try {
    await runUpdateCheck(false);
  } catch (e) {
    window.alert("Update check failed: " + String(e));
  }
}

export async function checkForUpdatesManual(): Promise<void> {
  try {
    await runUpdateCheck(true);
  } catch (e) {
    window.alert("Update check failed: " + String(e));
  }
}
