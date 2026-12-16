// Procedural hard-sci-fi Web Audio API synthesizer for EXODUS 2950.
// Zero external audio assets required; respects browser autoplay policies.

const AUDIO_PREF_KEY = 'exodus_2950_audio_v1';

export type SoundEffectId =
  | 'click'
  | 'tab'
  | 'taskStart'
  | 'taskComplete'
  | 'radar'
  | 'probe'
  | 'burn'
  | 'factory'
  | 'jettison'
  | 'certify'
  | 'alert'
  | 'arrive';

export interface AudioPrefs {
  muted: boolean;
  ambient: boolean;
}

function loadPrefs(): AudioPrefs {
  try {
    const raw = localStorage.getItem(AUDIO_PREF_KEY);
    if (!raw) return { muted: false, ambient: true };
    const parsed = JSON.parse(raw) as Partial<AudioPrefs>;
    return {
      muted: Boolean(parsed.muted),
      ambient: parsed.ambient !== undefined ? Boolean(parsed.ambient) : true,
    };
  } catch {
    return { muted: false, ambient: true };
  }
}

function savePrefs(prefs: AudioPrefs): void {
  try {
    localStorage.setItem(AUDIO_PREF_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors
  }
}

class ShipAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: AudioNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private ambientNodes: {
    gain: GainNode;
    osc1: OscillatorNode;
    osc2: OscillatorNode;
    noise: AudioBufferSourceNode;
  } | null = null;
  private prefs: AudioPrefs = loadPrefs();
  private lastPlayedAt: Record<string, number> = {};

  public getPrefs(): AudioPrefs {
    return { ...this.prefs };
  }

  public setMuted(muted: boolean): AudioPrefs {
    this.prefs = { ...this.prefs, muted };
    savePrefs(this.prefs);
    this.syncMasterGain();
    if (!muted) {
      this.ensureContext();
      this.syncAmbient();
    }
    return this.getPrefs();
  }

  public setAmbient(ambient: boolean): AudioPrefs {
    this.prefs = { ...this.prefs, ambient };
    savePrefs(this.prefs);
    this.ensureContext();
    this.syncAmbient();
    return this.getPrefs();
  }

  public unlock(): void {
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().then(() => {
        this.syncAmbient();
      });
    } else {
      this.syncAmbient();
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      const ctx = new AudioCtx();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.ratio.value = 4;

      const master = ctx.createGain();
      master.gain.value = this.prefs.muted ? 0 : 0.72;

      comp.connect(master);
      master.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = comp; // route all SFX through compressor -> masterGain
      // Keep reference to actual output gain by storing on comp or switching:
      this.outputGainNode = master;
      this.noiseBuffer = this.createNoiseBuffer(ctx);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private outputGainNode: GainNode | null = null;

  private syncMasterGain(): void {
    if (!this.ctx || !this.outputGainNode) return;
    const now = this.ctx.currentTime;
    this.outputGainNode.gain.setTargetAtTime(this.prefs.muted ? 0 : 0.72, now, 0.03);
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    // Slightly warm pink-ish noise
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.18) * 1.4));
    }
    return buf;
  }

  private syncAmbient(): void {
    const ctx = this.ctx;
    const dest = this.masterGain;
    if (!ctx || !dest || !this.noiseBuffer) return;

    const shouldRun = this.prefs.ambient && !this.prefs.muted;
    const now = ctx.currentTime;

    if (shouldRun && !this.ambientNodes) {
      const ambGain = ctx.createGain();
      ambGain.gain.setValueAtTime(0.0001, now);
      ambGain.gain.exponentialRampToValueAtTime(0.055, now + 1.2);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 145;
      lp.Q.value = 1.1;

      const osc1 = ctx.createOscillator();
      osc1.type = 'sine';
      osc1.frequency.value = 54; // Reactor harmonic

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 81; // Fifth harmonic, subtle
      const g2 = ctx.createGain();
      g2.gain.value = 0.28;

      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      noise.loop = true;
      const nFilter = ctx.createBiquadFilter();
      nFilter.type = 'bandpass';
      nFilter.frequency.value = 220;
      nFilter.Q.value = 0.9;
      const nGain = ctx.createGain();
      nGain.gain.value = 0.16;

      osc1.connect(lp);
      osc2.connect(g2);
      g2.connect(lp);
      noise.connect(nFilter);
      nFilter.connect(nGain);
      nGain.connect(ambGain);

      lp.connect(ambGain);
      ambGain.connect(dest);

      osc1.start(now);
      osc2.start(now);
      noise.start(now);

      this.ambientNodes = { gain: ambGain, osc1, osc2, noise };
    } else if (this.ambientNodes) {
      const target = shouldRun ? 0.055 : 0.0001;
      this.ambientNodes.gain.gain.setTargetAtTime(target, now, 0.25);
    }
  }

  public play(id: SoundEffectId): void {
    if (this.prefs.muted) return;

    const perfNow = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const minCooldown = id === 'click' || id === 'tab' ? 40 : id === 'taskComplete' ? 120 : 80;
    if (perfNow - (this.lastPlayedAt[id] ?? 0) < minCooldown) return;
    this.lastPlayedAt[id] = perfNow;

    const ctx = this.ensureContext();
    const dest = this.masterGain;
    if (!ctx || !dest) return;
    this.syncAmbient();

    const t = ctx.currentTime;

    switch (id) {
      case 'click': {
        this.tone(ctx, dest, t, 'triangle', 920, 520, 0.032, 0.09);
        break;
      }

      case 'tab': {
        this.tone(ctx, dest, t, 'sine', 640, 820, 0.045, 0.08);
        break;
      }

      case 'taskStart': {
        this.tone(ctx, dest, t, 'sine', 440, 440, 0.06, 0.11);
        this.tone(ctx, dest, t + 0.055, 'sine', 660, 660, 0.09, 0.11);
        break;
      }

      case 'taskComplete': {
        this.tone(ctx, dest, t, 'sine', 523.25, 523.25, 0.11, 0.13);
        this.tone(ctx, dest, t + 0.085, 'sine', 783.99, 783.99, 0.22, 0.14);
        this.tone(ctx, dest, t + 0.085, 'triangle', 1046.5, 1046.5, 0.16, 0.05);
        break;
      }

      case 'radar': {
        this.tone(ctx, dest, t, 'sine', 1240, 620, 0.28, 0.14);
        this.tone(ctx, dest, t + 0.24, 'sine', 960, 480, 0.26, 0.06);
        break;
      }

      case 'probe': {
        this.noiseBurst(ctx, dest, t, 1400, 420, 0.24, 0.15);
        this.tone(ctx, dest, t + 0.06, 'sine', 980, 1180, 0.11, 0.11);
        break;
      }

      case 'burn': {
        this.noiseBurst(ctx, dest, t, 260, 95, 0.45, 0.24);
        this.tone(ctx, dest, t, 'sawtooth', 92, 54, 0.4, 0.12);
        this.tone(ctx, dest, t + 0.02, 'sine', 380, 290, 0.12, 0.08);
        break;
      }

      case 'factory': {
        this.tone(ctx, dest, t, 'square', 180, 120, 0.07, 0.08);
        this.tone(ctx, dest, t + 0.07, 'sine', 420, 560, 0.11, 0.1);
        break;
      }

      case 'jettison': {
        this.noiseBurst(ctx, dest, t, 1900, 280, 0.34, 0.18);
        this.tone(ctx, dest, t, 'sine', 240, 110, 0.22, 0.09);
        break;
      }

      case 'certify': {
        this.tone(ctx, dest, t, 'sine', 440, 440, 0.18, 0.13);
        this.tone(ctx, dest, t + 0.11, 'sine', 554.37, 554.37, 0.2, 0.13);
        this.tone(ctx, dest, t + 0.22, 'sine', 659.25, 659.25, 0.36, 0.15);
        this.tone(ctx, dest, t + 0.34, 'sine', 880, 880, 0.42, 0.1);
        break;
      }

      case 'alert': {
        this.tone(ctx, dest, t, 'sawtooth', 260, 210, 0.19, 0.16, 620);
        this.tone(ctx, dest, t + 0.22, 'sawtooth', 260, 195, 0.24, 0.16, 620);
        break;
      }

      case 'arrive': {
        this.tone(ctx, dest, t, 'sine', 330, 440, 0.25, 0.14);
        this.tone(ctx, dest, t + 0.14, 'sine', 440, 659.25, 0.32, 0.15);
        this.tone(ctx, dest, t + 0.28, 'sine', 880, 880, 0.45, 0.12);
        break;
      }
    }
  }

  private tone(
    ctx: AudioContext,
    dest: AudioNode,
    startTime: number,
    type: OscillatorType,
    freqStart: number,
    freqEnd: number,
    duration: number,
    peakGain: number,
    lowpassHz?: number
  ): void {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, startTime);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), startTime + duration);
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.012, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    if (lowpassHz) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = lowpassHz;
      osc.connect(lp);
      lp.connect(gain);
    } else {
      osc.connect(gain);
    }

    gain.connect(dest);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  private noiseBurst(
    ctx: AudioContext,
    dest: AudioNode,
    startTime: number,
    freqStart: number,
    freqEnd: number,
    duration: number,
    peakGain: number
  ): void {
    if (!this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.4;
    filter.frequency.setValueAtTime(freqStart, startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), startTime + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    src.start(startTime);
    src.stop(startTime + duration + 0.03);
  }
}

export const shipAudio = new ShipAudioEngine();
