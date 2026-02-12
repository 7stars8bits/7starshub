const views = document.querySelectorAll("[data-view]");

// --- Measurement helpers ---
const measureContext = (() => {
  const canvas = document.createElement("canvas");
  return canvas.getContext("2d");
})();

const getTerminalFont = () => {
  const target = document.querySelector(".terminal__content");
  return window.getComputedStyle(target || document.body).font;
};

const normalizeWidth = (text) => {
  if (!measureContext) return text;
  const font = getTerminalFont();
  measureContext.font = font;
  const cellWidth = measureContext.measureText("M").width;
  if (!cellWidth) return text;

  const normalized = text
    .split("\n")
    .map((line) => {
      let output = "";
      for (const char of line) {
        output += char;
        const width = measureContext.measureText(char).width;
        const extraSpaces = Math.max(0, Math.round(width / cellWidth) - 1);
        if (extraSpaces > 0) {
          output += " ".repeat(extraSpaces);
        }
      }
      return output;
    })
    .join("\n");

  return padLinesToPixelWidth(normalized);
};

const padLinesToPixelWidth = (text) => {
  if (!measureContext) return text;
  const font = getTerminalFont();
  measureContext.font = font;
  const lines = text.split("\n");
  const borderWidth = lines
    .filter((line) => line.startsWith("|") && line.endsWith("|"))
    .reduce((max, line) => Math.max(max, measureContext.measureText(line).width), 0);

  if (!borderWidth) return text;

  return lines
    .map((line) => {
      let output = line;
      while (measureContext.measureText(output).width < borderWidth) {
        output += " ";
      }
      return output;
    })
    .join("\n");
};

// --- DOM references ---
const headerEl = document.querySelector('[data-section="header"]');
const configEl = document.querySelector('[data-section="config"]');
const handEl = document.querySelector('[data-section="hand"]');
const sessionEl = document.querySelector('[data-section="session"]');
const wasmScript = document.querySelector('script[src$="card-deck-gen.js"]');
const scriptUrl = wasmScript
  ? new URL(wasmScript.src, window.location.href)
  : new URL("card-deck-gen.js", window.location.href);

// --- State ---
let wasmModule = null;
let pendingInput = "";
let showCursor = true;
const cursorOnChar = "▌";
const cursorOffChar = " ";
const sessionSplitDelimiter = "|--------------------------------------|\n| Choose an Action:";

// --- Rendering ---
const updateViewFromState = (stateValue) => {
  const stateName = stateValue === 0 ? "config" : "session";
  views.forEach((view) => {
    const name = view.getAttribute("data-view");
    view.classList.toggle("is-hidden", name !== stateName);
  });
};

const addCursor = (text) => {
  const prompt = "Enter letter :";
  if (!text.includes(prompt)) return text;
  const suffix = pendingInput ? ` ${pendingInput}` : "";
  const cursorChar = showCursor ? cursorOnChar : cursorOffChar;
  return text.replace(prompt, `${prompt}${suffix}${cursorChar}`);
};

const renderFromWasm = () => {
  if (!wasmModule) return;

  wasmModule.ccall("DISP_vClearWebBuffer", null, [], []);
  wasmModule.ccall("DISP_vAppHeader", null, [], []);
  const headerPtr = wasmModule.ccall("DISP_pcGetWebBuffer", "number", [], []);
  const headerText = normalizeWidth(wasmModule.UTF8ToString(headerPtr));
  if (headerEl) headerEl.textContent = headerText;

  wasmModule.ccall("DISP_vClearWebBuffer", null, [], []);
  wasmModule.ccall("DISP_vShowDeckConfigMenu", null, [], []);
  const configPtr = wasmModule.ccall("DISP_pcGetWebBuffer", "number", [], []);
  const configText = addCursor(normalizeWidth(wasmModule.UTF8ToString(configPtr)));
  if (configEl) configEl.textContent = configText;

  wasmModule.ccall("DISP_vClearWebBuffer", null, [], []);
  wasmModule.ccall("DISP_vShowSessionMenu", null, [], []);
  const sessionPtr = wasmModule.ccall("DISP_pcGetWebBuffer", "number", [], []);
  const sessionText = addCursor(normalizeWidth(wasmModule.UTF8ToString(sessionPtr)));

  if (handEl && sessionEl) {
    const splitIndex = sessionText.indexOf(sessionSplitDelimiter);
    if (splitIndex !== -1) {
      handEl.textContent = sessionText.slice(0, splitIndex).trimEnd();
      sessionEl.textContent = sessionText.slice(splitIndex).trimStart();
    } else {
      handEl.textContent = sessionText;
      sessionEl.textContent = "";
    }
  }
};

// --- Input handling ---
const handleKeyDown = (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === "Backspace") {
    event.preventDefault();
    pendingInput = "";
    renderFromWasm();
    return;
  }

  if (event.key === "Enter") {
    event.preventDefault();
    if (!pendingInput) return;
    if (wasmModule) {
      wasmModule.ccall("INPUT_vSetWebInput", null, ["number"], [pendingInput.charCodeAt(0)]);
      wasmModule.ccall("CTRL_vHandleWebInput", null, [], []);
      const stateValue = wasmModule.ccall("CTRL_iGetWebState", "number", [], []);
      updateViewFromState(stateValue);
      pendingInput = "";
      renderFromWasm();
    }
    return;
  }

  if (!event.key || event.key.length !== 1) return;
  const value = event.key.toUpperCase();
  if (!/^[A-Z]$/.test(value)) return;
  pendingInput = value;
  renderFromWasm();
};

document.addEventListener("keydown", handleKeyDown);

setInterval(() => {
  showCursor = !showCursor;
  renderFromWasm();
}, 750);

// --- WASM init ---
const renderAfterFonts = (fn) => {
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(fn).catch(fn);
  } else {
    fn();
  }
};

DeckGen({
  locateFile: (path) => new URL(path, scriptUrl).toString(),
})
  .then((Module) => {
    wasmModule = Module;
    Module.ccall("CTRL_vInitWeb", null, [], []);
    const stateValue = Module.ccall("CTRL_iGetWebState", "number", [], []);
    updateViewFromState(stateValue);

    renderAfterFonts(renderFromWasm);
  })
  .catch((err) => {
    if (headerEl) headerEl.textContent = `Error loading WASM: ${err}`;
  });
