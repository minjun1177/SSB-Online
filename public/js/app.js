// ── app.js ── Main application entry point ──────────────

(function () {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  const callsign = (params.get('callsign') || '').toUpperCase().trim();

  if (!callsign) {
    window.location.href = '/';
    return;
  }

  // ── Initialize modules ────────────────────────────────
  const ui = new RadioUI();
  const audio = new AudioEngine();
  const radio = new RadioSocket();

  let currentFrequency = 7.100;
  let audioInitialized = false;
  let audioInitializing = false;

  // ── Audio initialization (must happen from user gesture) ──
  async function ensureAudioReady() {
    if (audioInitialized) return true;
    if (audioInitializing) return false; // still loading
    audioInitializing = true;
    try {
      await audio.init();
      audioInitialized = true;
      ui.addSystemMessage('🎙 Audio engine initialized — mic active');
      console.log('[App] Audio engine ready');
      return true;
    } catch (err) {
      audioInitializing = false;
      console.error('[App] Audio init failed:', err);
      ui.addSystemMessage('⚠ Microphone access denied — voice TX disabled');
      return false;
    }
  }

  // Auto-init audio on any user gesture
  function onUserGesture() {
    ensureAudioReady();
  }
  document.addEventListener('click', onUserGesture);
  document.addEventListener('keydown', onUserGesture);

  // ── UI Setup ──────────────────────────────────────────
  ui.init();
  ui.setCallsign(callsign);
  ui.setFrequency(currentFrequency);
  ui.setConnected(false);

  // ── UI Callbacks ──────────────────────────────────────
  let tuneTimeout = null;
  ui.onFrequencyChange = (freq) => {
    currentFrequency = freq;
    clearTimeout(tuneTimeout);
    tuneTimeout = setTimeout(() => {
      radio.tune(freq);
      if (audioInitialized) audio.playTuningBurst();
    }, 150);
  };

  ui.onPTTStart = async () => {
    // Ensure audio is ready before transmitting
    const ready = await ensureAudioReady();
    if (ready) {
      audio.startTransmit();
      radio.startPTT();
      console.log('[App] PTT START — transmitting');
    } else {
      console.warn('[App] PTT START — audio not ready');
    }
  };

  ui.onPTTEnd = () => {
    audio.stopTransmit();
    radio.endPTT();
    console.log('[App] PTT END');
  };

  ui.onChatSend = (text) => {
    radio.sendChat(text);
  };

  ui.onQRMChange = (level) => {
    audio.setQRMLevel(level);
  };

  // ── Audio → Socket wiring ─────────────────────────────
  // This is the critical link: when AudioEngine captures mic data,
  // send it to the server via Socket.IO
  audio.onAudioData = (audioArray) => {
    radio.sendAudio(audioArray);
  };

  // ── Socket Callbacks ──────────────────────────────────
  radio.onConnect = () => {
    ui.setConnected(true);
    ui.addSystemMessage(`Connected as ${callsign} on ${currentFrequency.toFixed(3)} MHz`);
  };

  radio.onDisconnect = () => {
    ui.setConnected(false);
    ui.addSystemMessage('Disconnected from server');
  };

  radio.onUserList = (summary) => {
    const key = currentFrequency.toFixed(3);
    const usersHere = summary[key] || [];
    const others = usersHere.filter(c => c !== callsign);
    ui.updateUsersOnFrequency(others);
  };

  radio.onAudioData = (data) => {
    if (data.audio && data.audio.length) {
      // Ensure audio context is ready for playback
      if (!audioInitialized) {
        ensureAudioReady();
        return;
      }
      const float32 = new Float32Array(data.audio);
      audio.playReceivedAudio(float32, data.offset || 0);
      // Update signal meter
      const strength = Math.max(0, 1 - (data.offset || 0) * 20);
      ui.updateSignalMeter(strength);
    }
  };

  radio.onChatMessage = (msg) => {
    ui.addChatMessage(msg);
  };

  radio.onChatHistory = (messages) => {
    ui.loadChatHistory(messages);
  };

  radio.onPTTIndicator = ({ callsign: sender, active }) => {
    if (active) {
      ui.addSystemMessage(`📡 ${sender} is transmitting...`);
      ui.showPTTIndicator(sender, true);
    }
  };

  // ── Connect to server ─────────────────────────────────
  radio.connect(callsign, currentFrequency);

  // ── Signal Meter Animation ────────────────────────────
  function animateMeter() {
    if (ui.isPTTActive) {
      // When transmitting, show our own microphone level on the meter
      // Boost the visual multiplier a bit so normal speech fills the bar
      const micLevel = audio.getInputLevel() * 2.5; 
      ui.updateSignalMeter(micLevel);
    } else {
      // When receiving, show noise floor (or actual signal if receiving audio)
      const noiseFloor = audio.qrmLevel * 0.15 + Math.random() * 0.05;
      ui.updateSignalMeter(noiseFloor);
    }
    requestAnimationFrame(animateMeter);
  }
  animateMeter();

  // ── Cleanup ───────────────────────────────────────────
  window.addEventListener('beforeunload', () => {
    audio.destroy();
    radio.disconnect();
  });

  console.log(`%c[SSB Online] ${callsign} on air @ ${currentFrequency.toFixed(3)} MHz`, 'color: #34d399; font-weight: bold;');
})();
