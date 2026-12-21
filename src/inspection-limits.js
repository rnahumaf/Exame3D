// Compatibility for non-interactive inspection calls with explicit ranges.
export function travel(range,free) {
  const [lo,hi]=range;
  return free ? [Math.min(-90,lo-60),Math.max(90,hi+60)] : range;
}
