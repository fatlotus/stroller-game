import { NEIGHBORHOOD_BY_ID, VENUE_BY_ID } from '../../shared/brooklynData';
import {
  FrameFlags,
  type DeviceType,
  type StoredTrackDetail,
  type StoredTrackSummary,
} from '../../shared/telemetry';
import type { NeighborhoodId } from '../../shared/types';
import type { GameEngine, ReplaySnapshot } from '../game/gameEngine';

function fmtTimeMs(ms: number): string {
  const sec = Math.max(0, ms) / 1000;
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      case "'": return '&#39;';
      default: return ch;
    }
  });
}

function formatEventLabel(kind: string, meta?: Record<string, unknown>): string {
  const venueId = typeof meta?.venueId === 'string' ? meta.venueId : '';
  const venueName = venueId && VENUE_BY_ID[venueId] ? VENUE_BY_ID[venueId].name : venueId;
  switch (kind) {
    case 'venue_open': return `Opened ${venueName || 'venue'}`;
    case 'venue_action': return `Action at ${venueName || 'venue'}`;
    case 'errand_done': return `Errand done`;
    case 'list_complete': return `Errand list complete`;
    case 'feed_start': return `Feeding`;
    case 'feed_done': return `Fed`;
    case 'burp_start': return `Burping`;
    case 'burp_done': return meta?.ok === false ? `Burp missed` : `Burped`;
    case 'nap_achieved': return `Golden nap`;
    case 'meltdown': return `Meltdown!`;
    case 'fast_travel': return `Fast travel`;
    case 'gear_change': return `Gear: ${String(meta?.gearId ?? '')}`;
    case 'wall_bump': return `Bump (${String(meta?.label ?? meta?.kind ?? 'wall')})`;
    case 'js_error': return `JS Error: ${String(meta?.message ?? '')}`;
    default: return kind;
  }
}

export interface ReplayViewerOptions {
  initialTrackId?: string | null;
  initialStartMs?: number;
  initialAutoplay?: boolean;
  initialSpeed?: number;
  ensureEngine: (neighborhood: NeighborhoodId) => GameEngine;
  onExit: () => void;
}

export class ReplayViewer {
  private root: HTMLElement;
  private engine: GameEngine | null = null;
  private tracks: StoredTrackSummary[] = [];
  private activeTrack: StoredTrackDetail | null = null;
  private latestSnap: ReplaySnapshot | null = null;
  private deviceFilter: 'all' | DeviceType = 'all';

  private trackSelect: HTMLSelectElement;
  private deviceSelect: HTMLSelectElement;
  private telemetryEl: HTMLElement;
  private barEl: HTMLElement;
  private playBtn: HTMLButtonElement;
  private scrubInput: HTMLInputElement;
  private timeEl: HTMLElement;
  private scrubbing = false;

  constructor(private readonly options: ReplayViewerOptions) {
    this.root = document.createElement('div');
    this.root.id = 'replay-viewer';
    this.root.className = 'replay-viewer';
    this.root.innerHTML = `
      <div class="rv-top">
        <div class="rv-controls">
          <select id="rv-device" class="rv-select" aria-label="Filter device">
            <option value="all">All</option>
            <option value="desktop">Desktop</option>
            <option value="mobile">Mobile</option>
          </select>
          <select id="rv-track" class="rv-select rv-track-select" aria-label="Select track">
            <option value="">Loading tracks…</option>
          </select>
          <button type="button" id="rv-refresh" class="rv-btn" title="Refresh tracks">&#8635;</button>
          <button type="button" id="rv-back" class="rv-btn">&larr; Back</button>
        </div>
        <div id="rv-telemetry" class="rv-telemetry hidden"></div>
      </div>

      <div id="rv-bar" class="rv-bar hidden">
        <button type="button" id="rv-play" class="rv-btn rv-primary">&#9654;</button>
        <input type="range" id="rv-scrub" class="rv-scrub" min="0" max="30000" step="100" value="0" aria-label="Timeline" />
        <span id="rv-time" class="rv-time">0:00.0 / 0:00.0</span>
        <div class="rv-speeds">
          <button type="button" class="rv-speed active" data-speed="1">1&times;</button>
          <button type="button" class="rv-speed" data-speed="2">2&times;</button>
          <button type="button" class="rv-speed" data-speed="4">4&times;</button>
        </div>
      </div>
    `;
    document.body.appendChild(this.root);

    this.trackSelect = this.root.querySelector('#rv-track') as HTMLSelectElement;
    this.deviceSelect = this.root.querySelector('#rv-device') as HTMLSelectElement;
    this.telemetryEl = this.root.querySelector('#rv-telemetry') as HTMLElement;
    this.barEl = this.root.querySelector('#rv-bar') as HTMLElement;
    this.playBtn = this.root.querySelector('#rv-play') as HTMLButtonElement;
    this.scrubInput = this.root.querySelector('#rv-scrub') as HTMLInputElement;
    this.timeEl = this.root.querySelector('#rv-time') as HTMLElement;

    this.bindEvents();
    void this.loadTracks(options.initialTrackId ?? null);

    if (options.initialTrackId) {
      void this.loadTrack(options.initialTrackId, {
        startMs: options.initialStartMs ?? 0,
        autoplay: options.initialAutoplay ?? true,
        speed: options.initialSpeed ?? 1,
      });
    }
  }

  private bindEvents(): void {
    this.deviceSelect.addEventListener('change', () => {
      this.deviceFilter = this.deviceSelect.value as 'all' | DeviceType;
      void this.loadTracks(this.activeTrack?.id ?? null);
    });

    this.trackSelect.addEventListener('change', () => {
      const id = this.trackSelect.value;
      if (id) {
        void this.loadTrack(id, { startMs: 0, autoplay: true, speed: this.latestSnap?.speed ?? 1 });
      }
    });

    this.root.querySelector('#rv-refresh')?.addEventListener('click', () => {
      void this.loadTracks(this.activeTrack?.id ?? null);
    });

    this.root.querySelector('#rv-back')?.addEventListener('click', () => {
      this.destroy();
      this.options.onExit();
    });

    this.playBtn.addEventListener('click', () => {
      if (!this.engine || !this.latestSnap) return;
      this.engine.setReplayPlaying(!this.latestSnap.playing);
    });

    this.scrubInput.addEventListener('pointerdown', () => {
      this.scrubbing = true;
    });
    this.scrubInput.addEventListener('pointerup', () => {
      this.scrubbing = false;
    });
    this.scrubInput.addEventListener('input', () => {
      this.engine?.seekReplay(Number(this.scrubInput.value));
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = Number(btn.dataset.speed);
        this.engine?.setReplaySpeed(s);
        this.root.querySelectorAll('[data-speed]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });

    window.addEventListener('keydown', this.handleKeyDown);
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (!this.engine || !this.latestSnap) return;
    if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
    if (e.code === 'Space') {
      e.preventDefault();
      this.engine.setReplayPlaying(!this.latestSnap.playing);
    }
  };

  private async loadTracks(selectId: string | null): Promise<void> {
    const q = new URLSearchParams({ sort: 'recent', limit: '60' });
    if (this.deviceFilter !== 'all') q.set('device', this.deviceFilter);

    try {
      const res = await fetch(`/api/tracks?${q.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { tracks?: StoredTrackSummary[] };
      this.tracks = data.tracks ?? [];
      this.renderTrackOptions(selectId);

      // Auto-load the newest track if user opened /replay without a specific ?track=
      if (!this.activeTrack && !selectId && this.tracks.length > 0) {
        void this.loadTrack(this.tracks[0].id, { startMs: 0, autoplay: false, speed: 1 });
      }
    } catch {
      this.trackSelect.innerHTML = '<option value="">Failed to load tracks</option>';
    }
  }

  private renderTrackOptions(selectId: string | null): void {
    if (this.tracks.length === 0) {
      this.trackSelect.innerHTML = '<option value="">No tracks yet</option>';
      return;
    }

    this.trackSelect.innerHTML = this.tracks
      .map((t) => {
        const hood = NEIGHBORHOOD_BY_ID[t.neighborhood]?.shortName ?? t.neighborhood;
        const dev = t.deviceType.toUpperCase();
        const flags = t.flags.length > 0 ? ` · ${t.flags.slice(0, 2).join(', ')}` : '';
        const selected = t.id === selectId ? ' selected' : '';
        return `<option value="${escapeHtml(t.id)}"${selected}>${dev} · ${escapeHtml(hood)} · ${(t.durationMs / 1000).toFixed(1)}s${escapeHtml(flags)}</option>`;
      })
      .join('');
  }

  public async loadTrack(
    id: string,
    opts?: { startMs?: number; autoplay?: boolean; speed?: number },
  ): Promise<void> {
    try {
      const res = await fetch(`/api/tracks/${encodeURIComponent(id)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { track: StoredTrackDetail };
      const track = data.track;
      this.activeTrack = track;
      this.trackSelect.value = track.id;

      const speed = opts?.speed ?? 1;
      this.root.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.speed) === speed);
      });

      this.barEl.classList.remove('hidden');
      this.telemetryEl.classList.remove('hidden');

      if (!this.engine) {
        this.engine = this.options.ensureEngine(track.payload.neighborhood);
      }
      this.engine.enterReplayMode(track, {
        startMs: opts?.startMs ?? 0,
        autoplay: opts?.autoplay ?? true,
        speed,
        onTick: (snap) => this.renderTick(snap),
      });
    } catch {
      this.telemetryEl.classList.remove('hidden');
      this.telemetryEl.textContent = 'Could not load track.';
    }
  }

  private renderTick(snap: ReplaySnapshot): void {
    this.latestSnap = snap;
    const dur = Math.max(1, snap.durationMs);
    this.scrubInput.max = String(Math.round(dur));
    if (!this.scrubbing) {
      this.scrubInput.value = String(Math.round(snap.timeMs));
    }
    this.timeEl.textContent = `${fmtTimeMs(snap.timeMs)} / ${fmtTimeMs(dur)}`;
    this.playBtn.innerHTML = snap.playing ? '&#10074;&#10074;' : '&#9654;';

    const f = snap.flags;
    const tags: string[] = [];
    if ((f & FrameFlags.COL_BUILDING) !== 0) tags.push('BUILDING');
    if ((f & FrameFlags.COL_BQE) !== 0) tags.push('BQE');
    if ((f & FrameFlags.COL_CUSTOM) !== 0) tags.push('ASSET');
    if ((f & FrameFlags.COL_WATER) !== 0) tags.push('WATER');
    if ((f & FrameFlags.STATE_MODAL) !== 0) tags.push('IN VENUE');
    if ((f & FrameFlags.STATE_MINIGAME_FEED) !== 0) tags.push('FEEDING');
    if ((f & FrameFlags.STATE_MINIGAME_BURP) !== 0) tags.push('BURPING');

    const latestEvt = snap.activeEvents[snap.activeEvents.length - 1];
    const evtText = latestEvt
      ? formatEventLabel(latestEvt.k, latestEvt.meta as Record<string, unknown> | undefined)
      : '';
    const hood = NEIGHBORHOOD_BY_ID[snap.neighborhood]?.shortName ?? snap.neighborhood;

    this.telemetryEl.innerHTML = `
      <div class="rv-tel-row">
        <span class="rv-chip ${snap.deviceType}">${snap.deviceType.toUpperCase()}</span>
        <strong>${escapeHtml(hood)}</strong>
        <span class="mono-dim">${Math.round(Math.abs(snap.speedMps) * 0.72)} mph &bull; ${Math.round(snap.groundY)}m &bull; ${Math.round(snap.fps)} fps</span>
        ${tags.map((t) => `<span class="rv-alert">${t}</span>`).join('')}
      </div>
      ${evtText ? `<div class="rv-evt">${escapeHtml(evtText)}</div>` : ''}
    `;
  }

  public destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    this.engine?.exitReplayMode();
    this.root.remove();
  }
}
