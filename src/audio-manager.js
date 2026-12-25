import { currentLanguage, t } from './i18n.js';

const BASE_URL = import.meta.env.BASE_URL;

export class AudioManager {
  constructor(onStatus = () => {}) {
    this.volume = Number(localStorage.getItem('smart-cane-volume') ?? 0.75);
    this.muted = localStorage.getItem('smart-cane-muted') === 'true';
    this.speakObjects = localStorage.getItem('smart-cane-speak') !== 'false';
    this.onStatus = onStatus;
  }

  setVolume(value) {
    this.volume = Math.max(0, Math.min(1, Number(value)));
    localStorage.setItem('smart-cane-volume', String(this.volume));
  }

  setMuted(value) {
    this.muted = Boolean(value);
    localStorage.setItem('smart-cane-muted', String(this.muted));
  }

  setSpeakObjects(value) {
    this.speakObjects = Boolean(value);
    localStorage.setItem('smart-cane-speak', String(this.speakObjects));
  }

  async playCue(name) {
    if (this.muted || this.volume === 0) return;
    const source = new URL(`${BASE_URL}assets/audio/${name}.wav`, document.baseURI);
    const audio = new Audio(source);
    audio.volume = this.volume;
    try {
      await audio.play();
    } catch (error) {
      this.onStatus(`${t('audioPlaybackError')} ${error.message}`);
    }
  }

  speakObject(detection) {
    if (this.muted || !this.speakObjects || this.volume === 0) return;
    if (!('speechSynthesis' in window)) {
      this.onStatus(t('voiceUnavailable'));
      return;
    }

    const language = currentLanguage() === 'ar' ? 'ar' : 'en';
    const voice = window.speechSynthesis.getVoices().find((item) =>
      item.lang.toLowerCase().startsWith(language) && item.localService === true
    );
    if (!voice) {
      this.onStatus(t('voiceMissing'));
      return;
    }

    const utterance = new SpeechSynthesisUtterance(detection[language]);
    utterance.lang = voice.lang;
    utterance.voice = voice;
    utterance.rate = 0.9;
    utterance.volume = this.volume;
    utterance.onerror = (event) => this.onStatus(`${t('speechError')} ${event.error}`);
    window.speechSynthesis.speak(utterance);
  }
}
