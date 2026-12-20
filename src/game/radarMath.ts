export interface RadarPoint {
  /** Unclamped radar screen X offset relative to radar center (pixels). */
  sx: number;
  /** Unclamped radar screen Y offset relative to radar center (pixels). */
  sy: number;
  /** Radar screen X offset clamped along the bearing onto [-edgeX, edgeX] (pixels). */
  clampedX: number;
  /** Radar screen Y offset clamped along the bearing onto [-edgeY, edgeY] (pixels). */
  clampedY: number;
  /** True when the point lies outside the [-edgeX, edgeX] x [-edgeY, edgeY] viewport. */
  offRadar: boolean;
}

/**
 * Project a world-meter delta (+dx East, +dz South) into rotated radar screen
 * space centered at (0, 0), matching Canvas2D `rotate(-bearingRad)` where -sy
 * points straight ahead. Off-radar points are ray-clamped onto the screen-space
 * viewport box while preserving exact direction.
 */
export function projectToRadar(
  dxWorldMeters: number,
  dzWorldMeters: number,
  bearingRad: number,
  metersPerPixel: number,
  edgeX: number,
  edgeY: number,
): RadarPoint {
  const wx = dxWorldMeters / metersPerPixel;
  const wy = dzWorldMeters / metersPerPixel;
  const cos = Math.cos(-bearingRad);
  const sin = Math.sin(-bearingRad);
  const sx = wx * cos - wy * sin;
  const sy = wx * sin + wy * cos;

  if (Math.abs(sx) <= edgeX && Math.abs(sy) <= edgeY) {
    return {
      sx,
      sy,
      clampedX: sx,
      clampedY: sy,
      offRadar: false,
    };
  }

  const scaleX = Math.abs(sx) > 1e-6 ? edgeX / Math.abs(sx) : Infinity;
  const scaleY = Math.abs(sy) > 1e-6 ? edgeY / Math.abs(sy) : Infinity;
  const scale = Math.min(scaleX, scaleY);

  return {
    sx,
    sy,
    clampedX: sx * scale,
    clampedY: sy * scale,
    offRadar: true,
  };
}
