import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  Cloud,
  Columns2,
  ExternalLink,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { SegmentedControl } from "../components/SegmentedControl";
import { isTauriRuntime } from "../lib/persistence";
import { usePlaner } from "../store/usePlanerStore";
import type { CloudProvider, StorageViewMode } from "../types/planer";

interface RealCloudItem {
  id: string;
  name: string;
  kind: "folder" | "file";
  sizeBytes?: number | null;
  updatedAt: string;
  webViewLink?: string | null;
}

const VIEW_OPTIONS = [
  { value: "split" as StorageViewMode, label: "Nebeneinander", icon: Columns2 },
  { value: "Google Drive" as StorageViewMode, label: "Google Drive", icon: Cloud },
  { value: "OneDrive" as StorageViewMode, label: "OneDrive", icon: HardDrive },
];

function formatBytes(bytes?: number | null): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface CloudPaneProps {
  provider: CloudProvider;
  stack: [string, string][];
  onOpenFolder: (id: string, name: string) => void;
  onGoBack: () => void;
  onJumpTo: (index: number) => void;
  onResetRoot: () => void;
  onOpenSettings?: () => void;
}

function CloudPane({
  provider,
  stack,
  onOpenFolder,
  onGoBack,
  onJumpTo,
  onResetRoot,
}: CloudPaneProps) {
  const { showToast } = usePlaner();
  const [items, setItems] = useState<RealCloudItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const currentFolderId = stack[stack.length - 1][0];
  const isTauri = isTauriRuntime();

  const loadCurrentFolder = useCallback(async () => {
    if (!isTauri) {
      setConnected(false);
      setErrorMsg("Echter Zugriff auf Google Drive & OneDrive ist in der Desktop-App aktiv.");
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    try {
      if (provider === "OneDrive") {
        const status = await invoke<{ connected: boolean }>("onedrive_status");
        setConnected(status.connected);
        if (!status.connected) {
          setItems([]);
          const isAndroid = /android/i.test(navigator.userAgent);
          setErrorMsg(
            isAndroid
              ? "OneDrive auf Android braucht Microsoft-Browser-Login (kostenlose Azure Client-ID erforderlich). Google Drive steht dir direkt zur Verfügung."
              : "Kein lokaler OneDrive-Ordner gefunden. Bitte OneDrive unter Windows anmelden."
          );
          return;
        }
        const list = await invoke<RealCloudItem[]>("onedrive_list_files", {
          folderId: currentFolderId,
        });
        setItems(list);
      } else {
        const status = await invoke<{ connected: boolean }>("google_status");
        setConnected(status.connected);
        if (!status.connected) {
          setItems([]);
          setErrorMsg("Verbinde Google unter Einstellungen → Google (Kalender & Drive).");
          return;
        }
        const list = await invoke<RealCloudItem[]>("google_drive_list", {
          folderId: currentFolderId,
        });
        setItems(list);
      }
    } catch (err) {
      const msg = String(err);
      if (stack.length > 1 && msg.toLowerCase().includes("nicht gefunden")) {
        onResetRoot();
        return;
      }
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  }, [isTauri, provider, currentFolderId, stack.length, onResetRoot]);

  useEffect(() => {
    void loadCurrentFolder();
  }, [loadCurrentFolder]);

  const handleUploadFiles = async (fileList: FileList) => {
    if (!isTauri || !connected) {
      showToast(`${provider} ist noch nicht verbunden.`, "warn");
      return;
    }
    setLoading(true);
    try {
      for (const file of Array.from(fileList)) {
        const arrBuf = await file.arrayBuffer();
        const bytes = Array.from(new Uint8Array(arrBuf));
        if (provider === "OneDrive") {
          await invoke("onedrive_upload_bytes", {
            filename: file.name,
            bytes,
            parentId: currentFolderId,
          });
        } else {
          await invoke("google_drive_upload_bytes", {
            filename: file.name,
            bytes,
            mimeType: file.type || "application/octet-stream",
            parentId: currentFolderId,
          });
        }
      }
      showToast(`${fileList.length} Datei(en) in ${provider} hochgeladen.`, "success");
      await loadCurrentFolder();
    } catch (err) {
      showToast(String(err), "warn");
      setLoading(false);
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newFolderName.trim();
    if (!clean || !isTauri || !connected) return;
    try {
      if (provider === "OneDrive") {
        await invoke("onedrive_create_folder", {
          name: clean,
          parentId: currentFolderId,
        });
      } else {
        await invoke("google_drive_create_folder", {
          name: clean,
          parentId: currentFolderId,
        });
      }
      setNewFolderName("");
      setCreatingFolder(false);
      showToast(`Ordner „${clean}“ erstellt.`, "success");
      await loadCurrentFolder();
    } catch (err) {
      showToast(String(err), "warn");
    }
  };

  const handleDelete = async (id: string) => {
    try {
      if (provider === "OneDrive") {
        await invoke("onedrive_delete_item", { itemId: id });
      } else {
        await invoke("google_drive_delete", { fileId: id });
      }
      showToast(`Aus ${provider} entfernt.`);
      await loadCurrentFolder();
    } catch (err) {
      showToast(String(err), "warn");
    }
  };

  const handleOpenItem = async (item: RealCloudItem) => {
    if (item.kind === "folder") {
      onOpenFolder(item.id, item.name);
      return;
    }
    if (item.webViewLink && isTauri) {
      try {
        await invoke("open_external", { target: item.webViewLink });
      } catch (err) {
        showToast(String(err), "warn");
      }
    }
  };

  const ProviderIcon = provider === "Google Drive" ? Cloud : HardDrive;

  return (
    <section
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragActive) setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setDragActive(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          void handleUploadFiles(e.dataTransfer.files);
        }
      }}
      className="flex min-h-[410px] flex-col rounded-xl border transition-colors"
      style={{
        background: "var(--bg-surface)",
        borderColor: dragActive ? "var(--accent)" : "var(--border)",
        boxShadow: dragActive
          ? "0 0 0 2px var(--accent-soft)"
          : "var(--shadow-card)",
      }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between gap-2 border-b px-4 py-3"
        style={{ borderColor: "var(--border)" }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <ProviderIcon
            className="h-4 w-4 shrink-0"
            style={{ color: connected ? "var(--accent)" : "var(--text-muted)" }}
          />
          <span className="truncate text-[13.5px] font-semibold">
            {provider}
          </span>
          {connected && (
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ background: "var(--success)" }}
            />
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void loadCurrentFolder()}
            className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: "var(--text-secondary)" }}
            title="Aktualisieren"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            disabled={!connected}
            onClick={() => setCreatingFolder((v) => !v)}
            className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
            style={{ color: "var(--text-secondary)" }}
            title="Neuer Ordner"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!connected}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
            style={{ background: "var(--accent)" }}
          >
            <Upload className="h-3 w-3" />
            Hochladen
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                void handleUploadFiles(e.target.files);
                e.target.value = "";
              }
            }}
          />
        </div>
      </div>

      {/* Breadcrumbs */}
      <div
        className="flex items-center gap-1 overflow-x-auto border-b px-3 py-2 text-[11.5px]"
        style={{
          borderColor: "var(--border)",
          color: "var(--text-muted)",
        }}
      >
        <button
          type="button"
          onClick={onGoBack}
          disabled={stack.length <= 1}
          className="mr-1 shrink-0 rounded p-0.5 transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-30"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
        </button>
        {stack.map(([, label], idx) => (
          <div key={`${label}-${idx}`} className="flex shrink-0 items-center gap-1">
            {idx > 0 && <span>/</span>}
            <button
              type="button"
              onClick={() => onJumpTo(idx)}
              className="rounded px-1 py-0.5 transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                color:
                  idx === stack.length - 1
                    ? "var(--text-primary)"
                    : "var(--text-muted)",
                fontWeight: idx === stack.length - 1 ? 500 : 400,
              }}
            >
              {label}
            </button>
          </div>
        ))}
      </div>

      {/* Inline Neuer Ordner */}
      {creatingFolder && (
        <form
          onSubmit={handleCreateFolder}
          className="animate-slide-up-soft flex items-center gap-2 border-b px-3 py-2"
          style={{
            borderColor: "var(--border)",
            background: "var(--bg-app)",
          }}
        >
          <input
            type="text"
            autoFocus
            placeholder="Ordnername…"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            className="flex-1 rounded-md border px-2.5 py-1 text-[12px] outline-none focus:border-[var(--accent)]"
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border)",
              color: "var(--text-primary)",
            }}
          />
          <button
            type="submit"
            className="rounded-md px-2.5 py-1 text-[11.5px] font-medium text-white"
            style={{ background: "var(--accent)" }}
          >
            Anlegen
          </button>
        </form>
      )}

      {/* Inhalt */}
      <div className="flex-1 p-2">
        {loading && items.length === 0 ? (
          <div
            className="flex h-full min-h-[200px] items-center justify-center gap-2 text-[12.5px]"
            style={{ color: "var(--text-muted)" }}
          >
            <Loader2 className="h-4 w-4 animate-spin" />
            Lade {provider}…
          </div>
        ) : errorMsg ? (
          <div
            className="flex h-full min-h-[200px] flex-col items-center justify-center px-6 text-center text-[12.5px]"
            style={{ color: "var(--text-muted)" }}
          >
            <ProviderIcon className="mb-2 h-6 w-6 opacity-40" />
            <span>{errorMsg}</span>
          </div>
        ) : items.length === 0 ? (
          <div
            className="flex h-full min-h-[200px] flex-col items-center justify-center rounded-lg border border-dashed text-center text-[12.5px]"
            style={{
              borderColor: dragActive ? "var(--accent)" : "var(--border)",
              background: dragActive ? "var(--accent-soft)" : "transparent",
              color: "var(--text-muted)",
            }}
          >
            <Upload className="mb-2 h-5 w-5 opacity-60" />
            <span>Ordner ist leer – Dateien hier ablegen</span>
          </div>
        ) : (
          <div className="space-y-0.5">
            {items.map((item) => {
              const isFolder = item.kind === "folder";
              return (
                <div
                  key={item.id}
                  onClick={() => void handleOpenItem(item)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      void handleOpenItem(item);
                    }
                  }}
                  className="group flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors hover:bg-[var(--bg-subtle)]"
                >
                  {isFolder ? (
                    <Folder
                      className="h-4 w-4 shrink-0"
                      style={{ color: "var(--accent)" }}
                    />
                  ) : (
                    <FileText
                      className="h-4 w-4 shrink-0"
                      style={{ color: "var(--text-muted)" }}
                    />
                  )}
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                    {item.name}
                  </span>
                  <span
                    className="hidden shrink-0 text-[11px] tabular-nums sm:inline"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {isFolder ? item.updatedAt : formatBytes(item.sizeBytes)}
                  </span>
                  {!isFolder && (
                    <ExternalLink
                      className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-60"
                      style={{ color: "var(--text-muted)" }}
                    />
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDelete(item.id);
                    }}
                    className="rounded p-1 opacity-0 transition-all hover:bg-[var(--warn-soft)] group-hover:opacity-100"
                    style={{ color: "var(--text-muted)" }}
                    title="Löschen"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer */}
      <div
        className="border-t px-4 py-2 text-[11px]"
        style={{
          borderColor: "var(--border)",
          color: dragActive ? "var(--accent)" : "var(--text-muted)",
        }}
      >
        {dragActive
          ? `Jetzt loslassen zum Hochladen in ${provider}`
          : connected
            ? "Drag & Drop aktiv · Dateien direkt hier reinziehen"
            : "Nicht verbunden"}
      </div>
    </section>
  );
}

export function StoragePage() {
  const { data, updateSetting } = usePlaner();
  const viewMode: StorageViewMode =
    data.einstellungen.storage_view_mode ?? "split";
  const setViewMode = (mode: StorageViewMode) => {
    updateSetting("storage_view_mode", mode);
    if (mode !== "split") {
      updateSetting("active_cloud", mode);
    }
  };
  const stacks = data.einstellungen.cloud_folder_stacks;

  const setStack = (provider: CloudProvider, next: [string, string][]) => {
    updateSetting("cloud_folder_stacks", { ...stacks, [provider]: next });
  };

  const activeProviders: CloudProvider[] =
    viewMode === "split" ? ["Google Drive", "OneDrive"] : [viewMode];

  return (
    <div className="animate-page-enter mx-auto w-full max-w-[1440px] px-5 pt-6 pb-24 md:px-8 xl:px-12 md:pt-8 md:pb-12">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.025em] md:text-[26px]">
            Cloud Storage
          </h1>
          <p
            className="mt-0.5 text-[13.5px]"
            style={{ color: "var(--text-secondary)" }}
          >
            Echter Zugriff auf dein Google Drive und deinen Windows-OneDrive-Ordner.
          </p>
        </div>

        <SegmentedControl
          options={VIEW_OPTIONS}
          value={viewMode}
          onChange={setViewMode}
        />
      </header>

      <div
        className={`mt-6 grid grid-cols-1 gap-4 ${
          viewMode === "split" ? "lg:grid-cols-2" : ""
        }`}
      >
        {activeProviders.map((provider) => (
          <CloudPane
            key={provider}
            provider={provider}
            stack={stacks[provider]}
            onOpenFolder={(id, name) =>
              setStack(provider, [...stacks[provider], [id, name]])
            }
            onGoBack={() => {
              if (stacks[provider].length > 1) {
                setStack(provider, stacks[provider].slice(0, -1));
              }
            }}
            onJumpTo={(idx) =>
              setStack(provider, stacks[provider].slice(0, idx + 1))
            }
            onResetRoot={() => setStack(provider, [["root", provider]])}
          />
        ))}
      </div>
    </div>
  );
}
