/**
 * SSB Online — Web Audio Engine
 *
 * Handles microphone capture, SSB-like bandpass filtering,
 * QRM noise generation / mixing, and received-audio playback.
 *
 * Exposed globally as  window.AudioEngine
 */

(function () {
  'use strict';

  class AudioEngine {
    constructor() {
      /** @type {AudioContext|null} */
      this.audioContext = null;

      /** @type {MediaStream|null} */
      this.micStream = null;

      /** @type {MediaStreamAudioSourceNode|null} */
      this.micSource = null;

      /** @type {AnalyserNode|null} */
      this.analyser = null;

      /** @type {ScriptProcessorNode|null} */
      this.scriptProcessor = null;

      /** @type {BiquadFilterNode|null} */
      this.ssbBandpassHigh = null; // high-pass leg (300 Hz)

      /** @type {BiquadFilterNode|null} */
      this.ssbBandpassLow = null;  // low-pass leg (2700 Hz)

      /** @type {GainNode|null} */
      this.noiseGain = null;

      /** @type {AudioBufferSourceNode|null} */
      this.noiseSource = null;

      /** @type {GainNode|null} */
      this.noiseLFO = null; // random crackling modulator

      /** @type {number} QRM volume 0-1 */
      this.qrmLevel = 0.3;

      /** @type {boolean} */
      this.isTransmitting = false;

      /**
       * Callback invoked with a plain Array of float samples when the mic
       * produces a new chunk while transmitting.
       * @type {function(number[])|null}
       */
      this.onAudioData = null;

      /** Target (logical) sample rate — used when down-sampling before send */
      this.sampleRate = 8000;

      /** @type {number} Internal interval id for crackling modulation */
      this._crackleInterval = null;

      /** @type {boolean} Has init() been called successfully? */
      this._ready = false;
    }

    /* ------------------------------------------------------------------ */
    /*  Initialisation                                                     */
    /* ------------------------------------------------------------------ */

    /**
     * Create the AudioContext, request microphone access, and wire the
     * entire audio graph.
     *
     * Must be called from a user-gesture handler (click / keydown) so the
     * browser's autoplay policy allows the context to start.
     */
    async init() {
      if (this._ready) return;

      try {
        // Create context — we use the device's native sample rate for best
        // quality on the capture side; down-sampling happens in software
        // before we hand data to the callback.
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        this.audioContext = new AudioCtx();

        // Resume if suspended (autoplay policy)
        if (this.audioContext.state === 'suspended') {
          await this.audioContext.resume();
        }

        // Request microphone
        this.micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
          video: false,
        });

        this.setupMicCapture();
        this.setupQRMNoise();

        this._ready = true;
        console.log('[AudioEngine] Initialised — native SR:', this.audioContext.sampleRate);
      } catch (err) {
        console.error('[AudioEngine] init() failed:', err);
        throw err;
      }
    }

    /* ------------------------------------------------------------------ */
    /*  Microphone capture & SSB filtering                                 */
    /* ------------------------------------------------------------------ */

    /**
     * Wire: Mic → HPF 300 Hz → LPF 2700 Hz → Analyser → ScriptProcessor
     *
     * While `isTransmitting` is true the ScriptProcessor down-samples each
     * buffer to `this.sampleRate` and fires `this.onAudioData`.
     */
    setupMicCapture() {
      const ctx = this.audioContext;

      // --- source ---
      this.micSource = ctx.createMediaStreamSource(this.micStream);

      // --- SSB bandpass (cascade of highpass + lowpass for steep roll-off) ---
      // High-pass at 300 Hz (remove low-end rumble)
      this.ssbBandpassHigh = ctx.createBiquadFilter();
      this.ssbBandpassHigh.type = 'highpass';
      this.ssbBandpassHigh.frequency.value = 300;
      this.ssbBandpassHigh.Q.value = 0.7;

      // Low-pass at 2700 Hz (remove highs beyond SSB bandwidth)
      this.ssbBandpassLow = ctx.createBiquadFilter();
      this.ssbBandpassLow.type = 'lowpass';
      this.ssbBandpassLow.frequency.value = 2700;
      this.ssbBandpassLow.Q.value = 0.7;

      // --- analyser (for VU meter) ---
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.smoothingTimeConstant = 0.8;

      // --- script processor for data extraction ---
      // bufferSize 4096 keeps latency manageable while giving decent chunks
      this.scriptProcessor = ctx.createScriptProcessor(4096, 1, 1);

      const nativeSR = ctx.sampleRate;
      const targetSR = this.sampleRate;

      this.scriptProcessor.onaudioprocess = (e) => {
        if (!this.isTransmitting || typeof this.onAudioData !== 'function') return;

        const input = e.inputBuffer.getChannelData(0);
        
        // --- check for absolute silence (OS mic privacy block) ---
        let maxVal = 0;
        for (let i = 0; i < input.length; i++) {
          if (Math.abs(input[i]) > maxVal) maxVal = Math.abs(input[i]);
        }
        
        if (maxVal === 0) {
          console.warn('[AudioEngine] Mic input is completely silent (all 0s). Check Windows Privacy Settings for Microphone access!');
        }

        // --- down-sample from native SR to targetSR ---
        const ratio = nativeSR / targetSR;
        const outLen = Math.floor(input.length / ratio);
        const downsampled = new Float32Array(outLen);

        for (let i = 0; i < outLen; i++) {
          // Simple linear-interpolation resampler
          const srcIdx = i * ratio;
          const idx0 = Math.floor(srcIdx);
          const idx1 = Math.min(idx0 + 1, input.length - 1);
          const frac = srcIdx - idx0;
          downsampled[i] = input[idx0] * (1 - frac) + input[idx1] * frac;
        }

        // Explicitly mute output buffer so user doesn't hear themselves
        const output = e.outputBuffer.getChannelData(0);
        for (let i = 0; i < output.length; i++) output[i] = 0;

        // Convert Float32Array → plain Array for Socket.IO JSON transport
        this.onAudioData(Array.from(downsampled));
      };

      // Wire the graph  (mic is NOT connected to destination — no sidetone)
      this.micSource.connect(this.ssbBandpassHigh);
      this.ssbBandpassHigh.connect(this.ssbBandpassLow);
      this.ssbBandpassLow.connect(this.analyser);
      this.analyser.connect(this.scriptProcessor);

      // ScriptProcessorNode requires an output connection even if unused
      this.scriptProcessor.connect(ctx.destination);
      // Mute the monitor output so the user doesn't hear themselves
      // (ScriptProcessor output is silent because we never write to it)
    }

    /* ------------------------------------------------------------------ */
    /*  Transmit control                                                   */
    /* ------------------------------------------------------------------ */

    startTransmit() {
      if (!this._ready) return;
      this.isTransmitting = true;

      // Resume context if it was suspended (Safari, iOS)
      if (this.audioContext && this.audioContext.state === 'suspended') {
        this.audioContext.resume();
      }
    }

    stopTransmit() {
      this.isTransmitting = false;
    }

    /* ------------------------------------------------------------------ */
    /*  QRM noise generation                                               */
    /* ------------------------------------------------------------------ */

    /**
     * Create a looping white-noise buffer → bandpass (200-3000 Hz) →
     * gain node → destination.
     *
     * A random crackling modulator periodically varies the gain to mimic
     * real HF-band static / QRM.
     */
    setupQRMNoise() {
      const ctx = this.audioContext;
      const sr = ctx.sampleRate;

      // --- white noise buffer (2 seconds, looped) ---
      const bufLen = sr * 2;
      const noiseBuf = ctx.createBuffer(1, bufLen, sr);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufLen; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      this.noiseSource = ctx.createBufferSource();
      this.noiseSource.buffer = noiseBuf;
      this.noiseSource.loop = true;

      // --- bandpass the noise to radio-static range ---
      const noiseHP = ctx.createBiquadFilter();
      noiseHP.type = 'highpass';
      noiseHP.frequency.value = 200;
      noiseHP.Q.value = 0.5;

      const noiseLP = ctx.createBiquadFilter();
      noiseLP.type = 'lowpass';
      noiseLP.frequency.value = 3000;
      noiseLP.Q.value = 0.5;

      // --- gain for overall QRM level ---
      this.noiseGain = ctx.createGain();
      this.noiseGain.gain.value = this.qrmLevel * 0.5;

      // Wire: noise → HP → LP → gain → destination
      this.noiseSource.connect(noiseHP);
      noiseHP.connect(noiseLP);
      noiseLP.connect(this.noiseGain);
      this.noiseGain.connect(ctx.destination);

      this.noiseSource.start(0);

      // --- crackling modulator ---
      // Randomly vary the noise gain to simulate band-condition fluctuations
      this._crackleInterval = setInterval(() => {
        if (!this.noiseGain) return;
        const base = this.qrmLevel * 0.5;
        // Occasional spikes to simulate atmospheric crashes
        const spike = Math.random() < 0.08 ? (Math.random() * 0.4) : 0;
        // Gentle random walk
        const jitter = (Math.random() - 0.5) * 0.1;
        const target = Math.max(0, base + jitter + spike);

        // Use setTargetAtTime for a smooth ramp — tau ≈ 30 ms
        this.noiseGain.gain.setTargetAtTime(
          target,
          this.audioContext.currentTime,
          0.03
        );
      }, 100); // modulate ~ 10 times per second
    }

    /* ------------------------------------------------------------------ */
    /*  QRM level control                                                  */
    /* ------------------------------------------------------------------ */

    /**
     * @param {number} level  0.0 – 1.0
     */
    setQRMLevel(level) {
      this.qrmLevel = Math.max(0, Math.min(1, level));
      if (this.noiseGain && this.audioContext) {
        this.noiseGain.gain.setTargetAtTime(
          this.qrmLevel * 0.5,
          this.audioContext.currentTime,
          0.05
        );
      }
    }

    /* ------------------------------------------------------------------ */
    /*  Tuning burst                                                       */
    /* ------------------------------------------------------------------ */

    /**
     * Play a brief burst of filtered noise to simulate the "swoosh" heard
     * when tuning across a frequency on a real radio.
     *
     * @param {number} [duration=0.12]  Burst length in seconds.
     */
    playTuningBurst(duration) {
      if (!this.audioContext) return;
      duration = duration || 0.12;

      const ctx = this.audioContext;
      const sr = ctx.sampleRate;
      const len = Math.floor(sr * duration);

      const buf = ctx.createBuffer(1, len, sr);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        // Mix white noise with a descending sweep for the classic "zzip"
        const t = i / sr;
        const sweep = Math.sin(2 * Math.PI * (3000 - t * 15000) * t);
        d[i] = (Math.random() * 2 - 1) * 0.5 + sweep * 0.25;
      }

      const src = ctx.createBufferSource();
      src.buffer = buf;

      // Bandpass the burst
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1500;
      bp.Q.value = 0.5;

      // Envelope — quick fade-in / fade-out
      const env = ctx.createGain();
      const now = ctx.currentTime;
      env.gain.setValueAtTime(0, now);
      env.gain.linearRampToValueAtTime(0.6, now + 0.01);
      env.gain.linearRampToValueAtTime(0, now + duration);

      src.connect(bp);
      bp.connect(env);
      env.connect(ctx.destination);

      src.start(now);
      src.stop(now + duration);
    }

    /* ------------------------------------------------------------------ */
    /*  Received audio playback                                            */
    /* ------------------------------------------------------------------ */

    /**
     * Play a chunk of received audio (from another station via Socket.IO).
     *
     * The audio is SSB-filtered, attenuated based on frequency offset, and
     * mixed with the existing QRM noise bed.
     *
     * @param {Float32Array|number[]} float32Data  Audio samples at 8 kHz.
     * @param {number} [offset=0]  Frequency offset in MHz.  0 = same
     *     frequency = full volume.  Attenuation grows linearly so that at
     *     ≈0.033 MHz offset the signal is inaudible.
     */
    playReceivedAudio(float32Data, offset) {
      if (!this.audioContext) return;
      offset = offset || 0;

      // --- frequency-offset attenuation ---
      var attenuation = Math.max(0, 1 - Math.abs(offset) * 30);
      if (attenuation <= 0) return; // too far off frequency, skip playback

      var ctx = this.audioContext;
      var sourceSR = this.sampleRate; // data was captured at 8 kHz
      var nativeSR = ctx.sampleRate;  // browser's native rate (44100/48000)

      // Ensure we have a Float32Array
      var samples = (float32Data instanceof Float32Array)
        ? float32Data
        : new Float32Array(float32Data);

      if (samples.length === 0) return;

      // --- Upsample from 8kHz to native SR for browser compatibility ---
      var ratio = nativeSR / sourceSR;
      var outLen = Math.floor(samples.length * ratio) || 0;
      
      if (outLen <= 0 || !isFinite(outLen)) return;
      
      var upsampled = new Float32Array(outLen);

      for (var i = 0; i < outLen; i++) {
        var srcIdx = i / ratio;
        var idx0 = Math.floor(srcIdx);
        var idx1 = Math.min(idx0 + 1, samples.length - 1);
        var frac = srcIdx - idx0;
        upsampled[i] = samples[idx0] * (1 - frac) + samples[idx1] * frac;
      }

      // --- create an AudioBuffer at native sample rate ---
      // Ensure all parameters are strictly integers to avoid TypeError
      var channels = 1;
      var length = Math.max(1, parseInt(upsampled.length, 10));
      var sampleRate = parseInt(nativeSR, 10);
      
      var audioBuf = ctx.createBuffer(channels, length, sampleRate);
      audioBuf.getChannelData(0).set(upsampled);

      var src = ctx.createBufferSource();
      src.buffer = audioBuf;

      // --- SSB bandpass (300-2700 Hz) on receive path ---
      var rxHP = ctx.createBiquadFilter();
      rxHP.type = 'highpass';
      rxHP.frequency.value = 300;
      rxHP.Q.value = 0.7;

      var rxLP = ctx.createBiquadFilter();
      rxLP.type = 'lowpass';
      rxLP.frequency.value = 2700;
      rxLP.Q.value = 0.7;

      // --- attenuation gain ---
      var rxGain = ctx.createGain();
      rxGain.gain.value = attenuation;

      // --- slight pitch-shift when off-frequency (simulates mis-tuning) ---
      if (offset !== 0) {
        src.detune.value = offset * 3000; // cents
      }

      // Wire: src → HP → LP → gain → destination
      src.connect(rxHP);
      rxHP.connect(rxLP);
      rxLP.connect(rxGain);
      rxGain.connect(ctx.destination);

      // --- Queue scheduling for smooth playback ---
      if (!this._nextPlayTime) {
        this._nextPlayTime = ctx.currentTime;
      }
      
      // If we fell behind or queue ran empty, buffer slightly ahead
      if (this._nextPlayTime < ctx.currentTime) {
        this._nextPlayTime = ctx.currentTime + 0.05; // 50ms buffer
      }

      src.start(this._nextPlayTime);
      this._nextPlayTime += audioBuf.duration;
    }

    /* ------------------------------------------------------------------ */
    /*  VU / input level meter                                             */
    /* ------------------------------------------------------------------ */

    /**
     * Return the current microphone input level as a value between 0 and 1,
     * suitable for driving a VU-meter display.
     *
     * @returns {number}
     */
    getInputLevel() {
      if (!this.analyser) return 0;

      const data = new Uint8Array(this.analyser.frequencyBinCount);
      this.analyser.getByteFrequencyData(data);

      // Compute RMS-like average over the frequency bins
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        sum += data[i];
      }
      const avg = sum / data.length;
      return avg / 255;
    }

    /* ------------------------------------------------------------------ */
    /*  Cleanup                                                            */
    /* ------------------------------------------------------------------ */

    /**
     * Tear down all audio nodes and release the microphone.
     */
    destroy() {
      // Stop crackling modulator
      if (this._crackleInterval !== null) {
        clearInterval(this._crackleInterval);
        this._crackleInterval = null;
      }

      // Disconnect nodes (order doesn't matter, just be safe)
      try { this.scriptProcessor && this.scriptProcessor.disconnect(); } catch (_) { /* noop */ }
      try { this.analyser && this.analyser.disconnect(); } catch (_) { /* noop */ }
      try { this.ssbBandpassLow && this.ssbBandpassLow.disconnect(); } catch (_) { /* noop */ }
      try { this.ssbBandpassHigh && this.ssbBandpassHigh.disconnect(); } catch (_) { /* noop */ }
      try { this.micSource && this.micSource.disconnect(); } catch (_) { /* noop */ }
      try { this.noiseGain && this.noiseGain.disconnect(); } catch (_) { /* noop */ }

      if (this.noiseSource) {
        try { this.noiseSource.stop(); } catch (_) { /* noop */ }
        try { this.noiseSource.disconnect(); } catch (_) { /* noop */ }
        this.noiseSource = null;
      }

      // Release microphone
      if (this.micStream) {
        this.micStream.getTracks().forEach(function (track) { track.stop(); });
        this.micStream = null;
      }

      // Close context
      if (this.audioContext) {
        this.audioContext.close().catch(function () { /* noop */ });
        this.audioContext = null;
      }

      this.micSource = null;
      this.analyser = null;
      this.scriptProcessor = null;
      this.ssbBandpassHigh = null;
      this.ssbBandpassLow = null;
      this.noiseGain = null;
      this.noiseLFO = null;
      this.isTransmitting = false;
      this._ready = false;

      console.log('[AudioEngine] Destroyed');
    }
  }

  // --- Expose globally ---
  window.AudioEngine = AudioEngine;
})();
