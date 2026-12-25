import { t } from './i18n.js';

const POLL_INTERVAL_MS = 1_000;
const REQUEST_TIMEOUT_MS = 1_800;

export class Esp32Client {
  constructor({ onReading, onConnection, onStatus }) {
    this.onReading = onReading;
    this.onConnection = onConnection;
    this.onStatus = onStatus;
    this.active = false;
    this.busy = false;
    this.connected = null;
    this.timer = null;
    this.abortController = null;
    this.baseUrl = '';
  }

  start(baseUrl) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.active = true;
    this.poll();
  }

  stop() {
    this.active = false;
    window.clearTimeout(this.timer);
    this.abortController?.abort();
    this.abortController = null;
    this.setConnection(false);
  }

  async testConnection(baseUrl) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    return this.poll(true);
  }

  async poll(once = false) {
    if ((!this.active && !once) || this.busy) return false;
    this.busy = true;
    this.abortController = new AbortController();
    const timeout = window.setTimeout(() => this.abortController?.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await this.fetchLocal(`${this.baseUrl}/status`, {
        method: 'GET',
        cache: 'no-store'
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const reading = await response.json();
      if (
        !Number.isFinite(Number(reading.distance)) ||
        Number(reading.distance) < -1 ||
        Number(reading.distance) > 1000 ||
        typeof reading.obstacle !== 'boolean' ||
        typeof reading.motor !== 'boolean'
      ) {
        throw new Error(t('espBadResponse'));
      }
      this.setConnection(true);
      this.onReading({
        distanceCm: Number(reading.distance),
        obstacle: reading.obstacle,
        motor: reading.motor,
        sensorFault: reading.sensorOk === false
      });
      if (once) this.onStatus(t('connectionSuccess'));
      return true;
    } catch (error) {
      this.setConnection(false);
      const message = error.name === 'AbortError' ? t('requestTimeout') : `${t('espHttpError')} ${error.message}`;
      this.onStatus(message);
      return false;
    } finally {
      window.clearTimeout(timeout);
      this.abortController = null;
      this.busy = false;
      if (this.active && !once) {
        this.timer = window.setTimeout(() => this.poll(), POLL_INTERVAL_MS);
      }
    }
  }

  fetchLocal(url, options) {
    const controller = this.abortController;
    return fetch(url, {
      ...options,
      mode: 'cors',
      signal: controller?.signal,
      targetAddressSpace: 'local'
    });
  }

  setConnection(connected) {
    if (this.connected === connected) return;
    this.connected = connected;
    this.onConnection(connected);
  }
}
