/* =========================================================
 *  SSB Online — Socket.IO Client Handler
 *  public/js/socket.js
 *
 *  Manages every Socket.IO interaction between the browser
 *  and the server: join/leave, tuning, audio streaming,
 *  chat messaging, PTT indicators, and user-list updates.
 *
 *  Exposed as  window.RadioSocket  (plain browser JS, no imports).
 * ========================================================= */

(function () {
  'use strict';

  /**
   * RadioSocket
   * -----------
   * Thin wrapper around a Socket.IO client connection that
   * presents a clean callback-driven API for the rest of the
   * application (app.js, ui.js, audio.js, etc.).
   */
  class RadioSocket {
    constructor() {
      /** @type {SocketIOClient.Socket|null} */
      this.socket = null;

      /** Current operator callsign */
      this.callsign = '';

      /** Current receive frequency in MHz */
      this.frequency = 7.100;

      /** True while the socket is connected */
      this.connected = false;

      /** Number of consecutive reconnection attempts */
      this._reconnectAttempts = 0;

      /* -------------------------------------------------------
       *  Callbacks – assigned externally by app.js (or tests).
       *  Each is guarded before invocation so they remain
       *  optional.
       * ------------------------------------------------------- */

      /** Fired once the socket connects and the join is emitted */
      this.onConnect = null;

      /** Fired when the socket disconnects for any reason */
      this.onDisconnect = null;

      /**
       * Receives the authoritative user-list summary from the server.
       * @callback onUserList
       * @param {Object} summary
       */
      this.onUserList = null;

      /**
       * Receives incoming audio from another station.
       * @callback onAudioData
       * @param {{from: string, fromFreq: number, offset: number, audio: Float32Array|Array}} data
       */
      this.onAudioData = null;

      /**
       * Receives a single chat message.
       * @callback onChatMessage
       * @param {{callsign: string, text: string, timestamp: number, frequency: number}} msg
       */
      this.onChatMessage = null;

      /**
       * Receives the backlog of recent chat messages on join.
       * @callback onChatHistory
       * @param {Array} messages
       */
      this.onChatHistory = null;

      /**
       * Receives PTT-indicator state changes from other stations.
       * @callback onPTTIndicator
       * @param {{callsign: string, active: boolean}} data
       */
      this.onPTTIndicator = null;

      /**
       * Optional error handler – if not set, errors are logged
       * to the console.
       * @callback onError
       * @param {Error|string} err
       */
      this.onError = null;

      /**
       * Fired on each reconnection attempt with the attempt number.
       * @callback onReconnectAttempt
       * @param {number} attempt
       */
      this.onReconnectAttempt = null;
    }

    /* =======================================================
     *  Connection lifecycle
     * ======================================================= */

    /**
     * Open a Socket.IO connection and join the radio network.
     *
     * @param {string}  callsign   – operator callsign (e.g. "W1AW")
     * @param {number}  frequency  – initial frequency in MHz
     */
    connect(callsign, frequency) {
      if (!callsign || typeof callsign !== 'string') {
        this._handleError(new Error('RadioSocket.connect(): a valid callsign is required.'));
        return;
      }

      if (typeof frequency !== 'number' || !isFinite(frequency) || frequency <= 0) {
        this._handleError(new Error('RadioSocket.connect(): frequency must be a positive number.'));
        return;
      }

      // Tear down any previous connection first.
      if (this.socket) {
        this.disconnect();
      }

      this.callsign = callsign.toUpperCase().trim();
      this.frequency = frequency;
      this._reconnectAttempts = 0;

      try {
        this.socket = io({
          reconnection: true,
          reconnectionAttempts: Infinity,
          reconnectionDelay: 1000,
          reconnectionDelayMax: 10000,
          timeout: 20000
        });
      } catch (err) {
        this._handleError(err);
        return;
      }

      this._bindEvents();
    }

    /**
     * Gracefully disconnect from the server.
     */
    disconnect() {
      if (this.socket) {
        try {
          this.socket.disconnect();
        } catch (_) {
          /* swallow – socket may already be dead */
        }
        this.socket = null;
      }
      this.connected = false;
    }

    /* =======================================================
     *  Outbound emitters
     * ======================================================= */

    /**
     * Tune to a new frequency.  Notifies the server so the
     * user-list can be updated accordingly.
     *
     * @param {number} frequency – new frequency in MHz
     */
    tune(frequency) {
      if (typeof frequency !== 'number' || !isFinite(frequency) || frequency <= 0) {
        this._handleError(new Error('RadioSocket.tune(): frequency must be a positive number.'));
        return;
      }

      this.frequency = frequency;

      if (this.socket && this.connected) {
        this.socket.emit('tune', { frequency: this.frequency });
      }
    }

    /**
     * Transmit an audio chunk to the server.
     *
     * @param {Float32Array|number[]} audioArray – PCM samples
     */
    sendAudio(audioArray) {
      if (!this.socket || !this.connected) return;
      if (!audioArray || !audioArray.length) return;

      this.socket.emit('audio-data', { audio: audioArray });
    }

    /**
     * Send a text chat message on the current frequency.
     *
     * @param {string} text – message body (whitespace-only messages are ignored)
     */
    sendChat(text) {
      if (!this.socket || !this.connected) return;
      if (typeof text !== 'string' || !text.trim()) return;

      this.socket.emit('chat-message', { text: text.trim() });
    }

    /**
     * Signal the start of a PTT (push-to-talk) transmission.
     */
    startPTT() {
      if (this.socket && this.connected) {
        this.socket.emit('ptt-start');
      }
    }

    /**
     * Signal the end of a PTT transmission.
     */
    endPTT() {
      if (this.socket) {
        // Always attempt to send ptt-end even if we think we are
        // disconnected — the server may still be processing.
        this.socket.emit('ptt-end');
      }
    }

    /* =======================================================
     *  Internal helpers
     * ======================================================= */

    /**
     * Bind all inbound Socket.IO events to their respective
     * callback dispatchers.
     * @private
     */
    _bindEvents() {
      var self = this;
      var socket = this.socket;

      /* ---------- connection ---------- */

      socket.on('connect', function () {
        self.connected = true;
        self._reconnectAttempts = 0;

        // Announce ourselves to the server.
        socket.emit('join', {
          callsign: self.callsign,
          frequency: self.frequency
        });

        if (self.onConnect) {
          try { self.onConnect(); } catch (e) { self._handleError(e); }
        }
      });

      socket.on('disconnect', function (reason) {
        self.connected = false;

        if (self.onDisconnect) {
          try { self.onDisconnect(reason); } catch (e) { self._handleError(e); }
        }
      });

      /* ---------- reconnection ---------- */

      socket.on('reconnect_attempt', function (attempt) {
        self._reconnectAttempts = attempt;

        if (self.onReconnectAttempt) {
          try { self.onReconnectAttempt(attempt); } catch (e) { self._handleError(e); }
        }
      });

      socket.on('reconnect', function () {
        // After a successful reconnect the 'connect' handler will
        // fire again automatically, re-emitting 'join'.
        self._reconnectAttempts = 0;
      });

      /* ---------- errors ---------- */

      socket.on('connect_error', function (err) {
        self._handleError(err);
      });

      socket.on('error', function (err) {
        self._handleError(err);
      });

      /* ---------- domain events ---------- */

      socket.on('user-list', function (summary) {
        if (self.onUserList) {
          try { self.onUserList(summary); } catch (e) { self._handleError(e); }
        }
      });

      socket.on('audio-data', function (data) {
        if (self.onAudioData) {
          try { self.onAudioData(data); } catch (e) { self._handleError(e); }
        }
      });

      socket.on('chat-message', function (msg) {
        if (self.onChatMessage) {
          try { self.onChatMessage(msg); } catch (e) { self._handleError(e); }
        }
      });

      socket.on('chat-history', function (messages) {
        if (self.onChatHistory) {
          try { self.onChatHistory(messages); } catch (e) { self._handleError(e); }
        }
      });

      socket.on('ptt-indicator', function (data) {
        if (self.onPTTIndicator) {
          try { self.onPTTIndicator(data); } catch (e) { self._handleError(e); }
        }
      });
    }

    /**
     * Centralised error handler.  Delegates to `this.onError` when
     * available; otherwise falls back to `console.error`.
     *
     * @param {Error|string} err
     * @private
     */
    _handleError(err) {
      if (this.onError) {
        try {
          this.onError(err);
        } catch (_) {
          console.error('[RadioSocket] error in onError callback:', _);
        }
      } else {
        console.error('[RadioSocket]', err);
      }
    }
  }

  // Expose globally for other scripts.
  window.RadioSocket = RadioSocket;
})();
