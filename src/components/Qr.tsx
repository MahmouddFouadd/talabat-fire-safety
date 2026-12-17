import { useMemo } from "react";
import qrcode from "qrcode-generator";

/** QR code as plain SVG rectangles (no innerHTML). Error correction M survives scratches on a metal plate. */
/** size: pixels, or any CSS length ("24mm" on printed labels). */
export function Qr({ text, size = 96, label }: { text: string; size?: number | string; label: string }) {
  const { n, path } = useMemo(() => {
    const q = qrcode(0, "M"); q.addData(text); q.make();
    const c = q.getModuleCount(); let d = "";
    for (let r = 0; r < c; r++) for (let k = 0; k < c; k++) if (q.isDark(r, k)) d += `M${k + 2} ${r + 2}h1v1h-1z`;
    return { n: c + 4, path: d };
  }, [text]);
  return (
    <svg viewBox={`0 0 ${n} ${n}`} width={size} height={size} role="img" aria-label={label} shapeRendering="crispEdges" style={{ background: "#fff", display: "block" }}>
      <path d={path} fill="#000" />
    </svg>
  );
}
