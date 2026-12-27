// Runs before the page's own scripts, only on the page this app bundles. MainActivity calls it with
// { hubUrl, token, muted, volume }. Keep in step with apps/face/src/device.ts.
(config) => {
  const native = window.BennyNative;
  const emit = (detail) => window.dispatchEvent(new CustomEvent("benny-device", { detail }));
  const call = (name, value) => native.postMessage(JSON.stringify({ name, value }));

  native.onmessage = ({ data }) => {
    if (data instanceof ArrayBuffer) return emit({ type: "audio", pcm: data });
    const event = JSON.parse(data);
    // Only a WebView too old to pass binary data sends sound this way.
    if (event.type === "audio") {
      const text = atob(event.base64);
      const bytes = new Uint8Array(text.length);
      for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
      return emit({ type: "audio", pcm: bytes.buffer });
    }
    if (event.type === "muted") config.muted = event.on;
    if (event.type === "volume") config.volume = event.value;
    emit(event);
  };

  window.BennyDevice = Object.freeze({
    name: "echo",
    hubUrl: config.hubUrl,
    token: config.token,
    get muted() { return config.muted; },
    get volume() { return config.volume; },
    startListening: () => call("startListening"),
    stopListening: () => call("stopListening"),
    setSpeaking: (on) => call("setSpeaking", !!on),
    setMuted: (on) => call("setMuted", !!on),
    setBrightness: (level) => call("setBrightness", +level),
    openSettings: () => call("openSettings"),
  });
  call("hello");
}
