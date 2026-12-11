// The brand mark — the same shape as the app icon, the installer and the
// favicon, all of them exported from the fiksa-brand pack off one vector master.
//
// Two masters, not one scaled: below ~24px the full mark loses the cap and the
// play triangle to the pixel grid, so the pack ships a thickened variant built
// from the same coverage field (see "Векторные мастера" in fiksa-brand/README).
// The sidebar renders at 17px and the welcome screen at 64, which is precisely
// the split this guards.
import markUrl from "../assets/brand/mark.svg";
import markSmallUrl from "../assets/brand/mark-16.svg";
import "./BrandMark.css";

const SMALL_BELOW = 24;

export default function BrandMark({ size = 18, className = "" }) {
  const src = size < SMALL_BELOW ? markSmallUrl : markUrl;
  return (
    <span
      className={className ? `brand-mark ${className}` : "brand-mark"}
      aria-hidden="true"
      style={{ "--brand-mark-size": `${size}px`, "--brand-mark-src": `url(${src})` }}
    />
  );
}
