import Phaser from 'phaser';
import { GameEvents } from '../game/constants';
import { controlSettings } from '../systems/ControlSettings';

export class MenuScene extends Phaser.Scene {
  private charging = false;
  private chargeStart = 0;
  private started = false;

  private startRun = (launchPower = 0.42, unstable = false): void => {
    if (this.started) {
      return;
    }

    this.started = true;
    this.scene.start('RunScene', { seed: this.makeSeed(), launchPower, launchUnstable: unstable });
  };

  constructor() {
    super('MenuScene');
  }

  create(): void {
    this.started = false;
    this.charging = false;
    this.drawChargeMeter(0);
    this.game.events.on(GameEvents.StartRun, this.startRun);
    this.input.keyboard?.on('keydown', this.handleKeyDown, this);
    this.input.keyboard?.on('keyup', this.handleKeyUp, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.game.events.off(GameEvents.StartRun, this.startRun);
      this.input.keyboard?.off('keydown', this.handleKeyDown, this);
      this.input.keyboard?.off('keyup', this.handleKeyUp, this);
    });

    this.game.events.emit(GameEvents.MenuReady);
  }

  update(): void {
    if (!this.charging || this.started) {
      return;
    }

    const elapsed = (this.time.now - this.chargeStart) / 1000;
    const ratio = Math.min(1.35, elapsed / 1.12);
    this.drawChargeMeter(ratio);
    if (ratio >= 1.28) {
      this.releaseCharge();
    }
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (document.querySelector('dialog[open]') || document.activeElement?.matches('button,input')) return;
    if (event.code === 'Enter') this.startRun();
    if (controlSettings.matches('jump', event.code)) {
      this.beginCharge(event);
    }
  }

  private handleKeyUp(event: KeyboardEvent): void {
    if (controlSettings.matches('jump', event.code)) {
      this.releaseCharge(event);
    }
  }

  private beginCharge(event?: KeyboardEvent): void {
    if (this.started || this.charging || event?.repeat) {
      return;
    }

    event?.preventDefault();
    this.charging = true;
    this.chargeStart = this.time.now;
    this.drawChargeMeter(0);
  }

  private releaseCharge(event?: KeyboardEvent): void {
    if (!this.charging || this.started) {
      return;
    }

    event?.preventDefault();
    this.charging = false;
    const elapsed = (this.time.now - this.chargeStart) / 1000;
    const ratio = elapsed / 1.12;
    const perfect = ratio >= 0.58 && ratio <= 0.84;
    const unstable = ratio > 1.04;
    const launchPower = perfect ? 1 : unstable ? 0.88 : Math.max(0.24, Math.min(0.74, ratio));
    this.drawChargeMeter(ratio);
    this.startRun(launchPower, unstable);
  }

  private drawChargeMeter(ratio: number): void {
    const meter = document.getElementById('charge')!;
    meter.hidden = !this.charging;
    (meter.firstElementChild as HTMLElement).style.width = `${100 * Math.min(1, ratio)}%`;
  }

  private makeSeed(): string {
    return `run-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  }
}
