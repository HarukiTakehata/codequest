import { useEffect, useMemo, useState, type CSSProperties, type DragEvent, type FormEvent, type KeyboardEvent } from "react";
import { AlertTriangle, Search, Upload } from "lucide-react";
import { describeEditorError, editorApi, type MediaLicenseInput, type MediaUploadResponse } from "../api";
import { useEditorI18n } from "../i18n/editorStrings";
import { PLACEHOLDER_TILES } from "../map-model";
import { atlasThumbStyle, isImageAsset, isSheetAsset, licenseProblemDetail, preferredSliceImage, sliceAssets, type MediaCache } from "../model/media";
import { firstSliceOfSheet, probeSheetGrid } from "../model/tile-slices";
import { PLACEHOLDER_TILESET_ID, type AssetKind, type EditorBundle, type MediaAsset, type TileRef } from "../model/types";
import { LICENSE_NAMES } from "../../../../src/lib/course-format";
import { SectionHelp } from "./SectionHelp";

interface AssetPanelProps {
  bundle: EditorBundle;
  media: MediaCache | null;
  indexError: string | null;
  query: string;
  packFilter: string;
  kindFilter: AssetKind | "all";
  selectedTile: TileRef | null;
  onQuery: (value: string) => void;
  onPack: (value: string) => void;
  onKind: (value: AssetKind | "all") => void;
  onRetry: () => void;
  onSelectAsset: (asset: MediaAsset) => void;
  onSelectTileRef: (ref: TileRef) => void;
  onSelectPlaceholder: (gid: number) => void;
  /** Called only after the server accepted the media; failures never touch the draft. */
  onImported: (result: MediaUploadResponse, license: MediaLicenseInput, kind: AssetKind) => void;
}

/** Sheet-backed kinds are labelled by their first real slice, so the filter still offers 图块集. */
const VISIBLE_KINDS: AssetKind[] = ["tile", "tilesheet", "ui", "audio", "font"];
/** Uploads never synthesize sheets, so the import form keeps the leaf kinds. */
const UPLOAD_KINDS: AssetKind[] = ["tile", "ui", "audio", "font"];
const KIND_LABELS: Record<AssetKind, string> = {
  tile: "图块", tilesheet: "图块集", ui: "界面", audio: "音频", font: "字体",
};

const MIME_BY_EXTENSION: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  svg: "image/svg+xml", gif: "image/gif", ogg: "audio/ogg", mp3: "audio/mpeg",
  wav: "audio/wav", woff2: "font/woff2",
};

const MAX_MEDIA_BYTES = 2 * 1024 * 1024;

function safeMediaId(name: string): string {
  const base = name.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9._/-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 200);
  return base || `asset-${Date.now()}`;
}

function base64FromBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

export function AssetPanel({
  bundle, media, indexError, query, packFilter, kindFilter, selectedTile,
  onQuery, onPack, onKind, onRetry, onSelectAsset, onSelectTileRef, onSelectPlaceholder, onImported,
}: AssetPanelProps) {
  const { tx, locale } = useEditorI18n();
  const mediaBase = typeof document === "undefined" ? "" : document.baseURI;
  const [debounced, setDebounced] = useState(query);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), 150);
    return () => window.clearTimeout(timer);
  }, [query]);
  const result = useMemo(() => {
    if (!media) return { items: [] as MediaAsset[], total: 0 };
    // The unfiltered listing hides sheets; choosing 图块集 asks for them explicitly.
    if (kindFilter === "all") {
      const sliced = sliceAssets(media, { query: debounced, packId: packFilter || undefined, kind: "all", limit: 2000 });
      const filtered = sliced.items.filter((asset) => asset.kind !== "tilesheet");
      return { items: filtered.slice(0, 48), total: filtered.length };
    }
    return sliceAssets(media, { query: debounced, packId: packFilter || undefined, kind: kindFilter, limit: 48 });
  }, [media, debounced, packFilter, kindFilter]);
  const packs = media ? [...media.packs.values()].sort((a, b) => a.name.localeCompare(b.name)) : [];
  const palette = useMemo(() => Object.values(bundle.tilesets)
    .filter((tileset) => tileset.id !== PLACEHOLDER_TILESET_ID)
    .flatMap((tileset) => tileset.tiles.map((tile) => ({
      tileset, tile, ref: { tilesetId: tileset.id, tileKey: tile.tileKey },
    }))).slice(0, 256), [bundle.tilesets]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [mediaId, setMediaId] = useState("");
  const [kind, setKind] = useState<AssetKind>("tile");
  const [license, setLicense] = useState<string>(LICENSE_NAMES[0]);
  const [customLicense, setCustomLicense] = useState("");
  const [author, setAuthor] = useState("");
  const [source, setSource] = useState("");
  const [evidence, setEvidence] = useState("");

  async function upload(event: FormEvent) {
    event.preventDefault();
    setUploadError(null);
    setUploadSuccess(null);
    const licenseName = license === "custom" ? customLicense.trim() : license;
    if (!file || !mediaId.trim() || !licenseName || !author.trim() || !source.trim()) return;
    const extension = file.name.split(".").at(-1)?.toLowerCase() ?? "";
    const mime = MIME_BY_EXTENSION[extension];
    if (!mime) { setUploadError(tx("cx.asset.uploadFailed", { message: tx("cx.asset.badExtension") })); return; }
    if (file.size > MAX_MEDIA_BYTES || file.size === 0) {
      setUploadError(tx("cx.asset.uploadFailed", { message: tx("cx.asset.badSize") }));
      return;
    }
    const licenseInput: MediaLicenseInput = {
      asset: mediaId.trim(), license: licenseName, author: author.trim(), source: source.trim(),
      ...(evidence.trim() ? { evidence: evidence.trim() } : {}),
    };
    setUploading(true);
    try {
      const response = await editorApi.uploadMedia({
        name: `upload.${extension}`, mime, bytesBase64: base64FromBytes(new Uint8Array(await file.arrayBuffer())), license: licenseInput,
      });
      setUploadSuccess(tx("cx.asset.uploadSuccess", { id: response.mediaId }));
      onImported(response, licenseInput, kind);
    } catch (error) {
      setUploadError(tx("cx.asset.uploadFailed", { message: describeEditorError(error) }));
    } finally {
      setUploading(false);
    }
  }

  function drag(event: DragEvent<HTMLElement>, asset: MediaAsset) {
    event.dataTransfer.setData("application/x-codequest-asset", asset.id);
    event.dataTransfer.setData("text/plain", asset.id);
    event.dataTransfer.effectAllowed = "copy";
  }

  function activate(event: KeyboardEvent<HTMLButtonElement>, asset: MediaAsset) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelectAsset(asset);
    }
  }

  function blockText(asset: MediaAsset, problem: ReturnType<typeof licenseProblemDetail>): string {
    if (!problem) return "";
    if (problem.code === "unknown") return tx("cx.asset.licenseUnknown", { license: asset.license || "—" });
    const labels = locale === "zh" ? { author: "作者", source: "来源", license: "许可" } : { author: "author", source: "source", license: "license" };
    const fields = problem.missing.map((item) => labels[item]).join(locale === "zh" ? "、" : " / ");
    return tx("cx.asset.licenseAttribution", { license: asset.license, fields });
  }

  return (
    <div className="asset-panel">
      {indexError && <div className="notice notice-error" role="alert">{tx("cx.asset.indexError")} <button type="button" className="link-button" onClick={onRetry}>{tx("cx.asset.retry")}</button></div>}
      {!media && !indexError && <p className="notice notice-info">{tx("cx.asset.indexMissing")}</p>}
      <div className="asset-upload-header">
        <button type="button" className="button button-outline button-small" onClick={() => { setUploadOpen((open) => !open); setUploadError(null); setUploadSuccess(null); }} data-testid="import-media">
          <Upload size={14} aria-hidden="true" />{tx("cx.asset.import")}
        </button>
        <SectionHelp anchor="editor-assets" section={tx("cx.panel.assets")} />
      </div>
      {uploadOpen && <form className="media-upload" onSubmit={(event) => void upload(event)} data-testid="media-upload-form">
        <h3>{tx("cx.asset.importTitle")}</h3>
        <label className="upload-field">
          <span>{tx("cx.asset.uploadFile")}</span>
          <input className="field" type="file" accept=".png,.jpg,.jpeg,.webp,.svg,.gif,.ogg,.mp3,.wav,.woff2" data-testid="media-file" onChange={(event) => {
            const next = event.target.files?.[0] ?? null;
            setFile(next);
            if (next && !mediaId) setMediaId(safeMediaId(next.name));
          }} required />
        </label>
        <label className="upload-field">
          <span>{tx("cx.asset.mediaId")}</span>
          <input className="field" value={mediaId} onChange={(event) => setMediaId(event.target.value)} data-testid="media-id" pattern={"[A-Za-z0-9][A-Za-z0-9._\\/\\-]*"} required />
        </label>
        <label className="upload-field">
          <span>{tx("cx.asset.mediaKind")}</span>
          <select className="field" value={kind} onChange={(event) => setKind(event.target.value as AssetKind)} data-testid="media-kind">
            {UPLOAD_KINDS.map((item) => <option key={item} value={item}>{KIND_LABELS[item]}</option>)}
          </select>
        </label>
        <label className="upload-field">
          <span>{tx("cx.asset.licenseName")}</span>
          <select className="field" value={license} onChange={(event) => setLicense(event.target.value)} data-testid="media-license">
            {LICENSE_NAMES.map((item) => <option key={item} value={item}>{item}</option>)}
            <option value="custom">{tx("cx.asset.customLicense")}</option>
          </select>
        </label>
        {license === "custom" && <label className="upload-field">
          <span>{tx("cx.asset.licenseName")}</span>
          <input className="field" value={customLicense} onChange={(event) => setCustomLicense(event.target.value)} data-testid="media-license-custom" placeholder="LicenseRef-…" required />
        </label>}
        <label className="upload-field">
          <span>{tx("cx.asset.author")}</span>
          <input className="field" value={author} onChange={(event) => setAuthor(event.target.value)} data-testid="media-author" required />
        </label>
        <label className="upload-field">
          <span>{tx("cx.asset.source")}</span>
          <input className="field" value={source} onChange={(event) => setSource(event.target.value)} data-testid="media-source" required />
        </label>
        <label className="upload-field">
          <span>{tx("cx.asset.evidence")}</span>
          <input className="field" value={evidence} onChange={(event) => setEvidence(event.target.value)} data-testid="media-evidence" />
          <small>{tx("cx.asset.evidenceHint")}</small>
        </label>
        {uploadError && <p className="notice notice-error" role="alert" data-testid="media-upload-error">{uploadError}</p>}
        {uploadSuccess && <p className="notice notice-success" role="status" data-testid="media-upload-success">{uploadSuccess}</p>}
        <button type="submit" className="button button-primary button-small" disabled={uploading || !file} data-testid="media-upload-submit">{uploading ? tx("cx.asset.uploading") : tx("cx.asset.upload")}</button>
      </form>}
      <label className="sr-only" htmlFor="asset-search">{tx("cx.asset.search")}</label>
      <div className="asset-search">
        <Search size={15} aria-hidden="true" />
        <input id="asset-search" className="field" value={query} onChange={(event) => onQuery(event.target.value)} placeholder={tx("cx.asset.search")} />
      </div>
      <div className="asset-filters">
        <label className="sr-only" htmlFor="asset-pack">{tx("cx.asset.allPacks")}</label>
        <select id="asset-pack" className="field" value={packFilter} onChange={(event) => onPack(event.target.value)}>
          <option value="">{tx("cx.asset.allPacks")}</option>
          {packs.map((pack) => <option key={pack.id} value={pack.id}>{pack.name}</option>)}
        </select>
        <label className="sr-only" htmlFor="asset-kind">{tx("cx.asset.allKinds")}</label>
        <select id="asset-kind" className="field" value={kindFilter === "tilesheet" ? "all" : kindFilter} onChange={(event) => onKind(event.target.value as AssetKind | "all")}>
          <option value="all">{tx("cx.asset.allKinds")}</option>
          {VISIBLE_KINDS.map((kind) => <option key={kind} value={kind}>{KIND_LABELS[kind]}</option>)}
        </select>
      </div>
      <p className="hint">{tx("cx.asset.dragHint")}</p>
      <div className="asset-grid" role="list" aria-label={tx("cx.panel.assets")}>
        {media && result.items.map((asset) => {
          const problem = licenseProblemDetail(asset, bundle, media.packs.get(asset.pack));
          const selected = selectedTile?.tileKey === asset.id;
          const thumbnail = isImageAsset(asset);
          const sheetAsset = isSheetAsset(asset, media);
          // A sheet card shows its first real slice, never the whole 203×186/428×230 table.
          const previewSlice = sheetAsset ? firstSliceOfSheet(media, asset.path) : null;
          const previewGrid = sheetAsset && !previewSlice ? probeSheetGrid(asset) : null;
          const previewSource = previewSlice
            ? preferredSliceImage(previewSlice, media, mediaBase)
            : thumbnail ? preferredSliceImage(asset, media, mediaBase) : null;
          // Cropping the sheet is reserved for the sheet itself / synthesized slices.
          const atlasStyle = previewSource ? null : previewGrid && thumbnail
            ? atlasThumbStyle({ ...asset, atlas: { sheet: asset.path, x: 0, y: 0, w: previewGrid.tileWidth, h: previewGrid.tileHeight } }, media, mediaBase, 42, 42)
            : thumbnail ? atlasThumbStyle(asset, media, mediaBase, 42, 42) : null;
          const blocked = blockText(asset, problem);
          return (
            <button
              type="button"
              role="listitem"
              key={asset.id}
              className={`asset-card ${problem ? "is-blocked" : ""} ${selected ? "is-active" : ""}`}
              draggable={!problem}
              onDragStart={(event) => drag(event, asset)}
              onClick={() => !problem && onSelectAsset(asset)}
              onKeyDown={(event) => activate(event, asset)}
              disabled={Boolean(problem)}
              title={blocked || tx("cx.asset.thumb", { name: asset.id })}
              aria-label={`${asset.id} · ${asset.license}${blocked ? ` · ${blocked}` : ""}`}
              data-testid={`asset-${asset.id}`}
            >
              <span className="asset-thumb" aria-hidden="true">
                {atlasStyle ? <span className="asset-atlas-thumb" style={atlasStyle} />
                  : previewSource ? <img src={previewSource} alt="" loading="lazy" />
                    : <span className="asset-kind-icon">{KIND_LABELS[asset.kind]}</span>}
              </span>
              <span className="asset-name">{asset.id.split("/").slice(-1)[0]}</span>
              <span className="asset-meta">{media.packs.get(asset.pack)?.name ?? asset.pack} · {sheetAsset
                ? tx("cx.asset.tilesetLabel", { count: media.bySheet.get(asset.path)?.length ?? 0 })
                : KIND_LABELS[asset.kind]}</span>
              <span className={`license-badge ${problem ? "is-bad" : ""}`}>{problem ? <AlertTriangle size={11} aria-hidden="true" /> : null}{asset.license || tx("cx.asset.license")}</span>
              {asset.width && asset.height ? <span className="asset-size">{asset.width}×{asset.height}</span> : null}
            </button>
          );
        })}
        {media && result.items.length === 0 && <p className="empty-state">{tx("cx.asset.empty")}</p>}
      </div>
      {media && result.total > result.items.length && <p className="hint">{result.items.length} / {result.total}</p>}
      {media && palette.length > 0 && <section className="placeholder-section" data-testid="tileset-palette">
        <h3>{tx("cx.asset.tilesetPalette")}</h3>
        <div className="tile-palette" role="group" aria-label={tx("cx.asset.tilesetPalette")}>
          {palette.map(({ tileset, tile, ref }) => {
            const asset = media.byId.get(tile.tileKey);
            // Indexed slices ship their own PNG: <img> in a fixed 36px box, no sheet clipping.
            const standalone = asset ? preferredSliceImage(asset, media, mediaBase) : null;
            let style = asset && !standalone ? atlasThumbStyle(asset, media, mediaBase, 36, 36) : null;
            if (!asset && !style && tileset.imageMediaId) {
              const sheet = media.byId.get(tileset.imageMediaId);
              if (sheet) {
                style = atlasThumbStyle({ ...sheet, atlas: { sheet: sheet.path, x: tile.x, y: tile.y, w: tileset.tileWidth, h: tileset.tileHeight } }, media, mediaBase, 36, 36);
              }
            }
            const active = selectedTile?.tilesetId === ref.tilesetId && selectedTile.tileKey === ref.tileKey;
            return (
              <button
                type="button"
                key={`${ref.tilesetId}/${tile.tileKey}`}
                className={`tile-choice ${active ? "is-active" : ""}`}
                aria-label={`${tileset.name} · ${tile.tileKey} · ${tile.x},${tile.y}`}
                aria-pressed={active}
                title={`${tile.tileKey} (${tileset.tileWidth}×${tileset.tileHeight})`}
                onClick={() => onSelectTileRef(ref)}
                data-testid="palette-tile"
                data-tile-key={tile.tileKey}
              >
                <span className="tile-swatch-frame" aria-hidden="true">
                  {style ? <span className="tile-swatch" style={style} />
                    : standalone ? <img className="tile-swatch" src={standalone} alt="" />
                      : <span className="tile-swatch is-placeholder" />}
                </span>
                <span className="asset-name">{tile.tileKey.split("/").at(-1)}</span>
              </button>
            );
          })}
        </div>
      </section>}
      <section className="placeholder-section">
        <h3>{tx("editor.tiles.title")}</h3>
        <div className="tile-palette" role="group" aria-label={tx("editor.tiles.title")}>
          {PLACEHOLDER_TILES.map((tile) => (
            <button
              type="button"
              key={tile.gid}
              className={`tile-choice ${selectedTile?.tilesetId === "placeholder" && selectedTile.tileKey === String(tile.gid) ? "is-active" : ""}`}
              style={{ "--tile-color": tile.color, "--tile-accent": tile.accent } as CSSProperties}
              aria-label={tx("editor.tiles.select", { name: tx("editor.tiles.grass").replace("Grass", "").replace("草地", "") || String(tile.gid) })}
              aria-pressed={selectedTile?.tilesetId === "placeholder" && selectedTile.tileKey === String(tile.gid)}
              title={String(tile.gid)}
              onClick={() => onSelectPlaceholder(tile.gid)}
              data-testid={`tile-${tile.gid}`}
            >
              <span className="tile-swatch is-placeholder" aria-hidden="true" />
              <span>{tile.gid}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
