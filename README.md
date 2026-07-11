# SSB Online
> Virtual SSB Amateur Radio — Tune. Talk. Connect.

SSB Online is a browser-based virtual amateur radio simulator that lets you experience SSB (Single Side Band) communication. Tune to a virtual frequency, talk with your microphone through realistic QRM noise, and chat with other operators — all from your browser.

## Features

- **Virtual Frequency Dial** — Tune across the 40m band (7.000–7.300 MHz) with a smooth slider or direct input
- **Push-to-Talk (PTT)** — Hold Space bar or click the PTT button to transmit your voice
- **QRM Noise Simulation** — Realistic atmospheric noise with adjustable intensity
- **SSB Audio Processing** — Bandpass filtered audio (300–2700 Hz) simulating real SSB radio
- **Real-time Text Chat** — Per-frequency chat rooms for text communication
- **S-Meter** — Visual signal strength indicator
- **Multi-user** — See who's on your frequency and hear nearby stations

## Getting Started

### Prerequisites
- Node.js 18+
- A modern browser with microphone support

### Installation
```bash
npm install
```

### Running
```bash
npm start
```

Then open **http://localhost:3000** in your browser.

### How to Use
1. Enter your callsign on the landing page
2. Click **Go On Air** to enter the radio room
3. Tune to a frequency using the dial or direct input
4. Hold **Space** or click **PTT** to transmit
5. Adjust **QRM** slider for noise level
6. Use the **Chat** panel for text messaging

## Tech Stack
- **Backend**: Node.js + Express + Socket.IO
- **Frontend**: HTML + Tailwind CSS v3 + Vanilla JavaScript
- **Audio**: Web Audio API (bandpass filter, noise generation)
- **Real-time**: Socket.IO for voice and chat

## Troubleshooting

### Microphone is transmitting silence
If your signal meter doesn't move while talking and users cannot hear you, your microphone stream might be blocked by your Operating System:
- **Windows**: Go to **Settings > Privacy & security > Microphone** and ensure **"Let desktop apps access your microphone"** is turned **On**. If this is off, the browser will act like it has access but will only receive a stream of exact `0`s to protect privacy.
- **Mac**: Go to **System Settings > Privacy & Security > Microphone** and ensure your web browser is toggled on.
- Check that your browser tab has microphone permissions explicitly granted (usually a camera/mic icon in the URL bar).

## License
GPL