import './style.css';
import { AudioManager } from './audio-manager.js';
import { Esp32Client } from './esp32-client.js';
import { currentLanguage, setLanguage, t } from './i18n.js';
import { YoloDetector } from './yolo.js';

const $ = (id) => document.getElementById(id);
const camera = $('camera');
const overlay = $('overlay');
const overlayContext = overlay.getContext('2d');
const classNamesUrl = new URL(`${import.meta.env.BASE_URL}assets/data/classes.json`, document.baseURI);
const modelUrl = new URL(`${import.meta.env.BASE_URL}models/yolo11n.onnx`, document.baseURI);
const cameraSelect = $('camera-select');
const history = [];
const spokenAt = new Map();
const announcedAt = new Map();
const MAX_HISTORY = 12;
const ALERT_DEBOUNCE_MS = 5_000;
const SPEECH_COOLDOWN_MS = 15_000;

let classes = [];
let detector = null;
let cameraStream = null;
let inferenceTimer = 0;
let inferenceBusy = false;
let systemStarted = false;
let cameraDevices = [];
let pendingDeviceId = '';
let lastObstacle = false;
let lastSensorObstacle = false;
let lastSensorFault = false;
let lastDistance = -1;

const audio = new AudioManager((message) => {
  $('speech-status').textContent = message;
  showMessage(message);
});
const esp = new Esp32Client({
  onReading: updateReading,
  onConnection: updateConnection,
  onStatus: (message) => {
    $('network-status').textContent = message;
    showMessage(message);
  }
});

function showMessage(message) {
  $('app-message').textContent = message;
}

function setStatus(id, message, state = '') {
  const element = $(id);
  element.textContent = message;
  element.classList.toggle('connected', state === 'connected');
  element.classList.toggle('error', state === 'error');
}

async function loadClasses() {
  const response = await fetch(classNamesUrl, { cache: 'force-cache' });
  if (!response.ok) throw new Error(`classes.json: HTTP ${response.status}`);
  const parsed = await response.json();
  if (!Array.isArray(parsed) || parsed.length !== 80) {
    throw new Error('The bundled YOLO11n COCO-80 class list is invalid.');
  }
  parsed.forEach((item, index) => {
    if (item.id !== index || typeof item.en !== 'string' || typeof item.ar !== 'string') {
      throw new Error(`Invalid class metadata at index ${index}.`);
    }
  });
  classes = parsed;
}

async function loadModel() {
  setStatus('model-state', t('modelLoading'));
  try {
    const response = await fetch(modelUrl, { cache: 'force-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const modelBytes = await response.arrayBuffer();
    if (modelBytes.byteLength < 1_000_000) throw new Error('The ONNX model file is incomplete.');
    const nextDetector =     await YoloDetector.load(modelBytes);
    const previousDetector = detector;
    detector = nextDetector;
    if (previousDetector) await previousDetector.dispose();
    setStatus('model-state', t('modelReady'), 'connected');
    $('inference-status').textContent = t('modelPrivacy');
    if (systemStarted) scheduleInference(0);
  } catch (error) {
    setStatus('model-state', t('modelError'), 'error');
    $('inference-status').textContent = `${t('modelLoadError')} ${error.message}`;
    showMessage(`${t('modelLoadError')} ${error.message}`);
    await audio.playCue('error');
  }
}

async function refreshCameraDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  cameraDevices = (await navigator.mediaDevices.enumerateDevices()).filter((item) => item.kind === 'videoinput');
  const selected = cameraStream?.getVideoTracks()[0]?.getSettings().deviceId ?? pendingDeviceId;
  cameraSelect.replaceChildren();

  if (!cameraDevices.length) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = t('cameraDefault');
    cameraSelect.append(option);
    cameraSelect.disabled = true;
    return;
  }

  for (const [index, device] of cameraDevices.entries()) {
    const option = document.createElement('option');
    option.value = device.deviceId;
    option.textContent = device.label || `${t('cameraStatus')} ${index + 1}`;
    cameraSelect.append(option);
  }
  const defaultDevice = cameraDevices.find((device) => /back|rear|environment/i.test(device.label));
  cameraSelect.value = selected || defaultDevice?.deviceId || cameraDevices[0].deviceId;
  cameraSelect.disabled = cameraDevices.length < 2;
}

async function openCamera(deviceId = '') {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    throw new Error(t('secureContextError'));
  }
  const video = deviceId
    ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
    : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } };
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video });
  camera.srcObject = stream;
  try {
    await camera.play();
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    camera.srcObject = null;
    throw error;
  }
  cameraStream = stream;
  camera.style.display = 'block';
  overlay.style.display = 'block';
  $('camera-placeholder').hidden = true;
  setStatus('camera-state', t('cameraOn'), 'connected');
  try {
    await refreshCameraDevices();
  } catch (error) {
    cameraSelect.disabled = true;
    showMessage(`${t('cameraSelectError')} ${error.message}`);
  }
}

async function startSystem() {
  if (systemStarted) return;
  $('start-system').disabled = true;
  let cameraAttempted = false;
  try {
    const espAddress = validateEspUrl($('esp-address').value);
    if (!classes.length) await loadClasses();
    if (!detector) await loadModel();
    if (!detector) throw new Error(t('modelLoadError'));
    cameraAttempted = true;
    await openCamera(cameraSelect.value);
    systemStarted = true;
    $('stop-system').disabled = false;
    esp.start(espAddress);
    showMessage(t('noImageUpload'));
    await audio.playCue('startup');
    scheduleInference(0);
  } catch (error) {
    systemStarted = false;
    $('start-system').disabled = false;
    if (cameraAttempted && !cameraStream) setStatus('camera-state', t('cameraError'), 'error');
    showMessage(`${cameraAttempted ? t('cameraPermissionError') : t('modelLoadError')} ${error.message}`);
    await audio.playCue('error');
  }
}

function stopSystem() {
  systemStarted = false;
  window.clearTimeout(inferenceTimer);
  esp.stop();
  window.speechSynthesis?.cancel();
  if (cameraStream) cameraStream.getTracks().forEach((track) => track.stop());
  cameraStream = null;
  camera.srcObject = null;
  camera.style.display = 'none';
  overlay.style.display = 'none';
  overlayContext.clearRect(0, 0, overlay.width, overlay.height);
  $('camera-placeholder').hidden = false;
  $('start-system').disabled = false;
  $('stop-system').disabled = true;
  setStatus('camera-state', t('cameraOff'));
  showMessage(t('readyMessage'));
  audio.playCue('disconnected');
}

async function switchCamera(deviceId) {
  pendingDeviceId = deviceId;
  if (!cameraStream) return;
  cameraStream.getTracks().forEach((track) => track.stop());
  cameraStream = null;
  try {
    await openCamera(deviceId);
    scheduleInference(0);
  } catch (error) {
    setStatus('camera-state', t('cameraError'), 'error');
    showMessage(`${t('cameraSelectError')} ${error.message}`);
    stopSystem();
  }
}

function scheduleInference(delay = 220) {
  window.clearTimeout(inferenceTimer);
  if (systemStarted && detector && cameraStream) {
    inferenceTimer = window.setTimeout(runInference, delay);
  }
}

async function runInference() {
  if (!systemStarted || !detector || !cameraStream || inferenceBusy) return;
  if (camera.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    scheduleInference(100);
    return;
  }
  inferenceBusy = true;
  try {
    const detections = await detector.detect(camera, classes, Number($('confidence').value));
    if (!systemStarted) return;
    drawDetections(detections);
    renderDetections(detections);
    announceNewObjects(detections);
    $('inference-status').textContent = `${t('detectLocal')} · ${detections.length} ${t('items')}`;
  } catch (error) {
    $('inference-status').textContent = `${t('modelLoadError')} ${error.message}`;
    showMessage(`${t('modelLoadError')} ${error.message}`);
    await audio.playCue('error');
    window.clearTimeout(inferenceTimer);
    return;
  } finally {
    inferenceBusy = false;
  }
  scheduleInference(220);
}

function drawDetections(detections) {
  const width = camera.videoWidth;
  const height = camera.videoHeight;
  if (!width || !height) return;
  if (overlay.width !== width || overlay.height !== height) {
    overlay.width = width;
    overlay.height = height;
  }
  overlayContext.clearRect(0, 0, width, height);
  overlayContext.lineWidth = Math.max(2, width / 360);
  overlayContext.font = `bold ${Math.max(15, width / 38)}px Tahoma, Arial`;
  for (const detection of detections) {
    const text = `${detection[currentLanguage()]} ${Math.round(detection.score * 100)}%`;
    const labelWidth = overlayContext.measureText(text).width + 14;
    overlayContext.strokeStyle = '#37d6b2';
    overlayContext.fillStyle = '#37d6b2';
    overlayContext.strokeRect(detection.x1, detection.y1, detection.x2 - detection.x1, detection.y2 - detection.y1);
    const labelY = Math.max(0, detection.y1 - 29);
    overlayContext.fillRect(detection.x1, labelY, labelWidth, 29);
    overlayContext.fillStyle = '#06231d';
    overlayContext.fillText(text, detection.x1 + 7, Math.max(20, labelY + 21));
  }
}

function renderDetections(detections) {
  $('detection-count').textContent = String(detections.length);
  const list = $('detection-list');
  list.replaceChildren();
  if (!detections.length) {
    const empty = document.createElement('li');
    empty.className = 'empty-state';
    empty.textContent = t('noDetections');
    list.append(empty);
    $('last-object').textContent = t('noObject');
    return;
  }

  for (const detection of detections.slice(0, 8)) {
    const row = document.createElement('li');
    const name = document.createElement('span');
    const score = document.createElement('strong');
    name.textContent = detection[currentLanguage()];
    score.textContent = `${Math.round(detection.score * 100)}%`;
    row.append(name, score);
    list.append(row);
  }
  const first = detections[0];
  $('last-object').textContent = `${first[currentLanguage()]} · ${Math.round(first.score * 100)}%`;
}

function announceNewObjects(detections) {
  if (!detections.length) return;
  const now = Date.now();
  const detection = detections[0];
  const previous = spokenAt.get(detection.classId) ?? 0;
  if (now - previous < SPEECH_COOLDOWN_MS) return;
  spokenAt.set(detection.classId, now);
  audio.speakObject(detection);
  addHistory(detection, now);
  audio.playCue('object_detected');
}

function addHistory(detection, timestamp) {
  const entry = { ...detection, timestamp };
  history.unshift(entry);
  history.splice(MAX_HISTORY);
  const list = $('history-list');
  list.replaceChildren();
  for (const item of history) {
    const row = document.createElement('li');
    const time = new Date(item.timestamp).toLocaleTimeString(currentLanguage() === 'ar' ? 'ar' : 'en', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
    row.textContent = `${time} — ${item[currentLanguage()]} (${Math.round(item.score * 100)}%)`;
    list.append(row);
  }
}

function validateEspUrl(value) {
  const url = new URL(value.trim());
  if (url.protocol !== 'http:' || !url.hostname) {
    throw new Error('ESP32 must use its local HTTP address (http://192.168.4.1).');
  }
  return url.href.replace(/\/+$/, '');
}

function updateConnection(connected) {
  setStatus('esp-state', connected ? t('espConnected') : t('espDisconnected'), connected ? 'connected' : 'error');
  if (connected) {
    audio.playCue('connected');
  } else {
    const wasActive = systemStarted || lastObstacle;
    clearSensorReading();
    if (wasActive) audio.playCue('disconnected');
  }
}

function clearSensorReading() {
  lastSensorObstacle = false;
  lastSensorFault = false;
  lastDistance = -1;
  lastObstacle = false;
  $('distance-value').textContent = '--';
  $('distance-value').parentElement.classList.remove('danger');
  $('obstacle-card').classList.remove('alert');
  $('obstacle-state').textContent = t('obstacleUnknown');
  $('motor-state').textContent = t('motorUnknown');
}

function updateReading(reading) {
  const hasDistance = reading.distanceCm >= 0;
  lastSensorObstacle = reading.obstacle;
  lastSensorFault = reading.sensorFault;
  lastDistance = reading.distanceCm;
  const near = lastSensorFault || lastSensorObstacle || (hasDistance && reading.distanceCm <= Number($('threshold').value));
  const transitionToAlert = near && !lastObstacle;
  $('distance-value').textContent = hasDistance ? reading.distanceCm.toFixed(1) : '--';
  $('distance-value').parentElement.classList.toggle('danger', near);
  $('obstacle-card').classList.toggle('alert', near);
  $('obstacle-state').textContent = lastSensorFault ? t('sensorFault') : near ? t('obstacleNear') : hasDistance ? t('pathClear') : t('obstacleUnknown');
  $('motor-state').textContent = reading.motor ? t('motorOn') : t('motorOff');
  lastObstacle = near;

  const now = Date.now();
  if (transitionToAlert && now - (announcedAt.get('obstacle') ?? 0) >= ALERT_DEBOUNCE_MS) {
    announcedAt.set('obstacle', now);
    showMessage(t('obstacleAlert'));
    audio.playCue('obstacle');
  }
}

async function testConnection() {
  try {
    const address = validateEspUrl($('esp-address').value);
    esp.testConnection(address);
    showMessage(`${t('permissionHint')} ${t('noImageUpload')}`);
  } catch (error) {
    $('network-status').textContent = error.message;
    showMessage(`${t('espHttpError')} ${error.message}`);
  }
}

async function prepareOffline() {
  const button = $('offline-prepare');
  button.disabled = true;
  button.textContent = t('offlinePreparing');
  try {
    const registration = await navigator.serviceWorker?.ready;
    if (!registration?.active) throw new Error(t('offlineWorkerMissing'));
    const cache = await caches.open('smart-cane-runtime-v1');
    const audioUrls = ['startup', 'connected', 'disconnected', 'obstacle', 'object_detected', 'error']
      .map((name) => new URL(`${import.meta.env.BASE_URL}assets/audio/${name}.wav`, document.baseURI).href);
    const wasmUrls = performance.getEntriesByType('resource')
      .map((entry) => new URL(entry.name))
      .filter((url) => url.origin === location.origin && /ort-wasm.*\.wasm$/i.test(url.pathname))
      .map((url) => url.href);
    if (!wasmUrls.length) throw new Error(t('runtimeWasmMissing'));
    const urls = [modelUrl.href, classNamesUrl.href, ...new Set(wasmUrls), ...audioUrls];
    let completed = 0;
    for (const url of urls) {
      const response = await fetch(url, { cache: 'no-store' });
      if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
      await cache.put(url, response);
      completed += 1;
      button.textContent = `${t('offlinePreparing')} ${completed}/${urls.length}`;
    }
    showMessage(t('offlineReady'));
    button.textContent = t('offlineReady');
    await audio.playCue('connected');
  } catch (error) {
    showMessage(`${t('offlinePrepareError')} ${error.message}`);
    button.textContent = t('offlinePrepare');
  } finally {
    button.disabled = false;
  }
}

function setupSettings() {
  const storedLanguage = localStorage.getItem('smart-cane-language') ?? 'ar';
  $('language').value = storedLanguage;
  setLanguage(storedLanguage);

  $('mute-toggle').checked = audio.muted;
  $('speech-toggle').checked = audio.speakObjects;
  $('volume').value = String(audio.volume);
  $('volume-value').textContent = `${Math.round(audio.volume * 100)}%`;

  const threshold = Number(localStorage.getItem('smart-cane-threshold') ?? 60);
  $('threshold').value = String(Math.max(20, Math.min(200, threshold)));
  updateThresholdLabel();

  const confidence = Number(localStorage.getItem('smart-cane-confidence') ?? 0.45);
  $('confidence').value = String(Math.max(0.2, Math.min(0.9, confidence)));
  $('confidence-value').textContent = `${Math.round(Number($('confidence').value) * 100)}%`;

  const savedUrl = localStorage.getItem('smart-cane-esp-url');
  if (savedUrl) $('esp-address').value = savedUrl;
}

function updateThresholdLabel() {
  const suffix = currentLanguage() === 'ar' ? ' سم' : ' cm';
  $('threshold-value').textContent = `${$('threshold').value}${suffix}`;
  if (lastDistance >= 0 || lastSensorObstacle) {
    const near = lastSensorObstacle || (lastDistance >= 0 && lastDistance <= Number($('threshold').value));
    $('obstacle-card').classList.toggle('alert', near);
    $('distance-value').parentElement.classList.toggle('danger', near);
    $('obstacle-state').textContent = near ? t('obstacleNear') : lastDistance >= 0 ? t('pathClear') : t('obstacleUnknown');
    lastObstacle = near;
  }
}

function renderHistory() {
  const list = $('history-list');
  list.replaceChildren();
  if (!history.length) {
    const empty = document.createElement('li');
    empty.className = 'empty-state';
    empty.textContent = t('emptyHistory');
    list.append(empty);
    return;
  }
  for (const item of history) {
    const row = document.createElement('li');
    const time = new Date(item.timestamp).toLocaleTimeString(currentLanguage() === 'ar' ? 'ar' : 'en');
    row.textContent = `${time} — ${item[currentLanguage()]} (${Math.round(item.score * 100)}%)`;
    list.append(row);
  }
}

function setupServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register(new URL(`${import.meta.env.BASE_URL}service-worker.js`, document.baseURI))
    .then(() => showMessage(t('readyMessage')))
    .catch((error) => showMessage(`${t('offlineWorkerError')} ${error.message}`));
}

function bindControls() {
  $('start-system').addEventListener('click', startSystem);
  $('stop-system').addEventListener('click', stopSystem);
  $('test-connection').addEventListener('click', testConnection);
  $('camera-select').addEventListener('change', (event) => switchCamera(event.target.value));
  $('threshold').addEventListener('input', () => {
    localStorage.setItem('smart-cane-threshold', $('threshold').value);
    updateThresholdLabel();
    if (lastObstacle) {
      updateReading({
        distanceCm: lastDistance,
        obstacle: lastSensorObstacle,
        sensorFault: lastSensorFault,
        motor: $('motor-state').textContent === t('motorOn')
      });
    }
  });
  $('mute-toggle').addEventListener('change', (event) => audio.setMuted(event.target.checked));
  $('speech-toggle').addEventListener('change', (event) => audio.setSpeakObjects(event.target.checked));
  $('volume').addEventListener('input', (event) => {
    audio.setVolume(event.target.value);
    $('volume-value').textContent = `${Math.round(audio.volume * 100)}%`;
  });
  $('language').addEventListener('change', (event) => {
    localStorage.setItem('smart-cane-language', event.target.value);
    setLanguage(event.target.value);
    updateThresholdLabel();
    refreshCameraDevices();
    renderDetections([]);
    renderHistory();
  });
  $('esp-address').addEventListener('change', (event) => {
    localStorage.setItem('smart-cane-esp-url', event.target.value);
  });
  $('confidence').addEventListener('input', (event) => {
    localStorage.setItem('smart-cane-confidence', event.target.value);
    $('confidence-value').textContent = `${Math.round(Number(event.target.value) * 100)}%`;
  });
  $('offline-prepare').addEventListener('click', prepareOffline);
}

async function initialize() {
  setupSettings();
  bindControls();
  setupServiceWorker();
  $('model-state').textContent = t('modelLoading');
  try {
    await Promise.all([loadClasses(), loadModel()]);
  } catch (error) {
    setStatus('model-state', t('modelError'), 'error');
    showMessage(`${t('modelLoadError')} ${error.message}`);
  }
  $('network-status').textContent = t('espWaiting');
  if (navigator.mediaDevices?.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', refreshCameraDevices);
  }
}

window.addEventListener('pagehide', () => {
  systemStarted = false;
  window.clearTimeout(inferenceTimer);
  esp.stop();
  cameraStream?.getTracks().forEach((track) => track.stop());
  detector?.dispose();
  window.speechSynthesis?.cancel();
});

initialize();
