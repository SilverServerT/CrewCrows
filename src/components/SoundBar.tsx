/** The moving part of a sound meter; the CSS animates its scale. */
export function SoundBar({ percent }: { percent: number }) {
  return <i style={{ transform: `scaleX(${percent / 100})` }} />;
}
