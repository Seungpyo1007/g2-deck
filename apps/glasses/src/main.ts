import { waitForEvenAppBridge } from '@evenrealities/even_hub_sdk';
import { App } from './app.ts';
import { Connection } from './net/connection.ts';
import { SettingsStore } from './net/settings.ts';
import { PhoneUi } from './phone/ui.ts';
import { FallbackBacklog, IndexedDbBacklog, MemoryBacklog } from './recorder/backlog.ts';
import { Recorder } from './recorder/recorder.ts';
import { Uploader } from './recorder/uploader.ts';
import { Renderer } from './sdk/renderer.ts';
import { WalkTracker } from './walk.ts';

const connection = new Connection();
const settings = new SettingsStore();
let recorder: Recorder | null = null;
let app: App | null = null;

// The phone page works on its own, so settings can be edited even before the glasses connect.
const phone = new PhoneUi(document.getElementById('app')!, {
  connection,
  settings,
  recorderStatus: () => recorder?.status ?? null,
  onSettingsChanged: () => {
    recorder?.setEnabled(settings.value.record);
    app?.settingsChanged();
  },
});

await settings.load();
phone.mount();
connection.onChange = () => phone.update();
connection.onOnline = () => void phone.refreshJournal();
connection.configure(settings.value.url, settings.value.token);

const bridge = await waitForEvenAppBridge();
// The Even app's storage is the durable copy of the settings.
await settings.load(bridge);
connection.configure(settings.value.url, settings.value.token);
phone.mount();

const uploader = new Uploader(
  'indexedDB' in globalThis
    ? new FallbackBacklog(new IndexedDbBacklog(), new MemoryBacklog())
    : new MemoryBacklog(),
  (frame) => connection.sendBinary(frame),
);
recorder = new Recorder(bridge, uploader);

app = new App({
  bridge,
  renderer: new Renderer(bridge),
  connection,
  settings,
  recorder,
  walk: new WalkTracker(bridge),
});
app.start();

// App.start() takes over these callbacks for the glasses; keep the phone page updated as well.
const onRemoteChange = connection.onChange;
connection.onChange = () => {
  onRemoteChange();
  phone.update();
};
const onRecorderChange = recorder.onChange;
recorder.onChange = () => {
  onRecorderChange();
  phone.update();
};
connection.onOnline = () => {
  void uploader.drain();
  void phone.refreshJournal();
};

// The microphone needs the startup page to exist, which App.start() has just requested.
recorder.start();
recorder.setEnabled(settings.value.record);
