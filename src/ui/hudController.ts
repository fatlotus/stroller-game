import {
  NEIGHBORHOODS,
  NEIGHBORHOOD_BY_ID,
  VENUE_BY_ID,
  VENUE_CATEGORY_META,
  pickRandomNeighborhood,
} from '../../shared/brooklynData';
import { GEAR_BY_ID, GEAR_MODELS, pickRandomGear } from '../../shared/gear';
import type {
  ErrandItem,
  ErrandListState,
  FeedEvent,
  GearId,
  LeaderboardEntry,
  NeighborhoodId,
  Venue,
} from '../../shared/types';
import type { GameEngine, HudSnapshot } from '../game/gameEngine';
import { computeRelativeStanding, type GameOverSummary } from './gameOverStats';

const STAR_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.4l2.85 5.77 6.37.93-4.61 4.49 1.09 6.35L12 16.94 6.3 19.94l1.09-6.35-4.61-4.49 6.37-.93L12 2.4z"/></svg>`;

const ANGRY_LABELS = ['CHILL', 'SQUIRMY', 'FUSSY', 'LOUD!', 'MELTDOWN!'] as const;

const PHASE_META: Record<HudSnapshot['wakePhase'], { label: string; hint: string }> = {
  fresh: { label: 'FRESH', hint: 'Hit venues & mingle' },
  hungry: { label: 'HUNGRY', hint: 'Feed [F] + Burp [B] 2×!' },
  witching: { label: 'WITCHING', hint: 'Care urgent! Calm baby!' },
  nap: { label: 'NAP', hint: 'Golden bliss! Score free!' },
};

const RANDOM_HANDLES = [
  'OatMilk_Montague',
  'StrollerDad_7thAve',
  'LinenWrap_Bedford',
  'CortadoMom_Slope',
  'Sourdough_HicksSt',
  'MatchaPapi_Wythe',
  'Brownstone_Babe',
  'Uppababy_CEO',
  'ParkSlope_Coop',
  'Promenade_Pusher',
  'ToteBag_DUMBO',
  'PetNat_Parent',
  'Mafaldine_Mom',
  'Bilingual_Storytime',
  'McCarren_Jogger',
  'Artipoppe_Aura',
  'Cobblestone_Cruiser',
  'Montague_Espresso',
  'GrandArmy_Glide',
  'SleepTrained_BK',
  'Pistachio_Croissant',
  'Organic_Cheddar',
  'FortGreene_Hill',
  'DeKalb_Cortado',
  'Martyrs_Stroller',
  'MissAda_Hummus',
];

function pickRandomHandle(exclude?: string): string {
  const pool = exclude && RANDOM_HANDLES.length > 1
    ? RANDOM_HANDLES.filter((h) => h !== exclude)
    : RANDOM_HANDLES;
  return pool[Math.floor(Math.random() * pool.length)];
}

function formatMmSs(totalSec: number): string {
  const sec = Math.max(0, Math.ceil(totalSec));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

export class HudController {
  private selectedNeighborhood: NeighborhoodId = pickRandomNeighborhood().id;
  private selectedGear: GearId = pickRandomGear().id;
  private engine: GameEngine | null = null;
  private bannerTimer: number | null = null;
  private starNodes: HTMLDivElement[] = [];

  private splashScreen = el('splash-screen');
  private hudRoot = el('hud-root');
  private nameInput = el<HTMLInputElement>('player-name-input');
  private rerollNameBtn = el<HTMLButtonElement>('reroll-name-btn');
  private hoodName = el('hood-name');
  private onlineCount = el('online-count');
  private wsStatusDot = el('ws-status-dot');
  private hotspotName = el('hotspot-name');
  private hotspotArrow = el('hotspot-arrow');
  private hotspotDist = el('hotspot-dist');
  private hotspotTimer = el('hotspot-timer');

  private todoCard = el('todo-card');
  private todoListTitle = el('todo-list-title');
  private todoProgress = el('todo-progress');
  private todoBonusHint = el('todo-bonus-hint');
  private todoSwitchHoodBtn = el<HTMLButtonElement>('todo-switch-hood-btn');
  private todoToggleBtn = el<HTMLButtonElement>('todo-toggle-btn');
  private todoToggleIcon = el('todo-toggle-icon');
  private todoCollapsedBar = el('todo-collapsed-bar');
  private todoCollapsedArrow = el('todo-collapsed-arrow');
  private todoCollapsedTask = el('todo-collapsed-task');
  private todoCollapsedDist = el('todo-collapsed-dist');
  private todoListItems = el('todo-list-items');
  private todoCollapsed = false;
  private lastTodoRenderSig = '';

  private angryStarsEl = el('angry-stars');
  private angryLabel = el('angry-label');
  private angryBarFill = el('angry-bar-fill');
  private scoreReadout = el('score-readout');
  private comboBadge = el('combo-badge');
  private wakePhaseLabel = el('wake-phase-label');
  private wakePhaseHint = el('wake-phase-hint');
  private wakeBarFill = el('wake-bar-fill');
  private energyPct = el('energy-pct');
  private energyBarFill = el('energy-bar-fill');
  private diaperStatusPill = el('diaper-status-pill');
  private diaperBarFill = el('diaper-bar-fill');
  private radarGearName = el('radar-gear-name');
  private elevChip = el('elev-chip');
  private radarSpeed = el('radar-speed');
  private radarFrame = el('radar-frame');
  private alertVignette = el('alert-vignette');
  private venuePrompt = el('venue-prompt');
  private venuePromptName = el('venue-prompt-name');
  private venuePromptMeta = el('venue-prompt-meta');
  private burpCallout = el('burp-callout');
  private burpTimer = el('burp-timer');
  private meltdownWarning = el('meltdown-warning');
  private meltdownTimer = el('meltdown-timer');
  private diaperWarning = el('diaper-warning');
  private diaperWarningTitle = el('diaper-warning-title');
  private diaperWarningTimer = el('diaper-warning-timer');
  private diaperWarningArrow = el('diaper-warning-arrow');
  private diaperWarningTarget = el('diaper-warning-target');
  private mpFeed = el('mp-feed');
  private toastLayer = el('toast-layer');
  private cinematicBanner = el('cinematic-banner');
  private cinematicTitle = el('cinematic-title');
  private cinematicSub = el('cinematic-sub');

  private feedMinigame = el('feed-minigame');
  private feedZone = el('feed-zone');
  private feedCursor = el('feed-cursor');
  private feedProgressFill = el('feed-progress-fill');

  private burpMinigame = el('burp-minigame');
  private burpSweet = document.querySelector('#burp-minigame .burp-sweet') as HTMLElement;
  private burpCursor = el('burp-cursor');
  private burpFeedback = el('burp-feedback');
  private burpPatBtn = el<HTMLButtonElement>('burp-pat-btn');
  private burpPips: HTMLElement[] = [el('burp-pip-0'), el('burp-pip-1'), el('burp-pip-2')];

  private dockFeedBtn = el<HTMLButtonElement>('dock-feed-btn');
  private dockBurpBtn = el<HTMLButtonElement>('dock-burp-btn');
  private dockFeedLabel = el('dock-feed-btn').querySelector('span') as HTMLElement;
  private dockBurpLabel = el('dock-burp-btn').querySelector('span') as HTMLElement;

  private venueModal = el('venue-modal');
  private venueModalImg = el<HTMLImageElement>('venue-modal-img');
  private venueModalChanging = el('venue-modal-changing');
  private venueModalHotspot = el('venue-modal-hotspot');
  private venueActionsList = el('venue-actions-list');
  private gearModal = el('gear-modal');
  private leaderboardModal = el('leaderboard-modal');
  private pauseOverlay = el('pause-overlay');
  private resumeGameBtn = el<HTMLButtonElement>('resume-game-btn');
  private gameOverModal = el('gameover-modal');
  private gameOverCard = document.querySelector('#gameover-modal .gameover-card') as HTMLElement;
  private goEyebrow = el('gameover-eyebrow');
  private goTitle = el('gameover-title');
  private goSubtitle = el('gameover-subtitle');
  private goRunScore = el('go-run-score');
  private goHighScore = el('go-high-score');
  private goBestBadge = el('go-best-badge');
  private goRankPill = el('go-rank-pill');
  private goPercentilePill = el('go-percentile-pill');
  private goStandingCallout = el('go-standing-callout');
  private goRelBarFill = el('go-rel-bar-fill');
  private goRelAvgMark = el('go-rel-avg-mark');
  private goRelAvgLabel = el('go-rel-avg-label');
  private goRelLeaderLabel = el('go-rel-leader-label');
  private goStatTime = el('go-stat-time');
  private goStatErrands = el('go-stat-errands');
  private goStatLists = el('go-stat-lists');
  private goStatVenues = el('go-stat-venues');
  private goStatPlaydates = el('go-stat-playdates');
  private goStatCare = el('go-stat-care');
  private goStatCareDetail = el('go-stat-care-detail');
  private goStatNaps = el('go-stat-naps');
  private goStatDistance = el('go-stat-distance');
  private goStatCombo = el('go-stat-combo');
  private goSyncStatus = el('go-sync-status');
  private goLeaderboardRows = el('go-leaderboard-rows');
  private playAgainBtn = el<HTMLButtonElement>('play-again-btn');
  private gameOverSplashBtn = el<HTMLButtonElement>('gameover-splash-btn');

  private label3D = el('label-3d');
  private labelCam = el('label-cam');
  private labelLook = el('label-look');
  private labelMute = el('label-mute');

  private ftButtons = new Map<NeighborhoodId, HTMLButtonElement>();
  private activeHotSpotIds = new Set<string>();
  private lastVenueModalRef: Venue | null = null;
  private lastVenueHotSpotId = '';
  private lastVenueAngryStars = 0;
  private lastModalTickSec = 0;
  private latestGearId: GearId = this.selectedGear;
  private latestCombo = 1;
  private latestPlayerName = '';
  private feedTrackW = 0;
  private burpTrackW = 0;

  constructor(private readonly onStartGame: (name: string, hood: NeighborhoodId, gear: GearId) => void) {
    this.nameInput.value = pickRandomHandle();
    this.buildStars();
    this.buildSplashPickers();
    this.buildFastTravel();
    this.buildGearShowroom();
    this.bindStaticUi();
    window.addEventListener('resize', () => {
      this.feedTrackW = 0;
      this.burpTrackW = 0;
    });
  }

  public attachEngine(engine: GameEngine): void {
    this.engine = engine;
  }

  private buildStars(): void {
    this.angryStarsEl.innerHTML = '';
    this.starNodes = [];
    for (let i = 0; i < 4; i++) {
      const node = document.createElement('div');
      node.className = 'star-icon off';
      node.innerHTML = STAR_SVG;
      this.angryStarsEl.appendChild(node);
      this.starNodes.push(node);
    }
  }

  private buildSplashPickers(): void {
    const hoodContainer = el('splash-neighborhoods');
    hoodContainer.innerHTML = '';
    for (const hood of NEIGHBORHOODS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `seg-btn ${hood.id === this.selectedNeighborhood ? 'active' : ''}`;
      btn.textContent = hood.shortName;
      btn.addEventListener('click', () => {
        this.selectedNeighborhood = hood.id;
        hoodContainer.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
      hoodContainer.appendChild(btn);
    }

    const gearStrip = el('splash-gear-strip');
    gearStrip.innerHTML = '';
    for (const gear of GEAR_MODELS) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `splash-gear-card ${gear.id === this.selectedGear ? 'active' : ''}`;
      card.innerHTML = `
        <img src="${gear.image}" alt="${gear.name}" />
        <div class="sg-meta">
          <span class="sg-name">${gear.shortName}</span>
          <span class="sg-tag">${gear.modeLabel}</span>
        </div>
      `;
      card.addEventListener('click', () => {
        this.selectedGear = gear.id;
        gearStrip.querySelectorAll('.splash-gear-card').forEach((c) => c.classList.remove('active'));
        card.classList.add('active');
      });
      gearStrip.appendChild(card);
    }
  }

  private buildFastTravel(): void {
    const bar = el('fast-travel-bar');
    bar.innerHTML = '';
    for (const hood of NEIGHBORHOODS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ft-btn';
      btn.id = `ft-${hood.id}`;
      btn.innerHTML = `<span class="ft-key">[${hood.hotkey}]</span><span>${hood.shortName}</span>`;
      btn.addEventListener('click', () => this.engine?.flyToNeighborhood(hood.id));
      bar.appendChild(btn);
      this.ftButtons.set(hood.id, btn);
    }
  }

  private buildGearShowroom(): void {
    const grid = el('gear-grid');
    grid.innerHTML = '';
    for (const gear of GEAR_MODELS) {
      const card = document.createElement('article');
      card.className = 'gear-card';
      card.dataset.gearId = gear.id;
      card.innerHTML = `
        <img src="${gear.image}" alt="${gear.name}" loading="lazy" />
        <div class="gear-card-body">
          <div>
            <div class="gear-title-row">
              <h3>${gear.name}</h3>
              <span class="gear-msrp">${gear.msrp}</span>
            </div>
            <span class="gear-mode-pill ${gear.type}">${gear.modeLabel}</span>
          </div>
          <p class="gear-tagline">${gear.tagline}</p>
          <div class="gear-traits">
            <span class="gear-perk">+ ${gear.perkSummary}</span>
            <span class="gear-tradeoff">&minus; ${gear.tradeoffSummary}</span>
          </div>
          <div class="gear-stats">
            <div class="gstat-row"><span>SPEED</span><div class="gstat-bar"><div class="gstat-fill" style="width:${gear.speedStat}%"></div></div></div>
            <div class="gstat-row"><span>CALM</span><div class="gstat-bar"><div class="gstat-fill" style="width:${gear.comfortStat}%"></div></div></div>
            <div class="gstat-row"><span>BOUGIE</span><div class="gstat-bar"><div class="gstat-fill" style="width:${gear.bougieStat}%"></div></div></div>
          </div>
          <button type="button" class="gear-equip-btn">EQUIP RIDE</button>
        </div>
      `;
      const btn = card.querySelector('.gear-equip-btn') as HTMLButtonElement;
      btn.addEventListener('click', () => {
        this.engine?.setGear(gear.id);
        this.highlightEquippedGear(this.engine?.gearId ?? gear.id);
      });
      grid.appendChild(card);
    }
  }

  private highlightEquippedGear(gearId: GearId): void {
    document.querySelectorAll<HTMLElement>('.gear-card').forEach((card) => {
      const active = card.dataset.gearId === gearId;
      card.classList.toggle('equipped', active);
      const btn = card.querySelector('.gear-equip-btn') as HTMLButtonElement;
      btn.textContent = active ? 'EQUIPPED' : 'EQUIP RIDE';
    });
  }

  private bindStaticUi(): void {
    const startAction = () => {
      if (this.splashScreen.classList.contains('hidden')) return;
      const handle = this.nameInput.value.trim() || pickRandomHandle();
      this.latestPlayerName = handle;
      this.latestGearId = this.selectedGear;
      this.splashScreen.classList.add('hidden');
      this.gameOverModal.classList.add('hidden');
      this.pauseOverlay.classList.add('hidden');
      this.hudRoot.classList.remove('hidden');
      this.onStartGame(handle, this.selectedNeighborhood, this.selectedGear);
    };

    el('start-game-btn').addEventListener('click', startAction);
    this.rerollNameBtn.addEventListener('click', () => {
      this.nameInput.value = pickRandomHandle(this.nameInput.value.trim());
    });
    this.nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        startAction();
      }
    });

    // Global Enter on splash screen & G (Gear) / L (Leaderboard) / T (Errands) during gameplay
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !this.splashScreen.classList.contains('hidden')) {
        if (e.repeat) return;
        e.preventDefault();
        startAction();
        return;
      }
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (!this.splashScreen.classList.contains('hidden') || this.hudRoot.classList.contains('hidden')) return;
      if (this.engine?.isPausedOrGameOver()) return;
      if (e.repeat) return;
      if (e.code === 'KeyG') this.toggleGearModal();
      else if (e.code === 'KeyL') this.toggleLeaderboardModal();
      else if (e.code === 'KeyT') this.toggleTodoCollapsed();
    });

    el('hotspot-banner').addEventListener('click', () => this.engine?.flyToHotSpot());
    this.todoToggleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur();
      this.toggleTodoCollapsed();
    });
    this.todoCollapsedBar.addEventListener('click', () => this.toggleTodoCollapsed());
    this.todoSwitchHoodBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur();
      this.engine?.refreshErrandListForCurrentNeighborhood();
    });
    el('btn-gear').addEventListener('click', () => this.toggleGearModal());
    el('btn-leaderboard').addEventListener('click', () => this.toggleLeaderboardModal());
    el('btn-3d').addEventListener('click', () => this.engine?.toggleGroundStyle());
    el('btn-cam').addEventListener('click', () => this.engine?.toggleCam());
    el('btn-look').addEventListener('click', () => this.engine?.toggleLookAngle());
    el('btn-mute').addEventListener('click', () => {
      const muted = this.engine?.toggleMute() ?? false;
      this.setText('labelMute', this.labelMute, muted ? 'MUTE' : 'SFX');
    });

    el('venue-prompt').addEventListener('click', () => this.engine?.openNearestVenue());
    el('dock-feed-btn').addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur();
      this.engine?.startFeedMinigame();
    });
    el('dock-burp-btn').addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur();
      this.engine?.startBurpMinigame();
    });
    const boostBtn = el('dock-boost-btn');
    boostBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.engine?.setTouchDir('boost', true);
    });
    const releaseBoost = () => this.engine?.setTouchDir('boost', false);
    boostBtn.addEventListener('pointerup', releaseBoost);
    boostBtn.addEventListener('pointerleave', releaseBoost);
    boostBtn.addEventListener('pointercancel', releaseBoost);

    // Mini-game controls
    el('feed-close-btn').addEventListener('click', () => this.engine?.cancelMinigame());
    const holdBtn = el('feed-hold-btn');
    holdBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.engine?.setFeedHold(true);
    });
    const releaseHold = () => this.engine?.setFeedHold(false);
    holdBtn.addEventListener('pointerup', releaseHold);
    holdBtn.addEventListener('pointerleave', releaseHold);
    holdBtn.addEventListener('pointercancel', releaseHold);

    el('burp-close-btn').addEventListener('click', () => this.engine?.cancelMinigame());
    this.burpPatBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      (e.currentTarget as HTMLElement).blur();
      this.engine?.triggerBurpPat();
    });

    // Modal closes
    el('venue-modal-close').addEventListener('click', () => this.closeModals());
    el('gear-modal-close').addEventListener('click', () => this.closeModals());
    el('lb-modal-close').addEventListener('click', () => this.closeModals());

    [this.venueModal, this.gearModal, this.leaderboardModal].forEach((overlay) => {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) this.closeModals();
      });
    });

    this.resumeGameBtn.addEventListener('click', () => {
      this.engine?.resumeFromPause();
    });
    this.pauseOverlay.addEventListener('click', (e) => {
      if (e.target === this.pauseOverlay) {
        this.engine?.resumeFromPause();
      }
    });

    this.playAgainBtn.addEventListener('click', () => {
      this.gameOverModal.classList.add('hidden');
      this.engine?.restartRun();
    });
    this.gameOverSplashBtn.addEventListener('click', () => {
      this.gameOverModal.classList.add('hidden');
      this.pauseOverlay.classList.add('hidden');
      this.closeModals();
      this.hudRoot.classList.add('hidden');
      this.splashScreen.classList.remove('hidden');
      this.engine?.returnToSplash();
    });

    // Touch D-Pad
    document.querySelectorAll<HTMLButtonElement>('.pad-btn').forEach((btn) => {
      const dir = btn.dataset.dir;
      if (!dir) return;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        btn.classList.add('active');
        this.engine?.setTouchDir(dir, true);
      });
      const stop = () => {
        btn.classList.remove('active');
        this.engine?.setTouchDir(dir, false);
      };
      btn.addEventListener('pointerup', stop);
      btn.addEventListener('pointerleave', stop);
      btn.addEventListener('pointercancel', stop);
    });
  }

  public toggleGearModal(): void {
    const opening = this.gearModal.classList.contains('hidden');
    this.closeModals();
    if (opening && this.engine) {
      this.highlightEquippedGear(this.engine.gearId);
      this.gearModal.classList.remove('hidden');
      this.engine.setModalOpen(true);
    }
  }

  public async toggleLeaderboardModal(): Promise<void> {
    const opening = this.leaderboardModal.classList.contains('hidden');
    this.closeModals();
    if (opening && this.engine) {
      this.leaderboardModal.classList.remove('hidden');
      this.engine.setModalOpen(true);
      this.renderLeaderboard(this.engine.getLeaderboard());
      const fresh = await this.engine.refreshLeaderboard();
      this.renderLeaderboard(fresh);
    }
  }

  private isVenueHotSpot(venueId: string, fallbackId?: string): boolean {
    if (this.activeHotSpotIds.has(venueId)) return true;
    return fallbackId ? venueId === fallbackId : false;
  }

  private computeActionPreviewPoints(
    basePoints: number,
    isHotSpot: boolean,
    hasStairs = false,
    isCare = false,
  ): number {
    const gear = GEAR_BY_ID[this.latestGearId] ?? GEAR_BY_ID.uppababy;
    const combo = Math.max(1, this.latestCombo);
    const stairMult = hasStairs && gear.canClimbStairs && !isCare ? 1.2 : 1.0;
    return Math.round(basePoints * gear.socialBonus * stairMult * combo * (isHotSpot ? 2 : 1));
  }

  public toggleTodoCollapsed(): void {
    this.todoCollapsed = !this.todoCollapsed;
    this.todoCard.classList.toggle('collapsed', this.todoCollapsed);
    this.todoListItems.classList.toggle('hidden', this.todoCollapsed);
    this.todoCollapsedBar.classList.toggle('hidden', !this.todoCollapsed);
    this.todoToggleBtn.setAttribute('aria-expanded', String(!this.todoCollapsed));
    this.todoToggleIcon.textContent = this.todoCollapsed ? '▸' : '▾';
  }

  public openVenueModal(
    venue: Venue,
    hotSpotVenueId: string | readonly string[] | ReadonlySet<string>,
    angryStars: number,
    nearbyParent: string | null,
  ): void {
    this.closeModals();
    this.lastVenueModalRef = venue;
    if (this.engine) {
      this.latestGearId = this.engine.gearId;
    }
    if (typeof hotSpotVenueId === 'string') {
      this.lastVenueHotSpotId = hotSpotVenueId;
    } else {
      this.lastVenueHotSpotId = '';
      for (const id of hotSpotVenueId) this.activeHotSpotIds.add(id);
    }
    this.lastVenueAngryStars = angryStars;
    this.lastModalTickSec = Math.floor(Date.now() / 1000);
    const meta = VENUE_CATEGORY_META[venue.category];
    const isHotSpot = this.isVenueHotSpot(venue.id, this.lastVenueHotSpotId);
    const activeErrand = this.engine?.getActiveErrandForVenue(venue.id) ?? null;

    this.venueModalImg.src = venue.image;
    el('venue-modal-cat').textContent = meta.label.toUpperCase();
    el('venue-modal-cat').style.background = meta.color;
    this.venueModalChanging.classList.toggle('hidden', !venue.hasChangingTable);
    el('venue-modal-errand').classList.toggle('hidden', !activeErrand);
    this.setToggle('vmHotspotHide', this.venueModalHotspot, 'hidden', !isHotSpot);
    const pdPill = el('venue-modal-playdate');
    pdPill.classList.toggle('hidden', !nearbyParent);
    if (nearbyParent) pdPill.textContent = `PLAYDATE: ${nearbyParent}`;

    const errandBanner = el('venue-errand-banner');
    errandBanner.classList.toggle('hidden', !activeErrand);
    if (activeErrand) {
      el('venue-errand-task').textContent = activeErrand.taskLabel;
      el('venue-errand-reward').textContent = `+${activeErrand.rewardPts} BONUS`;
    }

    const gear = GEAR_BY_ID[this.latestGearId] ?? GEAR_BY_ID.uppababy;
    const stairNote = venue.hasStairs
      ? gear.canClimbStairs
        ? ' · WALK-UP STAIRS (HARNESS +20% PTS)'
        : gear.type === 'wagon'
          ? ' · WALK-UP STAIRS (HEAVY WAGON LUG: -20 ESPRESSO, +0.4★)'
          : ' · WALK-UP STAIRS (STOOP LUG: -10 ESPRESSO, +0.2★)'
      : '';

    el('venue-modal-title').textContent = venue.name;
    el('venue-modal-address').textContent = `${venue.address}${stairNote}`;
    el('venue-modal-vibe').textContent = venue.vibe;

    this.renderVenueActions(venue, this.lastVenueHotSpotId, angryStars, activeErrand);

    this.venueModal.classList.remove('hidden');
    this.engine?.setModalOpen(true);
  }

  private renderVenueActions(
    venue: Venue,
    hotSpotVenueId: string,
    angryStars: number,
    activeErrand: ErrandItem | null = null,
  ): void {
    const list = this.venueActionsList;
    list.innerHTML = '';
    const isHotSpot = this.isVenueHotSpot(venue.id, hotSpotVenueId);
    const diaperStatus = this.engine?.getDiaperStatus() ?? 'clean';
    const diaperTimer = this.engine?.getDiaperTimer() ?? null;
    const diaperEmergency = diaperStatus !== 'clean';
    const isClutch = diaperEmergency && (diaperTimer ?? 99) <= 15;

    for (const action of venue.actions) {
      const isDiaper = Boolean(action.isDiaperChange);
      const rawCdSec = this.engine?.getActionCooldownRemainingSec(venue.id, action.id) ?? 0;
      const cdSec = isDiaper && diaperEmergency ? 0 : rawCdSec;
      const onCooldown = cdSec > 0;
      const locked = !onCooldown && !(isDiaper && diaperEmergency) && angryStars > action.maxStarsAllowed;
      const completesErrand = Boolean(activeErrand && !action.isCare);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = [
        'venue-action-btn',
        onCooldown ? 'on-cooldown' : '',
        completesErrand && !onCooldown ? 'errand-action' : '',
        isDiaper ? 'diaper-action' : '',
        isDiaper && diaperEmergency ? 'diaper-urgent' : '',
      ]
        .filter(Boolean)
        .join(' ');
      btn.disabled = onCooldown || locked;

      const subtitle = onCooldown
        ? 'On cooldown — explore another Brooklyn spot!'
        : isDiaper && !diaperEmergency
          ? 'Baby is clean — do a quick preventive check to stay ahead.'
          : action.subtitle;
      const badgeClass = onCooldown
        ? 'va-cooldown'
        : locked
          ? 'va-locked'
          : action.angryDelta < 0
            ? 'va-star-good'
            : 'va-star-bad';
      const badgeText = onCooldown
        ? `COOLDOWN ${formatMmSs(cdSec)}`
        : locked
          ? `REQUIRES ≤ ${action.maxStarsAllowed}★`
          : isDiaper && !diaperEmergency
            ? '-0.3★ FRESH'
            : action.angryDelta < 0
              ? `${action.angryDelta.toFixed(1)}★ CALM`
              : `+${action.angryDelta.toFixed(1)}★ RISK`;
      const previewPts = isDiaper
        ? diaperEmergency
          ? this.computeActionPreviewPoints(isClutch ? 350 : action.socialPoints, isHotSpot, false, true)
          : Math.round(60 * (GEAR_BY_ID[this.latestGearId]?.socialBonus ?? 1))
        : this.computeActionPreviewPoints(
            action.socialPoints,
            isHotSpot,
            Boolean(venue.hasStairs),
            Boolean(action.isCare),
          );

      const errandTag =
        completesErrand && !onCooldown
          ? `<span class="va-errand-tag">✓ COMPLETES ERRAND (+${activeErrand!.rewardPts})</span>`
          : '';
      const diaperTag = isDiaper
        ? diaperEmergency
          ? `<span class="va-diaper-tag">CHANGING TABLE · ${Math.ceil(diaperTimer ?? 0)}s LEFT</span>`
          : `<span class="va-diaper-tag clean">CHANGING TABLE</span>`
        : '';

      btn.innerHTML = `
        <div class="va-left">
          <strong>${action.label} ${errandTag}${diaperTag}</strong>
          <small>${subtitle}</small>
        </div>
        <div class="va-right">
          <span class="va-pts">+${previewPts} PTS</span>
          <span class="${badgeClass}">${badgeText}</span>
        </div>
      `;
      btn.dataset.actionId = action.id;
      btn.addEventListener('click', () => {
        if (!this.engine) return;
        const result = this.engine.executeVenueAction(venue, action);
        if (result.ok) {
          this.closeModals();
        } else if (result.reason) {
          this.showToast(result.reason, 'danger');
        }
      });
      list.appendChild(btn);
    }
  }

  private updateVenueActionStates(venue: Venue, hotSpotVenueId: string, angryStars: number): void {
    const list = this.venueActionsList;
    const isHotSpot = this.isVenueHotSpot(venue.id, hotSpotVenueId);
    const activeErrand = this.engine?.getActiveErrandForVenue(venue.id) ?? null;
    const diaperStatus = this.engine?.getDiaperStatus() ?? 'clean';
    const diaperTimer = this.engine?.getDiaperTimer() ?? null;
    const diaperEmergency = diaperStatus !== 'clean';
    const isClutch = diaperEmergency && (diaperTimer ?? 99) <= 15;
    for (const action of venue.actions) {
      const btn = list.querySelector<HTMLButtonElement>(`[data-action-id="${action.id}"]`);
      if (!btn) continue;
      const isDiaper = Boolean(action.isDiaperChange);
      const rawCdSec = this.engine?.getActionCooldownRemainingSec(venue.id, action.id) ?? 0;
      const cdSec = isDiaper && diaperEmergency ? 0 : rawCdSec;
      const onCooldown = cdSec > 0;
      const locked = !onCooldown && !(isDiaper && diaperEmergency) && angryStars > action.maxStarsAllowed;
      const completesErrand = Boolean(activeErrand && !action.isCare);

      btn.className = [
        'venue-action-btn',
        onCooldown ? 'on-cooldown' : '',
        completesErrand && !onCooldown ? 'errand-action' : '',
        isDiaper ? 'diaper-action' : '',
        isDiaper && diaperEmergency ? 'diaper-urgent' : '',
      ]
        .filter(Boolean)
        .join(' ');
      btn.disabled = onCooldown || locked;

      const small = btn.querySelector('.va-left small');
      if (small) {
        small.textContent = onCooldown
          ? 'On cooldown — explore another Brooklyn spot!'
          : isDiaper && !diaperEmergency
            ? 'Baby is clean — do a quick preventive check to stay ahead.'
            : action.subtitle;
      }
      const pts = btn.querySelector('.va-pts');
      if (pts) {
        const previewPts = isDiaper
          ? diaperEmergency
            ? this.computeActionPreviewPoints(isClutch ? 350 : action.socialPoints, isHotSpot, false, true)
            : Math.round(60 * (GEAR_BY_ID[this.latestGearId]?.socialBonus ?? 1))
          : this.computeActionPreviewPoints(
              action.socialPoints,
              isHotSpot,
              Boolean(venue.hasStairs),
              Boolean(action.isCare),
            );
        pts.textContent = `+${previewPts} PTS`;
      }
      const tag = btn.querySelector('.va-diaper-tag');
      if (tag && isDiaper) {
        tag.className = diaperEmergency ? 'va-diaper-tag' : 'va-diaper-tag clean';
        tag.textContent = diaperEmergency
          ? `CHANGING TABLE · ${Math.ceil(diaperTimer ?? 0)}s LEFT`
          : 'CHANGING TABLE';
      }
      const badge = btn.querySelector('.va-right > span:last-child');
      if (badge) {
        badge.className = onCooldown
          ? 'va-cooldown'
          : locked
            ? 'va-locked'
            : action.angryDelta < 0
              ? 'va-star-good'
              : 'va-star-bad';
        badge.textContent = onCooldown
          ? `COOLDOWN ${formatMmSs(cdSec)}`
          : locked
            ? `REQUIRES ≤ ${action.maxStarsAllowed}★`
            : isDiaper && !diaperEmergency
              ? '-0.3★ FRESH'
              : action.angryDelta < 0
                ? `${action.angryDelta.toFixed(1)}★ CALM`
                : `+${action.angryDelta.toFixed(1)}★ RISK`;
      }
    }
  }

  public closeModals(): void {
    this.venueModal.classList.add('hidden');
    this.gearModal.classList.add('hidden');
    this.leaderboardModal.classList.add('hidden');
    this.lastVenueModalRef = null;
    this.engine?.setModalOpen(false);
  }

  public renderLeaderboard(entries: LeaderboardEntry[]): void {
    const container = el('leaderboard-rows');
    container.innerHTML = '';
    if (!entries.length) {
      container.innerHTML = '<div class="mono-dim" style="padding:12px">No scores yet. Go clear your first errand list!</div>';
      return;
    }
    const selfLower = this.latestPlayerName.trim().toLowerCase();
    entries.slice(0, 12).forEach((entry, idx) => {
      const isSelf = Boolean(selfLower) && entry.name.trim().toLowerCase() === selfLower;
      const row = document.createElement('div');
      row.className = isSelf ? 'lb-row is-self' : 'lb-row';
      const gearName = GEAR_BY_ID[entry.gearId]?.shortName ?? entry.gearId;
      const hoodName = NEIGHBORHOOD_BY_ID[entry.neighborhood]?.shortName ?? entry.neighborhood;
      const spotUnit = entry.venuesVisited === 1 ? 'spot' : 'spots';
      const burpUnit = entry.burpsLanded === 1 ? 'burp' : 'burps';
      const errandUnit = entry.errandsDone === 1 ? 'errand' : 'errands';
      const errandPart =
        entry.errandsDone && entry.errandsDone > 0 ? `${entry.errandsDone} ${errandUnit} &bull; ` : '';
      const youBadge = isSelf ? '<span class="lb-you-badge">YOU</span>' : '';
      row.innerHTML = `
        <span class="lb-rank">#${idx + 1}</span>
        <div class="lb-name">
          <strong>${escapeHtml(entry.name)}${youBadge}</strong>
          <small>${escapeHtml(gearName)} &bull; ${escapeHtml(hoodName)}</small>
        </div>
        <span class="lb-meta">${errandPart}${entry.venuesVisited} ${spotUnit} &bull; ${entry.burpsLanded} ${burpUnit}</span>
        <span class="lb-score">${entry.score.toLocaleString()}</span>
      `;
      container.appendChild(row);
    });
  }

  private hudCache = new Map<string, string | number | boolean>();

  private setText(key: string, node: HTMLElement, value: string): void {
    if (this.hudCache.get(key) === value) return;
    this.hudCache.set(key, value);
    node.textContent = value;
  }

  private setClass(key: string, node: HTMLElement, value: string): void {
    if (this.hudCache.get(key) === value) return;
    this.hudCache.set(key, value);
    node.className = value;
  }

  private setWidth(key: string, node: HTMLElement, value: string): void {
    if (this.hudCache.get(key) === value) return;
    this.hudCache.set(key, value);
    node.style.width = value;
  }

  private setLeft(key: string, node: HTMLElement, value: string): void {
    if (this.hudCache.get(key) === value) return;
    this.hudCache.set(key, value);
    node.style.left = value;
  }

  private setTransform(key: string, node: HTMLElement, value: string): void {
    if (this.hudCache.get(key) === value) return;
    this.hudCache.set(key, value);
    node.style.transform = value;
  }

  private setToggle(key: string, node: HTMLElement, cls: string, on: boolean): void {
    if (this.hudCache.get(key) === on) return;
    this.hudCache.set(key, on);
    node.classList.toggle(cls, on);
  }

  public updateHud(snap: HudSnapshot): void {
    this.latestGearId = snap.gearId;
    this.latestCombo = snap.combo;
    this.latestPlayerName = snap.name;

    const hood = NEIGHBORHOOD_BY_ID[snap.neighborhood];
    this.setText(
      'hoodName',
      this.hoodName,
      snap.subZone
        ? `${hood.name.toUpperCase()} · ${snap.subZone.toUpperCase()}`
        : hood.name.toUpperCase(),
    );
    this.ftButtons.forEach((btn, id) => {
      this.setToggle(`ft:${id}`, btn, 'active', id === snap.neighborhood);
    });

    this.setText('onlineCount', this.onlineCount, `${snap.onlineCount} ONLINE`);
    this.setClass(
      'wsDot',
      this.wsStatusDot,
      `status-dot ${snap.wsConnected ? 'connected' : 'offline'}`,
    );

    const nextIds = snap.hotSpotVenueIds?.length ? snap.hotSpotVenueIds : [snap.hotSpot.venueId];
    this.activeHotSpotIds.clear();
    for (let i = 0; i < nextIds.length; i++) this.activeHotSpotIds.add(nextIds[i]);

    const hsVenue = VENUE_BY_ID[snap.hotSpot.venueId];
    this.setText('hsName', this.hotspotName, hsVenue ? hsVenue.name : 'Brooklyn Hot Spot');
    this.setText('hsDist', this.hotspotDist, `${Math.round(snap.hotSpotDistMeters)}m`);
    this.setTransform('hsArrow', this.hotspotArrow, `rotate(${(snap.hotSpotArrowDeg - 90).toFixed(1)}deg)`);
    const remSec = Math.max(0, Math.floor((snap.hotSpot.expiresAt - Date.now()) / 1000));
    this.setText('hsTimer', this.hotspotTimer, formatMmSs(remSec));

    this.updateTodoHud(snap);

    // Angry Baby 4-Star Meter
    for (let idx = 0; idx < this.starNodes.length; idx++) {
      const node = this.starNodes[idx];
      let cls = 'star-icon';
      if (idx < snap.angryStars) {
        cls += ' on';
        if (snap.angryStars >= 4) cls += ' critical flash';
        else if (snap.angryStars >= 3) cls += ' hot flash';
        else if (snap.angryStars >= 2) cls += ' hot';
      } else {
        cls += ' off';
      }
      this.setClass(`star:${idx}`, node, cls);
    }

    this.setText('angryLabel', this.angryLabel, ANGRY_LABELS[Math.min(4, snap.angryStars)]);
    const angryRatio = Math.max(0, Math.min(1, snap.angryLevel / 4));
    this.setTransform('angryBar', this.angryBarFill, `scaleX(${angryRatio.toFixed(3)})`);

    this.setToggle('pauseHide', this.pauseOverlay, 'hidden', !snap.paused || snap.gameOver);
    const diaperUrgent = snap.diaperStatus === 'urgent';
    const diaperNeeded = snap.diaperStatus !== 'clean';
    this.setClass(
      'vignette',
      this.alertVignette,
      snap.gameOver
        ? ''
        : snap.angryStars >= 4
          ? 'level-4'
          : snap.angryStars >= 3 || diaperUrgent
            ? 'level-3'
            : '',
    );
    this.setToggle('radarAlert', this.radarFrame, 'alert', snap.angryStars >= 3 || diaperUrgent);

    if (snap.meltdownTimer !== null && !snap.paused && !snap.gameOver) {
      this.setToggle('mdHide', this.meltdownWarning, 'hidden', false);
      this.setText('mdTimer', this.meltdownTimer, String(Math.ceil(snap.meltdownTimer)));
    } else {
      this.setToggle('mdHide', this.meltdownWarning, 'hidden', true);
    }

    if (diaperNeeded && snap.diaperTimer !== null && !snap.paused && !snap.gameOver) {
      this.setToggle('dwHide', this.diaperWarning, 'hidden', false);
      this.setToggle('dwUrgent', this.diaperWarning, 'urgent', diaperUrgent);
      this.setText(
        'dwTitle',
        this.diaperWarningTitle,
        diaperUrgent ? 'CODE BROWN IMMINENT' : 'DIAPER CHANGE NEEDED',
      );
      this.setText('dwTimer', this.diaperWarningTimer, String(Math.ceil(snap.diaperTimer)));
      this.setTransform(
        'dwArrow',
        this.diaperWarningArrow,
        `rotate(${(snap.nearestChangingArrowDeg - 90).toFixed(1)}deg)`,
      );
      const targetName = snap.nearestChangingVenueName ?? 'Changing Table';
      this.setText(
        'dwTarget',
        this.diaperWarningTarget,
        `${targetName} · ${Math.round(snap.nearestChangingDistM)}m`,
      );
    } else {
      this.setToggle('dwHide', this.diaperWarning, 'hidden', true);
    }

    this.setText('score', this.scoreReadout, snap.score.toLocaleString());
    this.setToggle('comboHide', this.comboBadge, 'hidden', snap.combo <= 1.01);
    this.setText('combo', this.comboBadge, `×${snap.combo.toFixed(2)}`);

    // Wake window
    const pm = PHASE_META[snap.wakePhase];
    this.setText('wakeLabel', this.wakePhaseLabel, pm.label);
    this.setClass('wakeCls', this.wakePhaseLabel, `wake-pill ${snap.wakePhase}`);
    this.setText('wakeHint', this.wakePhaseHint, pm.hint);
    const wakeRatio = Math.max(0, Math.min(1, snap.wakeProgress));
    this.setTransform('wakeBar', this.wakeBarFill, `scaleX(${wakeRatio.toFixed(3)})`);

    const energyInt = Math.round(snap.energy);
    const energyLabel = snap.outOfCoffee
      ? 'EMPTY!'
      : snap.jogging
        ? `JOG ${energyInt}%`
        : `${energyInt}%`;
    this.setText('energyPct', this.energyPct, energyLabel);
    const energyRatio = Math.max(0, Math.min(1, snap.energy / 100));
    this.setTransform('energyBar', this.energyBarFill, `scaleX(${energyRatio.toFixed(3)})`);
    this.setClass(
      'energyBarCls',
      this.energyBarFill,
      `thin-bar-fill ${snap.outOfCoffee ? 'empty' : snap.jogging ? 'draining' : 'sage'}`,
    );

    const diaperSec = Math.ceil(snap.diaperTimer ?? 0);
    const diaperLabel =
      snap.diaperStatus === 'clean'
        ? 'CLEAN'
        : snap.diaperStatus === 'urgent'
          ? `BLOWOUT ${diaperSec}s`
          : `CHANGE ${diaperSec}s`;
    this.setText('diaperPill', this.diaperStatusPill, diaperLabel);
    this.setClass('diaperPillCls', this.diaperStatusPill, `diaper-pill ${snap.diaperStatus}`);
    const diaperRatio = Math.max(0, Math.min(1, snap.diaperProgress));
    this.setTransform('diaperBar', this.diaperBarFill, `scaleX(${diaperRatio.toFixed(3)})`);
    this.setClass(
      'diaperBarCls',
      this.diaperBarFill,
      `thin-bar-fill ${snap.diaperStatus === 'urgent' ? 'danger' : snap.diaperStatus === 'needed' ? 'gold' : 'sky'}`,
    );

    this.setText('radarGear', this.radarGearName, GEAR_BY_ID[snap.gearId].shortName);
    this.setText(
      'elevChip',
      this.elevChip,
      snap.onStairName
        ? 'Bluff Stairs'
        : snap.onPromenade
          ? 'Promenade'
          : snap.onPierLabel ?? `${snap.elevationM}m elev`,
    );
    this.setToggle(
      'elevProm',
      this.elevChip,
      'promenade',
      Boolean(snap.onStairName) || snap.onPromenade || Boolean(snap.onPierLabel),
    );
    this.setText('radarSpeed', this.radarSpeed, `${snap.speedMph} mph`);

    this.setText('label3D', this.label3D, snap.groundMode === 'stylized' ? 'WORLD' : 'SAT');
    this.setText('labelLook', this.labelLook, snap.lookAngle === 'forward' ? 'AHEAD' : 'DOWN');
    this.setText(
      'labelCam',
      this.labelCam,
      snap.cameraMode === 'third-person'
        ? '3RD'
        : snap.cameraMode === 'chase'
          ? 'CHASE'
          : 'MAP',
    );
    this.setText('labelMute', this.labelMute, snap.muted ? 'MUTE' : 'SFX');

    // Quick dock cooldown indicators
    this.setText(
      'dockFeed',
      this.dockFeedLabel,
      snap.feedCooldownSec > 0 ? `FEED ${snap.feedCooldownSec}s` : 'FEED',
    );
    this.setToggle('dockFeedCool', this.dockFeedBtn, 'cooling', snap.feedCooldownSec > 0);
    this.setText(
      'dockBurp',
      this.dockBurpLabel,
      snap.burpCooldownSec > 0 ? `BURP ${snap.burpCooldownSec}s` : 'BURP',
    );
    this.setToggle('dockBurpCool', this.dockBurpBtn, 'cooling', snap.burpCooldownSec > 0);

    // Live-refresh open venue modal cooldown timers once per second
    if (this.lastVenueModalRef && !this.venueModal.classList.contains('hidden')) {
      this.lastVenueHotSpotId = snap.hotSpot.venueId;
      this.lastVenueAngryStars = snap.angryStars;
      this.setToggle(
        'vmHotspotHide',
        this.venueModalHotspot,
        'hidden',
        !this.isVenueHotSpot(this.lastVenueModalRef.id, this.lastVenueHotSpotId),
      );
      const nowSec = Math.floor(Date.now() / 1000);
      if (nowSec !== this.lastModalTickSec) {
        this.lastModalTickSec = nowSec;
        this.updateVenueActionStates(
          this.lastVenueModalRef,
          this.lastVenueHotSpotId,
          this.lastVenueAngryStars,
        );
      }
    }

    // Burp combo callout
    if (snap.burpReadyTimer > 0 && snap.activeMinigame === 'none' && !snap.paused && !snap.gameOver) {
      this.setToggle('burpCallHide', this.burpCallout, 'hidden', false);
      this.setText('burpCallTimer', this.burpTimer, `${Math.ceil(snap.burpReadyTimer)}s`);
    } else {
      this.setToggle('burpCallHide', this.burpCallout, 'hidden', true);
    }

    // Venue prompt
    const showPrompt =
      !snap.paused &&
      !snap.gameOver &&
      snap.nearestVenue &&
      snap.activeMinigame === 'none' &&
      this.venueModal.classList.contains('hidden') &&
      this.gearModal.classList.contains('hidden') &&
      this.leaderboardModal.classList.contains('hidden');
    if (showPrompt && snap.nearestVenue) {
      const cat = VENUE_CATEGORY_META[snap.nearestVenue.category].label.toUpperCase();
      const stairTag = snap.nearestVenue.hasStairs
        ? GEAR_BY_ID[snap.gearId].canClimbStairs
          ? ' • STAIRS (+20%)'
          : ' • STAIRS'
        : '';
      const hasTable = Boolean(snap.nearestVenue.hasChangingTable);
      const tableTag = hasTable ? ' • CHANGING TABLE' : '';
      const hotSuffix = this.isVenueHotSpot(snap.nearestVenue.id, snap.hotSpot.venueId)
        ? ' (2× HOT SPOT)'
        : '';
      const activeErrand = snap.errandList.items.find(
        (i) => !i.completed && i.venueId === snap.nearestVenue!.id,
      );
      this.setToggle('vpErrand', this.venuePrompt, 'is-errand', Boolean(activeErrand));
      this.setText('vpName', this.venuePromptName, snap.nearestVenue.name);
      this.setText(
        'vpMeta',
        this.venuePromptMeta,
        diaperNeeded && hasTable
          ? `★ CHANGING TABLE • Press E to Change Diaper!${hotSuffix}`
          : activeErrand
            ? `★ ERRAND: ${activeErrand.taskLabel}${stairTag}${tableTag} • Press E${hotSuffix}`
            : snap.venueCooldownSec > 0
              ? `${cat}${stairTag}${tableTag} • Visited recently (${formatMmSs(snap.venueCooldownSec)})${hotSuffix}`
              : `${cat}${stairTag}${tableTag} • Press E to enter${hotSuffix}`,
      );
      this.setToggle('vpHide', this.venuePrompt, 'hidden', false);
    } else {
      this.setToggle('vpHide', this.venuePrompt, 'hidden', true);
    }

    // Active mini-game overlays
    this.setToggle('feedHide', this.feedMinigame, 'hidden', snap.activeMinigame !== 'feed');
    if (snap.activeMinigame === 'feed') {
      if (this.feedTrackW <= 0) {
        this.feedTrackW = this.feedCursor.parentElement?.clientWidth || 320;
      }
      this.setWidth('feedZoneW', this.feedZone, `${(snap.feedState.zoneWidth * 100).toFixed(2)}%`);
      const zoneX = snap.feedState.zoneStart * this.feedTrackW;
      this.setTransform('feedZoneT', this.feedZone, `translate3d(${zoneX.toFixed(1)}px, 0, 0)`);
      const curX = snap.feedState.cursor * this.feedTrackW;
      this.setTransform('feedCurT', this.feedCursor, `translate3d(${curX.toFixed(1)}px, 0, 0)`);
      const feedRatio = Math.max(0, Math.min(1, snap.feedState.progress));
      this.setTransform('feedProg', this.feedProgressFill, `scaleX(${feedRatio.toFixed(3)})`);
    } else {
      this.feedTrackW = 0;
    }

    this.setToggle('burpHide', this.burpMinigame, 'hidden', snap.activeMinigame !== 'burp');
    if (snap.activeMinigame === 'burp') {
      if (this.burpTrackW <= 0) {
        this.burpTrackW = this.burpCursor.parentElement?.clientWidth || 320;
      }
      const { cursor, hits, attempts, feedback, inSweetZone, triesLeft } = snap.burpState;
      const curX = cursor * this.burpTrackW;
      this.setTransform('burpCurT', this.burpCursor, `translate3d(${curX.toFixed(1)}px, 0, 0)`);
      this.setToggle('burpCurZone', this.burpCursor, 'in-zone', inSweetZone);
      this.setToggle('burpSweetLit', this.burpSweet, 'lit', inSweetZone);
      this.setText(
        'burpPatText',
        this.burpPatBtn,
        inSweetZone ? 'PAT NOW! (SPACE)' : 'PAT (SPACE)',
      );

      const misses = 5 - triesLeft - hits;
      const showTries =
        misses > 0 &&
        hits < 3 &&
        triesLeft > 0 &&
        !feedback.includes('Tries left');
      this.setText(
        'burpFeedback',
        this.burpFeedback,
        showTries ? `${feedback} · Tries left: ${triesLeft}` : feedback,
      );

      for (let i = 0; i < this.burpPips.length; i++) {
        const state = attempts?.[i];
        const pipCls =
          state === 'hit'
            ? 'burp-pip hit'
            : state === 'miss'
              ? 'burp-pip miss'
              : 'burp-pip';
        this.setClass(`burpPip:${i}`, this.burpPips[i], pipCls);
      }
    } else {
      this.burpTrackW = 0;
    }
  }

  private updateTodoHud(snap: HudSnapshot): void {
    const list: ErrandListState = snap.errandList;
    const listHood = NEIGHBORHOOD_BY_ID[list.neighborhood];
    const inOtherHood = list.neighborhood !== snap.neighborhood && !list.nextListPending;

    this.setText(
      'todoTitle',
      this.todoListTitle,
      `LIST #${list.listNumber} · ${list.listTitle.toUpperCase()}`,
    );
    this.setText(
      'todoProgress',
      this.todoProgress,
      `${list.completedCount}/${list.totalCount} DONE`,
    );
    this.setText(
      'todoBonus',
      this.todoBonusHint,
      list.nextListPending
        ? 'DEALING NEXT LIST...'
        : inOtherHood
          ? `IN ${listHood.shortName.toUpperCase()}`
          : `CLEAR FOR +${list.completionBonusPts.toLocaleString()}`,
    );
    this.setToggle('todoSwitchHood', this.todoSwitchHoodBtn, 'hidden', !inOtherHood);
    if (inOtherHood) {
      const curHoodShort = NEIGHBORHOOD_BY_ID[snap.neighborhood].shortName.toUpperCase();
      this.setText('todoSwitchTxt', this.todoSwitchHoodBtn, `NEW (${curHoodShort})`);
    }

    const isJogger = GEAR_BY_ID[snap.gearId]?.type === 'jogger';
    const hasJogProg = snap.jogWorkoutSec > 0.05;
    const jogSecFloor = Math.floor(snap.jogWorkoutSec);
    const jogTarget = snap.jogWorkoutTargetSec;
    const jogRatio = jogTarget > 0 ? Math.max(0, Math.min(1, snap.jogWorkoutSec / jogTarget)) : 0;

    // Tracked item for collapsed summary bar
    const tracked =
      list.items.find((i) => i.id === list.trackedItemId && !i.completed) ??
      list.items.find((i) => !i.completed) ??
      null;
    const arrowTransform = `rotate(${(snap.trackedErrandArrowDeg - 90).toFixed(1)}deg)`;
    if (tracked) {
      this.setText('todoColTask', this.todoCollapsedTask, tracked.taskLabel);
      const colDistText =
        tracked.category === 'gym' && snap.jogging && hasJogProg
          ? `${jogSecFloor}/${jogTarget}s`
          : `${snap.trackedErrandDistMeters}m`;
      this.setText('todoColDist', this.todoCollapsedDist, colDistText);
      this.setTransform('todoColArrow', this.todoCollapsedArrow, arrowTransform);
    } else {
      this.setText('todoColTask', this.todoCollapsedTask, 'All errands cleared!');
      this.setText('todoColDist', this.todoCollapsedDist, '✓');
    }

    // Rebuild list rows only when structural state changes (new list, completion, tracked selection, jogger toggle/progress start)
    const sig = `${list.listNumber}|${list.neighborhood}|${list.trackedItemId ?? ''}|${isJogger ? 1 : 0}|${hasJogProg ? 1 : 0}|${list.items
      .map((i) => `${i.id}:${i.completed ? 1 : 0}`)
      .join(',')}`;
    if (sig !== this.lastTodoRenderSig) {
      this.lastTodoRenderSig = sig;
      this.todoListItems.innerHTML = '';
      for (const item of list.items) {
        const isTracked = !item.completed && item.id === tracked?.id;
        const isGymOpen = !item.completed && item.category === 'gym';
        const meta = VENUE_CATEGORY_META[item.category];
        const venueSub = isGymOpen
          ? `${item.venueName} · ${isJogger ? `or run ${jogSecFloor}/${jogTarget}s` : `or jog ${jogTarget}s [G]`}`
          : item.venueName;
        const jogBarHtml =
          isGymOpen && hasJogProg
            ? `<span class="todo-jog-bar"><span class="todo-jog-fill" style="transform:scaleX(${jogRatio.toFixed(3)})"></span></span>`
            : '';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `todo-item${item.completed ? ' done' : ''}${isTracked ? ' tracked' : ''}`;
        btn.dataset.errandId = item.id;
        btn.disabled = item.completed;
        btn.title = item.completed
          ? `Completed at ${item.venueName}`
          : isGymOpen
            ? `Click to track ${item.venueName}, or run ${jogTarget}s with the Urban Glide jogger [G]`
            : `Click to track ${item.venueName} on radar & compass`;
        btn.innerHTML = `
          <span class="todo-check" style="${item.completed ? '' : `border-color:${meta.color}`}">${item.completed ? '✓' : ''}</span>
          <span class="todo-item-copy">
            <span class="todo-task">${escapeHtml(item.taskLabel)}</span>
            <span class="todo-venue">${escapeHtml(venueSub)}</span>
            ${jogBarHtml}
          </span>
          <span class="todo-item-right">
            ${isTracked ? `<span class="todo-arrow todo-row-arrow" aria-hidden="true">&#10148;</span>` : ''}
            <span class="todo-dist mono-dim">${item.completed ? 'DONE' : `${snap.errandDistances[item.id] ?? 0}m`}</span>
          </span>
        `;
        if (!item.completed) {
          btn.addEventListener('click', (e) => {
            (e.currentTarget as HTMLElement).blur();
            this.engine?.selectTrackedErrand(item.id);
          });
        }
        this.todoListItems.appendChild(btn);
      }
      // Clear cached per-row values after DOM rebuild
      for (const key of Array.from(this.hudCache.keys())) {
        if (key.startsWith('todoRow:')) this.hudCache.delete(key);
      }
    }

    // Live-update distances, jogger progress, and tracked compass arrow without DOM rebuild
    for (const item of list.items) {
      if (item.completed) continue;
      const row = this.todoListItems.querySelector<HTMLElement>(`[data-errand-id="${item.id}"]`);
      if (!row) continue;
      const distNode = row.querySelector<HTMLElement>('.todo-dist');
      if (distNode) {
        this.setText(`todoRow:dist:${item.id}`, distNode, `${snap.errandDistances[item.id] ?? 0}m`);
      }
      if (item.category === 'gym') {
        if (isJogger) {
          const venueNode = row.querySelector<HTMLElement>('.todo-venue');
          if (venueNode) {
            this.setText(
              `todoRow:venue:${item.id}`,
              venueNode,
              `${item.venueName} · or run ${jogSecFloor}/${jogTarget}s`,
            );
          }
        }
        const fillNode = row.querySelector<HTMLElement>('.todo-jog-fill');
        if (fillNode) {
          this.setTransform(
            `todoRow:jog:${item.id}`,
            fillNode,
            `scaleX(${jogRatio.toFixed(3)})`,
          );
        }
      }
      if (item.id === tracked?.id) {
        const arrowNode = row.querySelector<HTMLElement>('.todo-row-arrow');
        if (arrowNode) {
          this.setTransform(`todoRow:arrow:${item.id}`, arrowNode, arrowTransform);
        }
      }
    }
  }

  public addFeedEvent(evt: FeedEvent): void {
    const item = document.createElement('div');
    item.className = `feed-item ${evt.kind}`;
    item.textContent = evt.text;
    this.mpFeed.prepend(item);
    while (this.mpFeed.children.length > 3) {
      this.mpFeed.lastElementChild?.remove();
    }
  }

  public showToast(text: string, tone: 'gold' | 'sage' | 'danger' | 'neutral'): void {
    const toast = document.createElement('div');
    toast.className = `toast ${tone}`;
    toast.textContent = text;
    this.toastLayer.appendChild(toast);
    window.setTimeout(() => {
      toast.remove();
    }, 3200);
  }

  public showBanner(title: string, subtitle: string, kind: 'nap' | 'meltdown' | 'errand'): void {
    this.cinematicTitle.textContent = title;
    this.cinematicSub.textContent = subtitle;
    this.cinematicBanner.className = `cinematic-banner ${kind}`;
    if (this.bannerTimer !== null) window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => {
      this.cinematicBanner.classList.add('hidden');
      this.bannerTimer = null;
    }, 2800);
  }

  public showGameOver(summary: GameOverSummary): void {
    if (this.bannerTimer !== null) {
      window.clearTimeout(this.bannerTimer);
      this.bannerTimer = null;
    }
    this.cinematicBanner.classList.add('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.meltdownWarning.classList.add('hidden');
    this.diaperWarning.classList.add('hidden');
    this.burpCallout.classList.add('hidden');
    this.venuePrompt.classList.add('hidden');
    this.closeModals();

    const isBlowout = summary.reason === 'diaper';
    this.gameOverCard.classList.toggle('is-blowout', isBlowout);
    this.goEyebrow.textContent = isBlowout
      ? 'CODE BROWN · DIAPER BLOWOUT · RUN OVER'
      : '4★ BABY MELTDOWN · RUN OVER';
    this.goTitle.textContent = isBlowout ? 'BLOWOUT!' : 'MELTDOWN';

    const hoodName = NEIGHBORHOOD_BY_ID[summary.neighborhood]?.name ?? summary.neighborhood;
    const gearName = GEAR_BY_ID[summary.gearId]?.name ?? summary.gearId;
    this.goSubtitle.textContent = `${hoodName} · ${gearName}`;
    this.goRunScore.textContent = summary.score.toLocaleString();
    this.goHighScore.textContent = summary.personalBest.toLocaleString();
    this.goBestBadge.classList.toggle('hidden', !summary.isNewPersonalBest);

    const standing = computeRelativeStanding(summary);
    this.goRankPill.textContent = `RANK #${standing.rank} OF ${standing.totalPlayers}`;
    this.goPercentilePill.textContent = `TOP ${standing.topPercent}%`;

    if (standing.rank === 1 && summary.personalBest > 0) {
      this.goStandingCallout.textContent = `#1 in Brooklyn — leading ${standing.othersCount} other ${standing.othersCount === 1 ? 'parent' : 'parents'}!`;
    } else if (standing.nextAhead) {
      this.goStandingCallout.textContent = `${standing.nextAhead.pointsNeeded.toLocaleString()} pts to pass #${standing.nextAhead.rank} ${standing.nextAhead.name} · Outscored ${standing.beatenCount} of ${standing.othersCount} ${standing.othersCount === 1 ? 'player' : 'players'}`;
    } else {
      this.goStandingCallout.textContent =
        'Complete errands and care for baby to climb the Brooklyn board!';
    }

    this.goRelBarFill.style.width = `${standing.selfPctOfLeader}%`;
    if (standing.avgPctOfLeader === null) {
      this.goRelAvgMark.classList.add('hidden');
      this.goRelAvgLabel.textContent = 'AVG OTHER: —';
    } else {
      this.goRelAvgMark.classList.remove('hidden');
      this.goRelAvgMark.style.left = `${standing.avgPctOfLeader}%`;
      this.goRelAvgLabel.textContent = `AVG OTHER: ${standing.averageOtherScore?.toLocaleString() ?? '—'}`;
    }
    this.goRelLeaderLabel.textContent =
      standing.leaderScore > 0
        ? `#1 ${standing.leaderName}: ${standing.leaderScore.toLocaleString()}`
        : 'LEADER: —';

    this.goStatTime.textContent = formatMmSs(summary.runDurationSec);
    this.goStatErrands.textContent = String(summary.errandsDone);
    this.goStatLists.textContent = `${summary.listsCleared} ${summary.listsCleared === 1 ? 'list' : 'lists'} cleared`;
    this.goStatVenues.textContent = String(summary.venuesVisited);
    this.goStatPlaydates.textContent = `${summary.playdatesHad} ${summary.playdatesHad === 1 ? 'playdate' : 'playdates'}`;
    const diapersCount = summary.diapersChanged ?? 0;
    this.goStatCare.textContent = String(
      summary.feedsCompleted + summary.burpsLanded + diapersCount,
    );
    this.goStatCareDetail.textContent = `${summary.feedsCompleted} ${summary.feedsCompleted === 1 ? 'feed' : 'feeds'} · ${summary.burpsLanded} ${summary.burpsLanded === 1 ? 'burp' : 'burps'} · ${diapersCount} ${diapersCount === 1 ? 'change' : 'changes'}`;
    this.goStatNaps.textContent = String(summary.napsAchieved);
    this.goStatDistance.textContent =
      summary.distanceMeters >= 1000
        ? `${(summary.distanceMeters / 1000).toFixed(2)} km`
        : `${summary.distanceMeters}m`;
    this.goStatCombo.textContent = `Peak ×${summary.peakCombo.toFixed(2)}`;
    this.goSyncStatus.textContent = summary.leaderboardSynced ? 'LIVE STANDINGS' : 'Syncing…';

    this.goLeaderboardRows.innerHTML = '';
    for (const rowItem of standing.visibleRows) {
      if (rowItem.kind === 'ellipsis') {
        const gap = document.createElement('div');
        gap.className = 'go-lb-ellipsis';
        gap.textContent = '• • •';
        this.goLeaderboardRows.appendChild(gap);
        continue;
      }
      const { rank, entry, isSelf } = rowItem;
      const row = document.createElement('div');
      row.className = isSelf ? 'lb-row is-self' : 'lb-row';
      const entryGear = GEAR_BY_ID[entry.gearId]?.shortName ?? entry.gearId;
      const entryHood = NEIGHBORHOOD_BY_ID[entry.neighborhood]?.shortName ?? entry.neighborhood;
      const spotUnit = entry.venuesVisited === 1 ? 'spot' : 'spots';
      const burpUnit = entry.burpsLanded === 1 ? 'burp' : 'burps';
      const errandUnit = entry.errandsDone === 1 ? 'errand' : 'errands';
      const errandPart =
        entry.errandsDone && entry.errandsDone > 0 ? `${entry.errandsDone} ${errandUnit} &bull; ` : '';
      const youBadge = isSelf ? '<span class="lb-you-badge">YOU</span>' : '';
      row.innerHTML = `
        <span class="lb-rank">#${rank}</span>
        <div class="lb-name">
          <strong>${escapeHtml(entry.name)}${youBadge}</strong>
          <small>${escapeHtml(entryGear)} &bull; ${escapeHtml(entryHood)}</small>
        </div>
        <span class="lb-meta">${errandPart}${entry.venuesVisited} ${spotUnit} &bull; ${entry.burpsLanded} ${burpUnit}</span>
        <span class="lb-score">${entry.score.toLocaleString()}</span>
      `;
      this.goLeaderboardRows.appendChild(row);
    }

    this.gameOverModal.classList.remove('hidden');
  }

  public getLastOpenVenue(): Venue | null {
    return this.lastVenueModalRef;
  }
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
