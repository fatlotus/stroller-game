#!/usr/bin/env python3
"""
Bake cleaned, hydro-flattened USGS 3DEP Bare Earth DEM Terrarium PNG tiles
(z=12..14) into public/assets/dem/{z}/{x}/{y}.png and repair corrupted NYC DoITT
groundElev outliers in public/assets/buildings_{bh,fg,ps,wb}.json.

Zero external dependencies beyond Python 3 stdlib + Pillow (PIL).
"""

import array
import base64
import glob
import io
import json
import math
import os
import pathlib
import urllib.request
from PIL import Image, ImageDraw

ROOT = pathlib.Path(__file__).resolve().parent.parent
DEM_OUT_DIR = ROOT / "public" / "assets" / "dem"
ASSETS_DIR = ROOT / "public" / "assets"

ORIGIN_SHIFT = 20037508.342789244

# Exact power-of-two quadtree tile bounds (z14: 8x8=64, z13: 4x4=16, z12: 2x2=4 -> 84 tiles)
TILE_BOUNDS = {
    14: (4820, 4827, 6156, 6163),
    13: (2410, 2413, 3078, 3081),
    12: (1205, 1206, 1539, 1540),
}

Z14_MIN_X, Z14_MAX_X, Z14_MIN_Y, Z14_MAX_Y = TILE_BOUNDS[14]
Z14_NX = Z14_MAX_X - Z14_MIN_X + 1  # 8
Z14_NY = Z14_MAX_Y - Z14_MIN_Y + 1  # 8
MASTER_SCALE = 2  # 2x z14 resolution -> 4096x4096 (~3.62 m/px)
MASTER_W = Z14_NX * 256 * MASTER_SCALE  # 4096
MASTER_H = Z14_NY * 256 * MASTER_SCALE  # 4096

# Exact Brooklyn Bridge Park pier polygons copied from src/map/brooklynWaterfront.ts
WATERFRONT_PIER_ZONES = [
    (
        "fulton-ferry",
        [
            (-73.99515, 40.70312),
            (-73.99498, 40.70300),
            (-73.99455, 40.70338),
            (-73.99415, 40.70348),
            (-73.99458, 40.70408),
            (-73.99482, 40.70422),
            (-73.99514, 40.70392),
            (-73.99502, 40.70360),
        ],
    ),
    (
        "janes-carousel-pier",
        [
            (-73.99362, 40.70454),
            (-73.99296, 40.70392),
            (-73.99186, 40.70409),
            (-73.99212, 40.70468),
            (-73.99341, 40.70465),
        ],
    ),
    (
        "pebble-beach",
        [
            (-73.99184, 40.70415),
            (-73.99082, 40.70396),
            (-73.98858, 40.70390),
            (-73.98846, 40.70456),
            (-73.98962, 40.70487),
            (-73.99024, 40.70492),
            (-73.99080, 40.70431),
        ],
    ),
    (
        "pier-1",
        [
            (-73.99724, 40.70016),
            (-73.99863, 40.70099),
            (-73.99624, 40.70336),
            (-73.99515, 40.70299),
            (-73.99595, 40.70200),
            (-73.99642, 40.70075),
        ],
    ),
    (
        "pier-2",
        [
            (-73.99797, 40.69875),
            (-74.00002, 40.69950),
            (-73.99951, 40.70031),
            (-73.99748, 40.69965),
        ],
    ),
    (
        "pier-3",
        [
            (-73.99873, 40.69712),
            (-74.00095, 40.69789),
            (-74.00050, 40.69875),
            (-73.99839, 40.69806),
        ],
    ),
    (
        "pier-4",
        [
            (-73.99960, 40.69570),
            (-73.99998, 40.69600),
            (-73.99935, 40.69682),
            (-73.99888, 40.69680),
        ],
    ),
    (
        "pier-5",
        [
            (-74.00097, 40.69407),
            (-74.00296, 40.69476),
            (-74.00244, 40.69567),
            (-74.00028, 40.69497),
        ],
    ),
    (
        "pier-6",
        [
            (-74.00177, 40.69241),
            (-74.00394, 40.69320),
            (-74.00348, 40.69402),
            (-74.00133, 40.69332),
        ],
    ),
]

# Pier 1 eastern landward edge polyline (Furman St side) for smooth halo blending
PIER1_EAST_EDGE = [
    (-73.99624, 40.70336),
    (-73.99515, 40.70299),
    (-73.99595, 40.70200),
    (-73.99642, 40.70075),
    (-73.99724, 40.70016),
]

# Explicit Gowanus Canal centerline & short eastern basins
GOWANUS_CENTERLINE = [
    (-73.9885, 40.6806),
    (-73.9896, 40.6776),
    (-73.9906, 40.6758),
    (-73.9918, 40.6736),
    (-73.9936, 40.6724),
    (-73.9968, 40.6710),
    (-73.9990, 40.6698),
]

GOWANUS_BASINS = [
    # 4th St basin (eastern spur)
    [(-73.9904, 40.6762), (-73.9880, 40.6751)],
    # 6th St basin (eastern spur)
    [(-73.9912, 40.6746), (-73.9892, 40.6737)],
    # 7th St basin (eastern spur)
    [(-73.9918, 40.6736), (-73.9901, 40.6728)],
]

# Surgical Laplacian inpainting regions: (name, min_lng, max_lng, min_lat, max_lat, mode, threshold)
INPAINT_REGIONS = [
    ("City Point / Albee Square excavation pit", -73.9840, -73.9818, 40.6904, 40.6922, "lt", 11.5),
    ("MetroTech / Johnson St excavation pit", -73.9876, -73.9858, 40.6946, 40.6960, "lt", 10.5),
    ("DUMBO BQE/Bridge ramp ridge", -73.9942, -73.9880, 40.7010, 40.7023, "gt", 13.5),
    ("Navy Yard / Wallabout crane/shed spikes", -73.9752, -73.9718, 40.7060, 40.7084, "gt", 3.5),
    ("Lower Manhattan WTC excavation pit", -74.0145, -74.0110, 40.7105, 40.7135, "lt", 3.5),
]


def tile_bbox_3857(tx, ty, z):
    n = 2 ** z
    tile_span = (2.0 * ORIGIN_SHIFT) / n
    xmin = -ORIGIN_SHIFT + tx * tile_span
    xmax = xmin + tile_span
    ymax = ORIGIN_SHIFT - ty * tile_span
    ymin = ymax - tile_span
    return xmin, ymin, xmax, ymax


def lnglat_to_3857(lng, lat):
    x = lng * ORIGIN_SHIFT / 180.0
    lat_c = max(-85.05112878, min(85.05112878, lat))
    y = math.log(math.tan((90.0 + lat_c) * math.pi / 360.0)) * ORIGIN_SHIFT / math.pi
    return x, y


def lnglat_to_master_px(lng, lat):
    n = 2 ** 14
    fx = (lng + 180.0) / 360.0 * n
    lat_rad = math.radians(max(-85.05112878, min(85.05112878, lat)))
    fy = (1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n
    px = (fx - Z14_MIN_X) * 256.0 * MASTER_SCALE
    py = (fy - Z14_MIN_Y) * 256.0 * MASTER_SCALE
    return px, py


def lnglat_to_z14_px(lng, lat):
    n = 2 ** 14
    fx = (lng + 180.0) / 360.0 * n
    lat_rad = math.radians(max(-85.05112878, min(85.05112878, lat)))
    fy = (1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n
    return (fx - Z14_MIN_X) * 256.0, (fy - Z14_MIN_Y) * 256.0


def fetch_master_3dep():
    xmin_all, _, _, ymax_all = tile_bbox_3857(Z14_MIN_X, Z14_MIN_Y, 14)
    _, ymin_all, xmax_all, _ = tile_bbox_3857(Z14_MAX_X, Z14_MAX_Y, 14)
    xmid = 0.5 * (xmin_all + xmax_all)
    ymid = 0.5 * (ymin_all + ymax_all)

    quad_w = MASTER_W // 2  # 2048
    quad_h = MASTER_H // 2  # 2048

    # (qx, qy, xmin, ymin, xmax, ymax) where qy=0 is north (top of image)
    quads = [
        (0, 0, xmin_all, ymid, xmid, ymax_all),
        (1, 0, xmid, ymid, xmax_all, ymax_all),
        (0, 1, xmin_all, ymin_all, xmid, ymid),
        (1, 1, xmid, ymin_all, xmax_all, ymid),
    ]

    master = Image.new("F", (MASTER_W, MASTER_H), 0.0)
    for qx, qy, xmin, ymin, xmax, ymax in quads:
        url = (
            "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
            f"?bbox={xmin},{ymin},{xmax},{ymax}&bboxSR=3857&imageSR=3857&size={quad_w},{quad_h}"
            "&format=tiff&pixelType=F32&interpolation=RSP_BilinearInterpolation&f=image"
        )
        print(f"Fetching 3DEP quadrant ({qx},{qy}) {quad_w}x{quad_h}...")
        with urllib.request.urlopen(url, timeout=90) as resp:
            ctype = resp.headers.get("Content-Type", "")
            raw = resp.read()
        if "tiff" not in ctype.lower() and not raw[:4] in (b"II*\x00", b"MM\x00*"):
            raise RuntimeError(f"Unexpected 3DEP response for quad ({qx},{qy}): {ctype} ({len(raw)} bytes)")
        img = Image.open(io.BytesIO(raw)).convert("F")
        if img.size != (quad_w, quad_h):
            raise RuntimeError(f"Unexpected 3DEP image size {img.size}, expected {(quad_w, quad_h)}")
        master.paste(img, (qx * quad_w, qy * quad_h))
        print(f"  OK ({len(raw) / 1024 / 1024:.2f} MB)")

    return master


def sanitize_and_clamp(master):
    buf = array.array("f", master.tobytes())
    invalid = []
    invalid_set = set()
    n_nan = 0
    n_high = 0
    n_low = 0
    n_neg = 0
    for i in range(len(buf)):
        v = buf[i]
        if not math.isfinite(v):
            invalid.append(i)
            invalid_set.add(i)
            n_nan += 1
        elif v > 100.0:
            invalid.append(i)
            invalid_set.add(i)
            n_high += 1
        elif v < -500.0:
            invalid.append(i)
            invalid_set.add(i)
            n_low += 1
        elif v < 0.0:
            buf[i] = 0.0
            n_neg += 1

    # Initialize invalid pixels to 0.0 (or average of immediate valid neighbors)
    if invalid:
        for i in invalid:
            x = i % MASTER_W
            y = i // MASTER_W
            s = 0.0
            cnt = 0
            if x > 0 and (i - 1) not in invalid_set:
                s += buf[i - 1]; cnt += 1
            if x < MASTER_W - 1 and (i + 1) not in invalid_set:
                s += buf[i + 1]; cnt += 1
            if y > 0 and (i - MASTER_W) not in invalid_set:
                s += buf[i - MASTER_W]; cnt += 1
            if y < MASTER_H - 1 and (i + MASTER_W) not in invalid_set:
                s += buf[i + MASTER_W]; cnt += 1
            buf[i] = (s / cnt) if cnt > 0 else 0.0

        # 20 Gauss-Seidel iterations over invalid pixels to smoothly blend spikes/nodata
        for _ in range(20):
            for i in invalid:
                x = i % MASTER_W
                y = i // MASTER_W
                s = 0.0
                cnt = 0
                if x > 0:
                    s += buf[i - 1]; cnt += 1
                if x < MASTER_W - 1:
                    s += buf[i + 1]; cnt += 1
                if y > 0:
                    s += buf[i - MASTER_W]; cnt += 1
                if y < MASTER_H - 1:
                    s += buf[i + MASTER_W]; cnt += 1
                buf[i] = (s / cnt) if cnt > 0 else 0.0

    print(
        f"Sanitized master: filled {len(invalid)} invalid px "
        f"(nan={n_nan}, >100m={n_high}, <-500m={n_low}), clamped {n_neg} negative px to 0.0m"
    )
    return buf


def rasterize_polygon_list(geom, draw, value=255):
    gtype = geom.get("type")
    coords = geom.get("coordinates")
    if not coords:
        return
    polys = [coords] if gtype == "Polygon" else coords if gtype == "MultiPolygon" else []
    for poly in polys:
        if not poly or len(poly[0]) < 3:
            continue
        outer = [lnglat_to_master_px(pt[0], pt[1]) for pt in poly[0]]
        # Only draw outer ring if it could touch the master canvas
        xs = [p[0] for p in outer]
        ys = [p[1] for p in outer]
        if max(xs) < -10 or min(xs) > MASTER_W + 10 or max(ys) < -10 or min(ys) > MASTER_H + 10:
            continue
        draw.polygon(outer, fill=value)
        # Punch interior holes (islands) back to 0
        for hole_ring in poly[1:]:
            if len(hole_ring) >= 3:
                hole = [lnglat_to_master_px(pt[0], pt[1]) for pt in hole_ring]
                draw.polygon(hole, fill=0)


def apply_mask_constant(buf, mask_img, const_val):
    mbytes = mask_img.tobytes()
    count = 0
    for i in range(len(mbytes)):
        if mbytes[i]:
            buf[i] = const_val
            count += 1
    return count


def fetch_and_hydro_flatten(buf):
    tidal_mask = Image.new("L", (MASTER_W, MASTER_H), 0)
    tidal_draw = ImageDraw.Draw(tidal_mask)
    lake_mask = Image.new("L", (MASTER_W, MASTER_H), 0)
    lake_draw = ImageDraw.Draw(lake_mask)

    total_tidal_feats = 0
    total_lake_feats = 0
    for layer_id in (9, 12):
        url = (
            f"https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer/{layer_id}/query"
            "?geometry=-74.10,40.64,-73.91,40.79&geometryType=esriGeometryEnvelope"
            "&inSR=4326&outSR=4326&f=geojson&outFields=GNIS_NAME,FTYPE"
        )
        print(f"Fetching USGS NHD Layer {layer_id} waterbodies...")
        with urllib.request.urlopen(url, timeout=60) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        feats = data.get("features", [])
        print(f"  Received {len(feats)} features")
        for f in feats:
            geom = f.get("geometry")
            props = f.get("properties") or {}
            if not geom:
                continue
            ftype = props.get("FTYPE") or props.get("ftype")
            gname = props.get("GNIS_NAME") or props.get("gnis_name")
            if ftype in (312, 493):
                rasterize_polygon_list(geom, tidal_draw, 255)
                total_tidal_feats += 1
            if gname == "Prospect Park Lake":
                rasterize_polygon_list(geom, lake_draw, 255)
                total_lake_feats += 1

    # Explicit Gowanus Canal polygon corridor (~14m half-width -> 28m width) + eastern basins
    # At lat 40.675, 1m ≈ 0.276 master px (3.62 m/px), so half-width 14m ≈ 3.87 px -> width 8 px
    # Use polygon buffer in local meters for exact geometry.
    m_per_deg_lng = 84410.0
    m_per_deg_lat = 111132.0

    def buffered_corridor_poly(pts, half_w_m):
        left = []
        right = []
        n = len(pts)
        for i in range(n):
            p = pts[i]
            if i == 0:
                ax, ay = pts[0]
                bx, by = pts[1]
            elif i == n - 1:
                ax, ay = pts[n - 2]
                bx, by = pts[n - 1]
            else:
                ax, ay = pts[i - 1]
                bx, by = pts[i + 1]
            dx = (bx - ax) * m_per_deg_lng
            dy = (by - ay) * m_per_deg_lat
            ln = math.hypot(dx, dy) or 1.0
            nx = -dy / ln
            ny = dx / ln
            left.append((p[0] + nx * half_w_m / m_per_deg_lng, p[1] + ny * half_w_m / m_per_deg_lat))
            right.append((p[0] - nx * half_w_m / m_per_deg_lng, p[1] - ny * half_w_m / m_per_deg_lat))
        return left + list(reversed(right))

    gowanus_poly = buffered_corridor_poly(GOWANUS_CENTERLINE, 14.0)
    tidal_draw.polygon([lnglat_to_master_px(lng, lat) for lng, lat in gowanus_poly], fill=255)
    for basin in GOWANUS_BASINS:
        bpoly = buffered_corridor_poly(basin, 12.0)
        tidal_draw.polygon([lnglat_to_master_px(lng, lat) for lng, lat in bpoly], fill=255)

    n_tidal = apply_mask_constant(buf, tidal_mask, 0.0)
    n_lake = apply_mask_constant(buf, lake_mask, 19.0)
    print(
        f"Hydro-flattened: tidal={total_tidal_feats} feats + Gowanus ({n_tidal} px -> 0.0m), "
        f"Prospect Park Lake={total_lake_feats} feats ({n_lake} px -> 19.0m)"
    )


def flatten_bbp_piers(buf):
    water_piers_mask = Image.new("L", (MASTER_W, MASTER_H), 0)
    water_piers_draw = ImageDraw.Draw(water_piers_mask)
    pier1_mask = Image.new("L", (MASTER_W, MASTER_H), 0)
    pier1_draw = ImageDraw.Draw(pier1_mask)

    for pid, poly in WATERFRONT_PIER_ZONES:
        px_poly = [lnglat_to_master_px(lng, lat) for lng, lat in poly]
        if pid == "pier-1":
            pier1_draw.polygon(px_poly, fill=255)
        else:
            water_piers_draw.polygon(px_poly, fill=255)

    n_wp = apply_mask_constant(buf, water_piers_mask, 0.0)

    p1_bytes = pier1_mask.tobytes()
    n_p1 = 0
    n_p1_capped = 0
    for i in range(len(p1_bytes)):
        if p1_bytes[i]:
            n_p1 += 1
            if buf[i] > 1.45:
                buf[i] = 1.45
                n_p1_capped += 1

    # Smooth a 3-pixel halo just outside Pier 1's eastern landward edge (2 passes of 3x3 average)
    edge_img = Image.new("L", (MASTER_W, MASTER_H), 0)
    edge_draw = ImageDraw.Draw(edge_img)
    edge_pts = [lnglat_to_master_px(lng, lat) for lng, lat in PIER1_EAST_EDGE]
    edge_draw.line(edge_pts, fill=255, width=7)  # ~3px on either side
    halo_pixels = []
    # Restrict search to Pier 1 bbox
    xs = [p[0] for p in edge_pts]
    ys = [p[1] for p in edge_pts]
    hx0 = max(1, int(min(xs)) - 8)
    hx1 = min(MASTER_W - 2, int(max(xs)) + 8)
    hy0 = max(1, int(min(ys)) - 8)
    hy1 = min(MASTER_H - 2, int(max(ys)) + 8)
    edge_pix = edge_img.load()
    for y in range(hy0, hy1 + 1):
        row_off = y * MASTER_W
        for x in range(hx0, hx1 + 1):
            if edge_pix[x, y] and not p1_bytes[row_off + x]:
                # Keep water pixels at 0.0m, only blend landward pixels > 0.0m
                if buf[row_off + x] > 0.0:
                    halo_pixels.append((x, y))

    for _ in range(2):
        updates = []
        for x, y in halo_pixels:
            s = 0.0
            for dy in (-1, 0, 1):
                ro = (y + dy) * MASTER_W
                for dx in (-1, 0, 1):
                    s += buf[ro + x + dx]
            updates.append((y * MASTER_W + x, s / 9.0))
        for idx, val in updates:
            buf[idx] = val

    print(
        f"Flattened BBP piers: 8 water piers ({n_wp} px -> 0.0m), "
        f"Pier 1 ({n_p1_capped}/{n_p1} px capped <= 1.45m, {len(halo_pixels)} landward halo px smoothed)"
    )


def inpaint_region(buf, name, min_lng, max_lng, min_lat, max_lat, mode, threshold, iters=250):
    px_nw = lnglat_to_master_px(min_lng, max_lat)
    px_se = lnglat_to_master_px(max_lng, min_lat)
    x0 = max(1, int(math.floor(min(px_nw[0], px_se[0]))))
    x1 = min(MASTER_W - 2, int(math.ceil(max(px_nw[0], px_se[0]))))
    y0 = max(1, int(math.floor(min(px_nw[1], px_se[1]))))
    y1 = min(MASTER_H - 2, int(math.ceil(max(px_nw[1], px_se[1]))))

    masked = []
    for y in range(y0, y1 + 1):
        ro = y * MASTER_W
        for x in range(x0, x1 + 1):
            v = buf[ro + x]
            if (mode == "lt" and v < threshold) or (mode == "gt" and v > threshold):
                masked.append((x, y, ro + x))

    if not masked:
        print(f"Inpaint [{name}]: 0 masked pixels")
        return

    # Harmonic/Laplacian relaxation (in-place Gauss-Seidel with fixed unmasked boundary)
    for _ in range(iters):
        for _, _, idx in masked:
            buf[idx] = 0.25 * (
                buf[idx - 1] + buf[idx + 1] + buf[idx - MASTER_W] + buf[idx + MASTER_W]
            )

    vals_after = [buf[idx] for _, _, idx in masked]
    print(
        f"Inpaint [{name}]: {len(masked)} px fixed -> [{min(vals_after):.2f}m .. {max(vals_after):.2f}m]"
    )


def downsample_2x(src_buf, src_w, src_h):
    dst_w = src_w // 2
    dst_h = src_h // 2
    dst = array.array("f", [0.0]) * (dst_w * dst_h)
    for y in range(dst_h):
        sy = y * 2
        r0 = sy * src_w
        r1 = r0 + src_w
        do = y * dst_w
        for x in range(dst_w):
            sx = x * 2
            a = src_buf[r0 + sx]
            b = src_buf[r0 + sx + 1]
            c = src_buf[r1 + sx]
            d = src_buf[r1 + sx + 1]
            if a == 0.0 and b == 0.0 and c == 0.0 and d == 0.0:
                dst[do + x] = 0.0
            else:
                dst[do + x] = 0.25 * (a + b + c + d)
    return dst, dst_w, dst_h


def encode_terrarium_rgb(elev):
    q = round(elev * 4.0) / 4.0
    val = q + 32768.0
    total_256 = int(round(val * 256.0))
    r = (total_256 >> 16) & 255
    g = (total_256 >> 8) & 255
    b = total_256 & 255
    return r, g, b


def save_tiles(buf, grid_w, grid_h, z):
    min_x, max_x, min_y, max_y = TILE_BOUNDS[z]
    nx = max_x - min_x + 1
    ny = max_y - min_y + 1
    assert grid_w == nx * 256 and grid_h == ny * 256

    count = 0
    total_bytes = 0
    for ty_i in range(ny):
        ty = min_y + ty_i
        for tx_i in range(nx):
            tx = min_x + tx_i
            tile_bytes = bytearray(256 * 256 * 3)
            ti = 0
            ox = tx_i * 256
            oy = ty_i * 256
            for py in range(256):
                ro = (oy + py) * grid_w + ox
                for px in range(256):
                    r, g, b = encode_terrarium_rgb(buf[ro + px])
                    tile_bytes[ti] = r
                    tile_bytes[ti + 1] = g
                    tile_bytes[ti + 2] = b
                    ti += 3
            img = Image.frombytes("RGB", (256, 256), bytes(tile_bytes))
            out_path = DEM_OUT_DIR / str(z) / str(tx) / f"{ty}.png"
            out_path.parent.mkdir(parents=True, exist_ok=True)
            img.save(out_path, format="PNG", optimize=True)
            total_bytes += out_path.stat().st_size
            count += 1
    print(f"Saved z={z}: {count} tiles, {total_bytes / 1024:.1f} KB")
    return total_bytes


def repair_building_ground_elevs(z14_buf, z14_w, z14_h):
    repaired = []
    for path_str in sorted(glob.glob(str(ASSETS_DIR / "buildings_*.json"))):
        p = pathlib.Path(path_str)
        with p.open("r", encoding="utf-8") as f:
            data = json.load(f)
        changed = 0
        for b in data.get("buildings", []):
            ge = b.get("groundElev")
            if not isinstance(ge, (int, float)) or not math.isfinite(ge):
                continue
            rings = b.get("rings")
            if not rings or not rings[0]:
                continue
            ring = rings[0]
            lng = sum(pt[0] for pt in ring) / len(ring)
            lat = sum(pt[1] for pt in ring) / len(ring)
            fx, fy = lnglat_to_z14_px(lng, lat)
            cx = int(round(fx))
            cy = int(round(fy))
            if not (0 <= cx < z14_w and 0 <= cy < z14_h):
                continue
            dem_center = z14_buf[cy * z14_w + cx]
            local_min = float("inf")
            local_max = float("-inf")
            for dy in range(-3, 4):
                yy = cy + dy
                if not (0 <= yy < z14_h):
                    continue
                ro = yy * z14_w
                for dx in range(-3, 4):
                    xx = cx + dx
                    if not (0 <= xx < z14_w):
                        continue
                    v = z14_buf[ro + xx]
                    if v < local_min:
                        local_min = v
                    if v > local_max:
                        local_max = v
            if ge < local_min - 2.5 or ge > local_max + 2.5:
                new_elev = round(dem_center, 2)
                repaired.append((p.name, b.get("id"), ge, new_elev, local_min, local_max, lng, lat, b.get("name")))
                b["groundElev"] = new_elev
                changed += 1
        if changed > 0:
            with p.open("w", encoding="utf-8") as f:
                json.dump(data, f, separators=(",", ":"))
            print(f"Repaired {changed} buildings in {p.name}")
        else:
            print(f"No outliers repaired in {p.name}")
    print(f"\nTotal repaired building groundElev outliers: {len(repaired)}")
    for fname, bid, old_e, new_e, lmin, lmax, lng, lat, name in sorted(repaired, key=lambda t: -abs(t[2] - t[3])):
        print(
            f"  {fname:18s} BIN={bid:8s} {old_e:5.2f}m -> {new_e:5.2f}m "
            f"(local=[{lmin:.2f}..{lmax:.2f}]) @ ({lng:.5f}, {lat:.5f}) {name or ''}"
        )


def main():
    master_img = fetch_master_3dep()
    buf = sanitize_and_clamp(master_img)
    fetch_and_hydro_flatten(buf)
    flatten_bbp_piers(buf)

    for region in INPAINT_REGIONS:
        inpaint_region(buf, *region, iters=250)

    # Downsample quadtree levels
    z14_buf, z14_w, z14_h = downsample_2x(buf, MASTER_W, MASTER_H)
    z13_buf, z13_w, z13_h = downsample_2x(z14_buf, z14_w, z14_h)
    z12_buf, z12_w, z12_h = downsample_2x(z13_buf, z13_w, z13_h)

    # Clear old output dir & save PNG tiles
    if DEM_OUT_DIR.exists():
        for root, dirs, files in os.walk(DEM_OUT_DIR, topdown=False):
            for fn in files:
                os.remove(os.path.join(root, fn))
            for d in dirs:
                os.rmdir(os.path.join(root, d))
    DEM_OUT_DIR.mkdir(parents=True, exist_ok=True)

    b14 = save_tiles(z14_buf, z14_w, z14_h, 14)
    b13 = save_tiles(z13_buf, z13_w, z13_h, 13)
    b12 = save_tiles(z12_buf, z12_w, z12_h, 12)
    print(f"Total DEM size: {(b14 + b13 + b12) / 1024:.1f} KB ({(b14 + b13 + b12) / 1024 / 1024:.2f} MB)")
    print(f"z14 min={min(z14_buf):.2f}m, max={max(z14_buf):.2f}m")

    # Repair corrupted DoITT building groundElev outliers
    print("\n=== Repairing Building groundElev Outliers ===")
    repair_building_ground_elevs(z14_buf, z14_w, z14_h)

    # Verification spot checks against z14 grid (quantized as decoded from PNG)
    def sample_z14(lng, lat):
        fx, fy = lnglat_to_z14_px(lng, lat)
        cx = max(0, min(z14_w - 1, int(fx)))
        cy = max(0, min(z14_h - 1, int(fy)))
        r, g, b = encode_terrarium_rgb(z14_buf[cy * z14_w + cx])
        return (r * 256.0 + g + b / 256.0) - 32768.0

    print("\n=== Verification Spot Checks (decoded z14 Terrarium) ===")
    spots = [
        ("East River W of Pier 1", -73.9990, 40.7025),
        ("East River between Pier 1 & Pier 2", -73.9985, 40.7002),
        ("East River between Pier 2 & Pier 3", -73.9995, 40.6987),
        ("East River between Pier 3 & Pier 4", -74.0005, 40.6970),
        ("East River between Pier 4 & Pier 5", -74.0018, 40.6956),
        ("East River between Pier 5 & Pier 6", -74.0030, 40.6941),
        ("Pier 1 center", -73.9968, 40.7016),
        ("Pier 1 tip", -73.9980, 40.7012),
        ("Pier 2 center", -73.9988, 40.6996),
        ("Pier 3 center", -73.9996, 40.6979),
        ("Pier 4 beach", -73.9994, 40.6963),
        ("Pier 5 center", -74.0016, 40.6949),
        ("Pier 6 center", -74.0026, 40.6933),
        ("Fulton Ferry", -73.9947, 40.7036),
        ("Jane's Carousel", -73.9924, 40.7044),
        ("Pebble Beach", -73.9902, 40.7045),
        ("Furman St (Pier 2)", -73.9977, 40.6990),
        ("Furman St (Pier 3)", -73.9983, 40.6974),
        ("Promenade Montague", -73.9985, 40.6953),
        ("Brooklyn Heights Montague St", -73.9943, 40.6948),
        ("DUMBO BQE ridge spot", -73.99232, 40.70172),
        ("Domino Park water", -73.9695, 40.7150),
        ("Domino Park bulkhead", -73.9681, 40.7148),
        ("Domino -445m old chasm", -73.96897, 40.71389),
        ("Bushwick Inlet center", -73.9598, 40.7251),
        ("Navy Yard Dry Dock 1", -73.97095, 40.70172),
        ("Navy Yard spike spot", -73.97369, 40.70732),
        ("Gowanus Canal (Union St)", -73.9896, 40.6776),
        ("Gowanus Canal (3rd St)", -73.9906, 40.6758),
        ("Gowanus Canal (9th St)", -73.9918, 40.6736),
        ("Prospect Park Lake W", -73.9705, 40.6552),
        ("Prospect Park Lake E", -73.9665, 40.6555),
        ("Prospect Park Long Meadow", -73.9715, 40.6680),
        ("Prospect Park Quaker Hill", -73.9718, 40.6615),
        ("Grand Army Plaza Arch", -73.9700, 40.6740),
        ("Fort Greene Park Monument", -73.97547, 40.69190),
        ("Fort Greene Park Myrtle", -73.97620, 40.69285),
        ("City Point pit spot", -73.98314, 40.69138),
        ("MetroTech pit spot", -73.98674, 40.69515),
        ("Battery Park old abyss", -74.01678, 40.70153),
        ("WTC pit spot", -74.01232, 40.71239),
        ("Tribeca old +95m spike", -74.00511, 40.71487),
    ]
    for name, lng, lat in spots:
        print(f"  {name:38s}: {sample_z14(lng, lat):6.2f} m")

    # Emit exact base64 of a solid 256x256 RGB(128, 0, 0) (0.0m Terrarium) PNG
    flat_img = Image.new("RGB", (256, 256), (128, 0, 0))
    bio = io.BytesIO()
    flat_img.save(bio, format="PNG", optimize=True)
    b64 = base64.b64encode(bio.getvalue()).decode("ascii")
    print(f"\nFLAT_ZERO_PNG_BYTES={len(bio.getvalue())}")
    print(f"FLAT_ZERO_PNG_B64={b64}")


if __name__ == "__main__":
    main()
