# Atlas
<img width="3826" height="1978" alt="image" src="https://github.com/user-attachments/assets/d82173e5-5f91-4a63-88f2-4ea58a790331" />



> **Open-Source Attribution**: Atlas is built upon **[Planum](https://github.com/JoshuaDuq/planumatlas)** by **Joshua Duquette** ([DOI: 10.5281/zenodo.24428325](https://doi.org/10.5281/zenodo.24428325), `RRID:SCR_029332`), distributed under the **[GNU AGPL-3.0-or-later](LICENSE)**. All underlying neuroimaging datasets retain their original scientific licenses as documented in [`NOTICE`](NOTICE) and the in-app **Provenance** dialog.

## About

An interactive 3D human brain atlas for neuroanatomy education, research, and live browser-based EEG brainwave visualization, forked from **[Planum](https://github.com/JoshuaDuq/planumatlas)**. It combines cortical and deep parcellations, white-matter tractography, linked MRI sections, published functional and clinical findings, and real-time scalp-projected EEG heatmaps on the same 3D anatomy.

> [!IMPORTANT]
> Atlas is for research and education. It is not a medical device and must not inform diagnosis, treatment, or any other clinical decision.

## Quick Start (S3 / CDN Backed, Zero Local Blobs)

All ~650 MB of Meshopt-compressed 3D brain meshes (`models/`) and tractography/MRI volumes (`diffusion/`) are streamed directly from our S3-compatible CDN (`https://pieeg.lon1.cdn.digitaloceanspaces.com/atlas/`), verified client-side by SHA-256 (`config/s3-assets-manifest.json`), and cached across visits via the Service Worker and HTTP cache.

```bash
cd web
npm ci
npm run dev
```

To point at a different S3 bucket, CDN, or local classroom mirror, copy `web/.env.example` to `web/.env` and set `VITE_DATA_BASE_URL`.

Vercel Web Analytics (`@vercel/analytics`) is enabled in [`web/src/main.ts`](web/src/main.ts) for deployments on Vercel.

## Offline Access & PWA

Click the **Offline access** button in the top masthead to save the app and 3D datasets for offline use (like offline maps):

- **Current anatomy**: caches the app shell (`index.html`, JS/CSS bundles, manifest, and icons) plus all meshes and parcellations for the active anatomy.
- **Full atlas**: caches the entire ~650 MB published dataset across all anatomies, borders, and diffusion tractography volumes.
- **Progress & management**: shows live byte/file progress, supports cancelling in-flight downloads, requests persistent browser storage, and lets you clear the offline cache at any time.
- **Installable PWA**: includes `public/manifest.webmanifest` so the atlas can be installed as a standalone app and opened offline via the Service Worker navigation fallback.

## Live EEG Heatmap (Web-First)

Open **Live EEG** from the bottom stage dock to stream real-time scalp-projected band power (`Delta`, `Theta`, `Alpha`, `Beta`, `Gamma`, `Focus Ratio`, or `RMS`) directly onto the 3D cortical surface and cut planes, alongside raycasted 3D electrode markers, a floating stage pill, and a collapsible **Researcher Workbench**:

- **JS Mock** (built-in, no hardware or server required): live-switchable 8, 16, or 32 channels with brain-state presets (`Relaxed Alpha`, `Focused Beta`, `Drowsy Theta`, `Balanced`).
- **Web Bluetooth** (Chrome/Edge): direct connection to `Octopus-16` (51-byte `0xA0..0xC0` ADS131M08 packets), `IronBCI-8`, or `IronBCI-16` (ADS1299).
- **Web Serial** (Chrome/Edge): direct USB serial connection to `IronBCI-32` (`921600` baud, auto-detected frame size).
- **PiEEG-server WebSocket** (optional): connect to `ws://localhost:1616` (or a custom WebSocket URL) for Raspberry Pi SPI PiEEG or Jetson Nano JNEEG hardware.
- **Montage & 3D Placement**: choose `Octopus-16 Patch` (16-pin honeycomb coin with anatomical presets, rotation, spread, and 2D pin pad map), `10-20 / 10-10 Scalp`, `PiEEG XR-8`, or `PiEEG XR-16`, or click directly on the 3D cortex to place the Octopus-16 patch or any individual channel (persisted in `localStorage`).
- **Researcher Workbench**: live multi-channel µV waveforms, FFT PSD spectrum (`0-60 Hz`), per-channel signal quality and enable/disable toggles, live DSP filter controls (Hampel, Butterworth bandpass, 50/60 Hz notch), event markers, and CSV export.

> **Note:** The cortical heatmap is a scalp-projected topographic interpolation for visualization and education, not inverse source localization.

## AR View

Click the **AR view** button beside **Save image** in the top masthead to place the 3D brain in augmented reality:

- **WebXR (`immersive-ar`)**: on supported browsers and headsets, launches a spatial WebXR AR session with the live 3D anatomy positioned in front of the viewer.
- **Camera passthrough fallback**: on iOS Safari, desktop webcams, and other browsers without WebXR `immersive-ar`, streams the rear/default camera behind a transparent 3D stage while keeping full interactive orbit, zoom, cuts, region inspection, and live EEG overlays.

## Citation

If you use the underlying atlas in research or teaching, please cite Planum:

- **Duquette, J.** *Planum* (`RRID:SCR_029332`). Zenodo, [10.5281/zenodo.24428325](https://doi.org/10.5281/zenodo.24428325).

## Licence and Data Terms

- Code is licensed under **[GNU AGPL-3.0-or-later](LICENSE)**.
- Underlying neuroimaging datasets retain their original scientific licenses as documented in [`NOTICE`](NOTICE) and the in-app **Provenance** dialog.
