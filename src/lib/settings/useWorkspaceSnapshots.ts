import { useEffect, useState } from "react";
import { workspaceSnapshotStore, type WorkspaceSnapshotsData } from "./workspaceSnapshots";

export function useWorkspaceSnapshots(): WorkspaceSnapshotsData {
  const [data, setData] = useState<WorkspaceSnapshotsData>(() => workspaceSnapshotStore.get());
  useEffect(() => {
    void workspaceSnapshotStore.ensureLoaded();
    return workspaceSnapshotStore.subscribe(() => setData({ ...workspaceSnapshotStore.get() }));
  }, []);
  return data;
}
