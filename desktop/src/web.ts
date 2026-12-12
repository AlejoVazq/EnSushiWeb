// The same app in a browser (a phone, a laptop away from the shop), served by the web at /local/. This takes the
// place of the preload: it offers `window.ensushi` with what a browser can do, then loads the window as is.
import './webBridge';
import './renderer/index';
