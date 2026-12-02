# ChillOS

ChillOS is a small web desktop with a browser, file manager, text/code editor,
image, video, and audio viewer, calculator, calendar and task list, unit
converter, and appearance settings.

The Calendar & Tasks app keeps a day-by-day checklist in browser storage. The
Unit Converter works offline with common length, mass, volume, and temperature
units.

Use the dock's **Arrange windows** button to snap the active window left or
right, put open windows side by side, tile or cascade them, or center the active
window. Drag a window title bar to a screen edge or corner to snap it there;
drag to the top edge to maximize. Switching layouts restores windows' previous
sizes before applying the new layout. Drag the edges or corners of a window to
resize it. Maximized windows cannot be resized until restored.

The interface uses Tiny5 for regular text and Tiny5 Duo for headings and bold
text. These fonts load from Google Fonts; system fonts are used if they are
unavailable.

The first launch includes a short welcome tour of the desktop and apps. Use
**Settings → Welcome tour → Replay tour** to view it again later.

Choose among the built-in wallpapers in **Settings → Wallpaper**. Accent color
adds its own tint to the backgrounds and shader highlights. The collection
includes distinct Mountain Range, Synthwave Grid, and Aurora scenes alongside
animated Flow and Nebula shader wallpapers. Shader wallpapers use WebGL and
fall back to a static background when WebGL is unavailable. Animations respect
the system's reduced-motion preference.
Settings includes a **Window glass** toggle for translucent, blurred app windows.

The Browser opens on a built-in home page with web search and quick links. Use
the **+** button or **Ctrl/Command+T** to add tabs. Bookmark the current page
with the star button or **Ctrl/Command+D**; bookmarks are saved in this browser,
shown in the bookmarks bar and home page, and can be renamed or removed from
their context menu. Open tab addresses and the active tab are also saved in this
browser and restored on the next visit. Choose Scramjet or Ultraviolet as the
preferred proxy in the Browser; if the preferred engine cannot initialize,
ChillOS tries the other before falling back to direct iframe navigation.
Ultraviolet is archived and unsupported upstream, and is included as a legacy
fallback.

The **Media Viewer** opens common image formats and browser-supported video and
audio formats, including WAV and MP3.
Launch it from the desktop, Start menu, or taskbar and choose **Open media**.
When a folder is connected, this opens ChillOS's file picker; otherwise it uses
the browser's file chooser. Use the arrows to browse multi-file selections. You
can also open an image, video, or audio file directly by double-clicking it in
Files or opening its desktop shortcut. Video playback support depends on the
browser and codec; audio format support varies by browser as well.

## Run it

Use Node.js 22 or newer. From this directory, run:

```sh
npm install
npm run dev
```

Open `http://localhost:3030`. This Node server provides the proxy service
workers, browser bundles, and WebSocket endpoint as well as the ChillOS files.
On first startup it downloads Scramjet's compatible browser bundles from npm,
so the server needs network access to `registry.npmjs.org`. The Browser uses
Scramjet or the optional legacy Ultraviolet integration through this server;
when running from a static host without the proxy endpoints, it falls back to
direct iframe navigation.

The server binds to `127.0.0.1` by default, and its proxy blocks connections to
private and loopback IP addresses. To expose it on a network, set a strong
`CHILLOS_PASSWORD` and `HOST=0.0.0.0`; the server then requires HTTP Basic
authentication (username `chillos`). For public deployments, use HTTPS, keep
the `/wisp/` WebSocket upgrade enabled in your reverse proxy, and restrict
access to trusted users. Scramjet is experimental and licensed under AGPL-3.0.

The Files app can connect a folder using the browser's File System Access API
(available in supported browsers such as Chromium, on localhost or HTTPS).
ChillOS asks for folder access only after you choose **Connect folder**; files
are written directly to that folder. When connected, preferences are loaded
from and saved to `System/settings.json` inside it; if that file does not exist,
ChillOS creates it using the current preferences. ChillOS also creates
`Documents` and `Downloads` in the connected folder. New text editor files are
saved in `Documents`; files opened from an existing location continue to save
back to that file. The editor's built-in Open and Save dialogs browse the
connected folder. If direct folder access is unavailable, Open uses the
browser's upload picker and Save uses the browser's save or download flow.

ChillOS also creates a `Trash` folder in the connected folder. In Files, select
an item and choose **Move to Trash** to keep it there for five days before
permanent deletion. Trash records are stored in `System/trash-index.json`.
Expired items are cleaned up while ChillOS is open and whenever the folder is
connected again. Items in Trash can be restored or permanently deleted early.

Right-click files to open or move them to Trash, and right-click Trash items to
restore or permanently delete them. The editor has text selection and clipboard
actions, the browser address bar has navigation and clipboard actions, and
right-clicking an app shortcut offers its Open action. Context menus support
keyboard navigation and can be dismissed with Escape.

Files and the built-in file picker show recognizable file types, including
formats such as OGG audio, MP3 audio, WAV audio, PNG/JPEG/GIF/WebP images, and
MP4 video.

Right-click a file in Files and choose **Add to desktop** to pin it. Desktop file
shortcuts are saved in this browser; text and code files open in the editor, and
shortcuts can be removed from their right-click menu. Reconnect the same folder
to use them. Drag app icons and desktop file shortcuts to place them anywhere
on the desktop; they snap to a grid, and their positions are saved in this
browser while staying clear of the taskbar. Focus an icon and use
**Alt+Arrow keys** to move it one grid space, or hold **Shift** to move two.
Reorder app buttons in the taskbar by
dragging them, or focus a button and press **Alt+Left/Right**. The taskbar order
is also saved in this browser.

## Keyboard shortcuts

Use **Ctrl** (or **Command** on macOS) while working in an app window:

| App | Shortcut | Action |
| --- | --- | --- |
| Desktop | Ctrl/Command+Alt+1–8 | Open the corresponding app |
| Desktop | Alt+Arrow keys | Move the focused desktop icon one grid space; Shift moves two |
| Browser | Ctrl/Command+L | Focus and select the address |
| Browser | Ctrl/Command+R | Reload the page |
| Browser | Ctrl/Command+D | Bookmark or remove the current page |
| Browser | Ctrl/Command+T | New tab |
| Browser | Ctrl/Command+W | Close current tab |
| Browser | Alt+Home | Open the home page |
| Browser | Alt+Left / Alt+Right | Back / forward |
| Files | Ctrl/Command+N | Create a text file |
| Files | Ctrl/Command+Shift+N | Create a folder |
| Files | Delete | Move the selected item to Trash |
| Files | Alt+Up | Go to the parent folder |
| Editor | Ctrl/Command+N | New document |
| Editor | Ctrl/Command+O | Open a document |
| Editor | Ctrl/Command+S | Save |
| Editor | Ctrl/Command+Shift+S | Save as |
| Editor | Ctrl/Command+F | Focus Find |
| Calculator | Number and operator keys | Enter a calculation |
| Calculator | Enter / = | Calculate |
| Calculator | Backspace / Escape | Clear |

These shortcuts apply while focus is in the corresponding ChillOS app. Browser
shortcuts do not capture keys typed inside the embedded website.
