import Phaser from 'phaser';
import { GameEvents } from '../game/constants';
import { controlSettings } from '../systems/ControlSettings';

export class ResultScene extends Phaser.Scene {
  constructor() {
    super('ResultScene');
  }

  create(): void {
    const restart = () => this.scene.start('RunScene', { launchPower: 0.42 });
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || document.querySelector('dialog[open]') || document.activeElement?.matches('input,button')) return;
      if (event.code === 'Enter' || controlSettings.matches('jump', event.code) || controlSettings.matches('restart', event.code)) {
        event.preventDefault();
        restart();
      }
    };
    this.game.events.on(GameEvents.StartRun, restart);
    this.input.keyboard?.on('keydown', onKey);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.game.events.off(GameEvents.StartRun, restart);
      this.input.keyboard?.off('keydown', onKey);
    });
  }
}
