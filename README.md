# GhostFlow

local-first desktop activity tracker & focus dashboard i built for battletown.

it sits quietly in your system tray, pairs with a lightweight browser extension over a local websocket, and shows where your screen time actually goes without sending anything to the cloud.

## why i made this

most productivity apps either feel like corporate spyware or look like the exact same generic ai dashboard template. i wanted something fast, local, tactile, and actually useful when i'm coding or grinding sessions.

## what it actually does

* **live activity & idle tracking** — logs foreground apps, browser domains, page titles, and idle time into clean timeline slices
* **ghostcursor stats** — counts clicks and keypress volume per slice without ever logging what you type (no keylogging, zero weirdness)
* **youtube intel** — tracks foreground playback in the browser/PWA, separates long-form vs shorts, and classifies learning/tech vs entertainment
* **custom rules & productive categories** — set overrides for apps, sites, channels, or videos (priority goes video, then channel, then domain, then app) and decide what counts as productive in settings
* **focus budget & drift guard** — set a daily leisure cap and off-task streak alert so doomscrolling doesn't silently eat 2 hours
* **trends & 24h focus chart** — check 7d / 14d / 30d productivity trends, focus score, longest streak, peak hour, and hourly focus distribution
* **focus sprints + web audio dsp synth** — run 15m/25m/45m/60m sprints with drift alerts and built-in brown noise, rain, and 40hz binaural audio generated on the fly with web audio nodes + a live oscilloscope
* **receipt png & csv/json export** — export your data anytime or generate a clean png summary card of your session/day
* **command palette (`ctrl + k`) & themes** — jump around with keyboard shortcuts, switch between carbon dark and light paper mode, and yes there's a hidden phantom mode if you look for it

## privacy

everything lives locally on your machine in `%LOCALAPPDATA%\GhostFlow` (sqlite db + settings). no cloud sync, no accounts, no typed text stored.

## stack

* **python:** fastapi, uvicorn, websockets, psutil, pynput, pywebview, pystray, pillow
* **frontend:** html, css, vanilla js, chart.js, lucide icons, web audio api
* **browser extension:** manifest v3 extension (`extension`)

## how to run it (windows)

```powershell
git clone [https://github.com/kawishjaykar91-beep/GhostFlow.git](https://github.com/kawishjaykar91-beep/GhostFlow.git)
cd GhostFlow
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
python main.py

## browser extension (for sites + youtube)

without the extension, ghostflow still tracks desktop apps and window titles, while adding the extension unlocks exact browser domains and youtube video/channel/shorts tracking:

1. open chrome://extensions (or edge/brave extensions)

2. turn on developer mode

3. click load unpacked and pick the extension folder

4. check that the sidebar in ghostflow says extension: connected