// Entry point for every frame. In child frames it relays hotkeys, picks and
// clicks through the service worker; the top frame runs top.js instead.
import { initChildFrame } from "./frames.js";

if (window.top !== window) initChildFrame();
