/**
 * Links the Android app was opened with (android/.../applinks/AppLinksPlugin.java). The plugin
 * keeps the last link until it is taken and fires "appLink" when a new one arrives. The page reads
 * only the route from it (lib/app-links/route-link.ts) and never loads the link itself. Off Android
 * nothing is called.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

interface AppLinksPlugin {
  takePending(): Promise<{ url?: string | null }>;
  addListener(event: 'appLink', fn: () => void): Promise<PluginListenerHandle>;
}

let plugin: AppLinksPlugin | null = null;

function isAndroidApp(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('AppLinks');
  } catch {
    return false;
  }
}

function appLinks(): AppLinksPlugin {
  plugin ??= registerPlugin<AppLinksPlugin>('AppLinks');
  return plugin;
}

/** The link waiting in the app, removed, or null off Android, with none waiting, or on an error. */
export async function takePendingAppLink(): Promise<string | null> {
  if (!isAndroidApp()) return null;
  try {
    const { url } = await appLinks().takePending();
    return typeof url === 'string' && url !== '' ? url : null;
  } catch {
    return null;
  }
}

/** Calls `fn` when a link reaches the running app. Returns a function that stops listening. */
export function onAppLink(fn: () => void): () => void {
  if (!isAndroidApp()) return () => {};
  let handle: PluginListenerHandle | null = null;
  let stopped = false;
  appLinks()
    .addListener('appLink', fn)
    .then((h) => {
      if (stopped) void h.remove();
      else handle = h;
    })
    .catch(() => {});
  return () => {
    stopped = true;
    void handle?.remove();
  };
}
