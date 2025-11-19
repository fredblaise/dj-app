const qs = (selector, scope = document) => scope.querySelector(selector);

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const formatTime = (seconds = 0) => {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '0:00';
  }
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60)
    .toString()
    .padStart(2, '0');
  return `${mins}:${secs}`;
};

const formatBytes = (bytes) => {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${value.toFixed(exponent === 0 ? 0 : 1)} ${units[exponent]}`;
};

const quantizeTime = (time, bpm, division = 0.25) => {
  if (!bpm || !Number.isFinite(time)) return time;
  const beatLength = 60 / bpm;
  const grid = beatLength * division;
  return Math.round(time / grid) * grid;
};

const buildPeaks = (channelData, width) => {
  const sampleCount = channelData.length;
  if (!sampleCount || !width) return [];
  const blockSize = Math.max(1, Math.floor(sampleCount / width));
  const peaks = new Array(width).fill(0);
  for (let i = 0; i < width; i++) {
    const start = i * blockSize;
    let sum = 0;
    for (let j = 0; j < blockSize && start + j < sampleCount; j++) {
      sum += Math.abs(channelData[start + j]);
    }
    peaks[i] = sum / blockSize;
  }
  const max = Math.max(...peaks, 0.00001);
  return peaks.map((value) => value / max);
};

const estimateBpm = (buffer) => {
  try {
    const channelData = buffer.getChannelData(0);
    const sampleRate = buffer.sampleRate;
    const blockSize = 1024;
    const blockCount = Math.floor(channelData.length / blockSize);
    if (blockCount < 10) return null;

    const envelope = new Float32Array(blockCount);
    for (let i = 0; i < blockCount; i++) {
      let sum = 0;
      for (let j = 0; j < blockSize; j++) {
        sum += Math.abs(channelData[i * blockSize + j]);
      }
      envelope[i] = sum / blockSize;
    }

    const minBpm = 60;
    const maxBpm = 180;
    const minLag = Math.max(1, Math.floor((sampleRate * 60) / (maxBpm * blockSize)));
    const maxLag = Math.max(minLag + 1, Math.floor((sampleRate * 60) / (minBpm * blockSize)));
    let bestScore = 0;
    let bestLag = 0;

    for (let lag = minLag; lag <= maxLag; lag++) {
      let score = 0;
      for (let i = 0; i < envelope.length - lag; i++) {
        score += envelope[i] * envelope[i + lag];
      }
      if (score > bestScore) {
        bestScore = score;
        bestLag = lag;
      }
    }

    if (!bestLag) return null;
    const bpm = Math.round((sampleRate * 60) / (bestLag * blockSize));
    return bpm >= 50 && bpm <= 200 ? bpm : null;
  } catch (error) {
    console.warn('BPM estimation failed', error);
    return null;
  }
};

class Deck {
  constructor(element, engine) {
    this.container = element;
    this.engine = engine;
    this.audio = qs('audio', element);
    this.trackLoader = qs('.track-loader', element);
    this.trackTitle = qs('.track-title', element);
    this.timeCurrentEl = qs('.time-current', element);
    this.timeTotalEl = qs('.time-total', element);
    this.bpmEl = qs('.bpm-readout', element);
    this.waveformCanvas = qs('.waveform', element);
    this.waveformCtx = this.waveformCanvas.getContext('2d');
    this.loopLengthInput = qs('.loop-length', element);
    this.volumeSlider = qs('.volume', element);
    this.pitchSlider = qs('.pitch', element);
    this.eqLowSlider = qs('.eq-low', element);
    this.eqHighSlider = qs('.eq-high', element);

    this.objectUrl = null;
    this.buffer = null;
    this.waveformBase = null;
    this.loopActive = false;
    this.loopIn = null;
    this.loopLength = parseFloat(this.loopLengthInput.value) || 4;
    this.cuePoint = 0;
    this.bpm = null;

    this.setupAudioGraph();
    this.bindEvents();
  }

  setupAudioGraph() {
    const ctx = this.engine.audioCtx;
    this.sourceNode = ctx.createMediaElementSource(this.audio);

    this.lowEq = ctx.createBiquadFilter();
    this.lowEq.type = 'lowshelf';
    this.lowEq.frequency.value = 200;

    this.highEq = ctx.createBiquadFilter();
    this.highEq.type = 'highshelf';
    this.highEq.frequency.value = 4000;

    this.volumeGain = ctx.createGain();
    this.volumeGain.gain.value = parseFloat(this.volumeSlider.value);

    this.crossGain = ctx.createGain();
    this.crossGain.gain.value = 0.7;

    this.sourceNode
      .connect(this.lowEq)
      .connect(this.highEq)
      .connect(this.volumeGain)
      .connect(this.crossGain)
      .connect(this.engine.masterGain);
  }

  bindEvents() {
    this.trackLoader.addEventListener('change', (event) => {
      const [file] = event.target.files;
      if (file) {
        this.loadTrack(file);
      }
    });

    this.container.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-action]');
      if (!button) return;
      this.handleAction(button.dataset.action);
    });

    this.loopLengthInput.addEventListener('input', (event) => {
      this.loopLength = Math.max(parseFloat(event.target.value) || 4, 1);
    });

    this.volumeSlider.addEventListener('input', (event) => {
      const value = clamp(parseFloat(event.target.value), 0, 1);
      this.volumeGain.gain.value = value;
    });

    this.pitchSlider.addEventListener('input', () => {
      this.applyPitchFromSlider();
    });

    this.eqLowSlider.addEventListener('input', (event) => {
      this.lowEq.gain.value = parseFloat(event.target.value);
    });

    this.eqHighSlider.addEventListener('input', (event) => {
      this.highEq.gain.value = parseFloat(event.target.value);
    });

    this.audio.addEventListener('timeupdate', () => {
      if (this.loopActive && this.loopIn !== null) {
        const loopOut = this.loopIn + this.loopLength;
        if (this.audio.currentTime >= loopOut) {
          this.seek(this.loopIn);
        }
      }
      this.updateTimeDisplays();
    });

    this.audio.addEventListener('loadedmetadata', () => {
      this.timeTotalEl.textContent = formatTime(this.audio.duration);
    });

    this.audio.addEventListener('ended', () => {
      this.loopActive = false;
    });
  }

  async loadTrack(file) {
    if (!this.engine.audioCtx) return;
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
    }
    this.objectUrl = URL.createObjectURL(file);
    this.audio.src = this.objectUrl;
    this.audio.load();
    this.trackTitle.textContent = file.name;
    this.container.dataset.loaded = 'true';
    this.loopActive = false;
    this.loopIn = null;
    this.cuePoint = 0;
    this.pitchSlider.value = 0;
    this.applyPitchFromSlider();

    try {
      const arrayBuffer = await file.arrayBuffer();
      const decoded = await this.engine.audioCtx.decodeAudioData(arrayBuffer);
      this.buffer = decoded;
      this.timeTotalEl.textContent = formatTime(decoded.duration);
      this.bpm = estimateBpm(decoded);
      this.bpmEl.textContent = this.bpm ? `BPM ${this.bpm}` : 'BPM —';
      this.drawWaveform(decoded);
    } catch (error) {
      console.error('Unable to decode file', error);
      this.buffer = null;
      this.bpm = null;
      this.bpmEl.textContent = 'BPM —';
    }
  }

  drawWaveform(buffer) {
    if (!this.waveformCanvas) return;
    const width = this.waveformCanvas.width;
    const height = this.waveformCanvas.height;
    const peaks = buildPeaks(buffer.getChannelData(0), width);

    this.waveformBase = document.createElement('canvas');
    this.waveformBase.width = width;
    this.waveformBase.height = height;
    const ctx = this.waveformBase.getContext('2d');
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#68d391';
    ctx.lineWidth = 1;

    peaks.forEach((value, x) => {
      const amplitude = value * (height / 2);
      ctx.beginPath();
      ctx.moveTo(x, height / 2 - amplitude);
      ctx.lineTo(x, height / 2 + amplitude);
      ctx.stroke();
    });
  }

  updateVisuals() {
    if (!this.waveformCtx || !this.waveformBase) return;
    const ctx = this.waveformCtx;
    const width = ctx.canvas.width;
    const height = ctx.canvas.height;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(this.waveformBase, 0, 0, width, height);
    if (!this.audio.duration) return;
    const progress = this.audio.currentTime / this.audio.duration;
    ctx.fillStyle = 'rgba(104, 211, 145, 0.15)';
    ctx.fillRect(0, 0, progress * width, height);
    ctx.strokeStyle = '#ff9f1c';
    ctx.beginPath();
    ctx.moveTo(progress * width, 0);
    ctx.lineTo(progress * width, height);
    ctx.stroke();
  }

  updateTimeDisplays() {
    this.timeCurrentEl.textContent = formatTime(this.audio.currentTime);
    if (this.audio.duration) {
      this.timeTotalEl.textContent = formatTime(this.audio.duration);
    }
  }

  applyPitchFromSlider() {
    const sliderValue = parseFloat(this.pitchSlider.value) || 0;
    const ratio = 1 + sliderValue / 100;
    this.audio.playbackRate = clamp(ratio, 0.5, 2);
  }

  handleAction(action) {
    switch (action) {
      case 'play':
        this.togglePlay();
        break;
      case 'stop':
        this.stop();
        break;
      case 'set-cue':
        this.cuePoint = this.audio.currentTime;
        break;
      case 'jump-cue':
        this.seek(this.cuePoint || 0);
        break;
      case 'loop-toggle':
        this.toggleLoop();
        break;
      case 'loop-exit':
        this.exitLoop();
        break;
      case 'sync':
        this.engine.handleSyncRequest(this);
        break;
      case 'pitch-reset':
        this.pitchSlider.value = 0;
        this.applyPitchFromSlider();
        break;
      default:
        break;
    }
  }

  async togglePlay() {
    if (!this.audio.src) return;
    if (this.audio.paused) {
      await this.engine.audioCtx.resume();
      try {
        await this.audio.play();
      } catch (error) {
        console.error('Playback error', error);
      }
    } else {
      this.audio.pause();
    }
  }

  stop() {
    this.audio.pause();
    this.audio.currentTime = 0;
    this.exitLoop();
  }

  toggleLoop() {
    if (!this.audio.src) return;
    if (this.loopActive) {
      this.exitLoop();
      return;
    }
    this.loopIn = this.audio.currentTime;
    this.loopLength = Math.max(parseFloat(this.loopLengthInput.value) || 4, 1);
    this.loopActive = true;
    this.container.dataset.loop = 'true';
  }

  exitLoop() {
    this.loopActive = false;
    this.loopIn = null;
    delete this.container.dataset.loop;
  }

  seek(time) {
    if (!this.audio.duration) return;
    let target = clamp(time, 0, this.audio.duration - 0.05);
    if (this.engine.quantize && this.bpm) {
      target = quantizeTime(target, this.bpm);
    }
    this.audio.currentTime = target;
  }

  setCrossfadeGain(value) {
    this.crossGain.gain.value = clamp(value, 0, 1);
  }

  syncTo(deck) {
    if (!this.bpm || !deck?.bpm) return;
    const targetBpm = deck.bpm * deck.audio.playbackRate;
    const ratio = targetBpm / this.bpm;
    const sliderValue = clamp((ratio - 1) * 100, -8, 8);
    this.pitchSlider.value = sliderValue.toFixed(1);
    this.applyPitchFromSlider();

    if (this.engine.quantize && deck.audio.duration && this.audio.duration) {
      const relative = deck.audio.currentTime / deck.audio.duration;
      this.seek(relative * this.audio.duration);
    }
  }

  hasTrack() {
    return Boolean(this.audio?.src);
  }

  silence() {
    this.audio.pause();
    this.audio.currentTime = 0;
    this.exitLoop();
  }
}

class TrackLibrary {
  constructor(engine) {
    this.engine = engine;
    this.loader = qs('#libraryLoader');
    this.searchInput = qs('#librarySearch');
    this.list = qs('#libraryList');
    this.template = qs('#libraryRowTemplate');
    this.items = [];
    this.bindEvents();
  }

  bindEvents() {
    this.loader.addEventListener('change', (event) => {
      const files = Array.from(event.target.files || []);
      if (!files.length) return;
      files.forEach((file) => {
        this.items.push({
          id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
          file,
        });
      });
      event.target.value = '';
      this.render();
    });

    this.searchInput.addEventListener('input', () => this.render());
  }

  render() {
    this.list.innerHTML = '';
    const query = this.searchInput.value?.toLowerCase() ?? '';
    this.items
      .filter((item) => item.file.name.toLowerCase().includes(query))
      .forEach((item) => {
        const fragment = this.template.content.cloneNode(true);
        fragment.querySelector('.track-name').textContent = item.file.name;
        fragment.querySelector('.track-detail').textContent = `${formatBytes(
          item.file.size
        )} • ${item.file.type || 'audio'}`;
        fragment.querySelectorAll('button').forEach((button) => {
          button.addEventListener('click', () => {
            if (!this.engine.audioCtx) {
              alert('Enable the audio engine first.');
              return;
            }
            this.engine.loadFileOnDeck(button.dataset.target, item.file);
          });
        });
        this.list.appendChild(fragment);
      });
  }
}

class MixerApp {
  constructor() {
    this.audioCtx = null;
    this.masterGain = null;
    this.decks = {};
    this.quantize = true;
    this.crossfaderEl = qs('#crossfader');
    this.masterVolEl = qs('#masterVolume');
    this.quantizeToggle = qs('#quantizeToggle');
    this.engineButton = qs('#engineToggle');
    this.sampleRateEl = qs('#sampleRate');
    this.latencyEl = qs('#latencyEstimate');
    this.panicButton = qs('#panicButton');
    this.library = new TrackLibrary(this);
    this.rafId = null;

    this.engineButton.addEventListener('click', () => this.enable());
    this.crossfaderEl.addEventListener('input', () => this.applyCrossfade());
    this.masterVolEl.addEventListener('input', () => this.updateMasterVolume());
    this.quantizeToggle.addEventListener('change', (event) => {
      this.quantize = event.target.checked;
    });
    this.panicButton.addEventListener('click', () => this.triggerPanic());
  }

  async enable() {
    if (this.audioCtx) return;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AudioContextClass();
      this.masterGain = this.audioCtx.createGain();
      this.masterGain.gain.value = parseFloat(this.masterVolEl.value);
      this.masterGain.connect(this.audioCtx.destination);
      this.decks.deckA = new Deck(qs('#deckA'), this);
      this.decks.deckB = new Deck(qs('#deckB'), this);
      await this.audioCtx.resume();
      this.applyCrossfade();
      this.engineButton.disabled = true;
      document.body.classList.add('engine-ready');
      this.sampleRateEl.textContent = `${Math.round(this.audioCtx.sampleRate)} Hz`;
      this.latencyEl.textContent = this.audioCtx.baseLatency
        ? `${(this.audioCtx.baseLatency * 1000).toFixed(1)} ms`
        : 'browser-defined';
      this.startRenderLoop();
    } catch (error) {
      console.error('Failed to start audio engine', error);
      alert('Audio engine could not start. Check browser support.');
    }
  }

  applyCrossfade() {
    if (!this.decks.deckA || !this.decks.deckB) return;
    const position = parseFloat(this.crossfaderEl.value);
    const gainA = Math.cos(position * 0.5 * Math.PI);
    const gainB = Math.cos((1 - position) * 0.5 * Math.PI);
    this.decks.deckA.setCrossfadeGain(gainA);
    this.decks.deckB.setCrossfadeGain(gainB);
  }

  updateMasterVolume() {
    if (!this.masterGain) return;
    const value = clamp(parseFloat(this.masterVolEl.value), 0, 1);
    this.masterGain.gain.value = value;
  }

  handleSyncRequest(requestingDeck) {
    const otherDeck = requestingDeck === this.decks.deckA ? this.decks.deckB : this.decks.deckA;
    if (!otherDeck?.hasTrack()) return;
    requestingDeck.syncTo(otherDeck);
  }

  loadFileOnDeck(deckId, file) {
    const deck = this.decks[deckId];
    if (!deck) return;
    deck.loadTrack(file);
  }

  triggerPanic() {
    Object.values(this.decks).forEach((deck) => deck?.silence());
    this.masterVolEl.value = 0;
    this.updateMasterVolume();
  }

  startRenderLoop() {
    const draw = () => {
      Object.values(this.decks).forEach((deck) => deck?.updateVisuals());
      this.rafId = requestAnimationFrame(draw);
    };
    draw();
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new MixerApp();
});
