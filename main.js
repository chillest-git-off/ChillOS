(() => {
  "use strict";

  const apps = {
    files: { title: "Files", icon: "📁", width: 760, height: 500 },
    browser: { title: "Browser", icon: "🌐", width: 880, height: 590 },
    editor: { title: "Text & Code Editor", icon: "📝", width: 760, height: 550 },
    calculator: { title: "Calculator", icon: "🧮", width: 390, height: 520 },
    settings: { title: "Settings", icon: "⚙️", width: 620, height: 550 },
    calendar: { title: "Calendar & Tasks", icon: "📅", width: 580, height: 540 },
    converter: { title: "Unit Converter", icon: "📏", width: 540, height: 480 },
    media: { title: "Media Viewer", icon: "🖼️", width: 820, height: 600 }
  };
  const TRASH_RETENTION_MS = 5 * 24 * 60 * 60 * 1000;
  const BROWSER_TABS_KEY = "chillos-browser-tabs";
  const BROWSER_BOOKMARKS_KEY = "chillos-browser-bookmarks";
  const MAX_BROWSER_BOOKMARKS = 100;
  const CALENDAR_TASKS_KEY = "chillos-calendar-tasks";
  const DOCK_ORDER_KEY = "chillos-dock-order";
  const DESKTOP_SHORTCUTS_KEY = "chillos-desktop-shortcuts";
  const DESKTOP_ICON_LAYOUT_KEY = "chillos-desktop-icon-layout";
  const DESKTOP_ICON_GRID_SIZE = 88;
  const DESKTOP_ICON_GRID_X = 8;
  const DESKTOP_ICON_GRID_Y = 16;
  const MAX_BROWSER_TABS = 20;
  const WALLPAPER_OPTIONS = ["teal", "sunset", "forest", "midnight", "mountains", "synthwave", "aurora", "shader-flow", "shader-nebula"];
  const layer = document.getElementById("window-layer");
  const snapPreview = document.getElementById("window-snap-preview");
  const startMenu = document.getElementById("start-menu");
  const startMenuButton = document.getElementById("home-button");
  const welcomeOverlay = document.getElementById("welcome-overlay");
  const desktop = document.getElementById("desktop");
  const shaderCanvas = document.getElementById("wallpaper-shader");
  const windows = new Map();
  let zIndex = 5;
  let focusedAppId = null;
  let nextWindowId = 0;
  let rootDirectory = null;
  let currentDirectory = null;
  let directoryStack = [];
  let documentsDirectory = null;
  let trashDirectory = null;
  let trashIndexHandle = null;
  let trashEntries = [];
  let viewingTrash = false;
  let trashPurgeTimer = null;
  let settingsFileHandle = null;
  let settingsWriteQueue = Promise.resolve();
  let shaderGl = null;
  let shaderProgram = null;
  let shaderBuffer = null;
  let shaderFrame = 0;
  let shaderStartedAt = 0;
  let shaderUniforms = null;
  let importedFiles = [];
  let toastTimer;
  let contextMenuElement = null;
  const settings = loadSettings();

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  function showToast(message) {
    document.querySelector(".toast")?.remove();
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    document.getElementById("desktop").append(toast);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.remove(), 2600);
  }

  function closeContextMenu() {
    contextMenuElement?.remove();
    contextMenuElement = null;
  }

  function showContextMenu(event, items) {
    event.preventDefault();
    closeContextMenu();
    if (!items.length || !welcomeOverlay.hidden) return;
    const menu = document.createElement("div");
    menu.className = "context-menu";
    menu.setAttribute("role", "menu");
    for (const item of items) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "context-menu-item";
      button.setAttribute("role", "menuitem");
      button.textContent = item.label;
      button.disabled = Boolean(item.disabled);
      button.addEventListener("click", async () => {
        closeContextMenu();
        try {
          await item.action();
        } catch (error) {
          console.error(`Context menu action failed (${item.label}):`, error);
          showToast(`${item.label} failed: ${error.message}`);
        }
      });
      menu.append(button);
    }
    menu.addEventListener("keydown", keyEvent => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(keyEvent.key)) return;
      keyEvent.preventDefault();
      const buttons = [...menu.querySelectorAll("button:not(:disabled)")];
      const currentIndex = buttons.indexOf(document.activeElement);
      const nextIndex = keyEvent.key === "Home" ? 0
        : keyEvent.key === "End" ? buttons.length - 1
          : (currentIndex + (keyEvent.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
      buttons[nextIndex]?.focus();
    });
    desktop.append(menu);
    contextMenuElement = menu;
    const bounds = desktop.getBoundingClientRect();
    const left = event.clientX - bounds.left;
    const top = event.clientY - bounds.top;
    menu.style.left = `${Math.max(8, Math.min(left, desktop.clientWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(top, desktop.clientHeight - menu.offsetHeight - 8))}px`;
    menu.querySelector("button:not(:disabled)")?.focus();
  }

  function readDesktopIconLayout() {
    try {
      const saved = JSON.parse(localStorage.getItem(DESKTOP_ICON_LAYOUT_KEY) || "{}");
      if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
      return Object.fromEntries(Object.entries(saved).filter(([, position]) =>
        position && Number.isFinite(position.x) && Number.isFinite(position.y)
      ));
    } catch (error) {
      console.warn("Could not load desktop icon positions:", error);
      return {};
    }
  }

  function applyDesktopIconPosition(element, x, y) {
    const minX = DESKTOP_ICON_GRID_X;
    const minY = DESKTOP_ICON_GRID_Y;
    const maxX = Math.max(minX, desktop.clientWidth - element.offsetWidth - 8);
    const maxY = Math.max(minY, desktop.clientHeight - 82 - element.offsetHeight);
    const position = {
      x: Math.round(Math.max(minX, Math.min(x, maxX))),
      y: Math.round(Math.max(minY, Math.min(y, maxY)))
    };
    element.style.left = `${position.x}px`;
    element.style.top = `${position.y}px`;
    return position;
  }

  function snapDesktopIconPosition(element, x, y) {
    const maxX = Math.max(DESKTOP_ICON_GRID_X, desktop.clientWidth - element.offsetWidth - 8);
    const maxY = Math.max(DESKTOP_ICON_GRID_Y, desktop.clientHeight - 82 - element.offsetHeight);
    const maxColumn = Math.floor((maxX - DESKTOP_ICON_GRID_X) / DESKTOP_ICON_GRID_SIZE);
    const maxRow = Math.floor((maxY - DESKTOP_ICON_GRID_Y) / DESKTOP_ICON_GRID_SIZE);
    const column = Math.max(0, Math.min(
      Math.round((x - DESKTOP_ICON_GRID_X) / DESKTOP_ICON_GRID_SIZE),
      maxColumn
    ));
    const row = Math.max(0, Math.min(
      Math.round((y - DESKTOP_ICON_GRID_Y) / DESKTOP_ICON_GRID_SIZE),
      maxRow
    ));
    return {
      x: DESKTOP_ICON_GRID_X + column * DESKTOP_ICON_GRID_SIZE,
      y: DESKTOP_ICON_GRID_Y + row * DESKTOP_ICON_GRID_SIZE
    };
  }

  function findDefaultDesktopIconPosition(element) {
    const maxX = Math.max(DESKTOP_ICON_GRID_X, desktop.clientWidth - element.offsetWidth - 8);
    const maxY = Math.max(DESKTOP_ICON_GRID_Y, desktop.clientHeight - 82 - element.offsetHeight);
    const placed = [...document.querySelectorAll(".desktop-icon[data-desktop-icon-key]")]
      .filter(icon => icon !== element)
      .map(icon => ({
        x: Number.parseFloat(icon.style.left),
        y: Number.parseFloat(icon.style.top),
        width: icon.offsetWidth,
        height: icon.offsetHeight
      }));
    for (let y = DESKTOP_ICON_GRID_Y; y <= maxY; y += DESKTOP_ICON_GRID_SIZE) {
      for (let x = DESKTOP_ICON_GRID_X; x <= maxX; x += DESKTOP_ICON_GRID_SIZE) {
        const overlaps = placed.some(icon =>
          x < icon.x + icon.width + 12 && x + element.offsetWidth + 12 > icon.x
          && y < icon.y + icon.height + 10 && y + element.offsetHeight + 10 > icon.y
        );
        if (!overlaps) return { x, y };
      }
    }
    return { x: maxX, y: maxY };
  }

  function saveDesktopIconPosition(key, position) {
    const layout = readDesktopIconLayout();
    layout[key] = position;
    try {
      localStorage.setItem(DESKTOP_ICON_LAYOUT_KEY, JSON.stringify(layout));
    } catch (error) {
      console.error("Could not save desktop icon position:", error);
      showToast("Desktop icon position could not be saved in this browser.");
    }
  }

  function makeDesktopIconMovable(element, key, defaultPosition) {
    element.dataset.desktopIconKey = key;
    element.style.position = "absolute";
    const savedPosition = readDesktopIconLayout()[key] || defaultPosition;
    const initialPosition = snapDesktopIconPosition(element, savedPosition.x, savedPosition.y);
    applyDesktopIconPosition(element, initialPosition.x, initialPosition.y);
    element.setAttribute("aria-keyshortcuts", "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown");
    element.setAttribute("aria-description", "Drag to move, or use Alt+Arrow keys to reposition.");
    element.title = `${element.title ? `${element.title}. ` : ""}Drag to move; use Alt+Arrow keys to reposition.`;

    let pointerId = null;
    let pointerStartX = 0;
    let pointerStartY = 0;
    let offsetX = 0;
    let offsetY = 0;
    let desktopBoundsLeft = 0;
    let desktopBoundsTop = 0;
    let moved = false;
    let suppressClickUntil = 0;
    const onPointerMove = event => {
      if (event.pointerId !== pointerId) return;
      if (!moved && Math.hypot(event.clientX - pointerStartX, event.clientY - pointerStartY) < 4) return;
      moved = true;
      event.preventDefault();
      element.classList.add("desktop-icon-moving");
      const position = snapDesktopIconPosition(
        element,
        event.clientX - desktopBoundsLeft - offsetX,
        event.clientY - desktopBoundsTop - offsetY
      );
      applyDesktopIconPosition(
        element,
        position.x,
        position.y
      );
      element.parentElement.style.zIndex = "4";
    };
    const finishPointerMove = event => {
      if (event.pointerId !== pointerId) return;
      element.removeEventListener("pointermove", onPointerMove);
      element.removeEventListener("pointerup", finishPointerMove);
      element.removeEventListener("pointercancel", finishPointerMove);
      pointerId = null;
      if (!moved) return;
      element.classList.remove("desktop-icon-moving");
      element.parentElement.style.zIndex = "";
      suppressClickUntil = Date.now() + 500;
      const position = snapDesktopIconPosition(
        element,
        Number.parseFloat(element.style.left),
        Number.parseFloat(element.style.top)
      );
      applyDesktopIconPosition(element, position.x, position.y);
      saveDesktopIconPosition(key, position);
    };
    element.addEventListener("pointerdown", event => {
      if (!event.isPrimary || event.button !== 0) return;
      const bounds = element.getBoundingClientRect();
      const desktopBounds = desktop.getBoundingClientRect();
      pointerId = event.pointerId;
      pointerStartX = event.clientX;
      pointerStartY = event.clientY;
      offsetX = event.clientX - bounds.left;
      offsetY = event.clientY - bounds.top;
      desktopBoundsLeft = desktopBounds.left;
      desktopBoundsTop = desktopBounds.top;
      moved = false;
      element.setPointerCapture(pointerId);
      element.addEventListener("pointermove", onPointerMove);
      element.addEventListener("pointerup", finishPointerMove);
      element.addEventListener("pointercancel", finishPointerMove);
    });
    element.addEventListener("click", event => {
      if (Date.now() > suppressClickUntil) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    element.addEventListener("keydown", event => {
      if (!event.altKey || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      const amount = DESKTOP_ICON_GRID_SIZE * (event.shiftKey ? 2 : 1);
      const x = Number.parseFloat(element.style.left) + (event.key === "ArrowLeft" ? -amount : event.key === "ArrowRight" ? amount : 0);
      const y = Number.parseFloat(element.style.top) + (event.key === "ArrowUp" ? -amount : event.key === "ArrowDown" ? amount : 0);
      const snapped = snapDesktopIconPosition(element, x, y);
      const position = applyDesktopIconPosition(element, snapped.x, snapped.y);
      saveDesktopIconPosition(key, position);
    });
  }

  function initializeDesktopAppIcons() {
    const buttons = [...document.querySelectorAll(".desktop-icons .desktop-icon[data-app]")];
    const minColumns = desktop.clientWidth <= 620 ? 2 : 1;
    const rows = Math.max(1, Math.floor((desktop.clientHeight - 82 - DESKTOP_ICON_GRID_Y) / DESKTOP_ICON_GRID_SIZE));
    const columns = Math.max(minColumns, Math.ceil(buttons.length / rows));
    buttons.forEach((button, index) => {
      makeDesktopIconMovable(button, `app:${button.dataset.app}`, {
        x: DESKTOP_ICON_GRID_X + (index % columns) * DESKTOP_ICON_GRID_SIZE,
        y: DESKTOP_ICON_GRID_Y + Math.floor(index / columns) * DESKTOP_ICON_GRID_SIZE
      });
    });
  }

  function keepDesktopIconsVisible() {
    const layout = readDesktopIconLayout();
    let changed = false;
    document.querySelectorAll(".desktop-icon[data-desktop-icon-key]").forEach(icon => {
      const previous = {
        x: Number.parseFloat(icon.style.left),
        y: Number.parseFloat(icon.style.top)
      };
      const snapped = snapDesktopIconPosition(icon, previous.x, previous.y);
      const next = applyDesktopIconPosition(icon, snapped.x, snapped.y);
      if (next.x !== previous.x || next.y !== previous.y) {
        layout[icon.dataset.desktopIconKey] = next;
        changed = true;
      }
    });
    if (!changed) return;
    try {
      localStorage.setItem(DESKTOP_ICON_LAYOUT_KEY, JSON.stringify(layout));
    } catch (error) {
      console.error("Could not save adjusted desktop icon positions:", error);
      showToast("Desktop icon positions could not be saved in this browser.");
    }
  }

  function readDesktopFileShortcuts() {
    try {
      const saved = JSON.parse(localStorage.getItem(DESKTOP_SHORTCUTS_KEY) || "[]");
      if (!Array.isArray(saved)) return [];
      return saved.filter(shortcut =>
        shortcut && typeof shortcut.rootName === "string"
        && typeof shortcut.name === "string"
        && Array.isArray(shortcut.path)
        && shortcut.path.every(part => typeof part === "string" && part && !part.includes("/") && !part.includes("\\"))
      );
    } catch (error) {
      console.warn("Could not load desktop file shortcuts:", error);
      return [];
    }
  }

  function desktopShortcutKey(shortcut) {
    return JSON.stringify([shortcut.rootName, shortcut.path, shortcut.name]);
  }

  function renderDesktopFileShortcuts() {
    const container = document.querySelector(".desktop-file-shortcuts");
    const shortcuts = readDesktopFileShortcuts();
    container.replaceChildren();
    shortcuts.forEach(shortcut => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "desktop-icon desktop-file-shortcut";
      button.title = `${shortcut.rootName}/${[...shortcut.path, shortcut.name].join("/")}`;
      const shortcutKey = desktopShortcutKey(shortcut);
      const icon = document.createElement("span");
      icon.className = "app-icon";
      icon.textContent = "📄";
      const label = document.createElement("span");
      label.textContent = shortcut.name;
      button.append(icon, label);
      button.addEventListener("click", () => { void openDesktopFileShortcut(shortcut); });
      button.addEventListener("contextmenu", event => showContextMenu(event, [
        { label: "Open", action: () => openDesktopFileShortcut(shortcut) },
        { label: "Remove from desktop", action: () => {
          const current = readDesktopFileShortcuts();
          const removed = current.findIndex(item =>
            item.rootName === shortcut.rootName
            && item.name === shortcut.name
            && JSON.stringify(item.path) === JSON.stringify(shortcut.path)
          );
          if (removed >= 0) current.splice(removed, 1);
          try {
            localStorage.setItem(DESKTOP_SHORTCUTS_KEY, JSON.stringify(current));
            renderDesktopFileShortcuts();
          } catch (error) {
            console.error("Could not remove desktop shortcut:", error);
            showToast("Could not remove the desktop shortcut.");
          }
        } }
      ]));
      container.append(button);
      makeDesktopIconMovable(button, `file:${shortcutKey}`, findDefaultDesktopIconPosition(button));
    });
  }

  function addDesktopFileShortcut(name, path) {
    if (!rootDirectory) {
      showToast("Connect a folder in Files before adding desktop shortcuts.");
      return;
    }
    const shortcuts = readDesktopFileShortcuts();
    const exists = shortcuts.some(shortcut =>
      shortcut.rootName === rootDirectory.name
      && shortcut.name === name
      && JSON.stringify(shortcut.path) === JSON.stringify(path)
    );
    if (exists) {
      showToast(`${name} is already on the desktop.`);
      return;
    }
    shortcuts.push({ rootName: rootDirectory.name, name, path });
    try {
      localStorage.setItem(DESKTOP_SHORTCUTS_KEY, JSON.stringify(shortcuts));
      renderDesktopFileShortcuts();
      showToast(`Added ${name} to the desktop.`);
    } catch (error) {
      console.error("Could not save desktop shortcut:", error);
      showToast("Could not save the desktop shortcut in this browser.");
    }
  }

  async function openDesktopFileShortcut(shortcut) {
    if (!rootDirectory || rootDirectory.name !== shortcut.rootName) {
      openApp("files");
      showToast(`Connect "${shortcut.rootName}" in Files to open this shortcut.`);
      return;
    }
    try {
      let directory = rootDirectory;
      for (const part of shortcut.path) directory = await directory.getDirectoryHandle(part);
      const handle = await directory.getFileHandle(shortcut.name);
      const file = await handle.getFile();
      if (isMediaFile(file)) {
        createWindow("media");
        await windows.get("media").element._openMedia([file]);
        return;
      }
      if (!isTextFile(file)) {
        showToast("This file type is not supported by the available apps.");
        return;
      }
      createWindow("editor");
      await windows.get("editor").element._openDocument(file, handle);
    } catch (error) {
      console.error(`Could not open desktop shortcut ${shortcut.name}:`, error);
      showToast(`Could not open ${shortcut.name}: ${error.message}`);
    }
  }

  function loadSettings() {
    try {
      return {
        theme: localStorage.getItem("chillos-theme") || "dark",
        accent: localStorage.getItem("chillos-accent") || "orange",
        wallpaper: localStorage.getItem("chillos-wallpaper") || "teal",
        windowGlass: localStorage.getItem("chillos-window-glass") !== "false",
        proxyProvider: localStorage.getItem("chillos-proxy-provider") === "ultraviolet" ? "ultraviolet" : "scramjet",
        welcomeCompleted: localStorage.getItem("chillos-welcome-completed") === "true"
      };
    } catch (error) {
      console.warn("Could not load preferences:", error);
      return { theme: "dark", accent: "orange", wallpaper: "teal", windowGlass: true, proxyProvider: "scramjet", welcomeCompleted: false };
    }
  }

  function applySettings() {
    document.body.classList.toggle("light", settings.theme === "light");
    document.body.classList.toggle("window-glass", settings.windowGlass);
    const accents = {
      orange: ["#ff9800", "255, 152, 0"],
      violet: ["#8b7bff", "139, 123, 255"],
      blue: ["#4c9dff", "76, 157, 255"],
      mint: ["#39c9a2", "57, 201, 162"],
      rose: ["#f078a7", "240, 120, 167"]
    };
    const [color, rgb] = accents[settings.accent] || accents.orange;
    document.documentElement.style.setProperty("--accent", color);
    document.documentElement.style.setProperty("--accent-rgb", rgb);
    if (!WALLPAPER_OPTIONS.includes(settings.wallpaper)) settings.wallpaper = "teal";
    desktop.dataset.wallpaper = settings.wallpaper;
    if (shaderCanvas) setShaderWallpaper(settings.wallpaper);
  }

  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("Could not allocate a wallpaper shader.");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader) || "Unknown GLSL compile error.";
      gl.deleteShader(shader);
      throw new Error(message);
    }
    return shader;
  }

  function buildWallpaperProgram(wallpaper) {
    if (!shaderGl) {
      shaderGl = shaderCanvas.getContext("webgl", { alpha: false, antialias: false });
      if (!shaderGl) throw new Error("WebGL is not available in this browser.");
    }
    if (shaderProgram) shaderGl.deleteProgram(shaderProgram);
    if (shaderBuffer) shaderGl.deleteBuffer(shaderBuffer);
    const vertexSource = `
      attribute vec2 a_position;
      varying vec2 v_uv;
      void main() {
        v_uv = (a_position + 1.0) * 0.5;
        gl_Position = vec4(a_position, 0.0, 1.0);
      }`;
    const flowFragment = `
      precision mediump float;
      varying vec2 v_uv;
      uniform vec2 u_resolution;
      uniform float u_time;
      uniform vec3 u_accent;
      float wave(vec2 p, float t) {
        return sin(p.x * 3.2 + sin(p.y * 3.0 + t) * 1.4 + t)
          + cos(p.y * 3.4 - p.x * 1.7 - t * 0.8);
      }
      void main() {
        vec2 p = (v_uv - 0.5) * vec2(u_resolution.x / u_resolution.y, 1.0);
        float t = u_time * 0.22;
        float w = wave(p, t);
        float flow = smoothstep(-1.5, 1.5, w);
        float glow = pow(max(0.0, 1.0 - abs(w - 0.1)), 4.0);
        vec3 color = mix(vec3(0.015, 0.055, 0.12), vec3(0.015, 0.36, 0.39), flow);
        color += u_accent * glow * 0.92;
        gl_FragColor = vec4(color, 1.0);
      }`;
    const nebulaFragment = `
      precision mediump float;
      varying vec2 v_uv;
      uniform vec2 u_resolution;
      uniform float u_time;
      uniform vec3 u_accent;
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      void main() {
        vec2 p = (v_uv - 0.5) * vec2(u_resolution.x / u_resolution.y, 1.0);
        float t = u_time * 0.12;
        vec2 a = vec2(sin(t) * 0.28, cos(t * 0.8) * 0.22);
        vec2 b = vec2(cos(t * 0.7 + 2.0) * 0.3, sin(t + 1.0) * 0.24);
        float cloudA = exp(-dot((p - a) * vec2(1.0, 1.5), (p - a) * vec2(1.0, 1.5)) * 5.0);
        float cloudB = exp(-dot((p - b) * vec2(1.2, 1.0), (p - b) * vec2(1.2, 1.0)) * 6.0);
        float cloudC = exp(-dot((p + vec2(0.42, 0.28)), (p + vec2(0.42, 0.28))) * 9.0);
        vec3 color = vec3(0.012, 0.025, 0.085);
        color += vec3(0.18, 0.12, 0.52) * cloudA;
        color += vec3(0.02, 0.42, 0.55) * cloudB;
        color += u_accent * cloudC * 0.9;
        vec2 starCell = floor(v_uv * u_resolution * 0.22);
        float star = step(0.997, hash(starCell));
        color += vec3(star * 0.72);
        gl_FragColor = vec4(color, 1.0);
      }`;

    const vertexShader = compileShader(shaderGl, shaderGl.VERTEX_SHADER, vertexSource);
    const fragmentShader = compileShader(
      shaderGl,
      shaderGl.FRAGMENT_SHADER,
      wallpaper === "shader-nebula" ? nebulaFragment : flowFragment
    );
    const program = shaderGl.createProgram();
    if (!program) throw new Error("Could not allocate a wallpaper program.");
    shaderGl.attachShader(program, vertexShader);
    shaderGl.attachShader(program, fragmentShader);
    shaderGl.linkProgram(program);
    shaderGl.deleteShader(vertexShader);
    shaderGl.deleteShader(fragmentShader);
    if (!shaderGl.getProgramParameter(program, shaderGl.LINK_STATUS)) {
      const message = shaderGl.getProgramInfoLog(program) || "Could not link the wallpaper shader.";
      shaderGl.deleteProgram(program);
      throw new Error(message);
    }
    shaderProgram = program;
    shaderUniforms = {
      position: shaderGl.getAttribLocation(program, "a_position"),
      resolution: shaderGl.getUniformLocation(program, "u_resolution"),
      time: shaderGl.getUniformLocation(program, "u_time"),
      accent: shaderGl.getUniformLocation(program, "u_accent")
    };
    shaderBuffer = shaderGl.createBuffer();
    if (!shaderBuffer) throw new Error("Could not allocate the wallpaper geometry.");
    shaderGl.bindBuffer(shaderGl.ARRAY_BUFFER, shaderBuffer);
    shaderGl.bufferData(shaderGl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), shaderGl.STATIC_DRAW);
    shaderGl.useProgram(program);
    shaderGl.enableVertexAttribArray(shaderUniforms.position);
    shaderGl.vertexAttribPointer(shaderUniforms.position, 2, shaderGl.FLOAT, false, 0, 0);
  }

  function setShaderWallpaper(wallpaper) {
    if (shaderFrame) cancelAnimationFrame(shaderFrame);
    shaderFrame = 0;
    shaderCanvas.style.display = "";
    if (!wallpaper.startsWith("shader-")) return;
    try {
      buildWallpaperProgram(wallpaper);
      shaderStartedAt = performance.now();
      const render = now => {
        if (settings.wallpaper !== wallpaper || !shaderGl || !shaderProgram) return;
        const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
        const width = Math.max(1, Math.floor(shaderCanvas.clientWidth * ratio));
        const height = Math.max(1, Math.floor(shaderCanvas.clientHeight * ratio));
        if (shaderCanvas.width !== width || shaderCanvas.height !== height) {
          shaderCanvas.width = width;
          shaderCanvas.height = height;
        }
        shaderGl.viewport(0, 0, width, height);
        shaderGl.useProgram(shaderProgram);
        shaderGl.uniform2f(shaderUniforms.resolution, width, height);
        shaderGl.uniform1f(shaderUniforms.time, (now - shaderStartedAt) / 1000);
        const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent-rgb").split(",").map(value => Number(value.trim()) / 255);
        shaderGl.uniform3f(
          shaderUniforms.accent,
          Number.isFinite(accent[0]) ? accent[0] : 1,
          Number.isFinite(accent[1]) ? accent[1] : 0.6,
          Number.isFinite(accent[2]) ? accent[2] : 0
        );
        shaderGl.drawArrays(shaderGl.TRIANGLES, 0, 3);
        if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          shaderFrame = requestAnimationFrame(render);
        }
      };
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) render(shaderStartedAt);
      else shaderFrame = requestAnimationFrame(render);
    } catch (error) {
      console.error("Could not start wallpaper shader:", error);
      shaderCanvas.style.display = "none";
      if (!shaderCanvas.dataset.fallbackNotified) {
        showToast("Animated wallpapers are unavailable; showing a static fallback.");
        shaderCanvas.dataset.fallbackNotified = "true";
      }
    }
  }

  async function saveSettings() {
    try {
      localStorage.setItem("chillos-theme", settings.theme);
      localStorage.setItem("chillos-accent", settings.accent);
      localStorage.setItem("chillos-wallpaper", settings.wallpaper);
      localStorage.setItem("chillos-window-glass", String(settings.windowGlass));
      localStorage.setItem("chillos-proxy-provider", settings.proxyProvider);
      localStorage.setItem("chillos-welcome-completed", String(settings.welcomeCompleted));
    } catch (error) {
      console.warn("Could not save preferences:", error);
      showToast("Preferences could not be saved in this browser.");
    }
    applySettings();
    if (settingsFileHandle) {
      const targetHandle = settingsFileHandle;
      const snapshot = JSON.stringify(settings, null, 2);
      const write = settingsWriteQueue.catch(() => {}).then(async () => {
        const writable = await targetHandle.createWritable();
        await writable.write(snapshot);
        await writable.close();
      });
      settingsWriteQueue = write;
      try {
        await write;
      } catch (error) {
        console.error("Could not save settings to System/settings.json:", error);
        showToast(`Could not save settings to the connected folder: ${error.message}`);
      }
    }
  }

  function createWindow(appId) {
    const existing = windows.get(appId);
    if (existing) {
      existing.element.hidden = false;
      focusWindow(existing.element);
      return;
    }
    const app = apps[appId];
    if (!app) return;
    const id = `window-${++nextWindowId}`;
    const element = document.createElement("section");
    element.className = "app-window";
    element.dataset.app = appId;
    element.dataset.windowId = id;
    element.style.width = `min(${app.width}px, calc(100vw - 36px))`;
    element.style.height = `min(${app.height}px, calc(100vh - 118px))`;
    const windowHeader = appId === "editor"
      ? `<span class="editor-title-label">Text</span>
        <button type="button" class="editor-menu-toggle" aria-label="Toggle sidebar" title="Toggle sidebar">☰</button>
        <input class="editor-find" type="search" placeholder="Find..." aria-label="Find in document">
        <span class="editor-document-title"></span>`
      : `<span class="window-app-icon">${app.icon}</span><span class="window-title">${app.title}</span>`;
    element.innerHTML = `
      <header class="window-titlebar ${appId === "editor" ? "editor-titlebar" : ""}">
        ${windowHeader}
        <div class="window-controls">
          <button type="button" class="minimize-window" aria-label="Minimize" title="Minimize">—</button>
          <button type="button" class="maximize-window" aria-label="Maximize" aria-pressed="false" title="Maximize">□</button>
          <button type="button" class="close-window" aria-label="Close" title="Close">×</button>
        </div>
      </header>
      <div class="window-content">${appContent(appId)}</div>
      <span class="resize-handle resize-n" data-resize="n" aria-hidden="true"></span>
      <span class="resize-handle resize-e" data-resize="e" aria-hidden="true"></span>
      <span class="resize-handle resize-s" data-resize="s" aria-hidden="true"></span>
      <span class="resize-handle resize-w" data-resize="w" aria-hidden="true"></span>
      <span class="resize-handle resize-ne" data-resize="ne" aria-hidden="true"></span>
      <span class="resize-handle resize-se" data-resize="se" aria-hidden="true"></span>
      <span class="resize-handle resize-sw" data-resize="sw" aria-hidden="true"></span>
      <span class="resize-handle resize-nw" data-resize="nw" aria-hidden="true"></span>`;
    layer.append(element);
    windows.set(appId, { element, id });
    focusWindow(element);
    updateDock();
    attachWindowControls(element, appId);
    initializeApp(appId, element);
  }

  function appContent(appId) {
    if (appId === "media") return `
      <div class="media-viewer">
        <div class="toolbar media-toolbar">
          <button type="button" class="btn primary media-open">Open media</button>
          <input class="media-file-input" type="file" accept="image/*,video/*,audio/*,.svg,.avif,.bmp,.gif,.ico,.jpeg,.jpg,.png,.webp,.m4v,.mkv,.mov,.mp4,.mpeg,.mpg,.ogv,.webm,.aac,.aif,.aiff,.amr,.caf,.flac,.m4a,.mid,.midi,.mp2,.mp3,.mpga,.oga,.ogg,.opus,.wav,.wma" multiple hidden>
          <button type="button" class="btn media-previous" aria-label="Previous file" title="Previous file" disabled>←</button>
          <button type="button" class="btn media-next" aria-label="Next file" title="Next file" disabled>→</button>
          <span class="media-file-name" aria-live="polite">No media selected</span>
          <span class="media-file-count"></span>
        </div>
        <div class="media-stage">
          <div class="media-empty"><span aria-hidden="true">🖼️</span><strong>View images and videos</strong><span>Open media here, or double-click a supported file in Files.</span></div>
        </div>
      </div>`;
    if (appId === "browser") return `
      <div class="browser-tabbar">
        <div class="browser-tabs" role="tablist" aria-label="Browser tabs"></div>
        <button type="button" class="browser-new-tab" aria-label="New tab" title="New tab">+</button>
      </div>
      <div class="toolbar browser-toolbar">
        <button class="btn browser-back" title="Back" aria-label="Back">←</button>
        <button class="btn browser-forward" title="Forward" aria-label="Forward">→</button>
        <button class="btn browser-reload" title="Reload" aria-label="Reload">↻</button>
        <button class="btn browser-home-button" title="Home" aria-label="Home">⌂</button>
        <button class="btn browser-bookmark-toggle" title="Bookmark this page" aria-label="Bookmark this page" aria-pressed="false" disabled>☆</button>
        <input class="browser-url" type="text" value="" placeholder="Search or enter an address" aria-label="Address or search">
        <button class="btn primary browser-go">Go</button>
      </div>
      <nav class="browser-bookmarks" aria-label="Bookmarks"></nav>
      <div class="browser-hint">
        <span class="browser-proxy-status" aria-live="polite">If the preferred proxy cannot start, ChillOS tries the other.</span>
        <label class="browser-proxy-choice">Proxy
          <select class="browser-proxy-setting" aria-label="Preferred web proxy">
            <option value="scramjet">Scramjet first</option>
            <option value="ultraviolet">Ultraviolet first</option>
          </select>
        </label>
      </div>
      <div class="browser-frame-wrap">
        <div class="browser-home">
          <div class="browser-home-content">
            <div class="browser-home-mark">C</div>
            <h1>ChillOS Browser</h1>
            <p>Search the web or enter an address to get started.</p>
            <form class="browser-home-search">
              <input class="browser-home-input" type="search" aria-label="Search the web or enter an address" placeholder="Search the web or enter an address">
              <button class="btn primary" type="submit">Search</button>
            </form>
            <div class="browser-home-links" aria-label="Quick links">
              <button type="button" class="browser-home-link" data-url="https://example.com">Example</button>
              <button type="button" class="browser-home-link" data-url="https://www.wikipedia.org">Wikipedia</button>
              <button type="button" class="browser-home-link" data-url="https://developer.mozilla.org">MDN</button>
            </div>
            <section class="browser-home-bookmarks" aria-label="Your bookmarks" hidden>
              <h2>Your bookmarks</h2>
              <div class="browser-home-bookmark-list"></div>
            </section>
          </div>
        </div>
      </div>`;
    if (appId === "files") return `
      <div class="file-layout">
        <aside class="file-sidebar">
          <p class="side-label">Locations</p>
          <button class="side-item selected" data-location="computer">🖥️ &nbsp;My computer</button>
          <button class="side-item" data-location="home">🏠 &nbsp;Home</button>
          <button class="side-item" data-location="trash">🗑️ &nbsp;Trash</button>
          <p class="side-label" style="margin-top:22px">Storage</p>
          <div class="file-storage-note" style="padding:0 9px;color:var(--muted);font-size:11px;line-height:1.55">Connect a folder to read and save files directly on your computer.</div>
        </aside>
        <div class="file-main">
          <div class="file-actions">
            <button class="btn primary connect-folder">📂 Connect folder</button>
            <button class="btn new-file" ${rootDirectory ? "" : "disabled"}>＋ New file</button>
            <button class="btn new-folder" ${rootDirectory ? "" : "disabled"}>＋ Folder</button>
            <button class="btn upload-files">↑ Upload</button>
            <button class="btn move-to-trash" disabled>🗑️ Move to Trash</button>
            <button class="btn restore-from-trash" hidden disabled>↩ Restore</button>
            <button class="btn delete-permanently" hidden disabled>Delete permanently</button>
            <input class="file-upload-input" type="file" multiple hidden>
          </div>
          <div class="file-location">My computer</div>
          <div class="file-list"></div>
        </div>
      </div>`;
    if (appId === "editor") return `
      <div class="editor">
        <aside class="editor-sidebar">
          <div class="editor-actions">
            <button type="button" class="editor-action editor-new">New</button>
            <button type="button" class="editor-action editor-open">Open</button>
            <button type="button" class="editor-action editor-save">Save</button>
            <button type="button" class="editor-action editor-save-as">Save as</button>
          </div>
          <div class="editor-documents" aria-label="Open documents"></div>
          <input class="editor-file-input" type="file" hidden>
        </aside>
        <div class="editor-workspace">
          <div class="editor-line-numbers" aria-hidden="true">1</div>
          <textarea class="editor-textarea" wrap="off" spellcheck="false" aria-label="Text and code editor" placeholder="Start typing..."></textarea>
        </div>
      </div>`;
    if (appId === "calculator") return `
      <div class="calc-wrap"><div class="calculator">
        <div class="calc-display"><div class="calc-expression"></div><div class="calc-result">0</div></div>
        <div class="calc-keys">
          <button class="calc-key" data-key="clear">AC</button><button class="calc-key" data-key="(">(</button><button class="calc-key" data-key=")">)</button><button class="calc-key operator" data-key="/">÷</button>
          <button class="calc-key" data-key="7">7</button><button class="calc-key" data-key="8">8</button><button class="calc-key" data-key="9">9</button><button class="calc-key operator" data-key="*">×</button>
          <button class="calc-key" data-key="4">4</button><button class="calc-key" data-key="5">5</button><button class="calc-key" data-key="6">6</button><button class="calc-key operator" data-key="-">−</button>
          <button class="calc-key" data-key="1">1</button><button class="calc-key" data-key="2">2</button><button class="calc-key" data-key="3">3</button><button class="calc-key operator" data-key="+">+</button>
          <button class="calc-key wide" data-key="0">0</button><button class="calc-key" data-key=".">.</button><button class="calc-key equals" data-key="=">=</button>
        </div>
      </div></div>`;
    if (appId === "calendar") return `
      <div class="calendar-app">
        <div class="calendar-heading">
          <div><h2>Calendar &amp; Tasks</h2><p>Keep a simple daily plan.</p></div>
          <label class="calendar-date-label">Selected day<input class="calendar-date" type="date" aria-label="Selected day"></label>
        </div>
        <form class="calendar-task-form">
          <input class="calendar-task-input" type="text" maxlength="160" placeholder="Add a task for this day" aria-label="Task description" required>
          <button class="btn primary" type="submit">Add task</button>
        </form>
        <div class="calendar-task-count" aria-live="polite"></div>
        <div class="calendar-task-list" role="list"></div>
      </div>`;
    if (appId === "converter") return `
      <div class="converter-app">
        <div><h2>Unit Converter</h2><p>Convert common measurements offline.</p></div>
        <label class="converter-label">Category
          <select class="converter-category" aria-label="Conversion category">
            <option value="length">Length</option><option value="mass">Mass</option>
            <option value="volume">Volume</option><option value="temperature">Temperature</option>
          </select>
        </label>
        <label class="converter-label">Value<input class="converter-value" type="number" step="any" value="1" aria-label="Value to convert"></label>
        <div class="converter-units">
          <label class="converter-label">From<select class="converter-from" aria-label="Convert from"></select></label>
          <span class="converter-arrow" aria-hidden="true">→</span>
          <label class="converter-label">To<select class="converter-to" aria-label="Convert to"></select></label>
        </div>
        <output class="converter-result" aria-live="polite"></output>
      </div>`;
    return `
      <div class="settings-content">
        <h2>Personalize your desktop</h2>
        <p class="settings-intro">Make ChillOS feel like yours. Your preferences are saved in this browser.</p>
        <div class="setting-card"><div><div class="setting-title">Appearance</div><div class="setting-description">Choose a light or dark desktop.</div></div>
          <div class="setting-control"><select class="theme-setting" aria-label="Appearance"><option value="dark">Dark</option><option value="light">Light</option></select></div></div>
        <div class="setting-card"><div><div class="setting-title">Accent color</div><div class="setting-description">Change the highlight color used by apps.</div></div>
          <div class="setting-control"><select class="accent-setting" aria-label="Accent color"><option value="orange">Orange</option><option value="violet">Violet</option><option value="blue">Blue</option><option value="mint">Mint</option><option value="rose">Rose</option></select></div></div>
        <div class="setting-card"><div><div class="setting-title">Wallpaper</div><div class="setting-description">Choose a desktop background, including animated shader designs.</div></div>
          <div class="setting-control"><select class="wallpaper-setting" aria-label="Wallpaper">
            <option value="teal">Deep Teal</option><option value="sunset">Sunset</option><option value="forest">Forest</option><option value="midnight">Midnight</option>
            <option value="mountains">Mountain Range</option><option value="synthwave">Synthwave Grid</option><option value="aurora">Aurora</option>
            <option value="shader-flow">Shader: Flow</option><option value="shader-nebula">Shader: Nebula</option>
          </select></div></div>
        <div class="setting-card"><div><div class="setting-title">Window glass</div><div class="setting-description">Use translucent app windows with a blurred glass effect.</div></div>
          <div class="setting-control"><input class="window-glass-setting" type="checkbox" aria-label="Window glass effect"></div></div>
        <div class="setting-card"><div><div class="setting-title">Files on your computer</div><div class="setting-description">ChillOS asks for access only when you connect a folder in Files. Your files stay on your device.</div></div>
          <div class="setting-control"><button class="btn settings-open-files">Open Files</button></div></div>
        <div class="setting-card"><div><div class="setting-title">Welcome tour</div><div class="setting-description">Take another look around ChillOS and its apps.</div></div>
          <div class="setting-control"><button class="btn settings-replay-welcome">Replay tour</button></div></div>
        <div class="setting-card"><div><div class="setting-title">About ChillOS</div><div class="setting-description">A tiny web desktop, running entirely in your browser.</div></div><div class="setting-control" style="color:var(--muted);font-size:12px">v1.0</div></div>
      </div>`;
  }

  function focusWindow(element) {
    element.style.zIndex = String(++zIndex);
    focusedAppId = element.dataset.app;
    updateDock();
  }

  function updateDock() {
    document.querySelectorAll(".dock-button[data-app]").forEach(button => {
      const appWindow = windows.get(button.dataset.app)?.element;
      const isOpen = Boolean(appWindow);
      button.classList.toggle("running", isOpen);
      button.classList.toggle("active", button.dataset.app === focusedAppId && isOpen && !appWindow.hidden);
      const label = button.dataset.appLabel || button.getAttribute("aria-label") || button.title;
      button.dataset.appLabel = label;
      const state = isOpen ? (appWindow.hidden ? "minimized" : "open") : "";
      button.setAttribute("aria-label", state ? `${label}, ${state}` : label);
      button.title = `${state ? `${label} (${state})` : label} — drag to reorder, or press Alt+Left/Right`;
    });
    startMenu.querySelectorAll(".start-menu-app").forEach(button => {
      button.classList.toggle("running", windows.has(button.dataset.app));
    });
  }

  function focusTopWindow() {
    const topWindow = [...windows.values()]
      .map(({ element }) => element)
      .filter(element => !element.hidden)
      .sort((a, b) => Number(b.style.zIndex) - Number(a.style.zIndex))[0];
    if (topWindow) {
      focusWindow(topWindow);
    } else {
      focusedAppId = null;
      updateDock();
    }
  }

  function arrangeWindows(layout) {
    const openWindows = [...windows.values()]
      .map(({ element }) => element)
      .filter(element => !element.hidden);
    if (!openWindows.length) {
      showToast("Open a window before arranging.");
      return;
    }

    const bounds = layer.getBoundingClientRect();
    const width = layer.clientWidth;
    const height = layer.clientHeight;
    for (const element of openWindows) {
      if (element.classList.contains("maximized")) {
        element.querySelector(".maximize-window").click();
      }
      if (element._arrangeGeometry) {
        for (const [property, value] of Object.entries(element._arrangeGeometry)) {
          element.style[property] = value;
        }
        delete element._arrangeGeometry;
      }
      element.classList.remove("window-tiled");
      element.style.transform = "none";
      if (layout !== "center") {
        element._arrangeGeometry = Object.fromEntries(
          ["left", "top", "right", "bottom", "width", "height", "transform"]
            .map(property => [property, element.style[property]])
        );
      }
    }

    if (layout === "tile" || layout === "side-by-side") {
      const columns = layout === "side-by-side"
        ? openWindows.length
        : Math.ceil(Math.sqrt(openWindows.length));
      const rows = Math.ceil(openWindows.length / columns);
      const gap = 10;
      const cellWidth = (width - gap * (columns + 1)) / columns;
      const cellHeight = layout === "side-by-side"
        ? height - gap * 2
        : (height - gap * (rows + 1)) / rows;
      openWindows.forEach((element, index) => {
        const column = index % columns;
        const row = layout === "side-by-side" ? 0 : Math.floor(index / columns);
        element.classList.add("window-tiled");
        element.style.left = `${gap + column * (cellWidth + gap)}px`;
        element.style.top = `${gap + row * (cellHeight + gap)}px`;
        element.style.width = `${cellWidth}px`;
        element.style.height = `${cellHeight}px`;
      });
      return;
    }

    if (layout === "cascade") {
      const offset = 30;
      openWindows.forEach((element, index) => {
        const app = apps[element.dataset.app];
        const windowWidth = Math.min(app.width, Math.max(240, width - 32));
        const windowHeight = Math.min(app.height, Math.max(220, height - 32));
        const position = index * offset;
        element.style.left = `${Math.min(position, Math.max(0, width - windowWidth))}px`;
        element.style.top = `${Math.min(position, Math.max(0, height - windowHeight))}px`;
        element.style.width = `${windowWidth}px`;
        element.style.height = `${windowHeight}px`;
        element.style.zIndex = String(++zIndex);
      });
      focusTopWindow();
      return;
    }

    const activeWindow = windows.get(focusedAppId)?.element || openWindows[openWindows.length - 1];
    const rect = activeWindow.getBoundingClientRect();
    activeWindow.style.left = `${Math.max(0, (bounds.width - rect.width) / 2)}px`;
    activeWindow.style.top = `${Math.max(0, (bounds.height - rect.height) / 2)}px`;
    focusWindow(activeWindow);
  }

  function getWindowSnapZone(clientX, clientY) {
    const bounds = layer.getBoundingClientRect();
    const edgeSize = Math.max(16, Math.min(24, Math.min(bounds.width, bounds.height) * 0.035));
    const left = clientX - bounds.left <= edgeSize;
    const right = bounds.right - clientX <= edgeSize;
    const top = clientY - bounds.top <= edgeSize;
    const bottom = bounds.bottom - clientY <= edgeSize;
    if (top && left) return "top-left";
    if (top && right) return "top-right";
    if (bottom && left) return "bottom-left";
    if (bottom && right) return "bottom-right";
    if (top) return "maximize";
    if (left) return "left";
    if (right) return "right";
    return null;
  }

  function getWindowSnapGeometry(zone) {
    const width = layer.clientWidth;
    const height = layer.clientHeight;
    const gap = 8;
    const halfWidth = (width - gap) / 2;
    const halfHeight = (height - gap) / 2;
    if (zone === "left") return { left: 0, top: 0, width: halfWidth, height };
    if (zone === "right") return { left: halfWidth + gap, top: 0, width: halfWidth, height };
    if (zone === "top-left") return { left: 0, top: 0, width: halfWidth, height: halfHeight };
    if (zone === "top-right") return { left: halfWidth + gap, top: 0, width: halfWidth, height: halfHeight };
    if (zone === "bottom-left") return { left: 0, top: halfHeight + gap, width: halfWidth, height: halfHeight };
    return { left: halfWidth + gap, top: halfHeight + gap, width: halfWidth, height: halfHeight };
  }

  function updateWindowSnapPreview(zone) {
    if (!zone) {
      snapPreview.hidden = true;
      return;
    }
    if (zone === "maximize") {
      snapPreview.style.left = "0";
      snapPreview.style.top = "0";
      snapPreview.style.width = `${layer.clientWidth}px`;
      snapPreview.style.height = `${layer.clientHeight}px`;
    } else {
      const geometry = getWindowSnapGeometry(zone);
      snapPreview.style.left = `${geometry.left}px`;
      snapPreview.style.top = `${geometry.top}px`;
      snapPreview.style.width = `${geometry.width}px`;
      snapPreview.style.height = `${geometry.height}px`;
    }
    snapPreview.hidden = false;
  }

  function snapWindow(element, zone) {
    if (zone === "maximize") {
      if (!element.classList.contains("maximized")) {
        element.querySelector(".maximize-window").click();
      }
      return;
    }
    if (element.classList.contains("maximized")) {
      element.querySelector(".maximize-window").click();
    }
    if (!element._arrangeGeometry) {
      element._arrangeGeometry = Object.fromEntries(
        ["left", "top", "right", "bottom", "width", "height", "transform"]
          .map(property => [property, element.style[property]])
      );
    }
    const geometry = getWindowSnapGeometry(zone);
    element.classList.add("window-tiled");
    element.style.left = `${geometry.left}px`;
    element.style.top = `${geometry.top}px`;
    element.style.width = `${geometry.width}px`;
    element.style.height = `${geometry.height}px`;
    element.style.transform = "none";
  }

  function snapActiveWindow(zone) {
    const element = windows.get(focusedAppId)?.element;
    if (!element || element.hidden) {
      showToast("Open a window before arranging.");
      return;
    }
    snapWindow(element, zone);
  }

  function attachWindowControls(element, appId) {
    element.addEventListener("pointerdown", () => focusWindow(element));
    element.querySelectorAll(".resize-handle").forEach(handle => {
      handle.addEventListener("pointerdown", event => {
        if (element.classList.contains("maximized")) return;
        event.preventDefault();
        event.stopPropagation();
        delete element._arrangeGeometry;
        element.classList.remove("window-tiled");
        focusWindow(element);
        const layerBounds = layer.getBoundingClientRect();
        const windowBounds = element.getBoundingClientRect();
        const startX = event.clientX;
        const startY = event.clientY;
        const startLeft = windowBounds.left - layerBounds.left;
        const startTop = windowBounds.top - layerBounds.top;
        const startWidth = windowBounds.width;
        const startHeight = windowBounds.height;
        const directions = handle.dataset.resize;
        const minimumWidth = Math.min(280, layer.clientWidth);
        const minimumHeight = Math.min(300, layer.clientHeight);
        handle.setPointerCapture(event.pointerId);

        const resize = moveEvent => {
          const deltaX = moveEvent.clientX - startX;
          const deltaY = moveEvent.clientY - startY;
          let left = startLeft;
          let top = startTop;
          let width = startWidth;
          let height = startHeight;
          if (directions.includes("e")) width = Math.min(layer.clientWidth - left, Math.max(minimumWidth, startWidth + deltaX));
          if (directions.includes("s")) height = Math.min(layer.clientHeight - top, Math.max(minimumHeight, startHeight + deltaY));
          if (directions.includes("w")) {
            left = Math.max(0, Math.min(startLeft + deltaX, startLeft + startWidth - minimumWidth));
            width = startLeft + startWidth - left;
          }
          if (directions.includes("n")) {
            top = Math.max(0, Math.min(startTop + deltaY, startTop + startHeight - minimumHeight));
            height = startTop + startHeight - top;
          }
          element.style.left = `${left}px`;
          element.style.top = `${top}px`;
          element.style.width = `${width}px`;
          element.style.height = `${height}px`;
          element.style.transform = "none";
        };
        const finish = () => {
          handle.removeEventListener("pointermove", resize);
          handle.removeEventListener("pointerup", finish);
          handle.removeEventListener("pointercancel", finish);
        };
        handle.addEventListener("pointermove", resize);
        handle.addEventListener("pointerup", finish);
        handle.addEventListener("pointercancel", finish);
      });
    });
    element.querySelector(".close-window").addEventListener("click", () => {
      element._disposeMedia?.();
      element.remove();
      windows.delete(appId);
      if (focusedAppId === appId) focusTopWindow();
      else updateDock();
    });
    element.querySelector(".minimize-window").addEventListener("click", () => {
      element.hidden = true;
      if (focusedAppId === appId) focusTopWindow();
    });
    const maximizeButton = element.querySelector(".maximize-window");
    maximizeButton.addEventListener("click", () => {
      const maximized = !element.classList.contains("maximized");
      if (maximized) {
        element._windowGeometry = {
          left: element.style.left,
          top: element.style.top,
          right: element.style.right,
          bottom: element.style.bottom,
          width: element.style.width,
          height: element.style.height,
          transform: element.style.transform
        };
        element.style.left = "";
        element.style.top = "";
        element.style.right = "";
        element.style.bottom = "";
        element.style.width = "";
        element.style.height = "";
        element.style.transform = "";
      } else {
        const geometry = element._windowGeometry;
        if (geometry) {
          for (const [property, value] of Object.entries(geometry)) element.style[property] = value;
        }
      }
      element.classList.toggle("maximized", maximized);
      maximizeButton.textContent = maximized ? "❐" : "□";
      maximizeButton.title = maximized ? "Restore" : "Maximize";
      maximizeButton.setAttribute("aria-label", maximized ? "Restore" : "Maximize");
      maximizeButton.setAttribute("aria-pressed", String(maximized));
    });
    const titlebar = element.querySelector(".window-titlebar");
    titlebar.addEventListener("pointerdown", event => {
      if (event.target.closest(".window-controls, button, input") || element.classList.contains("maximized")) return;
      element.classList.remove("window-tiled");
      const rect = element.getBoundingClientRect();
      const layerBounds = layer.getBoundingClientRect();
      const offsetX = event.clientX - rect.left;
      const offsetY = event.clientY - rect.top;
      titlebar.setPointerCapture(event.pointerId);
      let snapZone = null;
      const move = moveEvent => {
        element.style.left = `${Math.max(0, Math.min(layer.clientWidth - 100, moveEvent.clientX - layerBounds.left - offsetX))}px`;
        element.style.top = `${Math.max(0, Math.min(layer.clientHeight - 100, moveEvent.clientY - layerBounds.top - offsetY))}px`;
        element.style.transform = "none";
        snapZone = getWindowSnapZone(moveEvent.clientX, moveEvent.clientY);
        updateWindowSnapPreview(snapZone);
      };
      const end = pointerEvent => {
        titlebar.removeEventListener("pointermove", move);
        titlebar.removeEventListener("pointerup", end);
        titlebar.removeEventListener("pointercancel", end);
        snapPreview.hidden = true;
        if (pointerEvent.type === "pointerup") {
          snapZone = getWindowSnapZone(pointerEvent.clientX, pointerEvent.clientY);
          if (snapZone) snapWindow(element, snapZone);
          else delete element._arrangeGeometry;
        }
      };
      titlebar.addEventListener("pointermove", move);
      titlebar.addEventListener("pointerup", end);
      titlebar.addEventListener("pointercancel", end);
    });
  }

  function initializeApp(appId, element) {
    if (appId === "media") initializeMediaViewer(element);
    if (appId === "browser") initializeBrowser(element);
    if (appId === "files") initializeFiles(element);
    if (appId === "editor") initializeEditor(element);
    if (appId === "calculator") initializeCalculator(element);
    if (appId === "settings") initializeSettings(element);
    if (appId === "calendar") initializeCalendar(element);
    if (appId === "converter") initializeConverter(element);
  }

  function initializeMediaViewer(element) {
    const fileInput = element.querySelector(".media-file-input");
    const stage = element.querySelector(".media-stage");
    const fileName = element.querySelector(".media-file-name");
    const fileCount = element.querySelector(".media-file-count");
    const previousButton = element.querySelector(".media-previous");
    const nextButton = element.querySelector(".media-next");
    let files = [];
    let activeIndex = -1;
    let activeUrl = "";

    const showFile = index => {
      stage.querySelector("video")?.pause();
      stage.replaceChildren();
      if (activeUrl) URL.revokeObjectURL(activeUrl);
      activeUrl = "";
      activeIndex = index;
      const file = files[activeIndex];
      if (!file) return;

      fileName.textContent = file.name;
      fileCount.textContent = files.length > 1 ? `${activeIndex + 1} / ${files.length}` : "";
      previousButton.disabled = activeIndex <= 0;
      nextButton.disabled = activeIndex >= files.length - 1;
      activeUrl = URL.createObjectURL(file);
      const mediaUrl = activeUrl;
      const isVideo = file.type.startsWith("video/") || /\.(m4v|mkv|mov|mp4|mpeg|mpg|ogv|webm)$/i.test(file.name);
      const isAudio = file.type.startsWith("audio/") || /\.(aac|aif|aiff|amr|caf|flac|m4a|mid|midi|mp2|mp3|mpga|oga|ogg|opus|wav|wma)$/i.test(file.name);
      const media = document.createElement(isVideo ? "video" : isAudio ? "audio" : "img");
      media.className = "media-content";
      if (isVideo || isAudio) {
        media.controls = true;
        media.preload = "metadata";
        if (isVideo) media.playsInline = true;
        media.setAttribute("aria-label", file.name);
      } else {
        media.alt = file.name;
        media.decoding = "async";
      }
      media.addEventListener("error", () => {
        if (!media.isConnected || activeUrl !== mediaUrl) return;
        const error = document.createElement("div");
        error.className = "media-error";
        error.textContent = isVideo
          ? "This video format or codec is not supported by your browser."
          : isAudio
            ? "This audio format or codec is not supported by your browser."
            : "This image could not be displayed.";
        stage.replaceChildren(error);
      }, { once: true });
      stage.replaceChildren(media);
      media.src = activeUrl;
    };

    const openMedia = (nextFiles, index = 0) => {
      const supported = nextFiles.filter(isMediaFile);
      if (!supported.length) {
        showToast("Select image, video, or audio files supported by your browser.");
        return;
      }
      if (supported.length !== nextFiles.length) {
        showToast(`${nextFiles.length - supported.length} unsupported file${nextFiles.length - supported.length === 1 ? "" : "s"} skipped.`);
      }
      files = supported;
      showFile(Math.max(0, Math.min(index, files.length - 1)));
    };

    element._openMedia = openMedia;
    element._disposeMedia = () => {
      stage.querySelector("video")?.pause();
      if (activeUrl) URL.revokeObjectURL(activeUrl);
      activeUrl = "";
    };
    element.querySelector(".media-open").addEventListener("click", async () => {
      if (!rootDirectory) {
        fileInput.click();
        return;
      }
      const selection = await openSystemFilePicker("open");
      if (!selection) return;
      try {
        const file = await selection.handle.getFile();
        if (!isMediaFile(file)) {
          showToast("Choose an image, video, or audio file.");
          return;
        }
        openMedia([file]);
      } catch (error) {
        console.error("Could not open media file:", error);
        showToast(`Could not open media file: ${error.message}`);
      }
    });
    fileInput.addEventListener("change", () => {
      if (fileInput.files.length) openMedia([...fileInput.files]);
      fileInput.value = "";
    });
    previousButton.addEventListener("click", () => {
      if (activeIndex > 0) showFile(activeIndex - 1);
    });
    nextButton.addEventListener("click", () => {
      if (activeIndex < files.length - 1) showFile(activeIndex + 1);
    });
    element.addEventListener("keydown", event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.target.matches("input,button,video")) return;
      if (event.key === "ArrowLeft" && activeIndex > 0) showFile(activeIndex - 1);
      if (event.key === "ArrowRight" && activeIndex < files.length - 1) showFile(activeIndex + 1);
    });
  }

  function initializeBrowser(element) {
    const input = element.querySelector(".browser-url");
    const home = element.querySelector(".browser-home");
    const homeForm = element.querySelector(".browser-home-search");
    const homeInput = element.querySelector(".browser-home-input");
    const frameWrap = element.querySelector(".browser-frame-wrap");
    const tabStrip = element.querySelector(".browser-tabs");
    const bookmarkStrip = element.querySelector(".browser-bookmarks");
    const bookmarkToggle = element.querySelector(".browser-bookmark-toggle");
    const homeBookmarkSection = element.querySelector(".browser-home-bookmarks");
    const homeBookmarkList = element.querySelector(".browser-home-bookmark-list");
    const proxySelector = element.querySelector(".browser-proxy-setting");
    const proxyStatus = element.querySelector(".browser-proxy-status");
    let nextTabNumber = 0;
    const makeTabId = () => `browser-tab-${Date.now()}-${++nextTabNumber}`;
    const isWebUrl = value => {
      try {
        const url = new URL(value);
        return url.protocol === "http:" || url.protocol === "https:";
      } catch {
        return false;
      }
    };
    const defaultTab = () => ({ id: makeTabId(), url: "", faviconUrl: "", frame: null });
    let tabs = [];
    let bookmarks = [];
    let activeTabId = "";
    let controllerPromise = null;
    let ultravioletPromise = null;
    let proxyNoticeShown = false;
    proxySelector.value = settings.proxyProvider;
    try {
      const saved = JSON.parse(localStorage.getItem(BROWSER_TABS_KEY) || "null");
      if (saved && Array.isArray(saved.tabs)) {
        const seen = new Set();
        tabs = saved.tabs.slice(0, MAX_BROWSER_TABS).flatMap(tab => {
          if (!tab || typeof tab.id !== "string" || seen.has(tab.id)) return [];
          if (tab.url !== "" && (typeof tab.url !== "string" || !isWebUrl(tab.url))) return [];
          seen.add(tab.id);
          return [{ id: tab.id, url: tab.url, faviconUrl: "", frame: null }];
        });
        if (typeof saved.activeTabId === "string" && tabs.some(tab => tab.id === saved.activeTabId)) {
          activeTabId = saved.activeTabId;
        }
      }
    } catch (error) {
      console.warn("Could not restore browser tabs:", error);
    }
    try {
      const savedBookmarks = JSON.parse(localStorage.getItem(BROWSER_BOOKMARKS_KEY) || "[]");
      if (Array.isArray(savedBookmarks)) {
        const seenUrls = new Set();
        bookmarks = savedBookmarks.slice(0, MAX_BROWSER_BOOKMARKS).flatMap(bookmark => {
          if (!bookmark || typeof bookmark.url !== "string") return [];
          try {
            const url = new URL(bookmark.url);
            if (!isWebUrl(url.href) || seenUrls.has(url.href)) return [];
            seenUrls.add(url.href);
            const title = typeof bookmark.title === "string" ? bookmark.title.trim().slice(0, 80) : "";
            return [{ title: title || url.hostname, url: url.href }];
          } catch {
            return [];
          }
        });
      }
    } catch (error) {
      console.warn("Could not restore browser bookmarks:", error);
    }
    if (!tabs.length) tabs = [defaultTab()];
    if (!activeTabId) activeTabId = tabs[0].id;

    const currentTab = () => tabs.find(tab => tab.id === activeTabId);
    const saveBookmarks = () => {
      try {
        localStorage.setItem(BROWSER_BOOKMARKS_KEY, JSON.stringify(bookmarks));
        return true;
      } catch (error) {
        console.error("Could not save browser bookmarks:", error);
        showToast("Bookmarks could not be saved in this browser.");
        return false;
      }
    };
    const removeBookmark = url => {
      const index = bookmarks.findIndex(bookmark => bookmark.url === url);
      if (index < 0) return;
      const [removed] = bookmarks.splice(index, 1);
      if (!saveBookmarks()) {
        bookmarks.splice(index, 0, removed);
        renderBookmarks();
        return;
      }
      renderBookmarks();
      showToast("Bookmark removed.");
    };
    const createBookmarkButton = (bookmark, homeButton = false) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = homeButton ? "browser-home-bookmark" : "browser-bookmark";
      button.title = `${bookmark.title} — ${bookmark.url}`;
      button.setAttribute("aria-label", `Open bookmark ${bookmark.title}`);
      const favicon = document.createElement("img");
      favicon.className = "browser-bookmark-favicon";
      favicon.alt = "";
      favicon.referrerPolicy = "no-referrer";
      favicon.src = new URL("/favicon.ico", bookmark.url).href;
      favicon.addEventListener("error", () => { favicon.hidden = true; });
      const label = document.createElement("span");
      label.textContent = bookmark.title;
      button.append(favicon, label);
      button.addEventListener("click", () => navigate(bookmark.url));
      button.addEventListener("contextmenu", event => showContextMenu(event, [
        { label: "Open bookmark", action: () => navigate(bookmark.url) },
        { label: "Open in new tab", action: () => createTab(bookmark.url) },
        { label: "Rename bookmark", action: () => {
          const title = prompt("Bookmark name:", bookmark.title)?.trim().slice(0, 80);
          if (!title) return;
          const previousTitle = bookmark.title;
          bookmark.title = title;
          if (!saveBookmarks()) bookmark.title = previousTitle;
          renderBookmarks();
        } },
        { label: "Remove bookmark", action: () => removeBookmark(bookmark.url) }
      ]));
      return button;
    };
    const renderBookmarks = () => {
      bookmarkStrip.replaceChildren();
      if (bookmarks.length) {
        bookmarks.forEach(bookmark => bookmarkStrip.append(createBookmarkButton(bookmark)));
      } else {
        const empty = document.createElement("span");
        empty.className = "browser-bookmarks-empty";
        empty.textContent = "Bookmark pages with the ☆ button";
        bookmarkStrip.append(empty);
      }
      homeBookmarkList.replaceChildren();
      bookmarks.forEach(bookmark => homeBookmarkList.append(createBookmarkButton(bookmark, true)));
      homeBookmarkSection.hidden = bookmarks.length === 0;

      const tab = currentTab();
      const currentUrl = tab?.url ? new URL(tab.url).href : "";
      const isBookmarked = Boolean(currentUrl && bookmarks.some(bookmark => bookmark.url === currentUrl));
      bookmarkToggle.disabled = !tab?.url;
      bookmarkToggle.textContent = isBookmarked ? "★" : "☆";
      bookmarkToggle.classList.toggle("is-bookmarked", isBookmarked);
      bookmarkToggle.setAttribute("aria-pressed", String(isBookmarked));
      bookmarkToggle.title = isBookmarked ? "Remove bookmark" : "Bookmark this page";
      bookmarkToggle.setAttribute("aria-label", bookmarkToggle.title);
    };
    const toggleCurrentBookmark = () => {
      const tab = currentTab();
      if (!tab?.url) {
        showToast("Open a web page before adding a bookmark.");
        return;
      }
      const url = new URL(tab.url).href;
      const existing = bookmarks.find(bookmark => bookmark.url === url);
      if (existing) {
        removeBookmark(existing.url);
        return;
      }
      if (bookmarks.length >= MAX_BROWSER_BOOKMARKS) {
        showToast(`You can save up to ${MAX_BROWSER_BOOKMARKS} bookmarks.`);
        return;
      }
      let title;
      try {
        title = tab.frame?.contentDocument?.title?.trim();
      } catch {
        title = "";
      }
      if (!title) title = new URL(tab.url).hostname.replace(/^www\./, "");
      bookmarks.unshift({ title: title.slice(0, 80), url });
      if (!saveBookmarks()) {
        bookmarks.shift();
        renderBookmarks();
        return;
      }
      renderBookmarks();
      showToast("Bookmark added.");
    };
    const withTimeout = (promise, description, milliseconds = 10000) => {
      let timeout;
      return Promise.race([
        promise,
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error(`${description} timed out.`)), milliseconds);
        })
      ]).finally(() => clearTimeout(timeout));
    };
    const browserScripts = new Map();
    const loadBrowserScript = source => {
      if (browserScripts.has(source)) return browserScripts.get(source);
      const promise = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = new URL(source, location.href).href;
        const timeout = setTimeout(() => {
          script.remove();
          reject(new Error(`Loading ${source} timed out.`));
        }, 10000);
        script.onload = () => {
          clearTimeout(timeout);
          resolve();
        };
        script.onerror = () => {
          clearTimeout(timeout);
          script.remove();
          reject(new Error(`${source} is unavailable on this host.`));
        };
        document.head.append(script);
      }).catch(error => {
        browserScripts.delete(source);
        throw error;
      });
      browserScripts.set(source, promise);
      return promise;
    };
    const persistTabs = () => {
      try {
        localStorage.setItem(BROWSER_TABS_KEY, JSON.stringify({
          activeTabId,
          tabs: tabs.map(({ id, url }) => ({ id, url }))
        }));
      } catch (error) {
        console.warn("Could not save browser tabs:", error);
        showToast("Browser tabs could not be saved in this browser.");
      }
    };
    const getScramjetController = () => {
      if (!controllerPromise) {
        controllerPromise = (async () => {
          if (!("serviceWorker" in navigator) || !window.isSecureContext) {
            throw new Error("Scramjet requires HTTPS or localhost with service worker support.");
          }
          if (typeof window.initBootstrap !== "function") {
            await new Promise((resolve, reject) => {
              const script = document.createElement("script");
              script.src = new URL("/bootstrap-init.js", location.href).href;
              script.onload = resolve;
              script.onerror = () => reject(new Error("Scramjet bootstrap is not served by this host."));
              document.head.append(script);
            });
          }
          if (typeof window.initBootstrap !== "function") {
            throw new Error("Scramjet bootstrap did not initialize.");
          }
          return await withTimeout(window.initBootstrap(), "Scramjet initialization");
        })().catch(error => {
          controllerPromise = null;
          throw error;
        });
      }
      return controllerPromise;
    };
    const getUltraviolet = () => {
      if (!ultravioletPromise) {
        ultravioletPromise = (async () => {
          if (!("serviceWorker" in navigator) || !window.isSecureContext) {
            throw new Error("Ultraviolet requires HTTPS or localhost with service worker support.");
          }
          if (!window.BareMux?.BareMuxConnection) await loadBrowserScript("/baremux/index.js");
          if (!window.Ultraviolet) await loadBrowserScript("/uv/uv.bundle.js");
          if (!window.__uv$config) await loadBrowserScript("/uv/uv.config.js");
          if (!window.BareMux?.BareMuxConnection || !window.Ultraviolet || !window.__uv$config) {
            throw new Error("Ultraviolet browser bundles did not initialize.");
          }

          const connection = new window.BareMux.BareMuxConnection("/baremux/worker.js");
          const websocketProtocol = location.protocol === "https:" ? "wss:" : "ws:";
          await connection.setTransport("/epoxy/index.mjs", [
            { wisp: `${websocketProtocol}//${location.host}/wisp/` }
          ]);
          const registration = await navigator.serviceWorker.register("/uv/sw.js", { scope: "/uv/" });
          const worker = registration.installing || registration.waiting || registration.active;
          if (!worker) throw new Error("Ultraviolet service worker did not start.");
          if (worker.state !== "activated") {
            await new Promise((resolve, reject) => {
              const finish = error => {
                clearTimeout(timeout);
                worker.removeEventListener("statechange", onStateChange);
                if (error) reject(error);
                else resolve();
              };
              const onStateChange = () => {
                if (worker.state === "activated") finish();
                else if (worker.state === "redundant") finish(new Error("Ultraviolet service worker failed to activate."));
              };
              const timeout = setTimeout(() => finish(new Error("Ultraviolet service worker activation timed out.")), 10000);
              worker.addEventListener("statechange", onStateChange);
              onStateChange();
            });
          }
          return {
            navigate(frame, url) {
              frame.src = `${window.__uv$config.prefix}${window.__uv$config.encodeUrl(url)}`;
            }
          };
        })().catch(error => {
          ultravioletPromise = null;
          throw error;
        });
      }
      return ultravioletPromise;
    };
    const getFrame = tab => {
      if (tab.frame) return tab.frame;
      const frame = document.createElement("iframe");
      frame.className = "browser-frame";
      frame.title = "Web browser";
      frame.referrerPolicy = "no-referrer";
      frame.hidden = true;
      frameWrap.append(frame);
      tab.frame = frame;
      frame.addEventListener("load", () => {
        if (!tab.scramjetFrame && tab.activeProxyProvider !== "ultraviolet") {
          try {
            const currentUrl = frame.contentWindow.location.href;
            if (tab.url && isWebUrl(currentUrl) && tab.url !== currentUrl) {
              tab.url = currentUrl;
              if (currentTab() === tab) input.value = currentUrl;
              persistTabs();
            }
          } catch {
            // Cross-origin pages cannot expose their final URL to the parent app.
          }
        }
        updateTabFavicon(tab);
      });
      return frame;
    };
    const updateTabFavicon = tab => {
      if (!tab.url) {
        tab.faviconUrl = "";
      } else {
        tab.faviconUrl = new URL("/favicon.ico", tab.url).href;
        try {
          const icon = tab.frame?.contentDocument?.querySelector('link[rel~="icon" i], link[rel~="shortcut" i]');
          if (icon?.getAttribute("href")) {
            const candidate = new URL(icon.getAttribute("href"), tab.url);
            if (isWebUrl(candidate.href)) tab.faviconUrl = candidate.href;
          }
        } catch {
          // Cross-origin pages may not expose their icon link.
        }
      }
      const wrapper = [...tabStrip.querySelectorAll(".browser-tab")]
        .find(item => item.dataset.tabId === tab.id);
      const image = wrapper?.querySelector(".browser-tab-favicon");
      if (image) {
        image.hidden = !tab.faviconUrl;
        if (tab.faviconUrl) image.src = tab.faviconUrl;
        else image.removeAttribute("src");
      }
    };
    const navigateTab = async (tab, url) => {
      const navigationId = (tab.navigationId || 0) + 1;
      tab.navigationId = navigationId;
      tab.url = url;
      renderTabs();
      persistTabs();
      const preferredProvider = settings.proxyProvider;
      const providers = preferredProvider === "ultraviolet"
        ? ["ultraviolet", "scramjet"]
        : ["scramjet", "ultraviolet"];
      const failures = [];

      for (const provider of providers) {
        try {
          const proxy = provider === "scramjet"
            ? await getScramjetController()
            : await getUltraviolet();
          if (tab.navigationId !== navigationId || !tabs.includes(tab)) return;
          if (tab.activeProxyProvider !== provider) {
            tab.frame?.remove();
            tab.frame = null;
            tab.scramjetFrame = null;
          }
          const frame = getFrame(tab);
          frame.hidden = tab !== currentTab();
          if (provider === "scramjet") {
            if (!tab.scramjetFrame) {
              const watcher = window.$scramjetUtils?.UrlWatcherPlugin;
              tab.scramjetFrame = proxy.createFrame(frame, {
                plugins: watcher ? [new watcher(nextUrl => {
                  const watchedUrl = nextUrl instanceof URL ? nextUrl.href : String(nextUrl);
                  if (!isWebUrl(watchedUrl) || !tabs.includes(tab)) return;
                  tab.url = watchedUrl;
                  updateTabFavicon(tab);
                  if (currentTab() === tab) input.value = watchedUrl;
                  renderTabs();
                  persistTabs();
                })] : []
              });
            }
            tab.scramjetFrame.go(url);
          } else {
            proxy.navigate(frame, url);
          }
          tab.activeProxyProvider = provider;
          if (provider === preferredProvider) {
            proxyStatus.textContent = `Using ${provider === "scramjet" ? "Scramjet" : "Ultraviolet"}; the other is available as fallback.`;
          } else {
            const failedProvider = preferredProvider === "scramjet" ? "Scramjet" : "Ultraviolet";
            proxyStatus.textContent = `${failedProvider} could not start; using ${provider === "scramjet" ? "Scramjet" : "Ultraviolet"}.`;
            showToast(`${failedProvider} could not start; using ${provider === "scramjet" ? "Scramjet" : "Ultraviolet"} instead.`);
          }
          return;
        } catch (error) {
          failures.push({ provider, error });
          console.warn(`Could not initialize ${provider}:`, error);
        }
      }
      if (tab.navigationId !== navigationId || !tabs.includes(tab)) return;
      if (tab.activeProxyProvider) {
        tab.frame?.remove();
        tab.frame = null;
        tab.scramjetFrame = null;
        tab.activeProxyProvider = "";
      }
      const frame = getFrame(tab);
      frame.hidden = tab !== currentTab();
      frame.src = url;
      proxyStatus.textContent = "Both proxies could not start; opened the address directly.";
      console.error("All configured web proxies failed to initialize:", failures);
      if (!proxyNoticeShown) {
        proxyNoticeShown = true;
        showToast("Both proxy engines could not start. Opened the page directly.");
      }
    };
    const updateView = () => {
      const tab = currentTab();
      if (!tab) return;
      input.value = tab.url;
      input.placeholder = tab.url ? "" : "Search or enter an address";
      homeInput.value = "";
      home.hidden = Boolean(tab.url);
      tabs.forEach(item => {
        if (item.frame) item.frame.hidden = item !== tab || !item.url;
      });
      if (tab.url) {
        const frame = getFrame(tab);
        frame.hidden = false;
      }
      tabStrip.querySelectorAll(".browser-tab").forEach(item => {
        const selected = item.dataset.tabId === tab.id;
        item.classList.toggle("selected", selected);
        item.querySelector(".browser-tab-select").setAttribute("aria-selected", String(selected));
      });
      renderBookmarks();
    };
    const renderTabs = () => {
      tabStrip.replaceChildren();
      for (const tab of tabs) {
        const wrapper = document.createElement("div");
        wrapper.className = "browser-tab";
        wrapper.dataset.tabId = tab.id;
        wrapper.setAttribute("role", "presentation");
        const select = document.createElement("button");
        select.type = "button";
        select.className = "browser-tab-select";
        select.setAttribute("role", "tab");
        select.setAttribute("aria-selected", String(tab.id === activeTabId));
        const label = document.createElement("span");
        label.className = "browser-tab-label";
        label.textContent = tab.url
          ? (() => {
            try { return new URL(tab.url).hostname.replace(/^www\./, ""); }
            catch { return "New tab"; }
          })()
          : "New tab";
        const favicon = document.createElement("img");
        favicon.className = "browser-tab-favicon";
        favicon.alt = "";
        favicon.referrerPolicy = "no-referrer";
        favicon.hidden = !tab.faviconUrl;
        if (tab.faviconUrl) favicon.src = tab.faviconUrl;
        favicon.addEventListener("error", () => { favicon.hidden = true; });
        select.append(favicon, label);
        select.title = tab.url || "ChillOS Browser home";
        select.addEventListener("click", () => {
          activeTabId = tab.id;
          updateView();
          persistTabs();
        });
        const close = document.createElement("button");
        close.type = "button";
        close.className = "browser-tab-close";
        close.textContent = "×";
        close.title = "Close tab";
        close.setAttribute("aria-label", `Close ${select.textContent} tab`);
        close.addEventListener("click", () => closeTab(tab.id));
        wrapper.append(select, close);
        tabStrip.append(wrapper);
      }
      updateView();
    };
    const createTab = (url = "") => {
      if (tabs.length >= MAX_BROWSER_TABS) {
        showToast(`You can have up to ${MAX_BROWSER_TABS} browser tabs open.`);
        return;
      }
      const tab = { id: makeTabId(), url, frame: null };
      tabs.push(tab);
      activeTabId = tab.id;
      if (url) void navigateTab(tab, url);
      renderTabs();
      persistTabs();
    };
    function closeTab(id) {
      const index = tabs.findIndex(tab => tab.id === id);
      if (index < 0) return;
      const [closed] = tabs.splice(index, 1);
      closed.frame?.remove();
      if (!tabs.length) {
        tabs.push(defaultTab());
        activeTabId = tabs[0].id;
      } else if (activeTabId === id) {
        activeTabId = tabs[Math.max(0, index - 1)].id;
      }
      renderTabs();
      persistTabs();
    }
    const resolveDestination = raw => {
      const value = raw.trim();
      if (!value) return null;
      try {
        if (!/^[a-z][a-z\d+.-]*:\/\//i.test(value) && (/\s/.test(value) || (!value.includes(".") && !/^localhost(:\d+)?$/i.test(value)))) {
          return new URL(`https://www.google.com/search?q=${encodeURIComponent(value)}`);
        }
        return new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`);
      } catch {
        return new URL(`https://www.google.com/search?q=${encodeURIComponent(value)}`);
      }
    };
    const navigate = raw => {
      const destination = resolveDestination(raw);
      if (!destination) return;
      if (destination.protocol !== "http:" && destination.protocol !== "https:") {
        showToast("Only web addresses (http/https) can be opened.");
        return;
      }
      const tab = currentTab();
      if (!tab) return;
      tab.url = destination.href;
      void navigateTab(tab, destination.href);
    };
    tabs.forEach(tab => {
      if (tab.url) void navigateTab(tab, tab.url);
    });
    renderTabs();
    proxySelector.addEventListener("change", () => {
      settings.proxyProvider = proxySelector.value;
      void saveSettings();
      const tab = currentTab();
      if (tab?.url) void navigateTab(tab, tab.url);
    });
    element.querySelector(".browser-go").addEventListener("click", () => navigate(input.value));
    bookmarkToggle.addEventListener("click", toggleCurrentBookmark);
    input.addEventListener("keydown", event => { if (event.key === "Enter") navigate(input.value); });
    homeForm.addEventListener("submit", event => {
      event.preventDefault();
      navigate(homeInput.value);
    });
    home.querySelectorAll(".browser-home-link").forEach(button => {
      button.addEventListener("click", () => navigate(button.dataset.url));
    });
    element.querySelector(".browser-new-tab").addEventListener("click", () => createTab());
    element.querySelector(".browser-home-button").addEventListener("click", () => {
      const tab = currentTab();
      if (!tab) return;
      tab.url = "";
      updateView();
      renderTabs();
      persistTabs();
    });
    element.querySelector(".browser-reload").addEventListener("click", () => {
      const tab = currentTab();
      if (!tab?.url) return;
      if (tab.scramjetFrame) tab.scramjetFrame.reload();
      else if (tab.frame) tab.frame.src = tab.url;
    });
    element.querySelector(".browser-back").addEventListener("click", () => {
      const tab = currentTab();
      if (tab?.scramjetFrame) {
        tab.scramjetFrame.back();
        return;
      }
      const frame = tab?.frame;
      if (!frame) return;
      try { frame.contentWindow.history.back(); } catch { showToast("This site does not allow browser navigation controls."); }
    });
    element.querySelector(".browser-forward").addEventListener("click", () => {
      const tab = currentTab();
      if (tab?.scramjetFrame) {
        tab.scramjetFrame.forward();
        return;
      }
      const frame = tab?.frame;
      if (!frame) return;
      try { frame.contentWindow.history.forward(); } catch { showToast("This site does not allow browser navigation controls."); }
    });
    element.addEventListener("keydown", event => {
      const primary = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (primary && key === "t") {
        event.preventDefault();
        createTab();
      } else if (primary && key === "w") {
        event.preventDefault();
        closeTab(activeTabId);
      } else if (primary && key === "l") {
        event.preventDefault();
        input.focus();
        input.select();
      } else if (primary && key === "r") {
        event.preventDefault();
        element.querySelector(".browser-reload").click();
      } else if (primary && key === "d") {
        event.preventDefault();
        toggleCurrentBookmark();
      } else if (event.altKey && event.key === "Home") {
        event.preventDefault();
        element.querySelector(".browser-home-button").click();
      } else if (event.altKey && event.key === "ArrowLeft") {
        event.preventDefault();
        element.querySelector(".browser-back").click();
      } else if (event.altKey && event.key === "ArrowRight") {
        event.preventDefault();
        element.querySelector(".browser-forward").click();
      }
    });
    input.addEventListener("contextmenu", event => showContextMenu(event, [
      { label: "Go to address", action: () => element.querySelector(".browser-go").click() },
      { label: "Reload page", action: () => element.querySelector(".browser-reload").click() },
      { label: "New tab", action: () => createTab() },
      { label: "Home", action: () => element.querySelector(".browser-home-button").click() },
      { label: "Copy address", action: async () => {
        await navigator.clipboard.writeText(input.value);
        showToast("Address copied.");
      } },
      { label: "Paste address", action: async () => {
        input.value = await navigator.clipboard.readText();
        input.focus();
      } }
    ]));
  }

  function initializeFiles(element) {
    const list = element.querySelector(".file-list");
    const location = element.querySelector(".file-location");
    const connect = element.querySelector(".connect-folder");
    const supportsAccess = "showDirectoryPicker" in window;
    const moveButton = element.querySelector(".move-to-trash");
    const restoreButton = element.querySelector(".restore-from-trash");
    const permanentDeleteButton = element.querySelector(".delete-permanently");
    let selectedEntry = null;
    let selectedTrashEntry = null;

    element.addEventListener("keydown", event => {
      const primary = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (primary && event.shiftKey && key === "n") {
        event.preventDefault();
        element.querySelector(".new-folder").click();
      } else if (primary && !event.shiftKey && key === "n") {
        event.preventDefault();
        element.querySelector(".new-file").click();
      } else if (event.key === "Delete" && selectedEntry && !moveButton.disabled) {
        event.preventDefault();
        void moveSelectedToTrash();
      } else if (event.altKey && event.key === "ArrowUp" && directoryStack.length > 1 && !viewingTrash) {
        event.preventDefault();
        directoryStack.pop();
        currentDirectory = directoryStack[directoryStack.length - 1];
        void renderFiles();
      }
    });

    const updateSelectionActions = () => {
      moveButton.disabled = !selectedEntry || !trashDirectory || viewingTrash
        || directoryStack.some(handle => ["System", "Trash"].includes(handle.name))
        || (directoryStack.length === 1 && ["System", "Trash"].includes(selectedEntry.name));
      restoreButton.disabled = !selectedTrashEntry;
      permanentDeleteButton.disabled = !selectedTrashEntry;
      moveButton.hidden = viewingTrash;
      restoreButton.hidden = !viewingTrash;
      permanentDeleteButton.hidden = !viewingTrash;
      element.querySelector(".new-file").disabled = !currentDirectory || viewingTrash;
      element.querySelector(".new-folder").disabled = !currentDirectory || viewingTrash;
      element.querySelector(".upload-files").disabled = viewingTrash;
    };

    const renderFiles = async () => {
      selectedEntry = null;
      selectedTrashEntry = null;
      updateSelectionActions();
      if (viewingTrash) {
        await renderTrash();
        return;
      }
      if (!currentDirectory) {
        if (importedFiles.length) {
          list.innerHTML = importedFiles.map((file, index) => `<div class="file-row" data-import-index="${index}" data-kind="file"><span>📄</span><span class="file-name">${escapeHtml(file.name)}</span><small>Imported · ${escapeHtml(getFileTypeLabel(file.name, file.type))}</small></div>`).join("");
          list.querySelectorAll(".file-row").forEach(row => row.addEventListener("dblclick", () => openImportedFile(Number(row.dataset.importIndex))));
        } else {
          list.innerHTML = `<div class="empty-state"><div style="font-size:36px">🗂️</div><strong>No folder connected</strong><span>Connect a folder to browse and edit files on your computer, or upload files to open them.</span><button class="btn primary connect-empty">Choose a folder</button></div>`;
          list.querySelector(".connect-empty").addEventListener("click", chooseFolder);
        }
        return;
      }
      const items = [];
      try {
        for await (const [name, handle] of currentDirectory.entries()) items.push({ name, kind: handle.kind, handle });
      } catch (error) {
        console.error("Could not read the selected folder:", error);
        list.innerHTML = `<div class="empty-state"><strong>Folder access is unavailable</strong><span>${escapeHtml(error.message || "Reconnect the folder to continue.")}</span><button class="btn connect-empty">Reconnect folder</button></div>`;
        list.querySelector(".connect-empty").addEventListener("click", chooseFolder);
        return;
      }
      items.sort((a, b) => a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "directory" ? -1 : 1);
      list.innerHTML = items.length ? items.map(item => `<div class="file-row" data-name="${escapeHtml(item.name)}" data-kind="${item.kind}" tabindex="0" role="option" aria-selected="false"><span>${item.kind === "directory" ? "📁" : "📄"}</span><span class="file-name">${escapeHtml(item.name)}</span><small>${item.kind === "directory" ? "Folder" : escapeHtml(getFileTypeLabel(item.name))}</small></div>`).join("") : `<div class="empty-state"><strong>This folder is empty</strong><span>Create a file or upload one from your computer.</span></div>`;
      list.querySelectorAll(".file-row").forEach(row => {
        const select = () => {
          list.querySelectorAll(".file-row").forEach(item => {
            item.classList.remove("selected");
            item.setAttribute("aria-selected", "false");
          });
          row.classList.add("selected");
          row.setAttribute("aria-selected", "true");
          selectedEntry = { name: row.dataset.name, kind: row.dataset.kind };
          updateSelectionActions();
        };
        row.addEventListener("click", select);
        row.addEventListener("keydown", event => {
          if (event.key === "Enter") void openEntry(row.dataset.name, row.dataset.kind);
        });
        row.addEventListener("dblclick", () => openEntry(row.dataset.name, row.dataset.kind));
        row.addEventListener("contextmenu", event => {
          select();
          const canMove = !moveButton.disabled;
          showContextMenu(event, [
            { label: "Open", action: () => openEntry(row.dataset.name, row.dataset.kind) },
            {
              label: "Add to desktop",
              disabled: row.dataset.kind !== "file" || viewingTrash,
              action: () => addDesktopFileShortcut(row.dataset.name, directoryStack.slice(1).map(handle => handle.name))
            },
            { label: "Move to Trash", disabled: !canMove, action: moveSelectedToTrash }
          ]);
        });
      });
      location.textContent = `My computer  /  ${directoryStack.map(handle => handle.name).join("  /  ")}`;
    };

    async function renderTrash() {
      location.textContent = `${rootDirectory?.name || "My computer"}  /  Trash`;
      if (!trashDirectory) {
        list.innerHTML = `<div class="empty-state"><strong>Trash unavailable</strong><span>Connect a folder to use Trash.</span></div>`;
        return;
      }
      try {
        await refreshTrashEntries();
        list.innerHTML = trashEntries.length ? trashEntries.map(entry => {
          const expiresAt = entry.trashedAt + TRASH_RETENTION_MS;
          const daysLeft = Math.max(0, Math.ceil((expiresAt - Date.now()) / 86400000));
          const retention = daysLeft ? `Deletes in ${daysLeft}d` : "Deleting soon";
          const type = entry.kind === "directory" ? "" : ` · ${getFileTypeLabel(entry.name)}`;
          return `<div class="file-row trash-row" data-trash-id="${escapeHtml(entry.id)}" tabindex="0" role="option" aria-selected="false"><span>${entry.kind === "directory" ? "📁" : "📄"}</span><span class="file-name">${escapeHtml(entry.name)}</span><small>${retention}${escapeHtml(type)}</small></div>`;
        }).join("") : `<div class="empty-state"><div style="font-size:32px">🗑️</div><strong>Trash is empty</strong><span>Deleted items stay here for five days.</span></div>`;
        list.querySelectorAll(".trash-row").forEach(row => {
          const selectTrashRow = () => {
            list.querySelectorAll(".trash-row").forEach(item => {
              item.classList.remove("selected");
              item.setAttribute("aria-selected", "false");
            });
            row.classList.add("selected");
            row.setAttribute("aria-selected", "true");
            selectedTrashEntry = trashEntries.find(entry => entry.id === row.dataset.trashId) || null;
            updateSelectionActions();
          };
          row.addEventListener("click", selectTrashRow);
          row.addEventListener("contextmenu", event => {
            selectTrashRow();
            showContextMenu(event, [
              { label: "Restore", action: restoreSelectedFromTrash },
              { label: "Delete permanently", action: permanentlyDeleteSelected }
            ]);
          });
        });
      } catch (error) {
        console.error("Could not read Trash:", error);
        list.innerHTML = `<div class="empty-state"><strong>Could not read Trash</strong><span>${escapeHtml(error.message)}</span></div>`;
      }
    }

    element.addEventListener("files-updated", renderFiles);

    async function chooseFolder() {
      if (!supportsAccess) {
        showToast("Folder access is not supported here. Use Upload or save files from the editor.");
        return;
      }
      try {
        const selected = await window.showDirectoryPicker({ mode: "readwrite" });
        const standardDirectories = await ensureStandardDirectories(selected);
        rootDirectory = selected;
        currentDirectory = selected;
        directoryStack = [selected];
        documentsDirectory = standardDirectories.documents;
        trashDirectory = standardDirectories.trash;
        viewingTrash = false;
        renderDesktopFileShortcuts();
        await storeDirectoryHandle(selected);
        await loadSystemSettings(selected);
        await initializeTrash(selected);
        await refreshFileButtons();
        await renderFiles();
      } catch (error) {
        if (error.name !== "AbortError") {
          console.error("Could not connect folder:", error);
          showToast(`Could not connect folder: ${error.message}`);
        }
      }
    }

    async function openEntry(name, kind) {
      if (kind === "directory") {
        try {
          currentDirectory = await currentDirectory.getDirectoryHandle(name);
          directoryStack.push(currentDirectory);
          await renderFiles();
        } catch (error) {
          showToast(`Could not open folder: ${error.message}`);
        }
        return;
      }
      try {
        const handle = await currentDirectory.getFileHandle(name);
        const file = await handle.getFile();
        if (isMediaFile(file)) {
          createWindow("media");
          await windows.get("media").element._openMedia([file]);
          return;
        }
        if (!isTextFile(file)) {
          showToast("This file type is not supported by the available apps.");
          return;
        }
        createWindow("editor");
        const editorWindow = windows.get("editor").element;
        await editorWindow._openDocument(file, handle);
      } catch (error) {
        showToast(`Could not open file: ${error.message}`);
      }
    }

    async function openImportedFile(index) {
      const file = importedFiles[index];
      if (!file) return;
      if (isMediaFile(file)) {
        createWindow("media");
        await windows.get("media").element._openMedia([file]);
        return;
      }
      if (!isTextFile(file)) {
        showToast("This file type is not supported by the available apps.");
        return;
      }
      try {
        createWindow("editor");
        const editorWindow = windows.get("editor").element;
        await editorWindow._openDocument(file);
      } catch (error) {
        showToast(`Could not read file: ${error.message}`);
      }
    }

    async function createFile() {
      if (!currentDirectory) return;
      const name = prompt("Name your new text file:", "untitled.txt");
      if (name === null) return;
      if (!name.trim() || name.includes("/") || name.includes("\\")) {
        showToast("Enter a valid file name without folder separators.");
        return;
      }
      try {
        const handle = await currentDirectory.getFileHandle(name.trim(), { create: true });
        const writable = await handle.createWritable();
        await writable.write("");
        await writable.close();
        await renderFiles();
        await openEntry(name.trim(), "file");
      } catch (error) {
        showToast(`Could not create file: ${error.message}`);
      }
    }

    async function createFolder() {
      if (!currentDirectory) return;
      const name = prompt("Name your new folder:");
      if (name === null) return;
      if (!name.trim() || name.includes("/") || name.includes("\\")) {
        showToast("Enter a valid folder name without folder separators.");
        return;
      }
      try {
        await currentDirectory.getDirectoryHandle(name.trim(), { create: true });
        await renderFiles();
      } catch (error) {
        showToast(`Could not create folder: ${error.message}`);
      }
    }

    async function moveSelectedToTrash() {
      if (!selectedEntry || !currentDirectory || !trashDirectory) return;
      const { name, kind } = selectedEntry;
      if (directoryStack.length === 1 && ["System", "Trash"].includes(name)) {
        showToast(`${name} is reserved by ChillOS and cannot be moved to Trash.`);
        return;
      }
      try {
        const source = kind === "directory"
          ? await currentDirectory.getDirectoryHandle(name)
          : await currentDirectory.getFileHandle(name);
        const record = await moveIntoTrash(source, {
          name,
          kind,
          originalPath: directoryStack.slice(1).map(handle => handle.name)
        });
        await renderFiles();
        showToast(`Moved ${record.name} to Trash. It will be deleted after five days.`);
      } catch (error) {
        console.error("Could not move item to Trash:", error);
        showToast(`Could not move to Trash: ${error.message}`);
      }
    }

    async function restoreSelectedFromTrash() {
      if (!selectedTrashEntry) return;
      try {
        await restoreTrashEntry(selectedTrashEntry);
        selectedTrashEntry = null;
        await renderFiles();
        showToast("Item restored to its original location.");
      } catch (error) {
        console.error("Could not restore item from Trash:", error);
        showToast(`Could not restore item: ${error.message}`);
      }
    }

    async function permanentlyDeleteSelected() {
      if (!selectedTrashEntry) return;
      try {
        await permanentlyDeleteTrashEntry(selectedTrashEntry);
        selectedTrashEntry = null;
        await renderFiles();
        showToast("Item permanently deleted.");
      } catch (error) {
        console.error("Could not permanently delete item:", error);
        showToast(`Could not permanently delete item: ${error.message}`);
      }
    }

    element.querySelector(".new-file").addEventListener("click", createFile);
    element.querySelector(".new-folder").addEventListener("click", createFolder);
    moveButton.addEventListener("click", moveSelectedToTrash);
    restoreButton.addEventListener("click", restoreSelectedFromTrash);
    permanentDeleteButton.addEventListener("click", permanentlyDeleteSelected);
    connect.addEventListener("click", chooseFolder);
    element.querySelector(".upload-files").addEventListener("click", () => element.querySelector(".file-upload-input").click());
    element.querySelector(".file-upload-input").addEventListener("change", async event => {
      const files = [...event.target.files];
      if (!files.length) return;
      if (currentDirectory) {
        try {
          for (const file of files) {
            const handle = await currentDirectory.getFileHandle(file.name, { create: true });
            const writable = await handle.createWritable();
            await writable.write(file);
            await writable.close();
          }
          await renderFiles();
          showToast(`Added ${files.length} file${files.length === 1 ? "" : "s"} to the connected folder.`);
        } catch (error) {
          showToast(`Could not upload file: ${error.message}`);
        }
      } else {
        importedFiles.push(...files);
        await renderFiles();
        showToast(`${files.length} file${files.length === 1 ? "" : "s"} ready to open.`);
      }
      event.target.value = "";
    });
    element.querySelectorAll(".side-item").forEach(button => button.addEventListener("click", async () => {
      element.querySelectorAll(".side-item").forEach(item => item.classList.toggle("selected", item === button));
      viewingTrash = button.dataset.location === "trash";
      if (button.dataset.location !== "trash" && rootDirectory) {
        currentDirectory = rootDirectory;
        directoryStack = [rootDirectory];
      }
      await renderFiles();
    }));
    refreshFileButtons();
    renderFiles();
  }

  async function refreshFileButtons() {
    const fileWindow = windows.get("files")?.element;
    if (!fileWindow) return;
    fileWindow.querySelector(".new-file").disabled = !currentDirectory || viewingTrash;
    fileWindow.querySelector(".new-folder").disabled = !currentDirectory || viewingTrash;
    fileWindow.querySelector(".upload-files").disabled = viewingTrash;
    fileWindow.querySelector(".file-storage-note").textContent = rootDirectory
      ? `Connected: ${rootDirectory.name}. Documents and Downloads are ready.`
      : "Connect a folder to read and save files directly on your computer.";
  }

  function isTextFile(file) {
    return file.type.startsWith("text/") || /\.(txt|md|js|ts|jsx|tsx|css|html?|json|xml|ya?ml|toml|py|rb|go|rs|java|c|cpp|h|sh|sql|log|ini|csv)$/i.test(file.name);
  }

  function isMediaFile(file) {
    return file.type.startsWith("image/") || file.type.startsWith("video/") || file.type.startsWith("audio/")
      || /\.(aac|aif|aiff|amr|caf|avif|bmp|flac|gif|heic|heif|ico|jpe?g|m4a|mid|midi|mp2|mp3|mpga|oga|ogg|opus|png|svg|tif|tiff|wav|webp|wma|m4v|mkv|mov|mp4|mpeg|mpg|ogv|webm)$/i.test(file.name);
  }

  function getFileTypeLabel(name, mimeType = "") {
    const extension = name.match(/\.([^.]+)$/)?.[1]?.toLowerCase();
    const typeByExtension = {
      aac: "audio", aif: "audio", aiff: "audio", amr: "audio", caf: "audio",
      flac: "audio", m4a: "audio", mid: "audio", midi: "audio", mp2: "audio",
      mp3: "audio", mpga: "audio", oga: "audio", ogg: "audio", opus: "audio",
      wav: "audio", wma: "audio",
      avif: "image", bmp: "image", gif: "image", heic: "image", heif: "image",
      ico: "image", jpeg: "image", jpe: "image", jpg: "image", png: "image",
      svg: "image", tif: "image", tiff: "image", webp: "image",
      m4v: "video", mkv: "video", mov: "video", mp4: "video", mpeg: "video",
      mpg: "video", ogv: "video", webm: "video"
    };
    const mappedType = Object.hasOwn(typeByExtension, extension) ? typeByExtension[extension] : "";
    const mimeParts = mimeType.split("/");
    const mediaType = mappedType || mimeParts[0];
    if (["audio", "image", "video"].includes(mediaType)) {
      const format = mappedType
        ? extension.toUpperCase()
        : mimeParts[1]?.split(";")[0].toUpperCase() || mediaType.toUpperCase();
      return `${format} ${mediaType}`;
    }
    return extension ? `${extension.toUpperCase()} file` : "File";
  }

  function openSystemFilePicker(mode, suggestedName = "") {
    if (!rootDirectory) return Promise.resolve(null);
    return new Promise(resolve => {
      const backdrop = document.createElement("div");
      backdrop.className = "os-picker-backdrop";
      const picker = document.createElement("section");
      picker.className = "os-picker";
      picker.setAttribute("role", "dialog");
      picker.setAttribute("aria-modal", "true");
      picker.setAttribute("aria-label", mode === "open" ? "Open file" : "Save file");
      picker.innerHTML = `
        <header class="os-picker-header">
          <span>📁</span><strong>${mode === "open" ? "Open a file" : "Save a file"}</strong>
          <button type="button" class="picker-close" aria-label="Close">×</button>
        </header>
        <div class="os-picker-toolbar">
          <button type="button" class="btn picker-up" aria-label="Go up one folder">↑</button>
          <div class="picker-path"></div>
        </div>
        <div class="os-picker-main">
          <aside class="os-picker-sidebar">
            <button type="button" class="picker-place selected" data-place="computer">🖥️ &nbsp;Computer</button>
            <button type="button" class="picker-place" data-place="Documents">📄 &nbsp;Documents</button>
            <button type="button" class="picker-place" data-place="Downloads">⬇️ &nbsp;Downloads</button>
          </aside>
          <div class="os-picker-list" role="listbox" aria-label="Files"></div>
        </div>
        <footer class="os-picker-footer">
          <span class="picker-message">${mode === "open" ? "Select a file to open." : "Choose where to save this file."}</span>
          <input class="text-input picker-filename" aria-label="File name" value="${escapeHtml(suggestedName)}" ${mode === "open" ? "hidden" : ""}>
          <button type="button" class="btn picker-cancel">Cancel</button>
          <button type="button" class="btn primary picker-confirm" ${mode === "open" ? "disabled" : ""}>${mode === "open" ? "Open" : "Save"}</button>
        </footer>`;
      backdrop.append(picker);
      document.getElementById("desktop").append(backdrop);

      let directory = rootDirectory;
      let stack = [rootDirectory];
      let selectedEntry = null;
      let settled = false;
      const list = picker.querySelector(".os-picker-list");
      const path = picker.querySelector(".picker-path");
      const message = picker.querySelector(".picker-message");
      const confirm = picker.querySelector(".picker-confirm");
      const filename = picker.querySelector(".picker-filename");

      const finish = value => {
        if (settled) return;
        settled = true;
        backdrop.remove();
        resolve(value);
      };

      const updateConfirm = () => {
        if (mode === "open") {
          confirm.disabled = !selectedEntry || selectedEntry.kind !== "file";
          return;
        }
        const value = filename.value.trim();
        confirm.disabled = !value || value.includes("/") || value.includes("\\");
      };

      const selectPlace = async place => {
        try {
          directory = place === "computer" ? rootDirectory : await rootDirectory.getDirectoryHandle(place);
          stack = place === "computer" ? [rootDirectory] : [rootDirectory, directory];
          selectedEntry = null;
          picker.querySelectorAll(".picker-place").forEach(button => button.classList.toggle("selected", button.dataset.place === place));
          await renderEntries();
        } catch (error) {
          message.textContent = `Could not open ${place}: ${error.message}`;
        }
      };

      const navigateInto = async handle => {
        try {
          directory = handle;
          stack.push(handle);
          selectedEntry = null;
          await renderEntries();
        } catch (error) {
          message.textContent = `Could not open folder: ${error.message}`;
        }
      };

      async function renderEntries() {
        path.textContent = [rootDirectory.name, ...stack.slice(1).map(handle => handle.name)].join(" / ");
        picker.querySelector(".picker-up").disabled = stack.length <= 1;
        list.innerHTML = `<div class="empty-state"><span>Loading files…</span></div>`;
        try {
          const entries = [];
          for await (const [name, handle] of directory.entries()) entries.push({ name, kind: handle.kind, handle });
          entries.sort((a, b) => a.kind === b.kind
            ? a.name.localeCompare(b.name)
            : a.kind === "directory" ? -1 : 1);
          list.innerHTML = entries.length
            ? entries.map(entry => `<button type="button" class="picker-entry" role="option" aria-selected="false" data-name="${escapeHtml(entry.name)}"><span>${entry.kind === "directory" ? "📁" : "📄"}</span><span>${escapeHtml(entry.name)}</span><small>${entry.kind === "directory" ? "Folder" : escapeHtml(getFileTypeLabel(entry.name))}</small></button>`).join("")
            : `<div class="empty-state"><strong>This folder is empty</strong></div>`;
          list.querySelectorAll(".picker-entry").forEach((row, index) => {
            const entry = entries[index];
            row.addEventListener("click", () => {
              list.querySelectorAll(".picker-entry").forEach(item => {
                item.classList.remove("selected");
                item.setAttribute("aria-selected", "false");
              });
              if (entry.kind === "directory") {
                selectedEntry = null;
                message.textContent = "Double-click a folder to open it.";
              } else {
                selectedEntry = entry;
                row.classList.add("selected");
                row.setAttribute("aria-selected", "true");
                if (mode === "save") filename.value = entry.name;
                message.textContent = entry.name;
              }
              updateConfirm();
            });
            row.addEventListener("dblclick", () => {
              if (entry.kind === "directory") void navigateInto(entry.handle);
              else if (mode === "open") {
                selectedEntry = entry;
                void confirmSelection();
              }
            });
          });
          selectedEntry = null;
          updateConfirm();
        } catch (error) {
          list.innerHTML = `<div class="empty-state"><strong>Could not list this folder</strong><span>${escapeHtml(error.message)}</span></div>`;
        }
      }

      async function confirmSelection() {
        if (mode === "open") {
          if (!selectedEntry || selectedEntry.kind !== "file") return;
          finish({ handle: selectedEntry.handle, inDocuments: false });
          return;
        }
        const value = filename.value.trim();
        if (!value || value.includes("/") || value.includes("\\")) {
          message.textContent = "Enter a file name without folder separators.";
          updateConfirm();
          return;
        }
        try {
          const handle = await directory.getFileHandle(value, { create: true });
          const inDocuments = stack.length > 1 && stack[1].name === "Documents";
          finish({ handle, inDocuments });
        } catch (error) {
          message.textContent = `Could not create file: ${error.message}`;
        }
      }

      picker.querySelector(".picker-close").addEventListener("click", () => finish(null));
      picker.querySelector(".picker-cancel").addEventListener("click", () => finish(null));
      backdrop.addEventListener("click", event => {
        if (event.target === backdrop) finish(null);
      });
      picker.querySelector(".picker-up").addEventListener("click", async () => {
        if (stack.length <= 1) return;
        stack.pop();
        directory = stack[stack.length - 1];
        selectedEntry = null;
        await renderEntries();
      });
      picker.querySelectorAll(".picker-place").forEach(button => button.addEventListener("click", () => {
        void selectPlace(button.dataset.place);
      }));
      filename.addEventListener("input", updateConfirm);
      confirm.addEventListener("click", () => { void confirmSelection(); });
      picker.addEventListener("keydown", event => {
        if (event.key === "Escape") finish(null);
        if (event.key === "Enter" && !confirm.disabled) {
          event.preventDefault();
          void confirmSelection();
        }
      });

      if (mode === "save" && documentsDirectory) {
        directory = documentsDirectory;
        stack = [rootDirectory, documentsDirectory];
        picker.querySelectorAll(".picker-place").forEach(button => button.classList.toggle("selected", button.dataset.place === "Documents"));
      }
      void renderEntries();
      if (mode === "save") filename.focus();
      else picker.querySelector(".picker-close").focus();
    });
  }

  function initializeEditor(element) {
    const textarea = element.querySelector(".editor-textarea");
    const title = element.querySelector(".editor-document-title");
    const documentList = element.querySelector(".editor-documents");
    const lineNumbers = element.querySelector(".editor-line-numbers");
    const findInput = element.querySelector(".editor-find");
    const fileInput = element.querySelector(".editor-file-input");
    const documents = [];
    let activeDocument = null;
    let untitledNumber = 1;
    let nextDocumentId = 0;

    textarea.addEventListener("contextmenu", event => showContextMenu(event, [
      { label: "Cut", action: async () => {
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const selected = textarea.value.slice(start, end);
        await navigator.clipboard.writeText(selected);
        textarea.setRangeText("", start, end, "start");
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      } },
      { label: "Copy", action: async () => {
        await navigator.clipboard.writeText(textarea.value.slice(textarea.selectionStart, textarea.selectionEnd));
      } },
      { label: "Paste", action: async () => {
        const text = await navigator.clipboard.readText();
        textarea.setRangeText(text, textarea.selectionStart, textarea.selectionEnd, "end");
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
        textarea.focus();
      } },
      { label: "Select all", action: () => { textarea.focus(); textarea.select(); } }
    ]));

    const updateLineNumbers = () => {
      const lineCount = textarea.value.split("\n").length;
      lineNumbers.textContent = Array.from({ length: lineCount }, (_, index) => index + 1).join("\n");
      lineNumbers.scrollTop = textarea.scrollTop;
    };

    const updateDocumentTitle = () => {
      if (activeDocument) title.textContent = `${activeDocument.name}${activeDocument.dirty ? "*" : ""}`;
    };

    const renderDocuments = () => {
      documentList.innerHTML = documents.map(document => `
        <button type="button" class="editor-document-row${document === activeDocument ? " selected" : ""}" data-document-id="${document.id}">
          <span>${escapeHtml(document.name)}${document.dirty ? " *" : ""}</span>
        </button>`).join("");
      documentList.querySelectorAll(".editor-document-row").forEach((button, index) => {
        button.addEventListener("click", () => activateDocument(documents[index]));
      });
      updateDocumentTitle();
    };

    const syncActiveDocument = () => {
      if (activeDocument) activeDocument.content = textarea.value;
    };

    const activateDocument = document => {
      if (!document) return;
      syncActiveDocument();
      activeDocument = document;
      textarea.value = document.content;
      renderDocuments();
      updateLineNumbers();
    };

    const createDocument = (name = `Untitled ${untitledNumber++}`, content = "", handle = null) => {
      syncActiveDocument();
      const document = { id: `editor-document-${++nextDocumentId}`, name, content, handle, dirty: !handle, savedToDocuments: false };
      documents.push(document);
      activeDocument = document;
      textarea.value = content;
      renderDocuments();
      updateLineNumbers();
      textarea.focus();
      return document;
    };

    const loadFile = async (file, handle = null) => {
      if (!isTextFile(file)) {
        showToast("That file does not look like a text or code file.");
        return;
      }
      try {
        createDocument(file.name, await file.text(), handle);
      } catch (error) {
        showToast(`Could not read file: ${error.message}`);
      }
    };

    element._openDocument = loadFile;

    const saveDocument = async (saveAs = false) => {
      if (!activeDocument) return;
      syncActiveDocument();
      let fileHandle = saveAs ? null : activeDocument.handle;
      let savedToDocuments = saveAs ? false : activeDocument.savedToDocuments;
      try {
        if (!fileHandle && rootDirectory) {
          const selection = await openSystemFilePicker("save", activeDocument.name);
          if (!selection) return;
          fileHandle = selection.handle;
          savedToDocuments = selection.inDocuments;
        } else if (!fileHandle && "showSaveFilePicker" in window) {
          fileHandle = await window.showSaveFilePicker({ suggestedName: activeDocument.name });
        }
        if (fileHandle) {
          const writable = await fileHandle.createWritable();
          await writable.write(activeDocument.content);
          await writable.close();
          activeDocument.handle = fileHandle;
          activeDocument.savedToDocuments = savedToDocuments;
          activeDocument.name = fileHandle.name || activeDocument.name;
          activeDocument.dirty = false;
          showToast(savedToDocuments ? `Saved ${activeDocument.name} to Documents` : `Saved ${activeDocument.name}`);
        } else {
          downloadText(activeDocument.name, activeDocument.content);
          activeDocument.dirty = false;
          showToast(`Downloaded ${activeDocument.name}`);
        }
        renderDocuments();
        if (windows.has("files")) windows.get("files").element.dispatchEvent(new Event("files-updated"));
      } catch (error) {
        if (error.name !== "AbortError") {
          console.error("Could not save file:", error);
          showToast(`Could not save file: ${error.message}`);
        }
      }
    };

    element.querySelector(".editor-open").addEventListener("click", async () => {
      if (!rootDirectory) {
        fileInput.click();
        return;
      }
      const selection = await openSystemFilePicker("open");
      if (!selection) return;
      try {
        await loadFile(await selection.handle.getFile(), selection.handle);
      } catch (error) {
        showToast(`Could not open file: ${error.message}`);
      }
    });
    fileInput.addEventListener("change", async event => {
      const file = event.target.files[0];
      if (file) await loadFile(file);
      fileInput.value = "";
    });
    element.querySelector(".editor-new").addEventListener("click", () => createDocument());
    element.querySelector(".editor-save").addEventListener("click", () => { void saveDocument(); });
    element.querySelector(".editor-save-as").addEventListener("click", () => { void saveDocument(true); });
    element.querySelector(".editor-menu-toggle").addEventListener("click", () => element.classList.toggle("sidebar-collapsed"));
    textarea.addEventListener("input", () => {
      if (activeDocument) {
        activeDocument.content = textarea.value;
        activeDocument.dirty = true;
        renderDocuments();
      }
      updateLineNumbers();
    });
    textarea.addEventListener("scroll", () => { lineNumbers.scrollTop = textarea.scrollTop; });
    element.addEventListener("keydown", event => {
      const primary = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (primary && event.shiftKey && key === "s") {
        event.preventDefault();
        void saveDocument(true);
      } else if (primary && !event.shiftKey && key === "s") {
        event.preventDefault();
        void saveDocument();
      } else if (primary && key === "n") {
        event.preventDefault();
        element.querySelector(".editor-new").click();
      } else if (primary && key === "o") {
        event.preventDefault();
        element.querySelector(".editor-open").click();
      } else if (primary && key === "f") {
        event.preventDefault();
        findInput.focus();
        findInput.select();
      }
    });
    textarea.addEventListener("keydown", event => {
      if (event.key === "Tab") {
        event.preventDefault();
        const start = textarea.selectionStart;
        textarea.setRangeText("  ", start, textarea.selectionEnd, "end");
        textarea.dispatchEvent(new Event("input"));
      }
    });
    findInput.addEventListener("keydown", event => {
      if (event.key !== "Enter" || !findInput.value) return;
      const start = textarea.value.indexOf(findInput.value, textarea.selectionEnd);
      const match = start < 0 ? textarea.value.indexOf(findInput.value) : start;
      if (match >= 0) {
        textarea.focus();
        textarea.setSelectionRange(match, match + findInput.value.length);
      }
    });
    createDocument();
  }

  function downloadText(filename, text) {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function initializeCalculator(element) {
    let expression = "";
    const expressionNode = element.querySelector(".calc-expression");
    const resultNode = element.querySelector(".calc-result");
    const calculate = () => {
      if (!expression) { resultNode.textContent = "0"; return; }
      try {
        const value = evaluateExpression(expression);
        resultNode.textContent = Number.isFinite(value) ? String(Number(value.toPrecision(12))) : "Error";
      } catch {
        resultNode.textContent = "…";
      }
    };
    const press = key => {
      if (key === "clear") {
        expression = "";
        expressionNode.textContent = "";
        resultNode.textContent = "0";
        return;
      }
      if (key === "=") {
        try {
          const value = evaluateExpression(expression);
          if (!Number.isFinite(value)) throw new Error("Invalid result");
          expression = String(Number(value.toPrecision(12)));
          expressionNode.textContent = "";
          resultNode.textContent = expression;
        } catch {
          resultNode.textContent = "Error";
        }
        return;
      }
      expression += key;
      expressionNode.textContent = expression.replace(/\*/g, "×").replace(/\//g, "÷");
      calculate();
    };
    element.querySelectorAll(".calc-key").forEach(button => button.addEventListener("click", () => press(button.dataset.key)));
    element.addEventListener("keydown", event => {
      if (/^[0-9.+\-*/()]$/.test(event.key)) {
        event.preventDefault();
        press(event.key);
      } else if (event.key === "Enter" || event.key === "=") {
        event.preventDefault();
        press("=");
      } else if (event.key === "Escape" || event.key === "Backspace" || (event.ctrlKey && event.key === "Backspace")) {
        event.preventDefault();
        press("clear");
      }
    });
  }

  function initializeCalendar(element) {
    const dateInput = element.querySelector(".calendar-date");
    const form = element.querySelector(".calendar-task-form");
    const taskInput = element.querySelector(".calendar-task-input");
    const taskList = element.querySelector(".calendar-task-list");
    const taskCount = element.querySelector(".calendar-task-count");
    const today = new Date();
    dateInput.value = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

    let tasks = [];
    try {
      const saved = JSON.parse(localStorage.getItem(CALENDAR_TASKS_KEY) || "[]");
      if (Array.isArray(saved)) {
        tasks = saved.filter(task =>
          task && typeof task.id === "string"
          && typeof task.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(task.date)
          && typeof task.text === "string"
          && typeof task.done === "boolean"
        );
      }
    } catch (error) {
      console.warn("Could not load calendar tasks:", error);
      showToast("Saved calendar tasks could not be loaded.");
    }

    const saveTasks = () => {
      try {
        localStorage.setItem(CALENDAR_TASKS_KEY, JSON.stringify(tasks));
      } catch (error) {
        console.error("Could not save calendar tasks:", error);
        showToast("Calendar tasks could not be saved in this browser.");
      }
    };
    const renderTasks = () => {
      const dayTasks = tasks.filter(task => task.date === dateInput.value);
      taskCount.textContent = `${dayTasks.length} task${dayTasks.length === 1 ? "" : "s"}`;
      taskList.replaceChildren();
      if (!dayTasks.length) {
        const empty = document.createElement("div");
        empty.className = "calendar-empty";
        empty.textContent = "Nothing planned for this day yet.";
        taskList.append(empty);
        return;
      }
      for (const task of dayTasks) {
        const row = document.createElement("div");
        row.className = "calendar-task";
        row.setAttribute("role", "listitem");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = task.done;
        checkbox.setAttribute("aria-label", `Mark ${task.text} ${task.done ? "incomplete" : "complete"}`);
        checkbox.addEventListener("change", () => {
          task.done = checkbox.checked;
          saveTasks();
          renderTasks();
        });
        const text = document.createElement("span");
        text.className = "calendar-task-text";
        text.textContent = task.text;
        text.classList.toggle("completed", task.done);
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "calendar-task-remove";
        remove.textContent = "×";
        remove.title = "Delete task";
        remove.setAttribute("aria-label", `Delete ${task.text}`);
        remove.addEventListener("click", () => {
          tasks = tasks.filter(item => item.id !== task.id);
          saveTasks();
          renderTasks();
        });
        row.append(checkbox, text, remove);
        taskList.append(row);
      }
    };
    dateInput.addEventListener("change", renderTasks);
    form.addEventListener("submit", event => {
      event.preventDefault();
      const text = taskInput.value.trim();
      if (!text || !dateInput.value) return;
      tasks.push({ id: `task-${Date.now()}-${Math.random().toString(36).slice(2)}`, date: dateInput.value, text, done: false });
      saveTasks();
      taskInput.value = "";
      renderTasks();
      taskInput.focus();
    });
    renderTasks();
  }

  const CONVERTER_UNITS = {
    length: [
      { id: "m", label: "Meters (m)", factor: 1 },
      { id: "km", label: "Kilometers (km)", factor: 1000 },
      { id: "cm", label: "Centimeters (cm)", factor: 0.01 },
      { id: "mm", label: "Millimeters (mm)", factor: 0.001 },
      { id: "mi", label: "Miles (mi)", factor: 1609.344 },
      { id: "ft", label: "Feet (ft)", factor: 0.3048 },
      { id: "in", label: "Inches (in)", factor: 0.0254 }
    ],
    mass: [
      { id: "kg", label: "Kilograms (kg)", factor: 1 },
      { id: "g", label: "Grams (g)", factor: 0.001 },
      { id: "mg", label: "Milligrams (mg)", factor: 0.000001 },
      { id: "lb", label: "Pounds (lb)", factor: 0.45359237 },
      { id: "oz", label: "Ounces (oz)", factor: 0.028349523125 }
    ],
    volume: [
      { id: "l", label: "Liters (L)", factor: 1 },
      { id: "ml", label: "Milliliters (mL)", factor: 0.001 },
      { id: "m3", label: "Cubic meters (m³)", factor: 1000 },
      { id: "gal", label: "US gallons (gal)", factor: 3.785411784 },
      { id: "cup", label: "US cups", factor: 0.2365882365 }
    ],
    temperature: [
      { id: "c", label: "Celsius (°C)" },
      { id: "f", label: "Fahrenheit (°F)" },
      { id: "k", label: "Kelvin (K)" }
    ]
  };

  function initializeConverter(element) {
    const category = element.querySelector(".converter-category");
    const amount = element.querySelector(".converter-value");
    const from = element.querySelector(".converter-from");
    const to = element.querySelector(".converter-to");
    const result = element.querySelector(".converter-result");

    const populateUnits = () => {
      const units = CONVERTER_UNITS[category.value];
      for (const select of [from, to]) {
        select.replaceChildren(...units.map(unit => {
          const option = document.createElement("option");
          option.value = unit.id;
          option.textContent = unit.label;
          return option;
        }));
      }
      if (units.length > 1) to.selectedIndex = 1;
      convert();
    };
    const toBaseTemperature = (value, unit) => {
      if (unit === "f") return (value - 32) * 5 / 9;
      if (unit === "k") return value - 273.15;
      return value;
    };
    const fromBaseTemperature = (value, unit) => {
      if (unit === "f") return value * 9 / 5 + 32;
      if (unit === "k") return value + 273.15;
      return value;
    };
    function convert() {
      const input = amount.value.trim();
      if (!input || !Number.isFinite(Number(input))) {
        result.textContent = "Enter a number to convert.";
        return;
      }
      const value = Number(input);
      let converted;
      if (category.value === "temperature") {
        converted = fromBaseTemperature(
          toBaseTemperature(value, from.value),
          to.value
        );
      } else {
        const units = CONVERTER_UNITS[category.value];
        const source = units.find(unit => unit.id === from.value);
        const destination = units.find(unit => unit.id === to.value);
        converted = value * source.factor / destination.factor;
      }
      result.textContent = Number.isFinite(converted)
        ? new Intl.NumberFormat(undefined, { maximumSignificantDigits: 9 }).format(converted)
        : "Result is outside the supported range.";
    }
    category.addEventListener("change", populateUnits);
    amount.addEventListener("input", convert);
    from.addEventListener("change", convert);
    to.addEventListener("change", convert);
    populateUnits();
  }

  function evaluateExpression(source) {
    const tokens = source.match(/\d*\.?\d+|[()+\-*/]/g) || [];
    if (tokens.join("") !== source.replace(/\s/g, "")) throw new Error("Invalid expression");
    let index = 0;
    function primary() {
      const token = tokens[index++];
      if (token === "+" || token === "-") return (token === "-" ? -1 : 1) * primary();
      if (token === "(") {
        const value = sum();
        if (tokens[index++] !== ")") throw new Error("Missing closing parenthesis");
        return value;
      }
      const number = Number(token);
      if (!token || !Number.isFinite(number)) throw new Error("Expected number");
      return number;
    }
    function product() {
      let value = primary();
      while (tokens[index] === "*" || tokens[index] === "/") {
        const operator = tokens[index++];
        const right = primary();
        value = operator === "*" ? value * right : value / right;
      }
      return value;
    }
    function sum() {
      let value = product();
      while (tokens[index] === "+" || tokens[index] === "-") {
        const operator = tokens[index++];
        const right = product();
        value = operator === "+" ? value + right : value - right;
      }
      return value;
    }
    const result = sum();
    if (index !== tokens.length) throw new Error("Unexpected input");
    return result;
  }

  function initializeSettings(element) {
    const theme = element.querySelector(".theme-setting");
    const accent = element.querySelector(".accent-setting");
    const wallpaper = element.querySelector(".wallpaper-setting");
    const windowGlass = element.querySelector(".window-glass-setting");
    theme.value = settings.theme;
    accent.value = settings.accent;
    wallpaper.value = settings.wallpaper;
    windowGlass.checked = settings.windowGlass;
    theme.addEventListener("change", () => { settings.theme = theme.value; void saveSettings(); });
    accent.addEventListener("change", () => { settings.accent = accent.value; void saveSettings(); });
    wallpaper.addEventListener("change", () => { settings.wallpaper = wallpaper.value; void saveSettings(); });
    windowGlass.addEventListener("change", () => { settings.windowGlass = windowGlass.checked; void saveSettings(); });
    element.querySelector(".settings-open-files").addEventListener("click", () => createWindow("files"));
    element.querySelector(".settings-replay-welcome").addEventListener("click", () => startWelcomeTour());
  }

  const welcomeSteps = [
    {
      title: "Welcome to ChillOS",
      description: "A small web desktop with useful apps, a customizable look, and a place for your files. This quick tour will show you where to begin.",
      tip: "Use the icons on the desktop or the dock to open an app."
    },
    {
      title: "Your apps, one click away",
      description: "Open the Start menu from the dock to search and launch apps. Pinpoint your favorite tools right from the desktop or dock, too.",
      tip: "Browser uses Scramjet to open websites. Some websites may still restrict access."
    },
    {
      title: "Files stay yours",
      description: "Connect a folder in Files to work with files on your computer. ChillOS creates Documents, Downloads, Trash, and System inside it.",
      tip: "Items in Trash can be restored for five days before automatic cleanup."
    },
    {
      title: "Write, calculate, personalize",
      description: "Write in the editor, do everyday math, plan tasks in Calendar, convert measurements, and personalize your desktop in Settings.",
      tip: "You can replay this tour any time from Settings → Welcome tour."
    }
  ];
  let welcomeStepIndex = 0;

  function renderWelcomeStep() {
    const step = welcomeSteps[welcomeStepIndex];
    document.getElementById("welcome-title").textContent = step.title;
    document.getElementById("welcome-description").textContent = step.description;
    document.getElementById("welcome-tip").textContent = step.tip;
    document.getElementById("welcome-progress").innerHTML = welcomeSteps.map((_, index) =>
      `<span class="welcome-progress-dot${index === welcomeStepIndex ? " current" : ""}"></span>`
    ).join("");
    const back = document.getElementById("welcome-back");
    const next = document.getElementById("welcome-next");
    back.disabled = welcomeStepIndex === 0;
    next.textContent = welcomeStepIndex === welcomeSteps.length - 1 ? "Get started" : "Next";
  }

  function startWelcomeTour() {
    closeStartMenu();
    welcomeStepIndex = 0;
    renderWelcomeStep();
    welcomeOverlay.hidden = false;
    document.getElementById("welcome-next").focus();
  }

  function finishWelcomeTour() {
    welcomeOverlay.hidden = true;
    settings.welcomeCompleted = true;
    void saveSettings();
  }

  function moveWelcomeStep(direction) {
    const nextIndex = welcomeStepIndex + direction;
    if (nextIndex < 0) return;
    if (nextIndex >= welcomeSteps.length) {
      finishWelcomeTour();
      return;
    }
    welcomeStepIndex = nextIndex;
    renderWelcomeStep();
  }

  function openApp(appId) {
    closeStartMenu();
    createWindow(appId);
  }

  function closeStartMenu() {
    startMenu.hidden = true;
    startMenuButton.setAttribute("aria-expanded", "false");
  }

  function toggleStartMenu() {
    startMenu.hidden = !startMenu.hidden;
    startMenuButton.setAttribute("aria-expanded", String(!startMenu.hidden));
    if (!startMenu.hidden) startMenu.querySelector("#start-menu-search").focus();
  }

  function showDesktop() {
    closeStartMenu();
    windows.forEach(({ element }) => { element.hidden = true; });
    focusTopWindow();
  }

  function initializeDockOrder() {
    const dock = document.querySelector(".dock");
    const buttons = [...dock.querySelectorAll(".dock-button[data-app]")];
    const buttonById = new Map(buttons.map(button => [button.dataset.app, button]));
    let order = buttons.map(button => button.dataset.app);
    try {
      const saved = JSON.parse(localStorage.getItem(DOCK_ORDER_KEY) || "[]");
      if (Array.isArray(saved)) {
        const valid = saved.filter((appId, index) =>
          buttonById.has(appId) && saved.indexOf(appId) === index
        );
        order = [...valid, ...order.filter(appId => !valid.includes(appId))];
      }
    } catch (error) {
      console.warn("Could not load dock order:", error);
    }

    const saveOrder = () => {
      const currentOrder = [...dock.querySelectorAll(".dock-button[data-app]")].map(button => button.dataset.app);
      try {
        localStorage.setItem(DOCK_ORDER_KEY, JSON.stringify(currentOrder));
      } catch (error) {
        console.error("Could not save dock order:", error);
        showToast("Taskbar order could not be saved in this browser.");
      }
    };
    const applyOrder = appIds => {
      const spacer = dock.querySelector(".dock-spacer");
      appIds.forEach(appId => dock.insertBefore(buttonById.get(appId), spacer));
    };
    const moveAppToIndex = (appId, targetIndex) => {
      const currentOrder = [...dock.querySelectorAll(".dock-button[data-app]")].map(button => button.dataset.app);
      const sourceIndex = currentOrder.indexOf(appId);
      if (sourceIndex < 0 || targetIndex < 0 || targetIndex >= currentOrder.length || sourceIndex === targetIndex) return;
      currentOrder.splice(sourceIndex, 1);
      currentOrder.splice(targetIndex, 0, appId);
      applyOrder(currentOrder);
      saveOrder();
    };
    const moveApp = (appId, targetAppId, after = false) => {
      const currentOrder = [...dock.querySelectorAll(".dock-button[data-app]")].map(button => button.dataset.app);
      const sourceIndex = currentOrder.indexOf(appId);
      if (sourceIndex < 0 || !currentOrder.includes(targetAppId) || sourceIndex === currentOrder.indexOf(targetAppId)) return;
      currentOrder.splice(sourceIndex, 1);
      const targetIndex = currentOrder.indexOf(targetAppId);
      currentOrder.splice(targetIndex + Number(after), 0, appId);
      applyOrder(currentOrder);
      saveOrder();
    };
    applyOrder(order);

    let draggedAppId = "";
    let suppressClickUntil = 0;
    for (const button of buttons) {
      button.draggable = true;
      button.setAttribute("aria-keyshortcuts", "Alt+ArrowLeft Alt+ArrowRight");
      button.addEventListener("keydown", event => {
        if (!event.altKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
        event.preventDefault();
        const appIds = [...dock.querySelectorAll(".dock-button[data-app]")].map(item => item.dataset.app);
        const index = appIds.indexOf(button.dataset.app);
        const nextIndex = index + (event.key === "ArrowLeft" ? -1 : 1);
        if (nextIndex < 0 || nextIndex >= appIds.length) return;
        moveAppToIndex(button.dataset.app, nextIndex);
        button.focus();
      });
      button.addEventListener("dragstart", event => {
        draggedAppId = button.dataset.app;
        suppressClickUntil = Date.now() + 500;
        button.classList.add("dock-button-dragging");
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", draggedAppId);
      });
      button.addEventListener("dragend", () => {
        draggedAppId = "";
        button.classList.remove("dock-button-dragging");
      });
      button.addEventListener("click", event => {
        if (Date.now() > suppressClickUntil) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      }, true);
    }
    dock.addEventListener("dragover", event => {
      if (!draggedAppId) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    });
    dock.addEventListener("drop", event => {
      if (!draggedAppId) return;
      event.preventDefault();
      const target = event.target.closest(".dock-button[data-app]");
      if (target) {
        const bounds = target.getBoundingClientRect();
        moveApp(draggedAppId, target.dataset.app, event.clientX > bounds.left + bounds.width / 2);
      }
      else {
        const currentOrder = [...dock.querySelectorAll(".dock-button[data-app]")].map(button => button.dataset.app);
        moveApp(draggedAppId, currentOrder[currentOrder.length - 1], true);
      }
    });
  }

  document.querySelectorAll("[data-app]").forEach(button => {
    button.addEventListener("click", () => openApp(button.dataset.app));
    button.addEventListener("contextmenu", event => showContextMenu(event, [
      { label: `Open ${apps[button.dataset.app]?.title || "app"}`, action: () => openApp(button.dataset.app) }
    ]));
  });
  initializeDesktopAppIcons();
  initializeDockOrder();
  renderDesktopFileShortcuts();
  window.addEventListener("resize", keepDesktopIconsVisible);
  document.querySelector(".arrange-windows-button").addEventListener("click", event => {
    showContextMenu(event, [
      { label: "Snap active window left", action: () => snapActiveWindow("left") },
      { label: "Snap active window right", action: () => snapActiveWindow("right") },
      { label: "Snap active window top-left", action: () => snapActiveWindow("top-left") },
      { label: "Snap active window top-right", action: () => snapActiveWindow("top-right") },
      { label: "Snap active window bottom-left", action: () => snapActiveWindow("bottom-left") },
      { label: "Snap active window bottom-right", action: () => snapActiveWindow("bottom-right") },
      { label: "Put windows side by side", action: () => arrangeWindows("side-by-side") },
      { label: "Tile open windows", action: () => arrangeWindows("tile") },
      { label: "Cascade open windows", action: () => arrangeWindows("cascade") },
      { label: "Center active window", action: () => arrangeWindows("center") }
    ]);
  });
  startMenuButton.addEventListener("click", toggleStartMenu);
  document.getElementById("show-desktop").addEventListener("click", showDesktop);
  document.getElementById("welcome-back").addEventListener("click", () => moveWelcomeStep(-1));
  document.getElementById("welcome-next").addEventListener("click", () => moveWelcomeStep(1));
  document.getElementById("welcome-skip").addEventListener("click", finishWelcomeTour);
  startMenu.querySelector("#start-menu-search").addEventListener("input", event => {
    const query = event.target.value.trim().toLowerCase();
    let visibleCount = 0;
    startMenu.querySelectorAll(".start-menu-app").forEach(button => {
      const visible = button.textContent.toLowerCase().includes(query);
      button.hidden = !visible;
      if (visible) visibleCount++;
    });
    startMenu.querySelector(".start-menu-empty").hidden = visibleCount > 0;
  });
  document.addEventListener("click", event => {
    if (contextMenuElement && !contextMenuElement.contains(event.target) && !event.target.closest(".arrange-windows-button")) closeContextMenu();
    if (!startMenu.hidden && !event.target.closest("#start-menu, #home-button")) closeStartMenu();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && contextMenuElement) {
      closeContextMenu();
      return;
    }
    if (!welcomeOverlay.hidden) {
      if (event.key === "Escape") {
        finishWelcomeTour();
        return;
      }
      if (event.key === "ArrowRight") {
        moveWelcomeStep(1);
        return;
      }
      if (event.key === "ArrowLeft") {
        moveWelcomeStep(-1);
        return;
      }
    }
    if (event.key === "Escape" && !startMenu.hidden) {
      closeStartMenu();
      startMenuButton.focus();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.altKey && /^[1-8]$/.test(event.key)) {
      openApp(Object.keys(apps)[Number(event.key) - 1]);
    }
  });

  function updateClock() {
    const now = new Date();
    document.getElementById("dock-clock").innerHTML = `${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}<br>${now.toLocaleDateString([], { month: "short", day: "numeric" })}`;
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) { resolve(null); return; }
      const request = indexedDB.open("chillos-local", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("settings");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function storeDirectoryHandle(handle) {
    try {
      const db = await openDatabase();
      if (!db) return;
      await new Promise((resolve, reject) => {
        const tx = db.transaction("settings", "readwrite");
        tx.objectStore("settings").put(handle, "directory");
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch (error) {
      console.warn("Could not remember the selected folder:", error);
    }
  }

  async function loadSystemSettings(directory) {
    settingsFileHandle = null;
    try {
      const systemDirectory = await directory.getDirectoryHandle("System", { create: true });
      let fileHandle;
      try {
        fileHandle = await systemDirectory.getFileHandle("settings.json");
      } catch (error) {
        if (error.name !== "NotFoundError") throw error;
        fileHandle = await systemDirectory.getFileHandle("settings.json", { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(JSON.stringify(settings, null, 2));
        await writable.close();
        settingsFileHandle = fileHandle;
        showToast("Created System/settings.json for your preferences.");
        return;
      }

      const file = await fileHandle.getFile();
      const savedSettings = JSON.parse(await file.text());
      if (!savedSettings || typeof savedSettings !== "object" || Array.isArray(savedSettings)) {
        throw new Error("The settings file must contain a JSON object.");
      }
      if (savedSettings.theme === "dark" || savedSettings.theme === "light") settings.theme = savedSettings.theme;
      if (["orange", "violet", "blue", "mint", "rose"].includes(savedSettings.accent)) settings.accent = savedSettings.accent;
      if (WALLPAPER_OPTIONS.includes(savedSettings.wallpaper)) settings.wallpaper = savedSettings.wallpaper;
      if (typeof savedSettings.windowGlass === "boolean") settings.windowGlass = savedSettings.windowGlass;
      if (["scramjet", "ultraviolet"].includes(savedSettings.proxyProvider)) settings.proxyProvider = savedSettings.proxyProvider;
      if (savedSettings.welcomeCompleted === true) {
        settings.welcomeCompleted = true;
        try {
          localStorage.setItem("chillos-welcome-completed", "true");
        } catch (error) {
          console.warn("Could not update the welcome tour browser preference:", error);
        }
        finishWelcomeTour();
      }
      settingsFileHandle = fileHandle;
      applySettings();
      try {
        localStorage.setItem("chillos-theme", settings.theme);
        localStorage.setItem("chillos-accent", settings.accent);
        localStorage.setItem("chillos-wallpaper", settings.wallpaper);
        localStorage.setItem("chillos-window-glass", String(settings.windowGlass));
        localStorage.setItem("chillos-proxy-provider", settings.proxyProvider);
      } catch (error) {
        console.warn("Could not update the browser preferences cache:", error);
      }
      const settingsWindow = windows.get("settings")?.element;
      if (settingsWindow) {
        settingsWindow.querySelector(".theme-setting").value = settings.theme;
        settingsWindow.querySelector(".accent-setting").value = settings.accent;
        settingsWindow.querySelector(".wallpaper-setting").value = settings.wallpaper;
        settingsWindow.querySelector(".window-glass-setting").checked = settings.windowGlass;
      }
      const browserWindow = windows.get("browser")?.element;
      if (browserWindow) browserWindow.querySelector(".browser-proxy-setting").value = settings.proxyProvider;
    } catch (error) {
      console.error("Could not load settings from the connected folder:", error);
      showToast(`Could not load System/settings.json: ${error.message}`);
    }
  }

  async function ensureStandardDirectories(directory) {
    const [documents, downloads, trash] = await Promise.all([
      directory.getDirectoryHandle("Documents", { create: true }),
      directory.getDirectoryHandle("Downloads", { create: true }),
      directory.getDirectoryHandle("Trash", { create: true })
    ]);
    return { documents, downloads, trash };
  }

  async function initializeTrash(directory) {
    trashDirectory = await directory.getDirectoryHandle("Trash");
    const systemDirectory = await directory.getDirectoryHandle("System", { create: true });
    try {
      trashIndexHandle = await systemDirectory.getFileHandle("trash-index.json");
    } catch (error) {
      if (error.name !== "NotFoundError") throw error;
      trashIndexHandle = await systemDirectory.getFileHandle("trash-index.json", { create: true });
      await writeTrashIndex([]);
    }
    await refreshTrashEntries();
    await purgeExpiredTrash();
    if (trashPurgeTimer) clearInterval(trashPurgeTimer);
    trashPurgeTimer = setInterval(() => {
      purgeExpiredTrash().catch(error => {
        console.error("Could not purge expired Trash items:", error);
      });
    }, 60 * 60 * 1000);
  }

  async function readTrashIndex() {
    if (!trashIndexHandle) return [];
    const file = await trashIndexHandle.getFile();
    const entries = JSON.parse(await file.text());
    if (!Array.isArray(entries) || entries.some(entry =>
      !entry || typeof entry.id !== "string" || typeof entry.storedName !== "string"
      || typeof entry.name !== "string" || !["file", "directory"].includes(entry.kind)
      || !Array.isArray(entry.originalPath) || !Number.isFinite(entry.trashedAt))) {
      throw new Error("System/trash-index.json has an invalid format.");
    }
    return entries;
  }

  async function writeTrashIndex(entries) {
    if (!trashIndexHandle) throw new Error("Trash is not connected.");
    const writable = await trashIndexHandle.createWritable();
    await writable.write(JSON.stringify(entries, null, 2));
    await writable.close();
    trashEntries = entries;
  }

  async function refreshTrashEntries() {
    trashEntries = await readTrashIndex();
    return trashEntries;
  }

  async function copyHandleToDirectory(sourceHandle, destinationDirectory, destinationName) {
    if (sourceHandle.kind === "file") {
      const sourceFile = await sourceHandle.getFile();
      const destinationFile = await destinationDirectory.getFileHandle(destinationName, { create: true });
      const writable = await destinationFile.createWritable();
      await writable.write(sourceFile);
      await writable.close();
      return;
    }

    const destinationFolder = await destinationDirectory.getDirectoryHandle(destinationName, { create: true });
    for await (const [name, child] of sourceHandle.entries()) {
      await copyHandleToDirectory(child, destinationFolder, name);
    }
  }

  async function removeEntryIfPresent(directory, name, kind) {
    try {
      await directory.removeEntry(name, { recursive: kind === "directory" });
    } catch (error) {
      if (error.name !== "NotFoundError") throw error;
    }
  }

  async function moveIntoTrash(sourceHandle, originalDirectory, details) {
    const id = `trash-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const record = {
      id,
      storedName: id,
      name: details.name,
      kind: details.kind,
      originalPath: details.originalPath,
      trashedAt: Date.now()
    };
    let updatedEntries;
    try {
      await copyHandleToDirectory(sourceHandle, trashDirectory, record.storedName);
      const entries = await readTrashIndex();
      updatedEntries = [...entries, record];
      await writeTrashIndex(updatedEntries);
      await originalDirectory.removeEntry(details.name, { recursive: details.kind === "directory" });
      return record;
    } catch (error) {
      if (updatedEntries) {
        try {
          await writeTrashIndex(updatedEntries.filter(entry => entry.id !== record.id));
        } catch (rollbackError) {
          console.error("Could not roll back Trash metadata:", rollbackError);
        }
      }
      try {
        await removeEntryIfPresent(trashDirectory, record.storedName, record.kind);
      } catch (cleanupError) {
        console.error("Could not clean up incomplete Trash copy:", cleanupError);
      }
      throw error;
    }
  }

  async function restoreTrashEntry(record) {
    let destinationDirectory = rootDirectory;
    for (const name of record.originalPath) {
      try {
        destinationDirectory = await destinationDirectory.getDirectoryHandle(name);
      } catch (error) {
        if (error.name === "NotFoundError") {
          throw new Error(`The original folder "${name}" no longer exists. Restore its parent folder first.`);
        }
        throw error;
      }
    }
    const sourceHandle = record.kind === "directory"
      ? await trashDirectory.getDirectoryHandle(record.storedName)
      : await trashDirectory.getFileHandle(record.storedName);
    try {
      if (record.kind === "directory") await destinationDirectory.getDirectoryHandle(record.name);
      else await destinationDirectory.getFileHandle(record.name);
      throw new Error(`"${record.name}" already exists in the original location.`);
    } catch (error) {
      if (error.message.includes("already exists")) throw error;
      if (error.name !== "NotFoundError") throw error;
    }

    try {
      await copyHandleToDirectory(sourceHandle, destinationDirectory, record.name);
    } catch (error) {
      try {
        await removeEntryIfPresent(destinationDirectory, record.name, record.kind);
      } catch (rollbackError) {
        console.error("Could not clean up incomplete restore:", rollbackError);
      }
      throw error;
    }
    try {
      const entries = await readTrashIndex();
      await writeTrashIndex(entries.filter(entry => entry.id !== record.id));
    } catch (error) {
      try {
        await removeEntryIfPresent(destinationDirectory, record.name, record.kind);
      } catch (rollbackError) {
        console.error("Could not roll back restored item:", rollbackError);
      }
      throw error;
    }
    try {
      await removeEntryIfPresent(trashDirectory, record.storedName, record.kind);
    } catch (error) {
      try {
        const entries = await readTrashIndex();
        await writeTrashIndex([...entries, record]);
      } catch (rollbackError) {
        console.error("Could not restore Trash metadata after restore failure:", rollbackError);
      }
      try {
        await removeEntryIfPresent(destinationDirectory, record.name, record.kind);
      } catch (rollbackError) {
        console.error("Could not roll back failed restore:", rollbackError);
      }
      throw error;
    }
  }

  async function permanentlyDeleteTrashEntry(record) {
    const entries = await readTrashIndex();
    const remaining = entries.filter(entry => entry.id !== record.id);
    await writeTrashIndex(remaining);
    try {
      await removeEntryIfPresent(trashDirectory, record.storedName, record.kind);
    } catch (error) {
      try {
        await writeTrashIndex(entries);
      } catch (rollbackError) {
        console.error("Could not restore Trash metadata after delete failure:", rollbackError);
      }
      throw error;
    }
  }

  async function purgeExpiredTrash() {
    if (!trashDirectory || !trashIndexHandle) return;
    const entries = await readTrashIndex();
    const retained = [];
    for (const entry of entries) {
      if (Date.now() - entry.trashedAt < TRASH_RETENTION_MS) {
        retained.push(entry);
        continue;
      }
      try {
        await removeEntryIfPresent(trashDirectory, entry.storedName, entry.kind);
      } catch (error) {
        retained.push(entry);
        console.error(`Could not permanently delete expired item ${entry.name}:`, error);
      }
    }
    if (retained.length !== entries.length) await writeTrashIndex(retained);
  }

  async function restoreDirectoryHandle() {
    try {
      const db = await openDatabase();
      if (!db) return;
      const handle = await new Promise((resolve, reject) => {
        const request = db.transaction("settings", "readonly").objectStore("settings").get("directory");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      if (!handle) return;
      const permission = await handle.queryPermission({ mode: "readwrite" });
      if (permission !== "granted") return;
      const standardDirectories = await ensureStandardDirectories(handle);
      rootDirectory = handle;
      currentDirectory = handle;
      directoryStack = [handle];
      documentsDirectory = standardDirectories.documents;
      renderDesktopFileShortcuts();
      await loadSystemSettings(handle);
      await initializeTrash(handle);
      await refreshFileButtons();
      windows.get("files")?.element.dispatchEvent(new Event("files-updated"));
    } catch (error) {
      console.warn("Could not restore the selected folder:", error);
    }
  }

  applySettings();
  updateClock();
  setInterval(updateClock, 30000);
  if (!settings.welcomeCompleted) setTimeout(startWelcomeTour, 250);
  restoreDirectoryHandle();
})();