import './style.css';
import { GameEngine } from './game/gameEngine';
import { HudController } from './ui/hudController';

const mapContainer = document.getElementById('map-container') as HTMLElement;
const gameCanvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const radarCanvas = document.getElementById('radar-canvas') as HTMLCanvasElement;

let engine: GameEngine | null = null;
let latestHotSpotVenueId = 'wb-devocion';
let latestAngryStars = 0;
let latestNearbyRemote: string | null = null;

const hud = new HudController((name, neighborhood, gearId) => {
  if (!engine) {
    engine = new GameEngine(mapContainer, gameCanvas, radarCanvas, neighborhood, {
      onHudUpdate: (snap) => {
        latestHotSpotVenueId = snap.hotSpot.venueId;
        latestAngryStars = snap.angryStars;
        latestNearbyRemote = snap.nearbyRemoteAtVenue;
        hud.updateHud(snap);
      },
      onFeedEvent: (evt) => hud.addFeedEvent(evt),
      onToast: (text, tone) => hud.showToast(text, tone),
      onBanner: (title, sub, kind) => hud.showBanner(title, sub, kind),
      onOpenVenue: (venue) =>
        hud.openVenueModal(venue, latestHotSpotVenueId, latestAngryStars, latestNearbyRemote),
      onCloseModals: () => hud.closeModals(),
      onLeaderboard: (entries) => hud.renderLeaderboard(entries),
    });
    hud.attachEngine(engine);
  }
  engine.start(name, neighborhood, gearId);
});

// Pre-warm the real-life Brooklyn aerial map behind the splash screen for zero wait on Roll Out!
if (mapContainer && gameCanvas && radarCanvas) {
  window.addEventListener('beforeunload', () => engine?.destroy());
}
