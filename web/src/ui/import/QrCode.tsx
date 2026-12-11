import { useMemo } from 'react';
import { qrPath } from '../../lib/phone-pairing';

/** A QR code drawn as SVG in the page (no outside service, no picture download): dark on white, a quiet zone of 4. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { size, d } = useMemo(() => qrPath(text), [text]);
  const full = size + 8;
  return (
    <svg className="imp-qr" viewBox={`-4 -4 ${full} ${full}`} role="img" aria-label={label} shapeRendering="crispEdges" data-url={text}>
      <rect x={-4} y={-4} width={full} height={full} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
