import Phaser from 'phaser';
import {
  AERIAL_Y,
  COLORS,
  CRASH_GROUND_Y,
  GAME_HEIGHT,
  GAME_WIDTH,
  GameEvents,
  GROUND_Y,
  SKY_Y,
  SPACE_Y,
  START_X,
  UNDERGROUND_Y,
  WORLD_HEIGHT,
  WORLD_SCALE,
  clamp,
} from '../game/constants';
import { TitanController } from '../player/TitanController';
import { CollectibleSystem } from '../systems/CollectibleSystem';
import { controlSettings, type ControlAction } from '../systems/ControlSettings';
import { RUN_MILESTONES, getNextMilestone } from '../systems/RunMilestones';
import { saveSystem } from '../systems/SaveSystem';
import { soundSystem } from '../systems/SoundSystem';
import { upgradeSystem } from '../systems/UpgradeSystem';
import type {
  HudState,
  InputState,
  ObstacleEntity,
  ObstacleEntityKind,
  PlatformData,
  PlayerSnapshot,
  RunMilestone,
  RunStats,
  RunSummary,
  VirtualInput,
  WorldEntity,
} from '../types/game';
import { ChunkManager } from '../world/ChunkManager';
import { courses, finishX, type Course } from '../world/Courses';

interface Particle {
  shape: Phaser.GameObjects.Arc;
  vx: number;
  vy: number;
  life: number;
  max: number;
}

interface ParallaxLayer {
  tile: Phaser.GameObjects.TileSprite;
  scrollRatio: number;
  drift: number;
}

interface ImpactMark {
  x: number;
  y: number;
  radius: number;
  power: number;
  life: number;
  max: number;
  seed: number;
}

interface SurfaceBiome {
  title: string;
  hint: string;
  color: number;
}

type HapticGamepad = Gamepad & {
  vibrationActuator?: {
    playEffect?: (
      type: 'dual-rumble',
      params: { duration: number; startDelay?: number; strongMagnitude?: number; weakMagnitude?: number },
    ) => Promise<unknown>;
  };
};

type RunPhase = 'surface' | 'aerial' | 'falling' | 'underground' | 'recovering' | 'gameOver';

const SCRIPTED_ID_START = 100000;
const SURFACE_FALL_BOTTOM_Y = CRASH_GROUND_Y - 24;
const RECOVERY_DURATION = 1.15;
const AERIAL_ENTER_Y = SKY_Y + 150;
const AERIAL_EXIT_BOTTOM_Y = SKY_Y + 300;
const AERIAL_COOLDOWN = 2.4;
const SURFACE_BIOMES: SurfaceBiome[] = [
  { title: 'Saint-Malo', hint: 'mouettes, rafales, remparts', color: 0x65d9ff },
  { title: 'Broceliande', hint: 'brume, racines, pierres vertes', color: 0xd6a0ff },
  { title: 'Carnac', hint: 'menhirs, alignements, route haute', color: 0xffd36a },
  { title: 'Brest', hint: 'port, pluie, cables au sol', color: 0x8cfffb },
];

export class RunScene extends Phaser.Scene {
  private seed = '';
  private launchPower = 0.42;
  private launchUnstable = false;
  private chunk!: ChunkManager;
  private titan!: TitanController;
  private collect = new CollectibleSystem();
  private groundGraphics!: Phaser.GameObjects.Graphics;
  private platformGraphics!: Phaser.GameObjects.Graphics;
  private hitboxGraphics!: Phaser.GameObjects.Graphics;
  private debugText!: Phaser.GameObjects.Text;
  private hudText!: Phaser.GameObjects.Text;
  private milestoneBanner!: Phaser.GameObjects.Text;
  private flash!: Phaser.GameObjects.Rectangle;
  private zoneBackdrop!: Phaser.GameObjects.Graphics;
  private backgroundLayers: ParallaxLayer[] = [];
  private entitySprites = new Map<number, Phaser.GameObjects.Image>();
  private particles: Particle[] = [];
  private impactMarks: ImpactMark[] = [];
  private pressedKeyCodes = new Set<string>();
  private virtualDown = new Set<VirtualInput['key']>();
  private stats!: RunStats;
  private reachedMilestones = new Set<string>();
  private playerStats = upgradeSystem.getPlayerStats();
  private jumpBuffer = 0;
  private boostSoundCooldown = 0;
  private rocketVisualCooldown = 0;
  private speedWindCooldown = 0;
  private nextOverdriveCombo = 6;
  private lastCrashMessageAt = 0;
  private lastObstacleMessageAt = 0;
  private lastJumpHeld = false;
  private debugVisible = false;
  private hitboxesVisible = false;
  private ended = false;
  private paused = false;
  private phase: RunPhase = 'surface';
  private recoveryTimer = 0;
  private aerialCooldown = 0;
  private lastGamepadPauseHeld = false;
  private currentBiomeIndex = 0;
  private nextScriptedId = SCRIPTED_ID_START;
  private aerialPlatforms: PlatformData[] = [];
  private aerialEntities: WorldEntity[] = [];
  private undergroundPlatforms: PlatformData[] = [];
  private recoveryPlatforms: PlatformData[] = [];
  private undergroundEntities: WorldEntity[] = [];

  private flair = 0;
  private course?: Course;
  private barkCooldown = 0;
  private diveHeld = false;
  private barkHeld = false;
  private queuedBark = false;
  private queuedDive = false;
  private comboTime = 0;
  private flairCooldown = 0;

  constructor() {
    super('RunScene');
  }

  init(data: { seed?: string; launchPower?: number; launchUnstable?: boolean }): void {
    this.seed = data.seed || this.makeSeed();
    this.launchPower = clamp(data.launchPower ?? 0.42, 0, 1);
    this.launchUnstable = data.launchUnstable === true;
  }

  create(): void {
    this.playerStats = upgradeSystem.getPlayerStats();
    this.stats = this.createStats();
    this.course = courses[this.stats.courseIndex];
    this.barkCooldown = 0;
    this.diveHeld = false;
    this.barkHeld = false;
    this.queuedBark = false;
    this.queuedDive = false;
    this.comboTime = 0;
    this.flairCooldown = 0;
    this.flair = 0;
    this.jumpBuffer = 0;
    this.reachedMilestones.clear();
    this.lastCrashMessageAt = 0;
    this.lastObstacleMessageAt = 0;
    this.rocketVisualCooldown = 0;
    this.speedWindCooldown = 0;
    this.nextOverdriveCombo = 6;
    this.lastJumpHeld = false;
    this.ended = false;
    this.paused = false;
    this.phase = 'surface';
    this.recoveryTimer = 0;
    this.aerialCooldown = 0;
    this.lastGamepadPauseHeld = false;
    this.currentBiomeIndex = this.getBiomeIndex(START_X);
    this.nextScriptedId = SCRIPTED_ID_START;
    this.aerialPlatforms = [];
    this.aerialEntities = [];
    this.undergroundPlatforms = [];
    this.recoveryPlatforms = [];
    this.undergroundEntities = [];
    this.particles = [];
    this.impactMarks = [];
    this.entitySprites.clear();
    this.pressedKeyCodes.clear();
    this.virtualDown.clear();
    this.chunk = new ChunkManager(this.seed, this.course);

    this.collect.createTextures(this);
    this.drawBackground();

    this.groundGraphics = this.add.graphics().setDepth(5);
    this.platformGraphics = this.add.graphics().setDepth(8);
    this.hitboxGraphics = this.add.graphics().setDepth(80).setVisible(false);
    this.debugText = this.add
      .text(14, 112, '', {
        color: COLORS.text,
        backgroundColor: 'rgba(4,14,8,.78)',
        fontFamily: 'Consolas, monospace',
        fontSize: '14px',
        lineSpacing: 3,
        padding: { x: 10, y: 8 },
      })
      .setScrollFactor(0)
      .setDepth(100)
      .setVisible(false);
    this.hudText = this.add
      .text(GAME_WIDTH - 46, 92, '', {
        align: 'right',
        color: COLORS.text,
        fontFamily: 'system-ui, sans-serif',
        fontSize: '40px',
        fontStyle: '900',
      })
      .setOrigin(1, 0)
      .setScrollFactor(0)
      .setDepth(60);
    this.milestoneBanner = this.add
      .text(GAME_WIDTH / 2, 185, '', {
        align: 'center',
        color: COLORS.text,
        backgroundColor: 'rgba(4,14,8,.84)',
        fontFamily: 'system-ui, sans-serif',
        fontSize: '34px',
        fontStyle: '900',
        lineSpacing: 4,
        padding: { x: 18, y: 12 },
      })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(75)
      .setAlpha(0);
    this.flash = this.add.rectangle(0, 0, GAME_WIDTH, GAME_HEIGHT, 0xff503c, 0).setOrigin(0).setScrollFactor(0).setDepth(90);

    this.titan = new TitanController(this, this.playerStats);
    this.titan.applyChargedLaunch(this.launchPower, this.launchUnstable);
    soundSystem.launch(this.launchPower);
    this.cameras.main.setBounds(0, 0, Number.MAX_SAFE_INTEGER, WORLD_HEIGHT);
    this.bindInput();
    this.syncEntitySprites(0);
    this.drawPlatforms();
    this.emitHud();
    this.game.events.emit(GameEvents.RunStarted);
    this.game.events.emit(GameEvents.Message, {
      title: this.launchPower >= 0.95 ? 'Départ parfait !' : this.launchUnstable ? 'Départ instable' : this.course?.name ?? 'Mode infini',
      body: this.course?.hint ?? 'Enchaîne les prises. Attrape le boost cyan pour remonter du souterrain.',
    });
  }

  update(_: number, deltaMs: number): void {
    const dt = Math.min(0.033, deltaMs / 1000);

    if (this.ended) {
      this.updateCamera(dt);
      this.updateBackground();
      this.updateParticles(dt);
      this.updateImpactMarks(dt);
      this.drawPlatforms();
      this.updateDebug();
      return;
    }

    this.updateGamepadPauseEdge();
    if (this.paused) {
      this.updateCamera(dt);
      this.updateBackground();
      this.updateHudText();
      this.updateDebug();
      this.emitHud();
      return;
    }

    this.stats.elapsed += dt;
    this.comboTime = Math.max(0, this.comboTime - dt);
    this.flairCooldown = Math.max(0, this.flairCooldown - dt);
    if (this.comboTime === 0 && this.stats.combo > 0) this.breakCombo();
    this.barkCooldown = Math.max(0, this.barkCooldown - dt);
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    this.boostSoundCooldown = Math.max(0, this.boostSoundCooldown - dt);
    this.rocketVisualCooldown = Math.max(0, this.rocketVisualCooldown - dt);
    this.speedWindCooldown = Math.max(0, this.speedWindCooldown - dt);
    this.aerialCooldown = Math.max(0, this.aerialCooldown - dt);
    this.updateRecoveryTimer(dt);
    this.chunk.ensure(this.cameras.main.scrollX, GAME_WIDTH);

    const input = this.getInputState();
    const dive = this.queuedDive || (input.dive && !this.diveHeld);
    this.diveHeld = input.dive;
    input.dive = dive;
    if (this.queuedBark || (input.bark && !this.barkHeld)) this.useBark();
    this.queuedBark = false;
    this.queuedDive = false;
    this.barkHeld = input.bark;
    this.updateJumpInputEdges(input.jumpHeld);
    const beforeJump = this.titan.getSnapshot();
    if (this.jumpBuffer > 0 && this.titan.tryJump()) {
      this.jumpBuffer = 0;
      if (!input.jumpHeld) this.titan.releaseJump();
      this.stats.jumps += 1;
      const snap = this.titan.getSnapshot();
      soundSystem.jump(!beforeJump.grounded && beforeJump.coyote <= 0);
      this.spawnBurst(snap.x, snap.y + snap.h * 0.68, 14, 0x62ff52);
    }

    const result = this.titan.update(dt, input, this.getActivePlatforms());
    let snap = this.titan.getSnapshot();
    if (result.landed) {
      this.stats.landed += 1;
      this.handleLandingImpact(snap, result.impactSpeed);
    }

    if (result.perfect) {
      this.stats.perfects++;
      this.stats.bonusBones += 12;
      this.titan.awardRunReward(35, 120);
      this.addCombo(2, snap.x, snap.y);
      this.showPhaseBanner('Plongée parfaite', '+12 os · +35 % de rocket', 0xffd36a);
      soundSystem.milestone();
      this.spawnBurst(snap.x, snap.y + snap.h, 26, 0xffd36a);
    }
    if (result.spring) {
      soundSystem.bounce();
      this.spawnBurst(snap.x, snap.y + snap.h, 20, 0xff69c8);
    }
    if (result.bounceUsed) {
      soundSystem.bounce();
      this.spawnBurst(snap.x, snap.y + snap.h, 18, 0x8cfffb);
    }
    if (result.boostPad) {
      if (this.boostSoundCooldown <= 0) {
        soundSystem.boost();
        this.pulseHaptics(55, 0.18, 0.38);
        this.boostSoundCooldown = 0.22;
      }
      this.spawnBurst(snap.x, snap.y + snap.h, 9, 0x62ff52);
    }
    if (result.rocketUsed) {
      this.spawnRocketTrail(snap.x, snap.y + snap.h * 0.5, snap.vx >= 0 ? 1 : -1);
    } else if (this.shouldSpawnSpeedWind(snap, result.boostPad)) {
      this.spawnSpeedWind(snap.x, snap.y + snap.h * 0.48, snap.vx >= 0 ? 1 : -1, result.boostPad);
    }

    this.flair = Math.max(0, this.flair - dt);
    if (this.flair > 0) {
      this.collect.attractBones(this.titan.getCollisionCircle(), this.getActiveEntities(), dt);
    }
    this.handleEntities();
    this.updateStats();
    this.handleBiomeTransitions();
    this.handleMilestones();
    this.updateCamera(dt);
    this.updateBackground();
    this.updateParticles(dt);
    this.updateImpactMarks(dt);
    this.syncEntitySprites(this.stats.elapsed);
    this.drawPlatforms();
    this.updateHudText();
    this.updateDebug();
    this.emitHud();
    this.updateRunPhase();
    if (this.course && this.phase !== 'falling' && this.phase !== 'underground' &&
        this.titan.getSnapshot().x >= finishX(this.course)) {
      this.finishRun('finish');
    }
  }

  private bindInput(): void {
    const keyboard = this.input.keyboard;
    if (!keyboard) {
      return;
    }

    keyboard.addCapture([
      Phaser.Input.Keyboard.KeyCodes.SPACE,
      Phaser.Input.Keyboard.KeyCodes.DOWN,
      Phaser.Input.Keyboard.KeyCodes.LEFT,
      Phaser.Input.Keyboard.KeyCodes.RIGHT,
      Phaser.Input.Keyboard.KeyCodes.SHIFT,
      Phaser.Input.Keyboard.KeyCodes.P,
      Phaser.Input.Keyboard.KeyCodes.ESC,
      Phaser.Input.Keyboard.KeyCodes.F3,
      Phaser.Input.Keyboard.KeyCodes.F5,
      Phaser.Input.Keyboard.KeyCodes.H,
    ]);

    keyboard.on('keydown', this.handleKeyDown, this);
    keyboard.on('keyup', this.handleKeyUp, this);

    this.game.events.on(GameEvents.VirtualInput, this.handleVirtualInput, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      keyboard.clearCaptures();
      keyboard.off('keydown', this.handleKeyDown, this);
      keyboard.off('keyup', this.handleKeyUp, this);
      this.game.events.off(GameEvents.VirtualInput, this.handleVirtualInput, this);
    });
  }

  private handleKeyDown(event: KeyboardEvent): void {
    const wasDown = this.pressedKeyCodes.has(event.code);
    if (!wasDown && !this.paused && controlSettings.matches('bark', event.code)) this.queuedBark = true;
    if (!wasDown && !this.paused && controlSettings.matches('dive', event.code)) this.queuedDive = true;
    if (this.paused && !controlSettings.matches('pause', event.code) && !controlSettings.matches('restart', event.code)) return;
    this.pressedKeyCodes.add(event.code);

    if (!this.paused && controlSettings.matches('jump', event.code)) {
      event.preventDefault();
      if (!wasDown) {
        this.jumpBuffer = 0.13;
      }
      return;
    }

    if (controlSettings.matches('restart', event.code)) {
      event.preventDefault();
      if (!wasDown) {
        this.restartRun(this.seed);
      }
      return;
    }

    if (controlSettings.matches('pause', event.code)) {
      event.preventDefault();
      if (!wasDown) {
        this.togglePause();
      }
      return;
    }

    if (event.code === 'F3') {
      event.preventDefault();
      this.debugVisible = !this.debugVisible;
      this.debugText.setVisible(this.debugVisible);
    } else if (event.code === 'F5') {
      event.preventDefault();
      this.restartRun(this.makeSeed());
    } else if (event.code === 'KeyH') {
      event.preventDefault();
      this.hitboxesVisible = !this.hitboxesVisible;
      this.hitboxGraphics.setVisible(this.hitboxesVisible);
    }
  }

  private handleKeyUp(event: KeyboardEvent): void {
    this.pressedKeyCodes.delete(event.code);
  }

  private handleVirtualInput(input: VirtualInput): void {
    if (input.key === 'pause') {
      if (input.down) {
        this.togglePause();
      }
      return;
    }

    if (this.paused && input.down && input.key !== 'r') return;
    if (input.down) {
      this.virtualDown.add(input.key);
      if (input.key === 'dive') this.queuedDive = true;
      if (input.key === 'bark') this.queuedBark = true;
      if (input.key === 'space') {
        this.jumpBuffer = 0.13;
      } else if (input.key === 'r') {
        this.restartRun(this.seed);
      }
      return;
    }

    this.virtualDown.delete(input.key);
  }

  private getInputState(): InputState {
    const gamepad = this.getGamepadInput();
    return {
      left: this.isActionDown('left') || this.virtualDown.has('a') || gamepad.left,
      right: this.isActionDown('right') || this.virtualDown.has('d') || gamepad.right,
      rocket: this.isActionDown('rocket') || this.virtualDown.has('shift') || gamepad.rocket,
      jumpHeld: this.isActionDown('jump') || this.virtualDown.has('space') || gamepad.jumpHeld,
      dive: this.isActionDown('dive') || this.virtualDown.has('dive') || gamepad.dive,
      bark: this.isActionDown('bark') || this.virtualDown.has('bark') || gamepad.bark,
    };
  }

  private isActionDown(action: ControlAction): boolean {
    for (const code of this.pressedKeyCodes) {
      if (controlSettings.matches(action, code)) {
        return true;
      }
    }

    return false;
  }

  private getGamepadInput(): InputState {
    const pads = navigator.getGamepads?.() || [];
    const pad = Array.from(pads).find((candidate): candidate is Gamepad => Boolean(candidate));
    if (!pad) {
      return { left: false, right: false, rocket: false, jumpHeld: false, dive: false, bark: false };
    }

    const axisX = pad.axes[0] ?? 0;
    return {
      left: axisX < -0.34 || Boolean(pad.buttons[14]?.pressed),
      right: axisX > 0.34 || Boolean(pad.buttons[15]?.pressed),
      rocket: Boolean(pad.buttons[5]?.pressed || pad.buttons[7]?.pressed),
      jumpHeld: Boolean(pad.buttons[0]?.pressed || pad.buttons[1]?.pressed),
      dive: Boolean(pad.buttons[13]?.pressed || pad.axes[1] > 0.6),
      bark: Boolean(pad.buttons[2]?.pressed),
    };
  }

  private updateGamepadPauseEdge(): void {
    const pads = navigator.getGamepads?.() || [];
    const pad = Array.from(pads).find((candidate): candidate is Gamepad => Boolean(candidate));
    const pauseHeld = Boolean(pad?.buttons[9]?.pressed || pad?.buttons[8]?.pressed);
    if (pauseHeld && !this.lastGamepadPauseHeld) {
      this.togglePause();
    }
    this.lastGamepadPauseHeld = pauseHeld;
  }

  private togglePause(): void {
    if (this.ended || this.phase === 'gameOver') {
      return;
    }

    this.paused = !this.paused;
    this.game.events.emit(GameEvents.PauseChanged, this.paused);
    this.titan.sprite.anims.timeScale = this.paused ? 0 : 1;
    this.pulseHaptics(this.paused ? 38 : 52, this.paused ? 0.12 : 0.18, this.paused ? 0.24 : 0.34);
    this.game.events.emit(GameEvents.Message, {
      title: this.paused ? 'Pause' : 'Reprise',
      body: this.paused ? 'Appuie sur Pause ou Start pour reprendre.' : 'Titan repart sur la piste.',
    });
  }

  private pulseHaptics(duration: number, strongMagnitude: number, weakMagnitude: number): void {
    const pads = navigator.getGamepads?.() || [];
    for (const pad of pads) {
      const actuator = (pad as HapticGamepad | null)?.vibrationActuator;
      void actuator?.playEffect?.('dual-rumble', {
        duration,
        startDelay: 0,
        strongMagnitude,
        weakMagnitude,
      });
    }

    if (window.navigator.vibrate && duration >= 75) {
      window.navigator.vibrate(Math.min(80, duration));
    }
  }

  private updateJumpInputEdges(jumpHeld: boolean): void {
    if (jumpHeld && !this.lastJumpHeld) {
      this.jumpBuffer = 0.13;
    } else if (!jumpHeld && this.lastJumpHeld) {
      this.titan.releaseJump();
    }

    this.lastJumpHeld = jumpHeld;
  }

  private getActivePlatforms(): PlatformData[] {
    return [...this.chunk.platforms, ...this.aerialPlatforms, ...this.undergroundPlatforms, ...this.recoveryPlatforms];
  }

  private getActiveEntities(): WorldEntity[] {
    return [...this.chunk.entities, ...this.aerialEntities, ...this.undergroundEntities];
  }

  private useBark(): void {
    if (this.barkCooldown > 0 || !this.titan.spendBarkFuel()) return;
    this.barkCooldown = 1.25;
    const { x, y } = this.titan.getCollisionCircle();
    soundSystem.bark();
    const wave = this.add.ellipse(x + 105, y, 120, 100).setStrokeStyle(8, 0x75f5ff).setDepth(25);
    this.tweens.add({
      targets: wave, x: x + 290, scaleX: 4.8, scaleY: 3.8, alpha: 0,
      duration: 280, onComplete: () => wave.destroy(),
    });
    for (const entity of this.getActiveEntities()) {
      if (entity.hit || !this.collect.isObstacle(entity)) continue;
      if (entity.x < x - 30 || entity.x > x + 580 || Math.abs(this.collect.positionY(entity, this.stats.elapsed) - y) > 190) continue;
      entity.hit = true;
      this.stats.dodges++;
      this.stats.bonusBones += 6;
      this.addCombo(1, entity.x, entity.y);
      this.spawnObstacleImpact(entity, 0x75f5ff);
      this.showPhaseBanner('Passage dégagé', '+6 os · combo +1');
    }
  }

  private handleEntities(): void {
    const time = this.stats.elapsed;
    const player = this.titan.getCollisionCircle();

    for (const entity of this.collect.findCollected(player, this.getActiveEntities(), time)) {
      entity.hit = true;

      if (entity.type === 'undergroundBoost') {
        this.collectUndergroundBoost(entity);
        continue;
      }

      this.addCombo(1, entity.x, entity.y);
      const comboBonus = Math.min(5, Math.floor(this.stats.combo / 4));
      const earnedBones = entity.value + comboBonus;
      this.titan.collectBone(earnedBones);
      this.stats.pickups += 1;
      this.stats.bonusBones += earnedBones;
      soundSystem.collect();
      this.spawnBurst(entity.x, entity.y, 14 + comboBonus * 2, comboBonus > 0 ? 0xffd36a : 0x62ff52);
      if (comboBonus > 0 && this.stats.combo % 4 === 0) {
        this.game.events.emit(GameEvents.Message, {
          title: `Combo x${this.stats.combo}`,
          body: `Bonus serie : +${comboBonus} os sur chaque ramassage.`,
        });
      }
    }

    for (const entity of this.collect.findObstacleHits(player, this.getActiveEntities(), time)) {
      entity.hit = true;
      if (!this.titan.hitObstacle(entity.type)) {
        continue;
      }

      this.breakCombo();
      soundSystem.hit();
      this.pulseHaptics(entity.type === 'menhir' ? 120 : 75, entity.type === 'menhir' ? 0.48 : 0.26, 0.58);
      const feedback = this.getObstacleFeedback(entity.type);
      this.spawnObstacleImpact(entity, feedback.color);
      this.cameras.main.shake(95, entity.type === 'menhir' ? 0.004 : 0.0025);

      if (this.time.now - this.lastObstacleMessageAt > 1550) {
        this.lastObstacleMessageAt = this.time.now;
        this.game.events.emit(GameEvents.Message, {
          title: feedback.title,
          body: feedback.body,
        });
      }
    }

  }

  private getObstacleFeedback(type: ObstacleEntityKind): { title: string; body: string; color: number } {
    switch (type) {
      case 'seagull':
        return {
          title: 'Mouette !',
          body: 'Obstacle haut : saute plus bas ou booste apres le passage pour garder la ligne.',
          color: 0xf0fff4,
        };
      case 'cable':
        return {
          title: 'Cable au sol',
          body: 'Le cable casse la combo et grignote la rocket. Repere les silhouettes sombres sur la piste.',
          color: 0xffd36a,
        };
      case 'granny':
        return {
          title: 'Mamie calin',
          body: 'Titan est ralenti par une tentative de caresse. Reste haut sur les prochaines plateformes.',
          color: 0xd6a0ff,
        };
      case 'menhir':
        return {
          title: 'Menhir frontal',
          body: 'Gros choc : la prochaine fois, saute tard ou passe au-dessus de la pierre.',
          color: 0xbec8c4,
        };
      case 'gust':
      default:
        return {
          title: 'Rafale de mer',
          body: 'La rafale pousse Titan et casse la combo. Corrige avec une petite rocket.',
          color: 0x8cfffb,
        };
    }
  }

  private updateRecoveryTimer(dt: number): void {
    if (this.phase !== 'recovering') {
      return;
    }

    this.recoveryTimer = Math.max(0, this.recoveryTimer - dt);
    if (this.recoveryTimer <= 0) {
      this.phase = 'surface';
    }
  }

  private updateRunPhase(): void {
    const snap = this.titan.getSnapshot();

    if (this.phase === 'surface' && this.shouldEnterAerial(snap)) {
      this.enterAerial(snap);
      return;
    }

    if (this.phase === 'aerial') {
      if (snap.y + snap.h > AERIAL_EXIT_BOTTOM_Y || this.isPastAerialRoute(snap)) {
        this.exitAerial(snap);
      }
      return;
    }

    if (this.phase === 'surface' && snap.y + snap.h > SURFACE_FALL_BOTTOM_Y) {
      this.startUndergroundFall(snap);
      return;
    }

    if (this.phase === 'falling') {
      if (snap.grounded && snap.y + snap.h > GROUND_Y + 340) {
        this.finishUndergroundLanding(snap);
        return;
      }

      if (this.titan.isDead()) {
        this.finishRun();
      }
      return;
    }

    if (this.phase === 'underground' && this.titan.isDead()) {
      this.finishRun();
    }
  }

  private shouldEnterAerial(snap: PlayerSnapshot): boolean {
    return this.aerialCooldown <= 0 && snap.y < AERIAL_ENTER_Y && snap.vy < 260 && snap.x > START_X + 520;
  }

  private enterAerial(snap: PlayerSnapshot): void {
    this.phase = 'aerial';
    this.aerialCooldown = AERIAL_COOLDOWN;
    const startX = Math.max(START_X + 720, snap.x - 160);
    this.aerialPlatforms = this.createAerialRoute(startX);
    this.aerialEntities = this.createAerialCollectibles(this.aerialPlatforms);
    const entry = this.aerialPlatforms[0];
    const entryX = clamp(snap.x + 80, entry.x + 96, entry.x + entry.w - 96);

    this.titan.placeOnPlatform(entryX, entry.y, Math.max(snap.vx + 180, this.playerStats.topSpeed + 80), 85, 0.85, 260);
    const placed = this.titan.getSnapshot();
    this.spawnAerialEntry(placed.x, placed.y + placed.h * 0.52);
    soundSystem.milestone();
    this.cameras.main.flash(180, 96, 180, 255, false);
    this.game.events.emit(GameEvents.Message, {
      title: 'Voie aerienne',
      body: 'Titan accroche la route espace : plateformes fines, os hauts et retour surface si tu rates la ligne.',
    });
    this.showPhaseBanner('Voie aerienne', 'Route espace au-dessus de la piste');
  }

  private exitAerial(snap: PlayerSnapshot): void {
    this.phase = 'surface';
    this.aerialCooldown = AERIAL_COOLDOWN;
    this.aerialPlatforms = [];
    this.aerialEntities = [];
    this.spawnBurst(snap.x, snap.y + snap.h * 0.55, 18, 0x8cfffb);
    this.game.events.emit(GameEvents.Message, {
      title: 'Retour surface',
      body: 'La route aerienne se termine : reprends les sauts et garde la rocket pour la piste haute.',
    });
  }

  private isPastAerialRoute(snap: PlayerSnapshot): boolean {
    const last = this.aerialPlatforms[this.aerialPlatforms.length - 1];
    return Boolean(last && snap.x > last.x + last.w - 80);
  }

  private startUndergroundFall(snap: PlayerSnapshot): void {
    this.breakCombo();
    this.phase = 'falling';
    this.recoveryTimer = 0;
    this.aerialPlatforms = [];
    this.aerialEntities = [];
    const startX = Math.max(START_X + 420, snap.x - 460);
    this.undergroundPlatforms = this.createUndergroundRoute(startX);
    this.undergroundEntities = this.createUndergroundCollectibles(this.undergroundPlatforms);
    this.recoveryPlatforms = [];
    this.spawnFallShaft(snap.x, CRASH_GROUND_Y + 12);
    this.spawnBurst(snap.x, snap.y + snap.h, 24, 0x8cfffb);
    soundSystem.land(0.82);
    this.cameras.main.shake(240, 0.008);
    this.cameras.main.flash(240, 20, 8, 36, false);
    this.game.events.emit(GameEvents.Message, {
      title: 'Chute vers le souterrain',
      body: 'Titan perce la piste : garde le controle pendant la descente, le tunnel de rattrapage arrive dessous.',
    });
    this.showPhaseBanner('Chute souterraine', 'Atterrissage dans le tunnel');
  }

  private finishUndergroundLanding(snap: PlayerSnapshot): void {
    this.phase = 'underground';
    this.spawnUndergroundTransition(snap.x, snap.y + snap.h);
    this.spawnBurst(snap.x, snap.y + snap.h * 0.54, 30, 0x8cfffb);
    this.cameras.main.shake(150, 0.005);
    this.game.events.emit(GameEvents.Message, {
      title: 'Souterrain de rattrapage',
      body: 'Seconde chance : reste sur les tunnels et attrape le boost cyan pour remonter sur la piste haute.',
    });
    this.showPhaseBanner('Souterrain de rattrapage', 'Boost cyan = remontee surface');
  }

  private collectUndergroundBoost(entity: WorldEntity): void {
    if (this.phase !== 'underground') {
      return;
    }

    const snap = this.titan.getSnapshot();
    this.stats.bonusBones += 18;
    this.addCombo(2, entity.x, entity.y);
    this.spawnBurst(entity.x, entity.y, 42, 0x8cfffb);
    this.spawnBoostTunnel(entity.x, entity.y);
    soundSystem.overdrive();
    this.pulseHaptics(150, 0.36, 0.82);

    const recovery = this.createRecoveryPlatform(snap.x + 420);
    this.recoveryPlatforms = [recovery];
    this.phase = 'recovering';
    this.recoveryTimer = RECOVERY_DURATION;
    this.undergroundPlatforms = this.undergroundPlatforms.filter((platform) => platform.x + platform.w > snap.x - 260);
    this.undergroundEntities = [];
    this.titan.placeOnPlatform(recovery.x + 140, recovery.y, Math.max(snap.vx + 360, this.playerStats.topSpeed + 180), 100, 1.25, 520);
    const placed = this.titan.getSnapshot();

    this.spawnBurst(placed.x, placed.y + placed.h, 34, 0xffd36a);
    this.cameras.main.shake(160, 0.004);
    this.cameras.main.flash(180, 140, 255, 251, false);
    this.game.events.emit(GameEvents.Message, {
      title: 'Remontee surface !',
      body: '+18 os, rocket pleine et vitesse bonus. La chute est sauvee, reprends la piste haute.',
    });
    this.showPhaseBanner('Remontee surface', 'Rocket pleine + vitesse bonus');
  }

  private createAerialRoute(startX: number): PlatformData[] {
    const widths = [560, 430, 470, 360, 520, 640];
    const gaps = [150, 172, 145, 166, 150];
    const platforms: PlatformData[] = [];
    let x = startX;

    for (let i = 0; i < widths.length; i += 1) {
      const y = clamp(AERIAL_Y + Math.sin((startX + i * 113) * 0.012) * 34 + (i % 2) * 38, SPACE_Y + 96, SKY_Y - 88);
      platforms.push({
        id: this.nextScriptedId,
        x,
        y,
        w: widths[i],
        h: i === widths.length - 1 ? 28 : 24,
        kind: 'aerial',
      });
      this.nextScriptedId += 1;
      x += widths[i] + (gaps[i] ?? 0);
    }

    return platforms;
  }

  private createAerialCollectibles(platforms: PlatformData[]): WorldEntity[] {
    const entities: WorldEntity[] = [];
    for (let i = 0; i < platforms.length; i += 1) {
      const platform = platforms[i];
      entities.push({
        id: this.nextScriptedId,
        type: 'bone',
        x: platform.x + platform.w * (i % 2 === 0 ? 0.42 : 0.62),
        y: platform.y - 76 - (i % 3) * 18,
        r: 18,
        value: 6,
        hit: false,
        grazed: false,
        bob: i * 0.72,
      });
      this.nextScriptedId += 1;
    }

    return entities;
  }

  private createUndergroundRoute(startX: number): PlatformData[] {
    const widths = [1500, 420, 360, 455, 390, 520];
    const gaps = [120, 142, 132, 156, 126];
    const platforms: PlatformData[] = [];
    let x = startX;

    for (let i = 0; i < widths.length; i += 1) {
      const y = clamp(UNDERGROUND_Y - 18 - (i % 3) * 34 + Math.sin((startX + i * 91) * 0.01) * 18, GROUND_Y + 54, UNDERGROUND_Y + 10);
      platforms.push({
        id: this.nextScriptedId,
        x,
        y,
        w: widths[i],
        h: i === 0 ? 46 : 34 + (i % 2) * 8,
        kind: 'underground',
      });
      this.nextScriptedId += 1;
      x += widths[i] + (gaps[i] ?? 0);
    }

    return platforms;
  }

  private createUndergroundCollectibles(platforms: PlatformData[]): WorldEntity[] {
    const entities: WorldEntity[] = [];
    for (let i = 1; i < platforms.length - 1; i += 1) {
      const platform = platforms[i];
      entities.push({
        id: this.nextScriptedId,
        type: 'bone',
        x: platform.x + platform.w * 0.36,
        y: platform.y - 58,
        r: 18,
        value: 4,
        hit: false,
        grazed: false,
        bob: i * 0.8,
      });
      this.nextScriptedId += 1;
    }

    const boostPlatform = platforms[platforms.length - 1];
    entities.push({
      id: this.nextScriptedId,
      type: 'undergroundBoost',
      x: boostPlatform.x + boostPlatform.w * 0.62,
      y: boostPlatform.y - 86,
      r: 30,
      value: 0,
      hit: false,
      grazed: false,
      bob: 4.8,
    });
    this.nextScriptedId += 1;

    return entities;
  }

  private createRecoveryPlatform(x: number): PlatformData {
    const platform: PlatformData = {
      id: this.nextScriptedId,
      x,
      y: GROUND_Y - 118,
      w: 980,
      h: 34,
      kind: 'recovery',
    };
    this.nextScriptedId += 1;
    return platform;
  }

  private breakCombo(): void {
    this.stats.combo = 0;
    this.nextOverdriveCombo = 6;
    this.flair = 0;
    this.flairCooldown = 0;
    this.comboTime = 0;
  }

  private addCombo(amount: number, x: number, y: number): void {
    this.comboTime = 2.2;
    this.stats.combo += amount;
    this.stats.bestCombo = Math.max(this.stats.bestCombo, this.stats.combo);
    if (this.flairCooldown === 0 && this.stats.combo % 4 < amount) {
      this.flair = 1.5;
      this.flairCooldown = 4;
      this.spawnBurst(x, y, 24, 0x75f5ff);
    }
    this.checkComboOverdrive(x, y);
  }

  private checkComboOverdrive(x: number, y: number): void {
    if (this.stats.combo < this.nextOverdriveCombo) {
      return;
    }

    const threshold = this.nextOverdriveCombo;
    this.nextOverdriveCombo += 6;
    this.stats.overdrives += 1;
    const rewardBones = 6 + Math.min(12, Math.floor(threshold / 3));
    this.stats.bonusBones += rewardBones;
    this.titan.awardRunReward(10, Math.min(420, 260 + threshold * 8));
    soundSystem.overdrive();
    this.pulseHaptics(95, 0.2, 0.55);
    this.spawnBurst(x, y, 30, 0xffd36a);
    this.cameras.main.shake(90, 0.003);
    this.game.events.emit(GameEvents.Message, {
      title: `Overdrive combo x${threshold}`,
      body: `+${rewardBones} os, rocket rechargee et vitesse bonus. Continue la chaine.`,
    });
  }

  private updateStats(): void {
    const snap = this.titan.getSnapshot();
    // Bank the distance covered below the track only after a successful recovery.
    if (this.phase !== 'falling' && this.phase !== 'underground') {
      const end = this.course ? (finishX(this.course) - START_X) * WORLD_SCALE : Infinity;
      this.stats.distance = Math.min(end, this.titan.getDistanceMeters());
    }
    this.stats.maxSpeed = Math.max(this.stats.maxSpeed, Math.abs(snap.vx));
  }

  private handleBiomeTransitions(): void {
    if (this.phase !== 'surface' && this.phase !== 'recovering') {
      return;
    }

    const index = this.getBiomeIndex(this.titan.getSnapshot().x);
    if (index === this.currentBiomeIndex) {
      return;
    }

    this.currentBiomeIndex = index;
    const biome = this.getSurfaceBiome();
    this.showPhaseBanner(biome.title, biome.hint, biome.color);
    this.game.events.emit(GameEvents.Message, {
      title: biome.title,
      body: `Nouveau rythme de biome : ${biome.hint}.`,
    });
  }

  private handleMilestones(): void {
    if (this.course) return;
    if (this.phase !== 'surface' && this.phase !== 'recovering') {
      return;
    }

    for (const milestone of RUN_MILESTONES) {
      if (this.reachedMilestones.has(milestone.id) || this.stats.distance < milestone.distance) {
        continue;
      }

      this.triggerMilestone(milestone);
    }
  }

  private triggerMilestone(milestone: RunMilestone): void {
    this.reachedMilestones.add(milestone.id);
    this.stats.milestonesReached.push(milestone.id);
    this.stats.storyEvents += 1;
    this.stats.bonusBones += milestone.rewardBones;
    const snap = this.titan.getSnapshot();
    this.addCombo(2, snap.x, snap.y + snap.h * 0.45);
    this.stats.bestMilestone = milestone.badge || milestone.title;

    this.titan.awardRunReward(milestone.rocketPercent, milestone.speedBoost);
    soundSystem.milestone();
    this.pulseHaptics(70, 0.16, 0.42);
    this.spawnBurst(snap.x, snap.y + snap.h * 0.45, 28, milestone.color);
    this.spawnBurst(this.getMilestoneWorldX(milestone), Math.max(80, snap.y), 20, milestone.color);
    this.cameras.main.flash(180, 255, 255, 255, false);
    this.game.events.emit(GameEvents.Message, {
      title: `${milestone.title} +${milestone.rewardBones} os`,
      body: milestone.body,
    });
    this.showMilestoneBanner(milestone);
  }

  private showMilestoneBanner(milestone: RunMilestone): void {
    this.milestoneBanner.setText(`${milestone.title}\n+${milestone.rewardBones} os  •  rocket +${milestone.rocketPercent}%`);
    this.milestoneBanner.setTint(milestone.color);
    this.milestoneBanner.setAlpha(0);
    this.milestoneBanner.setScale(0.92);
    this.tweens.killTweensOf(this.milestoneBanner);
    this.tweens.add({
      targets: this.milestoneBanner,
      alpha: 1,
      scale: 1,
      duration: 150,
      ease: 'Back.Out',
      yoyo: true,
      hold: 1300,
    });
  }

  private showPhaseBanner(title: string, body: string, tint = this.paused ? 0xffd36a : 0x8cfffb): void {
    this.milestoneBanner.setText(`${title}\n${body}`);
    this.milestoneBanner.setTint(tint);
    this.milestoneBanner.setAlpha(0);
    this.milestoneBanner.setScale(0.92);
    this.tweens.killTweensOf(this.milestoneBanner);
    this.tweens.add({
      targets: this.milestoneBanner,
      alpha: 1,
      scale: 1,
      duration: 150,
      ease: 'Back.Out',
      yoyo: true,
      hold: 1500,
    });
  }

  private getMilestoneWorldX(milestone: RunMilestone): number {
    return START_X + milestone.distance / WORLD_SCALE;
  }

  private updateCamera(dt: number): void {
    const snap = this.titan.getSnapshot();
    const anticipation = clamp(snap.vx * 0.12, -70, 160);
    const target = Math.max(0, snap.x - GAME_WIDTH * 0.34 + anticipation);
    const next = this.cameras.main.scrollX + (target - this.cameras.main.scrollX) * Math.min(1, dt * 7);
    const undergroundScrollY = Math.max(0, UNDERGROUND_Y - GROUND_Y);
    const targetY =
      this.phase === 'falling'
        ? clamp(snap.y - GAME_HEIGHT * 0.48, 0, undergroundScrollY)
        : this.phase === 'underground'
          ? undergroundScrollY
          : 0;
    const nextY = this.cameras.main.scrollY + (targetY - this.cameras.main.scrollY) * Math.min(1, dt * 5.8);
    this.cameras.main.setScroll(next, nextY);
  }

  private drawBackground(): void {
    this.createBackgroundTextures();
    this.add.rectangle(0, 0, GAME_WIDTH, GAME_HEIGHT, 0x07150d).setOrigin(0).setScrollFactor(0).setDepth(-30);
    this.add.tileSprite(0, 0, GAME_WIDTH, GAME_HEIGHT, 'bg-gradient').setOrigin(0).setScrollFactor(0).setDepth(-29);

    this.backgroundLayers = [
      { tile: this.add.tileSprite(0, 0, GAME_WIDTH, SPACE_Y + 32, 'bg-stars').setOrigin(0).setScrollFactor(0).setDepth(-28), scrollRatio: 0.06, drift: 4 },
      { tile: this.add.tileSprite(0, SPACE_Y + 38, GAME_WIDTH, 340, 'bg-clouds').setOrigin(0).setScrollFactor(0).setDepth(-27), scrollRatio: 0.12, drift: 9 },
      { tile: this.add.tileSprite(0, SKY_Y - 185, GAME_WIDTH, 560, 'bg-far-structures').setOrigin(0).setScrollFactor(0).setDepth(-26), scrollRatio: 0.22, drift: 0 },
      { tile: this.add.tileSprite(0, GROUND_Y - 565, GAME_WIDTH, 520, 'bg-near-structures').setOrigin(0).setScrollFactor(0).setDepth(-25), scrollRatio: 0.38, drift: 0 },
      { tile: this.add.tileSprite(0, CRASH_GROUND_Y - 315, GAME_WIDTH, 340, 'bg-ground-haze').setOrigin(0).setScrollFactor(0).setDepth(-24), scrollRatio: 0.62, drift: 0 },
    ];
    this.zoneBackdrop = this.add.graphics().setScrollFactor(0).setDepth(-23);
    const coast = this.add.image(0, 0, 'coast').setOrigin(0).setDisplaySize(GAME_WIDTH, GAME_HEIGHT)
      .setScrollFactor(0).setDepth(-23.5).setAlpha(0.82);
    if (this.course?.biome) {
      coast.setTint(this.course.biome === 1 ? 0x54fcd2 : 0x997dff);
    }
    this.updateBackground();
  }

  private updateBackground(): void {
    const scrollX = this.cameras.main.scrollX;
    const driftTime = this.time.now / 1000;

    for (const layer of this.backgroundLayers) {
      layer.tile.tilePositionX = scrollX * layer.scrollRatio + driftTime * layer.drift;
    }
    this.drawZoneBackdrop(driftTime);
  }

  private drawZoneBackdrop(time: number): void {
    this.zoneBackdrop.clear();

    if (this.phase === 'aerial') {
      this.zoneBackdrop.fillStyle(0x01031a, 0.94);
      this.zoneBackdrop.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
      this.zoneBackdrop.fillStyle(0x2d1b58, 0.34);
      this.zoneBackdrop.fillEllipse(GAME_WIDTH - 360, 190, 420, 132);
      this.zoneBackdrop.lineStyle(3, 0x8cfffb, 0.18);
      this.zoneBackdrop.strokeEllipse(GAME_WIDTH - 360, 190, 520, 166);
      for (let i = 0; i < 95; i += 1) {
        const x = (i * 193 + Math.floor(time * 24)) % GAME_WIDTH;
        const y = 28 + ((i * 71) % 610);
        const alpha = i % 7 === 0 ? 0.85 : 0.34;
        this.zoneBackdrop.fillStyle(i % 5 === 0 ? 0x8cfffb : 0xecfff0, alpha);
        this.zoneBackdrop.fillCircle(x, y, i % 11 === 0 ? 2.4 : 1.2);
      }
      this.zoneBackdrop.lineStyle(2, 0xffd36a, 0.13);
      for (let x = -80; x < GAME_WIDTH + 160; x += 300) {
        this.zoneBackdrop.lineBetween(x, 640 + Math.sin(time + x * 0.01) * 24, x + 210, 582 + Math.cos(time * 0.7 + x * 0.01) * 18);
      }
      return;
    }

    if (this.phase === 'falling') {
      this.zoneBackdrop.fillStyle(0x010208, 0.5);
      this.zoneBackdrop.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
      this.zoneBackdrop.lineStyle(5, 0x8cfffb, 0.14);
      for (let x = 260; x < GAME_WIDTH; x += 440) {
        this.zoneBackdrop.lineBetween(x + Math.sin(time * 2 + x) * 18, 0, x - 90, GAME_HEIGHT);
      }
      return;
    }

    if (this.phase === 'underground') {
      this.zoneBackdrop.fillStyle(0x02040b, 0.34);
      this.zoneBackdrop.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
    }

    if (this.phase === 'surface' || this.phase === 'recovering') {
      this.drawSurfaceBiomeBackdrop(time);
    }
  }

  private drawSurfaceBiomeBackdrop(time: number): void {
    const biome = this.getBiomeIndex(this.cameras.main.scrollX + GAME_WIDTH * 0.5);

    if (biome === 0) {
      this.zoneBackdrop.lineStyle(3, 0xf0fff4, 0.38);
      for (let i = 0; i < 5; i += 1) {
        const x = (i * 240 + time * 38) % (GAME_WIDTH + 180) - 90;
        const y = SKY_Y + 108 + i * 29;
        this.zoneBackdrop.lineBetween(x, y, x + 16, y - 16);
        this.zoneBackdrop.lineBetween(x + 16, y - 16, x + 32, y);
        this.zoneBackdrop.lineBetween(x + 32, y, x + 50, y - 16);
        this.zoneBackdrop.lineBetween(x + 50, y - 16, x + 70, y);
      }
      return;
    }

    if (biome === 1) {
      for (let layer = 0; layer < 2; layer++) {
        const scroll = this.cameras.main.scrollX * (0.13 + layer * 0.19);
        this.zoneBackdrop.fillStyle(layer ? 0x081d2b : 0x115060, 0.65);
        for (let i = -1; i < 16; i++) {
          const x = i * 195 - scroll % 195;
          const height = 510 + 185 * Math.sin((i + Math.floor(scroll / 195)) * 17) + layer * 150;
          for (let j = 0; j < 4; j++) {
            const y = GROUND_Y - height + j * 128;
            const spread = 112 + j * 36;
            this.zoneBackdrop.fillTriangle(x, y, x + spread, y + 320, x - spread, y + 320);
          }
        }
      }
      this.zoneBackdrop.fillStyle(0x173421, 0.18);
      this.zoneBackdrop.fillRect(0, SKY_Y + 80, GAME_WIDTH, CRASH_GROUND_Y - SKY_Y - 80);
      this.zoneBackdrop.fillStyle(0xd6a0ff, 0.055);
      for (let x = -60; x < GAME_WIDTH + 120; x += 180) {
        this.zoneBackdrop.fillEllipse(x, GROUND_Y - 300 + Math.sin(time + x) * 14, 240, 42);
      }
      this.zoneBackdrop.lineStyle(5, 0x2b6d43, 0.32);
      for (let x = -60; x < GAME_WIDTH + 120; x += 155) {
        const rootBase = GROUND_Y - 155 + Math.sin(time * 0.8 + x * 0.02) * 9;
        this.zoneBackdrop.lineBetween(x, rootBase, x + 70, rootBase - 82);
        this.zoneBackdrop.lineBetween(x + 70, rootBase - 82, x + 138, rootBase - 18);
      }
      this.zoneBackdrop.fillStyle(0xd6a0ff, 0.28);
      for (let x = 36; x < GAME_WIDTH + 80; x += 210) {
        this.zoneBackdrop.fillCircle(x, GROUND_Y - 246 + Math.sin(time * 1.8 + x) * 12, 6);
      }
      return;
    }

    if (biome === 2) {
      this.zoneBackdrop.fillStyle(0x171442, 0.72);
      const scroll = this.cameras.main.scrollX * 0.24;
      for (let i = -1; i < 9; i++) {
        const x = i * 360 - scroll % 360;
        const top = 520 + 160 * Math.sin((i + Math.floor(scroll / 360)) * 21);
        this.zoneBackdrop.fillRoundedRect(x, top, 175, 940, 80);
        this.zoneBackdrop.fillTriangle(x, top + 120, x - 80, 1400, x + 220, 1400);
      }
      this.zoneBackdrop.fillStyle(0x31283f, 0.2);
      this.zoneBackdrop.fillRect(0, SKY_Y + 74, GAME_WIDTH, CRASH_GROUND_Y - SKY_Y - 74);
      this.zoneBackdrop.fillStyle(0x9b8f82, 0.42);
      for (let x = -80; x < GAME_WIDTH + 160; x += 124) {
        const h = 138 + ((x + 300) % 4) * 18;
        this.zoneBackdrop.fillRoundedRect(x + 34, GROUND_Y - 160 - h, 42, h, 18);
      }
      this.zoneBackdrop.lineStyle(3, 0xffd36a, 0.18 + Math.sin(time * 2) * 0.04);
      for (let y = GROUND_Y - 410; y < GROUND_Y - 210; y += 54) {
        this.zoneBackdrop.lineBetween(0, y, GAME_WIDTH, y + Math.sin(time + y) * 12);
      }
      return;
    }

    if (biome === 3) {
      this.zoneBackdrop.fillStyle(0x26313d, 0.22);
      this.zoneBackdrop.fillRect(0, SKY_Y + 58, GAME_WIDTH, CRASH_GROUND_Y - SKY_Y - 58);
      this.zoneBackdrop.lineStyle(4, 0x8cfffb, 0.16);
      for (let x = -80; x < GAME_WIDTH + 180; x += 260) {
        const base = GROUND_Y - 186;
        this.zoneBackdrop.lineBetween(x + 40, base, x + 40, base - 230);
        this.zoneBackdrop.lineBetween(x + 40, base - 230, x + 175, base - 180);
        this.zoneBackdrop.lineBetween(x + 175, base - 180, x + 215, base - 126);
      }
      this.zoneBackdrop.lineStyle(2, 0x65d9ff, 0.2);
      for (let x = -20; x < GAME_WIDTH + 80; x += 72) {
        this.zoneBackdrop.lineBetween(x + Math.sin(time * 2 + x) * 8, SKY_Y + 130, x - 42, GROUND_Y - 104);
      }
    }
  }

  private createBackgroundTextures(): void {
    this.createGradientTexture();
    this.createStarsTexture();
    this.createCloudsTexture();
    this.createFarStructuresTexture();
    this.createNearStructuresTexture();
    this.createGroundHazeTexture();
  }

  private createGradientTexture(): void {
    if (this.textures.exists('bg-gradient')) {
      return;
    }

    const graphics = this.add.graphics().setVisible(false);
    graphics.fillStyle(0x02040b, 1);
    graphics.fillRect(0, 0, GAME_WIDTH, SPACE_Y + 28);
    graphics.fillStyle(0x061a28, 1);
    graphics.fillRect(0, SPACE_Y + 28, GAME_WIDTH, SKY_Y - SPACE_Y + 68);
    graphics.fillStyle(0x0b2112, 1);
    graphics.fillRect(0, SKY_Y + 96, GAME_WIDTH, GAME_HEIGHT - SKY_Y - 96);
    graphics.fillStyle(0x0f2110, 0.72);
    graphics.fillRect(0, GROUND_Y - 210, GAME_WIDTH, GAME_HEIGHT - GROUND_Y + 210);
    graphics.generateTexture('bg-gradient', GAME_WIDTH, GAME_HEIGHT);
    graphics.destroy();
  }

  private createStarsTexture(): void {
    if (this.textures.exists('bg-stars')) {
      return;
    }

    const graphics = this.add.graphics().setVisible(false);
    for (let i = 0; i < 76; i += 1) {
      const x = (i * 83) % GAME_WIDTH;
      const y = 9 + ((i * 47) % 104);
      const alpha = i % 4 === 0 ? 0.86 : 0.48;
      graphics.fillStyle(0xe9fff0, alpha);
      graphics.fillCircle(x, y, i % 9 === 0 ? 2 : 1);
    }
    graphics.lineStyle(1, 0x65d9ff, 0.12);
    for (let x = 0; x < GAME_WIDTH; x += 220) {
      graphics.lineBetween(x + 24, 92, x + 128, 38);
    }
    graphics.generateTexture('bg-stars', GAME_WIDTH, SPACE_Y + 32);
    graphics.destroy();
  }

  private createCloudsTexture(): void {
    if (this.textures.exists('bg-clouds')) {
      return;
    }

    const graphics = this.add.graphics().setVisible(false);
    const cloudRows = [
      { y: 54, color: 0xc8fbff, alpha: 0.13, step: 260 },
      { y: 148, color: 0x8cfffb, alpha: 0.1, step: 340 },
      { y: 230, color: 0xf0fff4, alpha: 0.07, step: 300 },
    ];

    for (const row of cloudRows) {
      graphics.fillStyle(row.color, row.alpha);
      for (let x = -80; x < GAME_WIDTH + 180; x += row.step) {
        graphics.fillEllipse(x + 64, row.y, 176, 24);
        graphics.fillEllipse(x + 150, row.y + 18, 220, 30);
      }
    }

    graphics.generateTexture('bg-clouds', GAME_WIDTH, 340);
    graphics.destroy();
  }

  private createFarStructuresTexture(): void {
    if (this.textures.exists('bg-far-structures')) {
      return;
    }

    const graphics = this.add.graphics().setVisible(false);
    graphics.fillStyle(COLORS.green, 0.035);
    for (let x = -120; x < GAME_WIDTH + 260; x += 280) {
      graphics.fillCircle(x + 140, 78, 112);
      graphics.fillRoundedRect(x + 76, 158, 128, 384, 22);
    }
    graphics.lineStyle(2, COLORS.green, 0.075);
    for (let x = -60; x < GAME_WIDTH + 260; x += 300) {
      graphics.strokeRoundedRect(x + 35, 132, 190, 442, 18);
    }
    graphics.generateTexture('bg-far-structures', GAME_WIDTH, 560);
    graphics.destroy();
  }

  private createNearStructuresTexture(): void {
    if (this.textures.exists('bg-near-structures')) {
      return;
    }

    const graphics = this.add.graphics().setVisible(false);
    const textureHeight = 520;
    graphics.fillStyle(0x0a2a17, 0.42);
    for (let x = -100; x < GAME_WIDTH + 180; x += 180) {
      const height = 220 + ((x + 700) % 5) * 36;
      graphics.fillRoundedRect(x, textureHeight - height, 88, height, 18);
      graphics.fillCircle(x + 44, textureHeight - height + 8, 54);
    }
    graphics.lineStyle(2, 0x65d9ff, 0.12);
    for (let x = 0; x < GAME_WIDTH + 120; x += 240) {
      graphics.lineBetween(x, 382, x + 80, 268);
      graphics.lineBetween(x + 80, 268, x + 180, 366);
    }
    graphics.generateTexture('bg-near-structures', GAME_WIDTH, textureHeight);
    graphics.destroy();
  }

  private createGroundHazeTexture(): void {
    if (this.textures.exists('bg-ground-haze')) {
      return;
    }

    const graphics = this.add.graphics().setVisible(false);
    graphics.fillStyle(0x62ff52, 0.055);
    for (let x = -80; x < GAME_WIDTH + 120; x += 170) {
      graphics.fillEllipse(x + 90, 80, 220, 38);
      graphics.fillRect(x + 26, 88, 130, 122);
    }
    graphics.lineStyle(2, 0xffd36a, 0.08);
    for (let x = -40; x < GAME_WIDTH + 160; x += 210) {
      graphics.strokeRoundedRect(x, 52, 140, 170, 16);
    }
    graphics.generateTexture('bg-ground-haze', GAME_WIDTH, 340);
    graphics.destroy();
  }

  private drawPlatforms(): void {
    this.drawGround();
    this.platformGraphics.clear();
    for (const platform of this.getActivePlatforms()) {
      const color =
        platform.kind === 'aerial'
          ? 0x111b42
          : platform.kind === 'underground'
          ? 0x101a24
          : platform.kind === 'recovery'
            ? 0x14351e
            : platform.kind === 'boost'
          ? COLORS.boost
          : platform.kind === 'bonus'
            ? 0x2d2748
          : platform.kind === 'path'
            ? 0x14351e
            : platform.kind === 'ramp'
              ? 0x342913
              : platform.kind === 'start'
                ? 0x26321b
                : this.getBiomePlatformColor(platform.x);
      const accent =
        platform.kind === 'aerial'
          ? 0x8cfffb
          : platform.kind === 'underground'
          ? 0x8cfffb
          : platform.kind === 'recovery'
            ? 0xffd36a
            : platform.kind === 'boost'
          ? COLORS.green
          : platform.kind === 'bonus'
            ? 0xffd36a
          : platform.kind === 'path'
            ? 0x8cfffb
            : platform.kind === 'ramp'
              ? 0xffd36a
              : platform.kind === 'start'
                ? 0xffd36a
                : this.getBiomeAccentColor(platform.x);
      this.platformGraphics.fillStyle(color, 1);
      if (platform.kind === 'ramp') {
        this.platformGraphics.fillStyle(0x0d150f, 0.78);
        this.platformGraphics.fillRoundedRect(platform.x, platform.y + platform.h * 0.45, platform.w, platform.h * 0.55, 10);
        this.platformGraphics.fillStyle(color, 1);
        this.platformGraphics.fillTriangle(platform.x, platform.y + platform.h, platform.x + platform.w, platform.y, platform.x + platform.w, platform.y + platform.h);
        this.platformGraphics.lineStyle(4, accent, 0.78);
        this.platformGraphics.lineBetween(platform.x + 8, platform.y + platform.h - 5, platform.x + platform.w - 8, platform.y + 4);
        for (let x = platform.x + 42; x < platform.x + platform.w - 24; x += 62) {
          this.platformGraphics.lineStyle(2, 0x0d150f, 0.36);
          this.platformGraphics.lineBetween(x, platform.y + platform.h - 8, x + 24, platform.y + platform.h - 22);
        }
        continue;
      }

      this.platformGraphics.fillRoundedRect(platform.x, platform.y, platform.w, platform.h, 12);
      this.platformGraphics.lineStyle(platform.kind === 'boost' ? 4 : 3, accent, platform.kind === 'boost' ? 0.75 : 0.42);
      this.platformGraphics.strokeRoundedRect(platform.x, platform.y, platform.w, platform.h, 12);
      this.platformGraphics.fillStyle(accent, 0.95);
      this.platformGraphics.fillRoundedRect(platform.x, platform.y, platform.w, 9, 4);
      this.drawLandingPad(platform);
      if (platform.kind === 'start') {
        this.platformGraphics.fillStyle(0xffd36a, 0.16);
        this.platformGraphics.fillRoundedRect(platform.x + 24, platform.y + 10, platform.w - 48, 8, 4);
      } else if (platform.kind === 'aerial') {
        this.platformGraphics.fillStyle(0x8cfffb, 0.13);
        this.platformGraphics.fillRoundedRect(platform.x + 18, platform.y + 6, platform.w - 36, 6, 4);
        this.platformGraphics.lineStyle(2, 0xffd36a, 0.24);
        for (let x = platform.x + 44; x < platform.x + platform.w - 34; x += 96) {
          this.platformGraphics.lineBetween(x, platform.y + platform.h - 4, x + 42, platform.y + platform.h - 4);
        }
      } else if (platform.kind === 'underground') {
        this.platformGraphics.lineStyle(2, 0xffd36a, 0.18);
        this.platformGraphics.lineBetween(platform.x + 18, platform.y + platform.h - 8, platform.x + platform.w - 18, platform.y + platform.h - 8);
        for (let x = platform.x + 38; x < platform.x + platform.w - 32; x += 84) {
          this.platformGraphics.lineStyle(2, 0x8cfffb, 0.28);
          this.platformGraphics.lineBetween(x, platform.y + 5, x + 34, platform.y + 5);
        }
      } else if (platform.kind === 'recovery') {
        this.platformGraphics.fillStyle(0x8cfffb, 0.16);
        this.platformGraphics.fillRoundedRect(platform.x + 22, platform.y + 8, platform.w - 44, 7, 4);
      } else if (platform.kind === 'bonus') {
        this.platformGraphics.fillStyle(0xffd36a, 0.18);
        this.platformGraphics.fillRoundedRect(platform.x + 16, platform.y + 6, platform.w - 32, 5, 3);
        this.platformGraphics.lineStyle(2, 0x8cfffb, 0.24);
        for (let x = platform.x + 34; x < platform.x + platform.w - 24; x += 58) {
          this.platformGraphics.lineBetween(x, platform.y + platform.h + 6, x + 24, platform.y + platform.h + 6);
        }
      } else if (platform.kind === 'path') {
        this.platformGraphics.lineStyle(2, 0x071009, 0.42);
        this.platformGraphics.lineBetween(platform.x + 18, platform.y + platform.h * 0.5, platform.x + platform.w - 18, platform.y + platform.h * 0.5);
        this.platformGraphics.lineStyle(2, accent, 0.35);
        for (let x = platform.x + 34; x < platform.x + platform.w - 32; x += 76) {
          this.platformGraphics.lineBetween(x, platform.y + 7, x + 30, platform.y + 7);
        }
      }
    }
    this.drawImpactMarks();
    if (this.course) {
      const x = finishX(this.course);
      const graphics = this.platformGraphics;
      graphics.fillStyle(0xffda49);
      graphics.fillRect(x, 410, 12, 810);
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 7; col++) {
          graphics.fillStyle((row + col) % 2 ? 0x141328 : 0xffffff);
          graphics.fillRect(x + 12 + col * 32, 410 + row * 32, 32, 32);
        }
      }
    }
    if (this.phase === 'surface' || this.phase === 'recovering') {
      this.drawMilestoneBeacons();
    }
  }

  private drawLandingPad(platform: PlatformData): void {
    if (!platform.target && !platform.spring) return;
    const g = this.platformGraphics;
    const { x, y, w } = platform;
    const width = platform.spring ? 200 : w * 0.44;
    const center = x + (platform.spring ? w - 100 : w / 2);
    const color = platform.spring ? 0xff69c8 : 0xffda39;
    g.fillStyle(color, 0.22);
    g.fillRect(center - width / 2, y - 72, width, 105);
    g.fillStyle(color);
    g.fillRoundedRect(center - width / 2, y - 5, width, 26, 7);
    g.lineStyle(10, color);
    const direction = platform.spring ? -1 : 1;
    for (const height of [110, 150]) {
      g.lineBetween(center - 32, y - height, center, y - height + direction * 24);
      g.lineBetween(center + 32, y - height, center, y - height + direction * 24);
    }
  }

  private drawGround(): void {
    const cameraX = this.cameras.main.scrollX;
    const viewX = cameraX - 120;
    const width = GAME_WIDTH + 240;
    const top = CRASH_GROUND_Y;
    const startX = Math.floor(viewX / 96) * 96;
    const endX = viewX + width + 96;

    this.groundGraphics.clear();
    this.groundGraphics.fillStyle(0x071009, 1);
    this.groundGraphics.fillRect(viewX, top, width, WORLD_HEIGHT - top + 80);
    this.drawUndergroundBackdrop(viewX, width, startX, endX);
    this.groundGraphics.fillStyle(0x111707, 0.94);
    for (let x = startX; x < endX; x += 96) {
      const crest = top + Math.sin(x * 0.013) * 7 + Math.sin(x * 0.031) * 5;
      this.groundGraphics.fillTriangle(x, top + 34, x + 48, crest, x + 96, top + 34);
    }
    this.groundGraphics.lineStyle(3, COLORS.red, 0.34);
    this.groundGraphics.lineBetween(viewX, top, viewX + width, top);
    this.groundGraphics.lineStyle(2, 0xffd36a, 0.2);
    for (let x = startX; x < endX; x += 132) {
      const y = top + 38 + Math.sin(x * 0.021) * 10;
      this.groundGraphics.lineBetween(x, y, x + 44, y + 22);
    }
  }

  private drawUndergroundBackdrop(viewX: number, width: number, startX: number, endX: number): void {
    const activeTunnel =
      this.phase === 'underground' ||
      this.phase === 'falling' ||
      this.phase === 'recovering' ||
      this.undergroundPlatforms.some((platform) => platform.x + platform.w > viewX && platform.x < viewX + width);

    if (!activeTunnel) {
      return;
    }

    const ceilingY = GROUND_Y + 50;
    this.groundGraphics.fillStyle(0x050712, 0.88);
    this.groundGraphics.fillRect(viewX, ceilingY, width, WORLD_HEIGHT - ceilingY + 80);
    this.groundGraphics.lineStyle(4, 0x8cfffb, 0.24);
    this.groundGraphics.lineBetween(viewX, ceilingY + 12, viewX + width, ceilingY + 12);
    this.groundGraphics.lineStyle(2, 0xffd36a, 0.12);
    this.groundGraphics.lineBetween(viewX, UNDERGROUND_Y + 44, viewX + width, UNDERGROUND_Y + 44);

    for (let x = startX; x < endX; x += 120) {
      const rockY = ceilingY + 18 + Math.sin(x * 0.017) * 16;
      this.groundGraphics.fillStyle(0x111827, 0.82);
      this.groundGraphics.fillTriangle(x, ceilingY, x + 60, rockY, x + 120, ceilingY);
      this.groundGraphics.lineStyle(2, 0x8cfffb, 0.08);
      this.groundGraphics.lineBetween(x + 14, UNDERGROUND_Y + 64, x + 72, UNDERGROUND_Y + 82);
      this.groundGraphics.lineBetween(x + 72, UNDERGROUND_Y + 82, x + 112, UNDERGROUND_Y + 66);
    }
  }

  private drawMilestoneBeacons(): void {
    if (this.course) return;
    const cameraX = this.cameras.main.scrollX;
    for (const milestone of RUN_MILESTONES) {
      if (this.reachedMilestones.has(milestone.id)) {
        continue;
      }

      const x = this.getMilestoneWorldX(milestone);
      if (x < cameraX - 160 || x > cameraX + GAME_WIDTH + 320) {
        continue;
      }

      const beaconY = GROUND_Y - 330;
      const pulse = 0.62 + Math.sin(this.time.now / 180) * 0.2;
      this.platformGraphics.lineStyle(3, milestone.color, pulse);
      this.platformGraphics.lineBetween(x, beaconY, x, GROUND_Y - 36);
      this.platformGraphics.fillStyle(milestone.color, 0.22 + pulse * 0.22);
      this.platformGraphics.fillCircle(x, beaconY, 24);
      this.platformGraphics.fillStyle(milestone.color, 0.92);
      this.platformGraphics.fillTriangle(x - 12, beaconY, x + 18, beaconY - 12, x + 18, beaconY + 12);
    }
  }

  private getBiomePlatformColor(x: number): number {
    return [0x2f3a3b, 0x17362d, 0x2a2440, 0x302514][this.getBiomeIndex(x)];
  }

  private getBiomeAccentColor(x: number): number {
    return [0x65d9ff, 0x62ff52, 0xd6a0ff, 0xffd36a][this.getBiomeIndex(x)];
  }

  private getBiomeIndex(x: number): number {
    if (this.course) return this.course.biome;
    return Math.floor(Math.max(0, x) / 2200) % 4;
  }

  private getSurfaceBiome(): SurfaceBiome {
    return SURFACE_BIOMES[this.currentBiomeIndex] || SURFACE_BIOMES[0];
  }

  private syncEntitySprites(time: number): void {
    const activeIds = new Set<number>();
    for (const entity of this.getActiveEntities()) {
      if (entity.hit) {
        continue;
      }

      activeIds.add(entity.id);
      let sprite = this.entitySprites.get(entity.id);
      if (!sprite) {
        sprite = this.collect.createBone(this, entity);
        this.entitySprites.set(entity.id, sprite);
      }
      sprite.setPosition(entity.x, this.collect.positionY(entity, time));
      sprite.setAlpha(
        entity.type === 'undergroundBoost'
          ? 0.92 + Math.sin(time * 7) * 0.08
          : entity.type === 'gust'
            ? 0.68 + Math.sin(time * 6 + entity.bob) * 0.18
            : 1,
      );
      sprite.setRotation(
        entity.type === 'undergroundBoost'
          ? Math.sin(time * 2.5) * 0.08
          : entity.type === 'seagull'
            ? Math.sin(time * 4 + entity.bob) * 0.1
            : entity.type === 'gust'
              ? Math.sin(time * 5 + entity.bob) * 0.14
              : 0,
      );
      sprite.clearTint();
    }

    for (const [id, sprite] of this.entitySprites) {
      if (!activeIds.has(id)) {
        sprite.destroy();
        this.entitySprites.delete(id);
      }
    }
  }

  private updateHudText(): void {
    const compact = this.scale.displaySize.width < 700;
    if (compact !== (this.hudText.scaleX > 1)) {
      this.hudText.setScale(compact ? 1.65 : 1);
      this.milestoneBanner.setY(compact ? 465 : 185);
      this.milestoneBanner.setFontSize(compact ? 52 : 34);
    }
    if (this.paused) {
      const label = this.phase === 'surface' || this.phase === 'recovering' ? this.getSurfaceBiome().title : this.phase.toUpperCase();
      this.hudText.setText(`${this.stats.distance.toFixed(1)} m\nPAUSE\n${label}`);
      return;
    }

    if (this.phase === 'aerial') {
      this.hudText.setText(`${this.stats.distance.toFixed(1)} m\nVOIE AERIENNE\nroute espace`);
      return;
    }

    if (this.phase === 'falling') {
      this.hudText.setText(`${this.stats.distance.toFixed(1)} m\nCHUTE\nsouterrain`);
      return;
    }

    if (this.phase === 'underground') {
      const boost = this.getUndergroundBoost();
      const boostDistance = boost ? Math.max(0, Math.ceil((boost.x - this.titan.getSnapshot().x) * WORLD_SCALE)) : 0;
      this.hudText.setText(`${this.stats.distance.toFixed(1)} m\nSOUTERRAIN\nboost cyan ${boostDistance}m`);
      return;
    }

    if (this.phase === 'recovering') {
      this.hudText.setText(`${this.stats.distance.toFixed(1)} m\nREMONTEE\nrocket pleine`);
      return;
    }

    if (this.course) {
      const remaining = Math.max(0, Math.ceil((finishX(this.course) - this.titan.getSnapshot().x) * WORLD_SCALE));
      this.hudText.setText(`Arrivée · ${remaining} m\n${this.stats.elapsed.toFixed(1)} / ${this.course.seconds} s\n${this.stats.pickups} / ${this.course.bones} os · ×${this.stats.combo}`);
      return;
    }
    const nextDistance = Math.ceil(this.getNextGoalDistance());
    const nextLine = nextDistance > 0 ? `${this.getNextGoalLabel()} ${nextDistance}m` : 'Signal final';
    const biome = this.getSurfaceBiome();
    this.hudText.setText(`${this.stats.distance.toFixed(1)} m\n${biome.title} - combo x${this.stats.combo}\n${nextLine}`);
  }

  private getRouteHint(snap: PlayerSnapshot): string {
    if (this.paused) return '';
    if (this.phase === 'underground' || this.phase === 'falling') return 'Souterrain · vise le boost cyan pour remonter.';
    if (this.phase === 'aerial') return 'Voie aérienne · plonge pour retrouver la piste.';
    const pad = this.chunk.platforms.find(p => p.x + p.w > snap.x + 80 && p.x < snap.x + 900 && (p.target || p.spring || p.kind === 'bonus'));
    if (pad?.target) return 'Chevrons jaunes · plonge au centre pour regagner 35 % de rocket.';
    if (pad?.spring) return 'Tremplin rose · cours jusqu’au bord pour rebondir.';
    if (pad?.kind === 'bonus') return 'Voie dorée · double saut pour les os rares, aboiement en bas.';
    if (this.chunk.entities.some(e => !e.hit && this.collect.isObstacle(e) && e.x > snap.x && e.x - snap.x < 860)) {
      return 'Obstacle · saute ou aboie à proximité pour 25 % de rocket.';
    }
    return this.stats.jumps === 0 ? 'Saute au bord de la piste. Appuie à nouveau en l’air pour le double saut.' : '';
  }

  private emitHud(): void {
    const snap = this.titan.getSnapshot();
    const nextGoalLabel =
      this.phase === 'aerial'
        ? 'Voie espace'
        : this.phase === 'falling'
          ? 'Souterrain'
          : this.phase === 'underground'
            ? 'Boost cyan'
            : this.phase === 'recovering'
              ? 'Remontee surface'
              : this.getNextGoalLabel();
    const nextGoalDistance =
      this.phase === 'aerial' || this.phase === 'falling' || this.phase === 'recovering'
        ? 0
        : this.phase === 'underground'
          ? this.getUndergroundBoostDistance()
          : this.getNextGoalDistance();
    const hud: HudState = {
      hint: this.getRouteHint(snap),
      barkCooldown: this.barkCooldown,
      comboTime: this.comboTime,
      flair: this.flair,
      distance: this.stats.distance,
      combo: this.stats.combo,
      speedPercent: clamp(Math.abs(snap.vx) / (this.playerStats.topSpeed + 320) * 100, 0, 100),
      jumpsLeft: snap.grounded ? this.playerStats.maxJumps : snap.jumpsLeft,
      maxJumps: this.playerStats.maxJumps,
      rocketPercent: clamp((snap.rocketFuel / this.playerStats.rocketMax) * 100, 0, 100),
      nextGoalLabel,
      nextGoalDistance,
      storyEvents: this.stats.storyEvents,
    };
    this.game.events.emit(GameEvents.HudUpdate, hud);
  }

  private getUndergroundBoost(): WorldEntity | undefined {
    return this.undergroundEntities.find((entity) => entity.type === 'undergroundBoost' && !entity.hit);
  }

  private getUndergroundBoostDistance(): number {
    const boost = this.getUndergroundBoost();
    if (!boost) {
      return 0;
    }

    return Math.max(0, (boost.x - this.titan.getSnapshot().x) * WORLD_SCALE);
  }

  private getNextGoalLabel(): string {
    return getNextMilestone(this.stats.distance, this.reachedMilestones)?.title || 'Signal final';
  }

  private getNextGoalDistance(): number {
    const next = getNextMilestone(this.stats.distance, this.reachedMilestones);
    return next ? Math.max(0, next.distance - this.stats.distance) : 0;
  }

  private updateDebug(): void {
    if (this.debugVisible) {
      const snap = this.titan.getSnapshot();
      this.debugText.setText(
        [
          `seed: ${this.seed}`,
          `phase: ${this.phase}`,
          `distance: ${this.stats.distance.toFixed(1)} m`,
          `vx/vy: ${snap.vx.toFixed(1)} / ${snap.vy.toFixed(1)}`,
          `grounded: ${snap.grounded}`,
          `jumps left: ${snap.jumpsLeft}`,
          `rocket: ${snap.rocketFuel.toFixed(1)} / ${this.playerStats.rocketMax}`,
          `bounce: ${this.playerStats.bouncePower.toFixed(0)}`,
          `story: ${this.stats.storyEvents}/${RUN_MILESTONES.length}`,
          `platforms: ${this.getActivePlatforms().length}`,
          `entities: ${this.getActiveEntities().length}`,
          `combo: ${this.stats.combo}`,
          `overdrives: ${this.stats.overdrives}`,
        ].join('\n'),
      );
    }

    this.hitboxGraphics.clear();
    if (!this.hitboxesVisible) {
      return;
    }

    this.hitboxGraphics.lineStyle(2, 0x62ff52, 0.9);
    for (const platform of this.getActivePlatforms()) {
      this.hitboxGraphics.strokeRect(platform.x, platform.y, platform.w, platform.h);
    }
    const snap = this.titan.getSnapshot();
    this.hitboxGraphics.lineStyle(2, 0xffffff, 0.9);
    this.hitboxGraphics.strokeRect(snap.x - snap.w * 0.42, snap.y, snap.w * 0.84, snap.h);
    const circle = this.titan.getCollisionCircle();
    this.hitboxGraphics.lineStyle(2, 0xff5b46, 0.9);
    this.hitboxGraphics.strokeCircle(circle.x, circle.y, circle.r);
    for (const entity of this.getActiveEntities()) {
      if (!entity.hit) {
        this.hitboxGraphics.strokeCircle(entity.x, entity.y, entity.r);
      }
    }
  }

  private handleLandingImpact(snap: PlayerSnapshot, impactSpeed: number, forceCrash = false): void {
    const power = forceCrash ? 1 : clamp((impactSpeed - 420) / 760, 0, 1);
    soundSystem.land(power);
    if (power > 0.42 || forceCrash) {
      this.pulseHaptics(forceCrash ? 160 : 88, forceCrash ? 0.55 : 0.26, forceCrash ? 0.72 : 0.48);
    }

    if (power > 0.18 || forceCrash) {
      this.spawnLandingCrash(snap.x, snap.y + snap.h, power);
    } else {
      this.spawnDust(snap.x, snap.y + snap.h);
    }

    if ((forceCrash || power > 0.68) && this.time.now - this.lastCrashMessageAt > 1400) {
      this.lastCrashMessageAt = this.time.now;
      this.game.events.emit(GameEvents.Message, {
        title: forceCrash ? 'Crash au sol !' : 'Atterrissage lourd !',
        body: forceCrash
          ? 'Titan percute le sol : run terminee, mais les os ramasses restent gagnes.'
          : 'Le choc laisse des fissures. Rebondis ou relance la rocket pour repartir proprement.',
      });
    }
  }

  private spawnBurst(x: number, y: number, count: number, color: number): void {
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 90 + Math.random() * 300;
      this.createParticle(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed, color, 0.42 + Math.random() * 0.28);
    }
  }

  private spawnDust(x: number, y: number): void {
    for (let i = 0; i < 8; i += 1) {
      this.createParticle(x + Math.random() * 42 - 21, y - 4, -80 + Math.random() * 160, -30 - Math.random() * 60, 0xbebeb4, 0.28);
    }
  }

  private spawnGrazeRing(x: number, y: number): void {
    const ring = this.add.circle(x, y, 54, 0x8cfffb, 0).setDepth(17);
    ring.setStrokeStyle(4, 0x8cfffb, 0.85);
    this.tweens.add({
      targets: ring,
      alpha: 0,
      scale: 1.8,
      duration: 260,
      onComplete: () => ring.destroy(),
    });
  }

  private spawnObstacleImpact(entity: ObstacleEntity, color: number): void {
    const ring = this.add.circle(entity.x, entity.y, entity.r * 1.42, color, 0).setDepth(24);
    ring.setStrokeStyle(5, color, 0.8);
    this.tweens.add({
      targets: ring,
      alpha: 0,
      scale: 1.7,
      duration: 260,
      onComplete: () => ring.destroy(),
    });

    const count = entity.type === 'menhir' ? 22 : entity.type === 'cable' ? 16 : 12;
    this.spawnBurst(entity.x, entity.y, count, color);
  }

  private spawnAerialEntry(x: number, y: number): void {
    const ring = this.add.ellipse(x, y, 190, 118).setDepth(16).setStrokeStyle(5, 0x8cfffb, 0.72);
    this.tweens.add({
      targets: ring,
      alpha: 0,
      scaleX: 1.9,
      scaleY: 0.62,
      duration: 420,
      onComplete: () => ring.destroy(),
    });

    for (let i = 0; i < 26; i += 1) {
      this.createParticle(
        x + Math.random() * 180 - 90,
        y + Math.random() * 90 - 45,
        -160 + Math.random() * 320,
        -80 - Math.random() * 240,
        Math.random() > 0.5 ? 0x8cfffb : 0xffd36a,
        0.34 + Math.random() * 0.28,
      );
    }
  }

  private spawnFallShaft(x: number, y: number): void {
    const crack = this.add.ellipse(x, y, 320, 84).setDepth(16).setStrokeStyle(7, 0xff5b46, 0.66).setFillStyle(0x02040b, 0.32);
    this.tweens.add({
      targets: crack,
      alpha: 0,
      scaleX: 1.45,
      scaleY: 0.76,
      duration: 620,
      onComplete: () => crack.destroy(),
    });

    for (let i = 0; i < 30; i += 1) {
      this.createParticle(
        x + Math.random() * 260 - 130,
        y - 12 + Math.random() * 42,
        -130 + Math.random() * 260,
        -180 - Math.random() * 260,
        Math.random() > 0.4 ? 0x5f4a34 : 0x8cfffb,
        0.38 + Math.random() * 0.32,
      );
    }
  }

  private spawnUndergroundTransition(x: number, y: number): void {
    const tunnelRing = this.add.ellipse(x, y - 34, 260, 78).setDepth(16).setStrokeStyle(6, 0x8cfffb, 0.62);
    this.tweens.add({
      targets: tunnelRing,
      alpha: 0,
      scaleX: 1.45,
      scaleY: 0.58,
      duration: 520,
      onComplete: () => tunnelRing.destroy(),
    });

    for (let i = 0; i < 24; i += 1) {
      this.createParticle(
        x + Math.random() * 220 - 110,
        y - 18 + Math.random() * 34,
        -120 + Math.random() * 240,
        -260 - Math.random() * 220,
        Math.random() > 0.5 ? 0x8cfffb : 0x2b4464,
        0.36 + Math.random() * 0.32,
      );
    }
  }

  private spawnBoostTunnel(x: number, y: number): void {
    for (let i = 0; i < 5; i += 1) {
      const ring = this.add.ellipse(x + i * 62, y, 96 + i * 42, 62 + i * 12).setDepth(16).setStrokeStyle(4, i % 2 === 0 ? 0x8cfffb : 0xffd36a, 0.46);
      this.tweens.add({
        targets: ring,
        x: ring.x + 280 + i * 36,
        alpha: 0,
        scaleX: 1.8,
        scaleY: 0.6,
        duration: 360 + i * 42,
        onComplete: () => ring.destroy(),
      });
    }

    for (let i = 0; i < 18; i += 1) {
      const line = this.add
        .rectangle(x - 40 + Math.random() * 120, y + Math.random() * 120 - 60, 80 + Math.random() * 90, 4, 0x8cfffb, 0.38)
        .setDepth(22)
        .setRotation((Math.random() - 0.5) * 0.18);
      this.tweens.add({
        targets: line,
        x: line.x + 380 + Math.random() * 180,
        alpha: 0,
        scaleX: 1.5,
        duration: 240 + Math.random() * 160,
        onComplete: () => line.destroy(),
      });
    }
  }

  private spawnLandingCrash(x: number, y: number, power: number): void {
    const radius = 34 + power * 78;
    const life = 1.2 + power * 1.7;
    this.impactMarks.push({
      x,
      y,
      radius,
      power,
      life,
      max: life,
      seed: Math.random() * 1000,
    });

    this.spawnDust(x, y);
    for (let i = 0; i < 12 + power * 24; i += 1) {
      const angle = Math.PI + Math.random() * Math.PI;
      const speed = 120 + Math.random() * (270 + power * 260);
      this.createParticle(
        x + Math.random() * 54 - 27,
        y - 6,
        Math.cos(angle) * speed,
        -80 - Math.random() * (150 + power * 260),
        Math.random() > 0.44 ? 0xb99a6a : 0x5f4a34,
        0.36 + Math.random() * (0.28 + power * 0.26),
      );
    }

    this.cameras.main.shake(90 + power * 210, 0.002 + power * 0.007);
    this.flash.setFillStyle(power > 0.74 ? 0xfff1a6 : 0xff503c, 1);
    this.flash.setAlpha(0.08 + power * 0.2);
    this.tweens.add({ targets: this.flash, alpha: 0, duration: 180 + power * 180 });
  }

  private spawnRocketTrail(x: number, y: number, facing: number): void {
    for (let i = 0; i < 3; i += 1) {
      this.createParticle(x - facing * 46 + Math.random() * 16 - 8, y + Math.random() * 42 - 18, -facing * (230 + Math.random() * 260), -60 + Math.random() * 120, 0x7dff50, 0.32 + Math.random() * 0.22);
    }

    if (this.rocketVisualCooldown > 0) {
      return;
    }

    this.rocketVisualCooldown = 0.1;
    this.spawnBoostWake(x, y, facing);
  }

  private spawnBoostWake(x: number, y: number, facing: number): void {
    const flameX = x - facing * 68;
    const flame = this.add
      .triangle(
        flameX,
        y + Math.random() * 16 - 8,
        -facing * 44,
        0,
        facing * 12,
        -20,
        facing * 12,
        20,
        0xffd36a,
        0.66,
      )
      .setDepth(19);
    this.tweens.add({
      targets: flame,
      x: flame.x - facing * 52,
      alpha: 0,
      scaleX: 0.42,
      scaleY: 0.7,
      duration: 170,
      onComplete: () => flame.destroy(),
    });

    const distortion = this.add
      .ellipse(x - facing * 12, y, 118, 70)
      .setDepth(21)
      .setStrokeStyle(3, 0x8cfffb, 0.2)
      .setFillStyle(0x8cfffb, 0.018);
    this.tweens.add({
      targets: distortion,
      x: distortion.x - facing * 26,
      alpha: 0,
      scaleX: 1.25,
      scaleY: 0.74,
      duration: 180,
      onComplete: () => distortion.destroy(),
    });

    for (let i = 0; i < 3; i += 1) {
      const line = this.add
        .rectangle(
          x - facing * (82 + Math.random() * 90),
          y + Math.random() * 90 - 45,
          60 + Math.random() * 46,
          3,
          i === 0 ? 0xecfff0 : 0x8cfffb,
          0.32,
        )
        .setDepth(22)
        .setRotation((Math.random() - 0.5) * 0.12);
      this.tweens.add({
        targets: line,
        x: line.x - facing * (90 + Math.random() * 60),
        alpha: 0,
        scaleX: 1.35,
        duration: 170 + Math.random() * 80,
        onComplete: () => line.destroy(),
      });
    }
  }

  private shouldSpawnSpeedWind(snap: PlayerSnapshot, boostPad: boolean): boolean {
    if (this.speedWindCooldown > 0) {
      return false;
    }

    const speedRatio = Math.abs(snap.vx) / Math.max(1, this.playerStats.topSpeed + 320);
    return boostPad || this.phase === 'aerial' || this.phase === 'recovering' || speedRatio > 0.76;
  }

  private spawnSpeedWind(x: number, y: number, facing: number, boosted: boolean): void {
    this.speedWindCooldown = boosted || this.phase === 'aerial' || this.phase === 'recovering' ? 0.12 : 0.18;
    const color = boosted ? 0xffd36a : 0x8cfffb;
    const accent = boosted ? 0x8cfffb : 0xecfff0;

    for (let i = 0; i < 4; i += 1) {
      const line = this.add
        .rectangle(
          x - facing * (72 + Math.random() * 150),
          y + Math.random() * 126 - 63,
          48 + Math.random() * (boosted ? 84 : 52),
          boosted ? 5 : 3,
          i % 2 === 0 ? color : accent,
          boosted ? 0.36 : 0.24,
        )
        .setDepth(22)
        .setRotation((Math.random() - 0.5) * 0.1);
      this.tweens.add({
        targets: line,
        x: line.x - facing * (120 + Math.random() * 90),
        alpha: 0,
        scaleX: boosted ? 1.55 : 1.28,
        duration: boosted ? 190 : 230,
        onComplete: () => line.destroy(),
      });
    }

    if (boosted || this.phase === 'aerial' || this.phase === 'recovering') {
      const lens = this.add
        .ellipse(x - facing * 16, y, 140, 86)
        .setDepth(21)
        .setStrokeStyle(3, 0x8cfffb, 0.22)
        .setFillStyle(0x8cfffb, 0.014);
      this.tweens.add({
        targets: lens,
        x: lens.x - facing * 32,
        alpha: 0,
        scaleX: 1.22,
        scaleY: 0.72,
        duration: 190,
        onComplete: () => lens.destroy(),
      });
    }
  }

  private createParticle(x: number, y: number, vx: number, vy: number, color: number, life: number): void {
    const shape = this.add.circle(x, y, 4 + Math.random() * 9, color, 0.75).setDepth(18);
    this.particles.push({ shape, vx, vy, life, max: life });
  }

  private updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const particle = this.particles[i];
      particle.life -= dt;
      particle.vy += 260 * dt;
      particle.shape.x += particle.vx * dt;
      particle.shape.y += particle.vy * dt;
      particle.shape.setAlpha(clamp(particle.life / particle.max, 0, 1));
      particle.shape.setScale(clamp(particle.life / particle.max, 0.05, 1));
      if (particle.life <= 0) {
        particle.shape.destroy();
        this.particles.splice(i, 1);
      }
    }
  }

  private updateImpactMarks(dt: number): void {
    for (let i = this.impactMarks.length - 1; i >= 0; i -= 1) {
      const mark = this.impactMarks[i];
      mark.life -= dt;
      if (mark.life <= 0) {
        this.impactMarks.splice(i, 1);
      }
    }
  }

  private drawImpactMarks(): void {
    for (const mark of this.impactMarks) {
      const alpha = clamp(mark.life / mark.max, 0, 1);
      this.platformGraphics.lineStyle(2 + mark.power * 3, 0x060402, 0.34 * alpha);
      this.platformGraphics.strokeEllipse(mark.x, mark.y + 4, mark.radius * 1.55, 12 + mark.power * 18);
      this.platformGraphics.lineStyle(2, 0xffd36a, 0.18 * alpha);
      this.platformGraphics.strokeEllipse(mark.x, mark.y + 2, mark.radius * 1.1, 7 + mark.power * 10);

      for (let i = 0; i < 7; i += 1) {
        const angle = mark.seed + i * 0.92;
        const length = mark.radius * (0.35 + ((i % 3) + 1) * 0.18);
        const startX = mark.x + Math.cos(angle) * mark.radius * 0.18;
        const startY = mark.y + Math.sin(angle) * 4;
        this.platformGraphics.lineStyle(1 + mark.power * 2, 0x090604, 0.38 * alpha);
        this.platformGraphics.lineBetween(startX, startY, startX + Math.cos(angle) * length, startY + Math.sin(angle) * length * 0.18);
      }
    }
  }

  private finishRun(finishReason: RunSummary['finishReason'] = 'fall'): void {
    if (this.ended) {
      return;
    }

    this.ended = true;
    const finishedUnderground = this.phase === 'underground' || this.phase === 'falling';
    this.phase = 'gameOver';
    if (finishReason === 'finish') {
      soundSystem.milestone();
    } else {
      this.titan.knockOut();
      soundSystem.finish();
      this.game.events.emit(GameEvents.Message, {
        title: finishedUnderground ? 'Chute sous le souterrain' : 'Chute dans le vide',
        body: finishedUnderground
          ? 'Attrape le boost cyan pour remonter.'
          : 'Garde de la rocket pour le prochain saut.',
      });
    }
    const summary: RunSummary = saveSystem.recordRun(this.stats, this.seed, finishReason);
    this.game.events.emit(GameEvents.SaveChanged, saveSystem.getSnapshot());
    this.game.events.emit(GameEvents.RunFinished, summary);
    this.scene.start('ResultScene', { summary });
  }

  private restartRun(seed: string): void {
    if (this.ended) {
      return;
    }
    this.scene.restart({ seed });
  }

  private createStats(): RunStats {
    return {
      courseIndex: this.registry.get('courseIndex') ?? 0,
      elapsed: 0,
      perfects: 0,
      dodges: 0,
      distance: 0,
      maxSpeed: 0,
      jumps: 0,
      landed: 0,
      pickups: 0,
      bonusBones: 0,
      overdrives: 0,
      combo: 0,
      bestCombo: 0,
      storyEvents: 0,
      bestMilestone: '',
      milestonesReached: [],
    };
  }

  private makeSeed(): string {
    return `run-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  }
}
