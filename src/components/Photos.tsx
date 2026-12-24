import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../lib/i18n";
import { MAX_PHOTOS, usePhotoUrls } from "../lib/photos";
import { Icon } from "./icons";
import { Modal, useToast } from "./ui";

/** Take / choose photos before submitting. Files stay on the phone until the form is sent. */
export function PhotoPicker({ files, onChange, max = MAX_PHOTOS, min = 1, label, testId }: {
  files: File[]; onChange: (f: File[]) => void; max?: number; min?: number; label: string; testId?: string;
}) {
  const { t, nf } = useI18n(); const toast = useToast();
  const add = (picked: File[]) => {
    const images = picked.filter((f) => f.type.startsWith("image/")); const all = [...files, ...images];
    if (images.length < picked.length) toast(t("mnt_notImage"), "bad");
    if (all.length > max) toast(`${t("mnt_tooManyPhotos")} ${nf(max)}`, "bad");
    if (images.length) onChange(all.slice(0, max));
  };
  const input = useRef<HTMLInputElement>(null);
  const urls = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  return (
    <div className="field" data-testid={testId}>
      <span>{label} {min > 0 && <b style={{ color: "var(--alarm)" }}>*</b>} <small className="num">({nf(files.length)}/{nf(max)})</small></span>
      <div className="thumbs">
        {urls.map((u, i) => (
          <div key={u} className="thumb">
            <img src={u} alt={`${label} ${i + 1}`} />
            <button type="button" className="iconbtn" aria-label={`${t("removePhoto")} ${i + 1}`} onClick={() => onChange(files.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        {files.length < max && (
          <button type="button" className="thumb add" onClick={() => input.current?.click()} aria-label={`${t("addPhoto")} — ${label}`}>
            <Icon name="camera" size={22} /><span>{t("addPhoto")}</span>
          </button>
        )}
      </div>
      <input ref={input} type="file" accept="image/*" capture="environment" multiple hidden data-testid={testId ? `${testId}-input` : undefined}
        onChange={(e) => { add(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
    </div>
  );
}

/** Saved photos (private bucket) through signed links; tap to enlarge. */
/** Photos of a repair, before and after kept apart. `before` is part of `photos` */
export function RepairPhotos({ photos, before = [] }: { photos: string[]; before?: string[] }) {
  const { t } = useI18n();
  if (!before.length) return <PhotoStrip paths={photos} label={t("repairPhotos")} />;
  const after = photos.filter((p) => !before.includes(p));
  return (
    <>
      <div className="code" style={{ marginTop: 6 }}>{t("beforePhotos")}</div><PhotoStrip paths={before} label={t("beforePhotos")} />
      {after.length > 0 && <><div className="code" style={{ marginTop: 6 }}>{t("afterPhotos")}</div><PhotoStrip paths={after} label={t("afterPhotos")} /></>}
    </>
  );
}

export function PhotoStrip({ paths, label }: { paths: string[]; label: string }) {
  const { t } = useI18n();
  const { data, isLoading, isError } = usePhotoUrls(paths);
  const [open, setOpen] = useState<string | null>(null);
  if (!paths.length) return null;
  return (
    <>
      <div className="thumbs" aria-label={label}>
        {paths.map((p, i) => (
          <button key={p} type="button" className="thumb" onClick={() => data?.[p] && setOpen(data[p])} aria-label={`${label} ${i + 1}`}>
            {data?.[p] ? <img src={data[p]} alt={`${label} ${i + 1}`} loading="lazy" /> : <span className="code">{isLoading ? "…" : isError ? "!" : ""}</span>}
          </button>
        ))}
      </div>
      {open && (
        <Modal title={label} onClose={() => setOpen(null)} wide footer={<button className="btn" onClick={() => setOpen(null)}>{t("close")}</button>}>
          <img src={open} alt={label} style={{ width: "100%", maxHeight: "70vh", objectFit: "contain", borderRadius: 12 }} />
        </Modal>
      )}
    </>
  );
}
