// ── ui.js ── UI interactions for SSB Online ──────────────

class RadioUI {
  constructor() {
    this.elements = {};
    this.onFrequencyChange = null;
    this.onPTTStart = null;
    this.onPTTEnd = null;
    this.onChatSend = null;
    this.onQRMChange = null;
    this.isPTTActive = false;
  }

  init() {
    // Cache DOM elements (matching IDs in radio.html)
    this.elements = {
      freqDisplay: document.getElementById('freq-display'),
      freqSlider: document.getElementById('freq-slider'),
      freqInput: document.getElementById('freq-input'),
      pttBtn: document.getElementById('ptt-btn'),
      sMeterFill: document.getElementById('s-meter-fill'),
      sMeterReading: document.getElementById('s-meter-reading'),
      qrmSlider: document.getElementById('qrm-slider'),
      qrmValue: document.getElementById('qrm-value'),
      usersOnFreq: document.getElementById('users-on-freq'),
      chatFreqLabel: document.getElementById('chat-freq-label'),
      chatMessages: document.getElementById('chat-messages'),
      chatInput: document.getElementById('chat-input'),
      chatSend: document.getElementById('chat-send'),
      callsignDisplay: document.getElementById('callsign-display'),
      connectionStatus: document.getElementById('connection-status'),
    };

    this.setupFrequencyControls();
    this.setupPTT();
    this.setupChat();
    this.setupQRM();
  }

  // ── Frequency ────────────────────────────────────────

  setupFrequencyControls() {
    const { freqSlider, freqInput } = this.elements;

    if (freqSlider) {
      freqSlider.addEventListener('input', (e) => {
        const freq = parseFloat(e.target.value);
        this.updateFrequencyDisplay(freq);
        if (freqInput) freqInput.value = freq.toFixed(3);
        if (this.onFrequencyChange) this.onFrequencyChange(freq);
      });
    }

    if (freqInput) {
      freqInput.addEventListener('change', (e) => {
        let freq = parseFloat(e.target.value);
        if (isNaN(freq)) freq = 7.100;
        freq = Math.max(7.000, Math.min(7.300, freq));
        freq = Math.round(freq * 1000) / 1000;
        e.target.value = freq.toFixed(3);
        if (freqSlider) freqSlider.value = freq;
        this.updateFrequencyDisplay(freq);
        if (this.onFrequencyChange) this.onFrequencyChange(freq);
      });
    }
  }

  updateFrequencyDisplay(freq) {
    const { freqDisplay, chatFreqLabel } = this.elements;
    if (freqDisplay) {
      freqDisplay.textContent = freq.toFixed(3);
    }
    if (chatFreqLabel) {
      chatFreqLabel.textContent = freq.toFixed(3) + ' MHz';
    }
  }

  setFrequency(freq) {
    const { freqSlider, freqInput } = this.elements;
    if (freqSlider) freqSlider.value = freq;
    if (freqInput) freqInput.value = freq.toFixed(3);
    this.updateFrequencyDisplay(freq);
  }

  // ── PTT ──────────────────────────────────────────────

  setupPTT() {
    const { pttBtn } = this.elements;

    if (pttBtn) {
      pttBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this.activatePTT();
      });
      pttBtn.addEventListener('mouseup', (e) => {
        e.preventDefault();
        this.deactivatePTT();
      });
      pttBtn.addEventListener('mouseleave', () => {
        if (this.isPTTActive) this.deactivatePTT();
      });

      // Touch support
      pttBtn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        this.activatePTT();
      });
      pttBtn.addEventListener('touchend', (e) => {
        e.preventDefault();
        this.deactivatePTT();
      });
    }

    // Keyboard: Space bar (avoid when typing in chat)
    document.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && !e.repeat && document.activeElement !== this.elements.chatInput) {
        e.preventDefault();
        this.activatePTT();
      }
    });
    document.addEventListener('keyup', (e) => {
      if (e.code === 'Space' && document.activeElement !== this.elements.chatInput) {
        e.preventDefault();
        this.deactivatePTT();
      }
    });
  }

  activatePTT() {
    if (this.isPTTActive) return;
    this.isPTTActive = true;

    const { pttBtn } = this.elements;
    if (pttBtn) {
      pttBtn.classList.add('active');
      pttBtn.dataset.transmitting = 'true';
    }

    if (this.onPTTStart) this.onPTTStart();
  }

  deactivatePTT() {
    if (!this.isPTTActive) return;
    this.isPTTActive = false;

    const { pttBtn } = this.elements;
    if (pttBtn) {
      pttBtn.classList.remove('active');
      pttBtn.dataset.transmitting = 'false';
    }

    if (this.onPTTEnd) this.onPTTEnd();
  }

  // ── Signal Meter ─────────────────────────────────────

  updateSignalMeter(level) {
    // level: 0 to 1
    const { sMeterFill, sMeterReading } = this.elements;
    const pct = Math.min(100, Math.max(0, level * 100));

    if (sMeterFill) {
      sMeterFill.style.width = pct + '%';
    }

    // Update S-meter reading text
    if (sMeterReading) {
      let sVal;
      if (pct < 11) sVal = 'S1';
      else if (pct < 22) sVal = 'S2';
      else if (pct < 33) sVal = 'S3';
      else if (pct < 44) sVal = 'S4';
      else if (pct < 55) sVal = 'S5';
      else if (pct < 66) sVal = 'S6';
      else if (pct < 77) sVal = 'S7';
      else if (pct < 88) sVal = 'S8';
      else if (pct < 95) sVal = 'S9';
      else sVal = 'S9+';
      sMeterReading.textContent = sVal;
    }
  }

  // ── QRM ──────────────────────────────────────────────

  setupQRM() {
    const { qrmSlider, qrmValue } = this.elements;
    if (qrmSlider) {
      qrmSlider.addEventListener('input', (e) => {
        const level = parseInt(e.target.value);
        if (qrmValue) qrmValue.textContent = level + '%';
        if (this.onQRMChange) this.onQRMChange(level / 100);
      });
    }
  }

  // ── Users List ───────────────────────────────────────

  updateUsersOnFrequency(users) {
    const { usersOnFreq } = this.elements;
    if (!usersOnFreq) return;

    if (!users || users.length === 0) {
      usersOnFreq.innerHTML = '<span class="text-xs text-gray-600 italic">No other stations heard…</span>';
      return;
    }

    usersOnFreq.innerHTML = users.map(callsign =>
      `<span class="user-badge">${this.escapeHtml(callsign)}</span>`
    ).join('');
  }

  showPTTIndicator(callsign, active) {
    if (active) {
      this.updateSignalMeter(0.7);
    }
  }

  // ── Chat ─────────────────────────────────────────────

  setupChat() {
    const { chatInput, chatSend } = this.elements;

    if (chatSend) {
      chatSend.addEventListener('click', () => this.sendChatMessage());
    }
    if (chatInput) {
      chatInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.sendChatMessage();
        }
      });
    }
  }

  sendChatMessage() {
    const { chatInput } = this.elements;
    if (!chatInput) return;
    const text = chatInput.value.trim();
    if (!text) return;
    chatInput.value = '';
    if (this.onChatSend) this.onChatSend(text);
  }

  addChatMessage(msg) {
    const { chatMessages } = this.elements;
    if (!chatMessages) return;

    const div = document.createElement('div');
    div.className = 'chat-msg';

    const time = new Date(msg.timestamp);
    const timeStr = time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    div.innerHTML = `<span class="timestamp">[${timeStr}]</span> <span class="callsign">${this.escapeHtml(msg.callsign)}:</span> ${this.escapeHtml(msg.text)}`;

    chatMessages.appendChild(div);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  addSystemMessage(text) {
    const { chatMessages } = this.elements;
    if (!chatMessages) return;

    const div = document.createElement('div');
    div.className = 'chat-msg system';

    const now = new Date();
    const ts = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    div.innerHTML = `<span class="timestamp">${ts}</span> <span class="callsign">SYSTEM:</span> ${this.escapeHtml(text)}`;
    chatMessages.appendChild(div);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  clearChat() {
    const { chatMessages } = this.elements;
    if (chatMessages) chatMessages.innerHTML = '';
  }

  loadChatHistory(messages) {
    this.clearChat();
    messages.forEach(msg => this.addChatMessage(msg));
  }

  // ── Connection Status ────────────────────────────────

  setConnected(connected) {
    const { connectionStatus } = this.elements;
    if (!connectionStatus) return;

    if (connected) {
      connectionStatus.className = 'conn-badge';
      connectionStatus.innerHTML = `
        <span class="relative flex h-2.5 w-2.5">
          <span class="status-dot-connected absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
          <span class="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500"></span>
        </span>
        On Air`;
    } else {
      connectionStatus.className = 'conn-badge disconnected';
      connectionStatus.innerHTML = `
        <span class="relative flex h-2.5 w-2.5">
          <span class="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-500"></span>
        </span>
        Disconnected`;
    }
  }

  setCallsign(callsign) {
    const { callsignDisplay } = this.elements;
    if (callsignDisplay) {
      callsignDisplay.textContent = callsign;
    }
  }

  // ── Helpers ──────────────────────────────────────────

  escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }
}

window.RadioUI = RadioUI;
